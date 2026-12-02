import express from 'express';
import { Prisma } from '@prisma/client';
import { authenticate, AuthRequest } from '../middleware/auth';
import { prisma } from '../utils/prisma';
import { getIsolatedUserIds, isIsolatedRole } from '../utils/isolated-access';
import {
  isDragStatus,
  parseQuoteItems,
  parseQuotePrices,
  quoteTotal,
} from '../utils/custom-quote';

const router = express.Router();

const quoteInclude = {
  createdBy: {
    select: { id: true, firstName: true, lastName: true },
  },
  items: {
    orderBy: { sortOrder: 'asc' as const },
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

router.post('/', authenticate, async (req: AuthRequest, res) => {
  try {
    if (!req.userId) {
      return res.status(401).json({ error: 'Токен не предоставлен' });
    }

    const parsed = parseQuoteItems((req.body as { items?: unknown })?.items);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }

    const created = await createQuote(req.userId, parsed.items);
    res.status(201).json(serializeQuote(created));
  } catch (error) {
    console.error('custom-quotes create error:', error);
    res.status(500).json({ error: 'Ошибка при создании просчета' });
  }
});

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

    const parsed = parseQuotePrices(
      (req.body as { items?: unknown })?.items,
      existing.items.map((item) => item.id),
    );
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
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
        data: { status: 'DONE' },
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
    if (existing.status !== 'NEW') {
      return res.status(400).json({ error: 'Удалить можно только новый просчет' });
    }
    const isAuthor = existing.createdById === req.userId;
    const isAdmin = req.userRole === 'ADMIN';
    if (!isAuthor && !isAdmin) {
      return res.status(403).json({ error: 'Удалить просчет может только его автор' });
    }

    await prisma.customQuote.delete({ where: { id: existing.id } });
    res.json({ ok: true });
  } catch (error) {
    console.error('custom-quotes delete error:', error);
    res.status(500).json({ error: 'Ошибка при удалении просчета' });
  }
});

async function createQuote(userId: string, items: Array<{ name: string; quantity: number; specification: string }>) {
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

export default router;
