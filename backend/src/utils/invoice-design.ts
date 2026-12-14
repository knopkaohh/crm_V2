/**
 * Счёт в жёлтом макете. Раньше этот вид жил только в scripts/render-invoice-preview.cjs
 * и не подключался к заказу. Теперь его отдаёт GET /orders/:id/invoice.
 */
import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';

const YELLOW = '#edc147';
const INK = '#1A1A1A';
const MUTED = '#6E6A62';
const LINE = '#E4E0D8';
const YELLOW_INK = '#3A3114';
const YELLOW_LINE = '#C9A43A';

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 36;
const BAND_TOP = 430;
const FIRST_ROW_Y = BAND_TOP + 54;
const NEXT_ROW_Y = 78;
const FOOTER_TOP = PAGE_H - 78;

const MONTHS = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

const CONTACTS = [
  '+7 495 003-88-81',
  'prod@birka-market.ru',
  'birka-market.ru',
  'Москва, Строительный пр., 2с1',
];

const PAYMENTS: Array<[string, string]> = [
  ['Получатель платежа', 'Федотов Антон Вадимович'],
  ['Номер карты', '2200700177446498 (Т-Банк)'],
  ['Номер телефона для перевода', '+7 (916) 354-92-87 (Т-Банк)'],
];

type FontWeight = 'regular' | 'medium' | 'semibold' | 'bold';

export type DesignedInvoiceSource = {
  order: {
    orderNumber: string;
    totalAmount?: unknown;
    brand?: string | null;
    organization?: string | null;
    client: {
      name?: string | null;
      phone?: string | null;
      company?: string | null;
      organization?: string | null;
    };
    items?: Array<{
      name?: string | null;
      quantity?: number | null;
      price?: unknown;
      material?: string | null;
      notes?: string | null;
    }> | null;
  };
};

type Line = {
  name: string;
  detail: string;
  qty: number;
  unit: number;
  sum: number;
};

function money(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  const [intPart, frac] = rounded.toFixed(2).split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return frac === '00' ? `${grouped} ₽` : `${grouped},${frac} ₽`;
}

function qtyLabel(value: number): string {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function formatPhoneNumber(phone: string): string {
  let cleaned = phone.replace(/[^\d+]/g, '');
  if (cleaned.startsWith('8') && cleaned.length === 11) {
    cleaned = `+7${cleaned.slice(1)}`;
  } else if (!cleaned.startsWith('+7')) {
    cleaned = cleaned.startsWith('7') ? `+7${cleaned.slice(1)}` : `+7${cleaned}`;
  }
  if (cleaned.length >= 12) {
    return `${cleaned.slice(0, 2)} ${cleaned.slice(2, 5)} ${cleaned.slice(5, 8)}-${cleaned.slice(8, 10)}-${cleaned.slice(10, 12)}`;
  }
  return phone;
}

function formatInvoiceDate(date: Date): string {
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

function asNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function sizeFromNotes(notes: string | null | undefined): string {
  if (!notes?.trim()) return '';
  for (const line of notes.split('\n')) {
    const trimmed = line.trim();
    const match = trimmed.match(/^размер\s*:\s*(.+)$/i);
    if (match) return match[1].trim();
  }
  return '';
}

function lineFromItem(item: NonNullable<DesignedInvoiceSource['order']['items']>[number]): Line {
  const detail = sizeFromNotes(item.notes);
  const material = (item.material || '').trim();
  let name = material || (item.name || '').trim() || 'Позиция';
  if (!material && detail && name.endsWith(detail)) {
    const stripped = name.slice(0, name.length - detail.length).trim();
    if (stripped) name = stripped;
  }
  const sum = asNumber(item.price);
  const qty = asNumber(item.quantity);
  const unit = qty > 0 ? sum / qty : 0;
  return { name, detail, qty, unit, sum };
}

function resolveAsset(relativePath: string): string | null {
  const candidates = [
    path.resolve(__dirname, '../..', relativePath),
    path.resolve(__dirname, '../../..', relativePath),
    path.resolve(process.cwd(), relativePath),
    path.resolve(process.cwd(), 'backend', relativePath),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

function resolveFonts(): Record<FontWeight, string> {
  const interDir = '/usr/share/fonts/truetype/macos';
  const inter: Record<FontWeight, string> = {
    regular: path.join(interDir, 'Inter-Regular.ttf'),
    medium: path.join(interDir, 'Inter-Medium.ttf'),
    semibold: path.join(interDir, 'Inter-SemiBold.ttf'),
    bold: path.join(interDir, 'Inter-Bold.ttf'),
  };
  if (Object.values(inter).every((file) => fs.existsSync(file))) return inter;

  const regular =
    resolveAsset('fonts/DejaVuSans.ttf') ||
    (fs.existsSync('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')
      ? '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
      : null);
  const bold =
    resolveAsset('fonts/DejaVuSans-Bold.ttf') ||
    (fs.existsSync('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf')
      ? '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
      : regular);

  if (!regular || !bold) {
    throw new Error('Нет шрифта с кириллицей для счёта');
  }

  return { regular, medium: regular, semibold: bold, bold };
}

function registerFonts(doc: any, fonts: Record<FontWeight, string>) {
  (Object.keys(fonts) as FontWeight[]).forEach((weight) => {
    doc.registerFont(weight, fonts[weight]);
  });
}

const COLS = [
  { label: 'НАИМЕНОВАНИЕ', x: M, w: 250, align: 'left' as const },
  { label: 'ЦЕНА', x: 300, w: 80, align: 'right' as const },
  { label: 'КОЛ-ВО', x: 386, w: 70, align: 'right' as const },
  { label: 'СУММА', x: 462, w: PAGE_W - M - 462, align: 'right' as const },
];

function rowHeight(doc: any, line: Line): number {
  doc.font('semibold').fontSize(11);
  const nameHeight = doc.heightOfString(line.name, { width: 250 });
  const detailHeight = line.detail ? 14 : 0;
  return Math.max(48, nameHeight + detailHeight + 18);
}

function packLines(doc: any, lines: Line[]): Line[][] {
  if (lines.length === 0) return [[]];

  const pages: Line[][] = [];
  let index = 0;
  let pageIndex = 0;

  while (index < lines.length) {
    const startY = pageIndex === 0 ? FIRST_ROW_Y : NEXT_ROW_Y;
    const bucket: Line[] = [];
    let y = startY;

    while (index < lines.length) {
      const height = rowHeight(doc, lines[index]);
      const last = index === lines.length - 1;
      const limit = last ? FOOTER_TOP : PAGE_H - 28;
      if (y + height > limit && bucket.length > 0) break;
      bucket.push(lines[index]);
      y += height;
      index += 1;
      if (y > limit) break;
    }

    pages.push(bucket);
    pageIndex += 1;
  }

  return pages;
}

function drawColumnHeaders(doc: any, y: number) {
  doc.font('semibold').fontSize(8).fillColor(YELLOW_INK);
  COLS.forEach((col) => {
    doc.text(col.label, col.x, y, { width: col.w, align: col.align, lineBreak: false });
  });
  doc
    .moveTo(M, y + 20)
    .lineTo(PAGE_W - M, y + 20)
    .lineWidth(0.6)
    .strokeColor(YELLOW_LINE)
    .stroke();
}

function drawRow(doc: any, line: Line, y: number): number {
  doc.font('semibold').fontSize(11);
  const nameHeight = doc.heightOfString(line.name, { width: 250 });
  const height = Math.max(48, nameHeight + (line.detail ? 14 : 0) + 18);
  doc.fillColor(INK);
  doc.text(line.name, M, y, { width: 250 });
  if (line.detail) {
    doc.font('regular').fontSize(8).fillColor(YELLOW_INK);
    doc.text(line.detail, M, y + Math.max(16, nameHeight), {
      width: 250,
      height: 12,
      ellipsis: true,
    });
  }
  doc.font('medium').fontSize(10).fillColor(INK);
  doc.text(money(line.unit), 300, y + 4, { width: 80, align: 'right', lineBreak: false });
  doc.text(qtyLabel(line.qty), 386, y + 4, { width: 70, align: 'right', lineBreak: false });
  doc.text(money(line.sum), 462, y + 4, {
    width: PAGE_W - M - 462,
    align: 'right',
    lineBreak: false,
  });
  const lineY = y + height - 10;
  doc.moveTo(M, lineY).lineTo(PAGE_W - M, lineY).lineWidth(0.5).strokeColor(YELLOW_LINE).stroke();
  return height;
}

function drawTotal(doc: any, total: number, totalQty: number) {
  const totalLabel = money(total);
  const pillCaption = 'СУММА ЗАКАЗА';
  doc.font('semibold').fontSize(8);
  const captionW = doc.widthOfString(pillCaption);
  doc.font('bold').fontSize(9);
  const valueW = doc.widthOfString(totalLabel);
  const pillW = captionW + valueW + 28;
  const pillH = 24;
  const pillsY = PAGE_H - 52;
  const pillX = PAGE_W - M - pillW;

  doc.roundedRect(pillX, pillsY, pillW, pillH, 12).lineWidth(1).strokeColor(INK).stroke();
  doc.fillColor(INK);
  doc.font('semibold').fontSize(8);
  doc.text(pillCaption, pillX + 12, pillsY + 7, { lineBreak: false });
  doc.font('bold').fontSize(9);
  doc.text(totalLabel, pillX + 16 + captionW, pillsY + 6.5, { lineBreak: false });

  doc.font('medium').fontSize(8).fillColor(YELLOW_INK);
  doc.text(`${qtyLabel(totalQty)} шт.`, M, pillsY + 6, { lineBreak: false });
}

function drawFirstPageChrome(
  doc: any,
  view: { clientName: string; company: string; phone: string; number: string; date: string },
) {
  doc.rect(0, 0, PAGE_W, PAGE_H).fill('#FFFFFF');

  doc.font('medium').fontSize(8).fillColor(MUTED);
  doc.text('СЧЁТ ДЛЯ', M, 34, { lineBreak: false });

  doc.font('bold').fontSize(18).fillColor(INK);
  doc.text(view.clientName || '—', M, 50, { width: 300, height: 24, ellipsis: true });

  if (view.company) {
    doc.font('regular').fontSize(9).fillColor(MUTED);
    doc.text(view.company, M, 76, { width: 300, lineBreak: false });
  }

  if (view.phone) {
    doc.circle(M + 4, 102, 3.2).lineWidth(0.8).strokeColor(INK).stroke();
    doc.font('regular').fontSize(9).fillColor(INK);
    doc.text(view.phone, M + 14, 96, { lineBreak: false });
  }

  const rightX = 390;
  doc.font('medium').fontSize(8).fillColor(MUTED);
  doc.text('№ СЧЁТА', rightX, 34, { width: PAGE_W - M - rightX, lineBreak: false });
  doc.font('semibold').fontSize(12).fillColor(INK);
  doc.text(view.number, rightX, 48, { width: PAGE_W - M - rightX, lineBreak: false });
  doc.font('medium').fontSize(8).fillColor(MUTED);
  doc.text('ДАТА', rightX, 74, { width: PAGE_W - M - rightX, lineBreak: false });
  doc.font('semibold').fontSize(11).fillColor(INK);
  doc.text(view.date, rightX, 88, { width: PAGE_W - M - rightX, lineBreak: false });

  doc.moveTo(M, 122).lineTo(PAGE_W - M, 122).lineWidth(0.7).strokeColor(LINE).stroke();

  const logoPath = resolveAsset('assets/birka-logo.png');
  const logoW = 210;
  if (logoPath) {
    doc.image(logoPath, M, 138, { width: logoW });
  }

  const boxX = 348;
  const boxY = 138;
  const boxW = PAGE_W - M - boxX;
  const boxH = 168;
  doc.roundedRect(boxX, boxY, boxW, boxH, 2).lineWidth(0.8).strokeColor('#D9D4CB').stroke();
  doc.font('semibold').fontSize(8).fillColor(INK);
  doc.text('КАК С НАМИ СВЯЗАТЬСЯ', boxX + 12, boxY + 12, { width: boxW - 24 });
  CONTACTS.forEach((line, index) => {
    const y = boxY + 40 + index * 30;
    doc.circle(boxX + 18, y + 4, 3).lineWidth(0.7).strokeColor(INK).stroke();
    doc.font('medium').fontSize(8.5).fillColor(INK);
    doc.text(line, boxX + 28, y - 2, { width: boxW - 40 });
  });

  const logoH = logoW * (114 / 261);
  let cursor = 138 + logoH + 18;
  PAYMENTS.forEach(([label, value]) => {
    doc.font('semibold').fontSize(8).fillColor(MUTED);
    doc.text(label.toUpperCase(), M, cursor, { width: 300, lineBreak: false });
    doc.font('semibold').fontSize(12).fillColor(INK);
    doc.text(value, M, cursor + 14, { width: 300, lineBreak: false });
    cursor += 40;
  });

  doc.rect(0, BAND_TOP, PAGE_W, PAGE_H - BAND_TOP).fill(YELLOW);
  drawColumnHeaders(doc, BAND_TOP + 22);
}

export async function renderDesignedInvoicePdf(data: DesignedInvoiceSource): Promise<Buffer> {
  const order = data.order;
  const client = order.client;
  const lines = (order.items || []).map(lineFromItem);
  const totalFromLines = lines.reduce((sum, line) => sum + line.sum, 0);
  const total = lines.length > 0 ? totalFromLines : asNumber(order.totalAmount);
  const totalQty = lines.reduce((sum, line) => sum + line.qty, 0);
  const company =
    (order.brand || '').trim() ||
    (client.company || '').trim() ||
    (order.organization || '').trim() ||
    (client.organization || '').trim();

  const view = {
    clientName: (client.name || '').trim(),
    company,
    phone: client.phone ? formatPhoneNumber(client.phone) : '',
    number: String(order.orderNumber || ''),
    date: formatInvoiceDate(new Date()),
  };

  const fonts = resolveFonts();

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: `Счёт ${view.number}` } });
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    registerFonts(doc, fonts);
    const pages = packLines(doc, lines);

    pages.forEach((pageLines, pageIndex) => {
      if (pageIndex > 0) doc.addPage({ size: 'A4', margin: 0 });
      if (pageIndex === 0) {
        drawFirstPageChrome(doc, view);
      } else {
        doc.rect(0, 0, PAGE_W, PAGE_H).fill(YELLOW);
        drawColumnHeaders(doc, 28);
      }

      let y = pageIndex === 0 ? FIRST_ROW_Y : NEXT_ROW_Y;
      pageLines.forEach((line) => {
        y += drawRow(doc, line, y);
      });

      if (pageIndex === pages.length - 1) {
        drawTotal(doc, total, totalQty);
      }
    });

    doc.end();
  });
}
