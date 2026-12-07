/** Размер позиции: русские буквы, цифры и пробелы. */
export function sanitizeOrderSize(value: string): string {
  return value.replace(/[^0-9а-яА-ЯёЁ\s]/g, '')
}
