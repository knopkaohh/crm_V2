export const ORDER_SOURCES = [
  { value: 'Avito', label: 'Avito' },
  { value: 'Сайт', label: 'Сайт' },
  { value: 'Проектные продажи', label: 'Проектные продажи' },
  { value: 'Теплые обзвоны', label: 'Теплые обзвоны' },
  { value: 'Постоянный клиент', label: 'Постоянный клиент' },
  { value: 'Сарафанное радио', label: 'Сарафанное радио' },
  { value: 'Выставка', label: 'Выставка' },
] as const

/** В отчёте должна быть одна подпись, откуда пришёл повторный заказ. */
export function canonicalOrderSource(value: string | null | undefined): string {
  const text = (value || '').trim()
  if (text.toLocaleLowerCase('ru-RU') === 'постоянные клиенты') return 'Постоянный клиент'
  return text
}
