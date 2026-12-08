export function orderBrand(order: {
  brand?: string | null
  client?: { company?: string | null } | null
}): string {
  return order.brand?.trim() || order.client?.company?.trim() || ''
}
