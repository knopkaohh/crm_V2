type TextFilter = { contains: string; mode?: 'insensitive' }

export function searchTokenVariants(token: string): string[] {
  const trimmed = token.trim()
  if (!trimmed) return []
  const lower = trimmed.toLocaleLowerCase('ru-RU')
  const upper = trimmed.toLocaleUpperCase('ru-RU')
  const titled = lower.length > 0 ? lower.charAt(0).toLocaleUpperCase('ru-RU') + lower.slice(1) : lower
  return Array.from(new Set([trimmed, lower, upper, titled]))
}

export function containsFilters(variants: string[]): TextFilter[] {
  return variants.flatMap((value) => [{ contains: value, mode: 'insensitive' as const }, { contains: value }])
}

/**
 * Поиск клиента по всем словам запроса.
 * ILIKE в PostgreSQL с локалью C не складывает регистр кириллицы,
 * поэтому каждое слово ищется и как есть, и в нижнем/верхнем/заглавном виде.
 * Совпадение идёт по имени, бренду клиента, организации, телефону и бренду прошлых заказов.
 */
export function clientSearchCondition(search: string) {
  const tokens = search
    .trim()
    .split(/\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)

  if (tokens.length === 0) return null

  const directFields = ['name', 'company', 'phone', 'email', 'organization'] as const
  const orderFields = ['brand', 'organization', 'orderNumber'] as const

  return {
    AND: tokens.map((token) => {
      const filters = containsFilters(searchTokenVariants(token))
      return {
        OR: [
          ...directFields.flatMap((field) => filters.map((filter) => ({ [field]: filter }))),
          ...orderFields.flatMap((field) =>
            filters.map((filter) => ({ orders: { some: { [field]: filter } } })),
          ),
        ],
      }
    }),
  }
}
