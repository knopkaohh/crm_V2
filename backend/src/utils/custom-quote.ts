export const CUSTOM_QUOTE_STATUSES = ['NEW', 'IN_CALCULATION', 'DONE', 'REJECTED'] as const;

export type CustomQuoteStatusValue = (typeof CUSTOM_QUOTE_STATUSES)[number];

/** Статусы, в которые карточку можно перенести перетаскиванием без окна стоимости. */
export const DRAG_STATUSES = ['NEW', 'IN_CALCULATION', 'REJECTED'] as const;

export type DraftQuoteItem = {
  name: string;
  quantity: number;
  specification: string;
};

export type PricedQuoteItem = {
  id: string;
  price: number;
};

const MAX_ITEMS = 30;
const MAX_NAME = 200;
const MAX_SPEC = 5000;
const MAX_NOTE = 4000;
const MAX_QUANTITY = 1_000_000;
const MAX_PRICE = 100_000_000;

export function isCustomQuoteStatus(value: unknown): value is CustomQuoteStatusValue {
  return typeof value === 'string' && (CUSTOM_QUOTE_STATUSES as readonly string[]).includes(value);
}

export function isDragStatus(value: unknown): value is (typeof DRAG_STATUSES)[number] {
  return typeof value === 'string' && (DRAG_STATUSES as readonly string[]).includes(value);
}

export function parseQuoteItems(
  input: unknown,
): { ok: true; items: DraftQuoteItem[] } | { ok: false; error: string } {
  if (!Array.isArray(input) || input.length === 0) {
    return { ok: false, error: 'Добавьте хотя бы одну позицию' };
  }
  if (input.length > MAX_ITEMS) {
    return { ok: false, error: `Не больше ${MAX_ITEMS} позиций` };
  }

  const items: DraftQuoteItem[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') {
      return { ok: false, error: 'Некорректная позиция' };
    }
    const source = raw as { name?: unknown; quantity?: unknown; specification?: unknown };
    const name = typeof source.name === 'string' ? source.name.trim() : '';
    if (!name) {
      return { ok: false, error: 'Укажите название позиции' };
    }
    if (name.length > MAX_NAME) {
      return { ok: false, error: 'Название позиции слишком длинное' };
    }

    const quantity = parseQuantity(source.quantity);
    if (quantity == null) {
      return { ok: false, error: 'Укажите количество больше нуля' };
    }

    const specification = typeof source.specification === 'string' ? source.specification.trim() : '';
    if (specification.length > MAX_SPEC) {
      return { ok: false, error: 'ТЗ слишком длинное' };
    }

    items.push({ name, quantity, specification });
  }

  return { ok: true, items };
}

export function parseQuotePrices(
  input: unknown,
  itemIds: string[],
): { ok: true; items: PricedQuoteItem[] } | { ok: false; error: string } {
  if (!Array.isArray(input)) {
    return { ok: false, error: 'Укажите стоимость по каждой позиции' };
  }

  const byId = new Map<string, number>();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') {
      return { ok: false, error: 'Некорректная стоимость' };
    }
    const source = raw as { id?: unknown; price?: unknown };
    const id = typeof source.id === 'string' ? source.id : '';
    if (!id || !itemIds.includes(id)) {
      return { ok: false, error: 'Позиция просчета не найдена' };
    }
    const price = parsePrice(source.price);
    if (price == null) {
      return { ok: false, error: 'Укажите стоимость по каждой позиции' };
    }
    byId.set(id, price);
  }

  if (byId.size !== itemIds.length) {
    return { ok: false, error: 'Укажите стоимость по каждой позиции' };
  }

  return {
    ok: true,
    items: itemIds.map((id) => ({ id, price: byId.get(id) as number })),
  };
}

export function parseResultNote(
  value: unknown,
): { ok: true; note: string | null } | { ok: false; error: string } {
  if (value == null) return { ok: true, note: null };
  if (typeof value !== 'string') {
    return { ok: false, error: 'Некорректный комментарий' };
  }
  const note = value.trim();
  if (note.length > MAX_NOTE) {
    return { ok: false, error: 'Комментарий слишком длинный' };
  }
  return { ok: true, note: note || null };
}

export function quoteTotal(prices: Array<number | null>): number | null {
  if (prices.some((price) => price == null)) return null;
  const total = prices.reduce<number>((sum, price) => sum + (price ?? 0), 0);
  return roundMoney(total);
}

function parseQuantity(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN;
  if (!Number.isInteger(number) || number < 1 || number > MAX_QUANTITY) return null;
  return number;
}

export function parsePrice(value: unknown): number | null {
  if (typeof value === 'string') {
    const normalized = value.replace(/\s/g, '').replace(',', '.');
    if (!normalized) return null;
    return parsePrice(Number(normalized));
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_PRICE) {
    return null;
  }
  return roundMoney(value);
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}
