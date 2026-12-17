import express from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { Prisma } from '@prisma/client';
import { authenticate, AuthRequest } from '../middleware/auth';
import { prisma } from '../utils/prisma';
import { getIsolatedUserIds, isIsolatedRole } from '../utils/isolated-access';
import {
  isDragStatus,
  parseQuoteItems,
  parseQuotePrices,
  parseResultNote,
  quoteTotal,
} from '../utils/custom-quote';

const router = express.Router();

const uploadDir = process.env.UPLOAD_DIR || './uploads';
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const quoteUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadDir),
    filename: (_req, file, cb) => {
      const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
      cb(null, uniqueSuffix + path.extname(file.originalname || ''));
    },
  }),
  limits: {
    fileSize: parseInt(process.env.MAX_FILE_SIZE || '52428800', 10),
    files: 15,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const allowed = new Set([
      '.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.heif', '.tif', '.tiff', '.svg',
      '.pdf', '.doc', '.docx', '.txt', '.zip', '.rar', '.ai', '.psd', '.cdr',
    ]);
    if (allowed.has(ext) || file.mimetype.startsWith('image/') || file.mimetype === 'application/pdf') {
      cb(null, true);
      return;
    }
    cb(new Error('Этот тип файла не поддерживается'));
  },
});

const quoteInclude = {
  createdBy: {
    select: { id: true, firstName: true, lastName: true },
  },
  items: {
    orderBy: { sortOrder: 'asc' as const },
  },
  files: {
    select: { id: true, originalName: true, size: true, mimeType: true },
    orderBy: { createdAt: 'asc' as const },
  },
};

type QuoteWithItems = Prisma.CustomQuoteGetPayload<{ include: typeof quoteInclude }>;

function serializeQuote(quote: QuoteWithItems) {
  const items = quote.items.map((item) => ({
    id: item.id,
    name: item.name,
    quantity: item.quantity,
    specification: item.specification,
    price: item.price == null ? null : Number(item.price.toString()),
    sortOrder: item.sortOrder,
  }));

  return {
    id: quote.id,
    number: quote.number,
    status: quote.status,
    createdAt: quote.createdAt,
    updatedAt: quote.updatedAt,
    createdBy: quote.createdBy,
    items,
    files: quote.files,
    resultNote: quote.resultNote,
    totalAmount: quoteTotal(items.map((item) => item.price)),
  };
}

async function visibleWhere(req: AuthRequest): Promise<Prisma.CustomQuoteWhereInput> {
  if (isIsolatedRole(req.userRole)) {
    return { createdById: req.userId || '00000000-0000-0000-0000-000000000000' };
  }
  const isolatedIds = await getIsolatedUserIds();
  if (isolatedIds.length === 0) return {};
  return { createdById: { notIn: isolatedIds } };
}

async function findVisibleQuote(req: AuthRequest, id: string) {
  return prisma.customQuote.findFirst({
    where: { id, ...(await visibleWhere(req)) },
    include: quoteInclude,
  });
}

router.get('/new-count', authenticate, async (req: AuthRequest, res) => {
  try {
    const count = await prisma.customQuote.count({
      where: { status: 'NEW', ...(await visibleWhere(req)) },
    });
    res.json({ count });
  } catch (error) {
    console.error('custom-quotes count error:', error);
    res.status(500).json({ error: 'Ошибка при подсчёте просчетов' });
  }
});

router.get('/', authenticate, async (req: AuthRequest, res) => {
  try {
    const quotes = await prisma.customQuote.findMany({
      where: await visibleWhere(req),
      include: quoteInclude,
      orderBy: { createdAt: 'desc' },
    });
    res.json(quotes.map(serializeQuote));
  } catch (error) {
    console.error('custom-quotes list error:', error);
    res.status(500).json({ error: 'Ошибка при загрузке просчетов' });
  }
});

router.post(
  '/',
  authenticate,
  (req: AuthRequest, res, next) => {
    quoteUpload.array('files', 15)(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      const uploaded = ((req as express.Request).files as Express.Multer.File[] | undefined) ?? [];
      void removeUploads(uploaded);
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(400).json({ error: 'Файл больше 50 МБ' });
          return;
        }
        if (err.code === 'LIMIT_FILE_COUNT') {
          res.status(400).json({ error: 'Можно прикрепить не больше 15 файлов' });
          return;
        }
        res.status(400).json({ error: 'Не удалось загрузить файл' });
        return;
      }
      const message = err instanceof Error ? err.message : 'Не удалось загрузить файл';
      res.status(400).json({ error: message });
    });
  },
  async (req: AuthRequest, res) => {
    const uploaded = ((req as express.Request).files as Express.Multer.File[] | undefined) ?? [];
    try {
      if (!req.userId) {
        await removeUploads(uploaded);
        return res.status(401).json({ error: 'Токен не предоставлен' });
      }

      const rawItems = (req.body as { items?: unknown })?.items;
      let items: unknown = rawItems;
      if (typeof rawItems === 'string') {
        try {
          items = JSON.parse(rawItems);
        } catch {
          await removeUploads(uploaded);
          return res.status(400).json({ error: 'Некорректный список позиций' });
        }
      }

      const parsed = parseQuoteItems(items);
      if (!parsed.ok) {
        await removeUploads(uploaded);
        return res.status(400).json({ error: parsed.error });
      }

      const created = await createQuote(req.userId, parsed.items, uploaded);
      res.status(201).json(serializeQuote(created));
    } catch (error) {
      console.error('custom-quotes create error:', error);
      await removeUploads(uploaded);
      res.status(500).json({ error: 'Ошибка при создании просчета' });
    }
  },
);

router.patch('/:id/status', authenticate, async (req: AuthRequest, res) => {
  try {
    const status = (req.body as { status?: unknown })?.status;
    if (!isDragStatus(status)) {
      return res.status(400).json({ error: 'Чтобы завершить просчет, укажите стоимость позиций' });
    }

    const existing = await findVisibleQuote(req, req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Просчет не найден' });
    }

    const updated = await prisma.customQuote.update({
      where: { id: existing.id },
      data: { status },
      include: quoteInclude,
    });
    res.json(serializeQuote(updated));
  } catch (error) {
    console.error('custom-quotes status error:', error);
    res.status(500).json({ error: 'Ошибка при обновлении этапа' });
  }
});

router.patch('/:id/result', authenticate, async (req: AuthRequest, res) => {
  try {
    const existing = await findVisibleQuote(req, req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Просчет не найден' });
    }

    const body = req.body as { items?: unknown; comment?: unknown };
    const parsed = parseQuotePrices(
      body.items,
      existing.items.map((item) => item.id),
    );
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }

    const note = body.comment === undefined ? null : parseResultNote(body.comment);
    if (note && !note.ok) {
      return res.status(400).json({ error: note.error });
    }

    const updated = await prisma.$transaction(async (tx) => {
      for (const item of parsed.items) {
        await tx.customQuoteItem.update({
          where: { id: item.id },
          data: { price: new Prisma.Decimal(item.price.toFixed(2)) },
        });
      }
      return tx.customQuote.update({
        where: { id: existing.id },
        data: {
          status: 'DONE',
          resultNote: note && note.ok ? note.note : existing.resultNote,
        },
        include: quoteInclude,
      });
    });

    res.json(serializeQuote(updated));
  } catch (error) {
    console.error('custom-quotes result error:', error);
    res.status(500).json({ error: 'Ошибка при сохранении стоимости' });
  }
});

router.delete('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const existing = await findVisibleQuote(req, req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Просчет не найден' });
    }
    const storedFiles = await prisma.file.findMany({
      where: { customQuoteId: existing.id },
      select: { path: true },
    });
    await prisma.customQuote.delete({ where: { id: existing.id } });
    await removeStoredFiles(storedFiles);
    res.json({ ok: true });
  } catch (error) {
    console.error('custom-quotes delete error:', error);
    res.status(500).json({ error: 'Ошибка при удалении просчета' });
  }
});

async function createQuote(
  userId: string,
  items: Array<{ name: string; quantity: number; specification: string }>,
  files: Express.Multer.File[],
) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const last = await tx.customQuote.aggregate({ _max: { number: true } });
        const number = (last._max.number ?? 0) + 1;
        return tx.customQuote.create({
          data: {
            number,
            createdById: userId,
            items: {
              create: items.map((item, index) => ({
                name: item.name,
                quantity: item.quantity,
                specification: item.specification,
                sortOrder: index,
              })),
            },
            files: {
              create: files.map((file) => ({
                filename: file.filename,
                originalName: displayFileName(file.originalname),
                mimeType: file.mimetype || 'application/octet-stream',
                size: file.size,
                path: file.path,
                uploadedBy: userId,
              })),
            },
          },
          include: quoteInclude,
        });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        attempt < 2
      ) {
        continue;
      }
      throw error;
    }
  }
  throw new Error('Не удалось назначить номер просчета');
}

function displayFileName(name: string) {
  const source = name || 'file';
  if (/[^\u0000-\u00ff]/.test(source)) return source;
  const decoded = Buffer.from(source, 'latin1').toString('utf8');
  return decoded.includes('\uFFFD') ? source : decoded;
}

async function removeUploads(files: Express.Multer.File[]) {
  await Promise.all(files.map((file) => fs.promises.unlink(file.path).catch(() => undefined)));
}

async function removeStoredFiles(files: Array<{ path: string }>) {
  await Promise.all(files.map((file) => fs.promises.unlink(file.path).catch(() => undefined)));
}

export default router;
