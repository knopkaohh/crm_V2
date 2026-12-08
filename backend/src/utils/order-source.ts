/** В отчёте должна быть одна подпись, откуда пришёл повторный заказ. */
export function canonicalOrderSource(value: unknown): string | null {
  if (value === undefined || value === null) return null
  const text = String(value).trim()
  if (!text) return null
  if (text.toLocaleLowerCase('ru-RU') === 'постоянные клиенты') return 'Постоянный клиент'
  return text
}
