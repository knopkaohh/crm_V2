'use client'

import { useState, useEffect, useMemo, useCallback, Fragment } from 'react'
import Layout from '@/components/Layout'
import api from '@/lib/api'
import { auth, type User } from '@/lib/auth'
import Link from 'next/link'
import {
  FileSpreadsheet,
  ExternalLink,
  Calendar,
  ChevronDown,
  ChevronRight,
  Package,
  CalendarClock,
  Search,
  UserRound,
  Trash2,
} from 'lucide-react'
import { useDebounce } from '@/hooks/useDebounce'
import { orderBrand } from '@/lib/order-brand'
import { ORDER_MATERIAL_OPTIONS } from '@/lib/order-materials'

const STATUS_OPTIONS = [
  { value: 'NEW_ORDER', label: 'Новый заказ' },
  { value: 'DESIGN_APPROVAL', label: 'Утверждение дизайна' },
  { value: 'AWAITING_MATERIALS', label: 'Готовы к запуску' },
  { value: 'IN_PRODUCTION', label: 'В производстве' },
  { value: 'ORDER_READY', label: 'Заказ готов' },
  { value: 'ORDER_DELIVERED', label: 'Заказ доставлен' },
] as const

const PAYMENT_LABELS: Record<string, string> = {
  TRANSFER: 'Перевод',
  INVOICE: 'Счёт',
  CASH: 'Наличные',
  PARTIAL: 'Дробная оплата',
}

type PaymentStatus = 'UNPAID' | 'PARTIAL' | 'PAID'

const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  UNPAID: 'Не оплачен',
  PARTIAL: 'Частичная оплата',
  PAID: 'Оплачен',
}

interface OrderItem {
  id: string
  name: string
  quantity: number
  price: number
  notes?: string | null
  material?: string | null
}

interface AccountingOrder {
  id: string
  orderNumber: string
  status: string
  kind?: 'ORDER' | 'SAMPLE' | null
  brand?: string | null
  organization?: string | null
  totalAmount: number
  source?: string | null
  paymentType?: string | null
  prepayment?: number | null
  postpayment?: number | null
  paymentStatus?: PaymentStatus | string | null
  createdAt: string
  client: {
    id: string
    name: string
    phone?: string
    company?: string | null
  }
  manager: {
    id: string
    firstName: string
    lastName: string
  } | null
  items: OrderItem[]
}

interface ManagerOption {
  id: string
  firstName: string
  lastName: string
}

function formatRub(n: number) {
  return new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n) + ' ₽'
}

function formatDateRu(iso: string) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return '—'
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d)
}

function isSameCalendarDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function formatMonthYearRu(date: Date) {
  return new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' }).format(date)
}

function resolvePaymentStatus(order: AccountingOrder): PaymentStatus {
  const raw = order.paymentStatus?.toUpperCase()
  if (raw === 'PAID' || raw === 'PARTIAL' || raw === 'UNPAID') return raw
  return 'UNPAID'
}

function paymentRowIndicatorClass(status: PaymentStatus) {
  switch (status) {
    case 'PAID':
      return 'border-r-4 border-r-green-600'
    case 'PARTIAL':
      return 'border-r-4 border-r-yellow-400'
    default:
      return 'border-r-4 border-r-red-500'
  }
}

function paidAmountForOrder(order: AccountingOrder): number {
  const status = resolvePaymentStatus(order)
  const total = Number(order.totalAmount ?? 0)
  if (status === 'PAID') return total
  if (status === 'PARTIAL') return Number(order.prepayment ?? 0)
  return 0
}

function unpaidAmountForOrder(order: AccountingOrder): number {
  const total = Number(order.totalAmount ?? 0)
  return Math.max(0, total - paidAmountForOrder(order))
}

function isUnpaidOrder(order: AccountingOrder): boolean {
  return resolvePaymentStatus(order) !== 'PAID'
}

const ACCOUNTING_EXPORT_HEADERS = [
  'Номер заказа',
  'Дата заказа',
  'Источник',
  'Кто продал',
  'Способ оплаты',
  'Клиент',
  'Бренд',
  'Количество',
  'Материал',
  'Размеры',
  'Сумма заказа',
]

const MATERIALS_FOR_EXPORT = ORDER_MATERIAL_OPTIONS
  .filter((material) => material !== 'Другое')
  .slice()
  .sort((a, b) => b.length - a.length)

function cleanExportText(value: string | number | null | undefined): string {
  return String(value ?? '').trim()
}

function formatDateForExport(iso: string): string {
  const formatted = formatDateRu(iso)
  return formatted === '—' ? '' : formatted
}

function extractSizeFromItemNotes(notes: string | null | undefined): string {
  if (!notes?.trim()) return ''

  for (const line of notes.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.startsWith('Размер:')) {
      return trimmed.slice('Размер:'.length).trim()
    }
  }

  return ''
}

function normalizeForMaterialMatch(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

function splitMaterialAndSize(item: OrderItem): { material: string; size: string } {
  const itemName = cleanExportText(item.name)
  const storedMaterial = cleanExportText(item.material)
  const sizeFromNotes = extractSizeFromItemNotes(item.notes)

  if (storedMaterial) {
    let size = sizeFromNotes
    const normalizedName = normalizeForMaterialMatch(itemName)
    const normalizedMaterial = normalizeForMaterialMatch(storedMaterial)

    if (!size && normalizedName.startsWith(normalizedMaterial)) {
      size = itemName.slice(storedMaterial.length).trim()
    }

    return { material: storedMaterial, size }
  }

  const matchedMaterial = MATERIALS_FOR_EXPORT.find((material) =>
    normalizeForMaterialMatch(itemName).startsWith(normalizeForMaterialMatch(material)),
  )

  if (matchedMaterial) {
    return {
      material: matchedMaterial,
      size: sizeFromNotes || itemName.slice(matchedMaterial.length).trim(),
    }
  }

  return { material: itemName, size: sizeFromNotes }
}

function managerNameForExport(manager: AccountingOrder['manager']): string {
  if (!manager) return ''
  return manager.firstName?.trim() || `${manager.firstName} ${manager.lastName}`.trim()
}

function buildAccountingExportFileName(dateFrom: string, dateTo: string, samples: boolean): string {
  const prefix = samples ? 'uchet-obraztsov' : 'uchet-zakazov'
  if (dateFrom || dateTo) {
    return `${prefix}-${dateFrom || 'start'}-${dateTo || 'end'}.xlsx`
  }

  const now = new Date()
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  return `${prefix}-${yyyy}-${mm}-${dd}.xlsx`
}

export default function OrderAccountingPage() {
  const [orders, setOrders] = useState<AccountingOrder[]>([])
  const [loading, setLoading] = useState(true)
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [ledger, setLedger] = useState<'orders' | 'samples'>('orders')
  const [searchQuery, setSearchQuery] = useState('')
  const debouncedSearch = useDebounce(searchQuery, 300)
  const [managerFilter, setManagerFilter] = useState('all')
  const [unpaidOnlyFilter, setUnpaidOnlyFilter] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [statusSavingId, setStatusSavingId] = useState<string | null>(null)
  const [moveSavingId, setMoveSavingId] = useState<string | null>(null)
  const [deletingOrderId, setDeletingOrderId] = useState<string | null>(null)
  const [paymentSavingId, setPaymentSavingId] = useState<string | null>(null)
  const [partialInputOrderId, setPartialInputOrderId] = useState<string | null>(null)
  const [partialDraft, setPartialDraft] = useState('')
  const [currentUser, setCurrentUser] = useState<User | null>(() => auth.getCachedUser())

  useEffect(() => {
    void auth
      .getCurrentUser()
      .then((user) => {
        setCurrentUser(user)
        localStorage.setItem('user', JSON.stringify(user))
      })
      .catch(() => {
        /* оставляем кэш из localStorage */
      })
  }, [])

  const loadOrders = useCallback(async () => {
    try {
      setLoading(true)
      const PAGE_SIZE = 200
      let page = 1
      let allOrders: AccountingOrder[] = []
      let totalPages = 1

      do {
        const res = await api.get('/orders', {
          params: { page, limit: PAGE_SIZE, forAccounting: '1', kind: 'ALL' },
          headers: { 'X-Skip-Cache': 'true' },
        })
        const batch = res.data?.data ?? res.data ?? []
        if (Array.isArray(batch)) {
          allOrders = allOrders.concat(batch)
        }
        totalPages = Number(res.data?.pagination?.totalPages ?? 1)
        page += 1
      } while (page <= totalPages)

      setOrders(allOrders)
    } catch (e) {
      console.error('Failed to load orders for accounting:', e)
      setOrders([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadOrders()
  }, [loadOrders])

  const managerOptions = useMemo(() => {
    const map = new Map<string, ManagerOption>()
    for (const order of orders) {
      if (!order.manager?.id) continue
      map.set(order.manager.id, {
        id: order.manager.id,
        firstName: order.manager.firstName,
        lastName: order.manager.lastName,
      })
    }
    return Array.from(map.values()).sort((a, b) =>
      `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'ru'),
    )
  }, [orders])

  useEffect(() => {
    if (managerFilter !== 'all' && !managerOptions.some((m) => m.id === managerFilter)) {
      setManagerFilter('all')
    }
  }, [managerFilter, managerOptions])

  const filteredOrders = useMemo(() => {
    let list = orders.filter(
      (order) => (order.kind || 'ORDER') === (ledger === 'samples' ? 'SAMPLE' : 'ORDER'),
    )

    if (dateFrom || dateTo) {
      list = list.filter((o) => {
        const d = new Date(o.createdAt)
        if (dateFrom && d < new Date(dateFrom)) return false
        if (dateTo) {
          const toEnd = new Date(dateTo)
          toEnd.setHours(23, 59, 59, 999)
          if (d > toEnd) return false
        }
        return true
      })
    }

    if (managerFilter !== 'all') {
      list = list.filter((o) => o.manager?.id === managerFilter)
    }

    if (unpaidOnlyFilter) {
      list = list.filter(isUnpaidOrder)
    }

    const q = debouncedSearch.trim()
    if (q) {
      const qLower = q.toLowerCase()
      list = list.filter((o) => {
        const managerName = o.manager
          ? `${o.manager.firstName} ${o.manager.lastName}`.trim().toLowerCase()
          : ''
        return (
          (o.orderNumber || '').toLowerCase().includes(qLower) ||
          (o.client?.name || '').toLowerCase().includes(qLower) ||
          (o.client?.phone || '').includes(q) ||
          orderBrand(o).toLowerCase().includes(qLower) ||
          (o.organization || '').toLowerCase().includes(qLower) ||
          (o.client?.company || '').toLowerCase().includes(qLower) ||
          managerName.includes(qLower)
        )
      })
    }

    return list
  }, [orders, dateFrom, dateTo, managerFilter, unpaidOnlyFilter, debouncedSearch, ledger])

  const hasActiveFilters = Boolean(
    dateFrom || dateTo || managerFilter !== 'all' || debouncedSearch.trim() || unpaidOnlyFilter,
  )

  const totals = useMemo(() => {
    let quantity = 0
    let orderSum = 0
    let paid = 0
    let unpaidSum = 0
    filteredOrders.forEach((o) => {
      const q = o.items?.reduce((s, i) => s + i.quantity, 0) ?? 0
      quantity += q
      orderSum += Number(o.totalAmount ?? 0)
      paid += paidAmountForOrder(o)
      unpaidSum += unpaidAmountForOrder(o)
    })
    return { quantity, orderSum, paid, unpaidSum }
  }, [filteredOrders])

  const patchOrderInList = (orderId: string, patch: Partial<AccountingOrder>) => {
    setOrders((list) => list.map((o) => (o.id === orderId ? { ...o, ...patch } : o)))
  }

  const handleMarkPaid = async (order: AccountingOrder) => {
    setPaymentSavingId(order.id)
    setPartialInputOrderId(null)
    try {
      const res = await api.put(`/orders/${order.id}`, { paymentStatus: 'PAID' })
      const updated = res.data
      patchOrderInList(order.id, {
        paymentStatus: 'PAID',
        prepayment: Number(updated?.prepayment ?? order.totalAmount),
      })
    } catch (e: unknown) {
      console.error('Failed to mark order paid:', e)
      const ax = e as { response?: { data?: { error?: string } } }
      alert(ax.response?.data?.error || 'Не удалось сохранить статус оплаты')
    } finally {
      setPaymentSavingId(null)
    }
  }

  const openPartialPaymentInput = (order: AccountingOrder) => {
    setPartialInputOrderId(order.id)
    const current = Number(order.prepayment ?? 0)
    setPartialDraft(current > 0 ? String(current) : '')
  }

  const handleSavePartialPayment = async (order: AccountingOrder) => {
    const total = Number(order.totalAmount ?? 0)
    const amount = parseFloat(partialDraft.replace(',', '.'))
    if (Number.isNaN(amount) || amount <= 0) {
      alert('Укажите сумму частичной оплаты больше нуля')
      return
    }
    if (amount >= total) {
      alert('Сумма частичной оплаты должна быть меньше суммы заказа. Для полной оплаты нажмите «Заказ оплачен».')
      return
    }

    setPaymentSavingId(order.id)
    try {
      const res = await api.put(`/orders/${order.id}`, {
        paymentStatus: 'PARTIAL',
        prepayment: amount,
      })
      const updated = res.data
      patchOrderInList(order.id, {
        paymentStatus: 'PARTIAL',
        prepayment: Number(updated?.prepayment ?? amount),
      })
      setPartialInputOrderId(null)
      setPartialDraft('')
    } catch (e: unknown) {
      console.error('Failed to save partial payment:', e)
      const ax = e as { response?: { data?: { error?: string } } }
      alert(ax.response?.data?.error || 'Не удалось сохранить частичную оплату')
    } finally {
      setPaymentSavingId(null)
    }
  }

  const handleMoveToCurrentMonth = async (order: AccountingOrder) => {
    const previousDate = new Date(order.createdAt)
    const today = new Date()
    if (isSameCalendarDay(previousDate, today)) {
      alert('Дата заказа уже совпадает с сегодняшней.')
      return
    }

    const orderLabel = order.orderNumber || order.id.slice(0, 8)
    const confirmed = window.confirm(
      `Перенести заказ ${orderLabel} в текущий месяц?\n\n` +
        `Дата оформления: ${formatDateRu(order.createdAt)} → ${formatDateRu(today.toISOString())}\n\n` +
        `Заказ будет учтён в статистике за ${formatMonthYearRu(today)}. ` +
        `Из прошлых периодов выручка по этому заказу будет исключена.\n\n` +
        `В истории заказа сохранится запись об изменении.`,
    )
    if (!confirmed) return

    setMoveSavingId(order.id)
    try {
      const res = await api.post(`/orders/${order.id}/move-to-current-month`)
      const updated = res.data?.order
      const newCreatedAt =
        typeof updated?.createdAt === 'string' ? updated.createdAt : today.toISOString()
      setOrders((list) =>
        list.map((o) =>
          o.id === order.id
            ? {
                ...o,
                createdAt: newCreatedAt,
                ...(updated?.status ? { status: updated.status } : {}),
              }
            : o,
        ),
      )
      alert(
        `Заказ ${orderLabel} перенесён: ${formatDateRu(order.createdAt)} → ${formatDateRu(newCreatedAt)}.`,
      )
    } catch (e: unknown) {
      console.error('Failed to move order to current month:', e)
      const ax = e as { response?: { data?: { error?: string } } }
      alert(ax.response?.data?.error || 'Не удалось перенести дату заказа. Попробуйте ещё раз.')
    } finally {
      setMoveSavingId(null)
    }
  }

  const handleDeleteOrder = async (order: AccountingOrder) => {
    const orderLabel = order.orderNumber || order.id.slice(0, 8)
    if (
      !window.confirm(
        `Удалить заказ ${orderLabel}?\n\nЭто действие нельзя отменить. Заказ будет удалён из CRM и учёта.`,
      )
    ) {
      return
    }

    setDeletingOrderId(order.id)
    try {
      await api.delete(`/orders/${order.id}`)
      setOrders((list) => list.filter((o) => o.id !== order.id))
      if (expandedId === order.id) setExpandedId(null)
    } catch (e: unknown) {
      console.error('Failed to delete order:', e)
      const ax = e as { response?: { data?: { error?: string } }; message?: string }
      alert(ax.response?.data?.error || ax.message || 'Не удалось удалить заказ')
    } finally {
      setDeletingOrderId(null)
    }
  }

  const handleStatusChange = async (order: AccountingOrder, nextStatus: string) => {
    if (nextStatus === order.status) return
    const prev = order.status
    setStatusSavingId(order.id)
    setOrders((list) =>
      list.map((o) => (o.id === order.id ? { ...o, status: nextStatus } : o))
    )
    try {
      await api.put(`/orders/${order.id}`, { status: nextStatus })
    } catch (e) {
      console.error('Failed to update order status:', e)
      setOrders((list) =>
        list.map((o) => (o.id === order.id ? { ...o, status: prev } : o))
      )
      alert('Не удалось сохранить статус. Попробуйте ещё раз.')
    } finally {
      setStatusSavingId(null)
    }
  }

  const handleExportExcel = async () => {
    if (filteredOrders.length === 0) {
      alert('Нет заказов для выгрузки по выбранным фильтрам.')
      return
    }

    const rows = filteredOrders.flatMap((order) => {
      const items = order.items?.length ? order.items : [null]
      const paymentLabel = order.paymentType
        ? PAYMENT_LABELS[order.paymentType] ?? order.paymentType
        : ''

      return items.map((item) => {
        const itemDetails = item ? splitMaterialAndSize(item) : { material: '', size: '' }

        return [
          cleanExportText(order.orderNumber),
          formatDateForExport(order.createdAt),
          cleanExportText(order.source),
          managerNameForExport(order.manager),
          paymentLabel,
          cleanExportText(order.client?.name),
          cleanExportText(orderBrand(order)),
          item ? Number(item.quantity ?? 0) : '',
          itemDetails.material,
          itemDetails.size,
          item ? Number(item.price ?? 0) : Number(order.totalAmount ?? 0),
        ]
      })
    })

    const XLSX = await import('xlsx')
    const worksheet = XLSX.utils.aoa_to_sheet([ACCOUNTING_EXPORT_HEADERS, ...rows])
    worksheet['!cols'] = [
      { wch: 14 },
      { wch: 12 },
      { wch: 18 },
      { wch: 14 },
      { wch: 16 },
      { wch: 24 },
      { wch: 20 },
      { wch: 12 },
      { wch: 22 },
      { wch: 16 },
      { wch: 14 },
    ]
    worksheet['!autofilter'] = {
      ref: XLSX.utils.encode_range({
        s: { r: 0, c: 0 },
        e: { r: rows.length, c: ACCOUNTING_EXPORT_HEADERS.length - 1 },
      }),
    }

    rows.forEach((_, index) => {
      const quantityCell = worksheet[XLSX.utils.encode_cell({ r: index + 1, c: 7 })]
      if (quantityCell) quantityCell.z = '0'

      const amountCell = worksheet[XLSX.utils.encode_cell({ r: index + 1, c: 10 })]
      if (amountCell) amountCell.z = '#,##0.00'
    })

    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, worksheet, ledger === 'samples' ? 'Учёт образцов' : 'Учёт заказов')
    XLSX.writeFile(workbook, buildAccountingExportFileName(dateFrom, dateTo, ledger === 'samples'))
  }

  const inputDateClass =
    'py-2 px-3 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-primary-500 focus:border-transparent'
  const inputSearchClass =
    'w-full pl-10 pr-4 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:ring-2 focus:ring-primary-500 focus:border-transparent'
  const selectFilterClass =
    'w-full sm:w-auto min-w-[12rem] py-2 px-3 text-sm border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-primary-500 focus:border-transparent'
  const selectStatusClass =
    'w-full min-w-0 max-w-[7rem] py-1.5 px-1.5 text-xs border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-primary-500 focus:border-transparent disabled:opacity-60 truncate'
  const thClass =
    'text-left py-3 px-4 font-semibold text-gray-700 dark:text-gray-200 text-xs uppercase tracking-wide border-b border-gray-200 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-800/80'
  const tdClass = 'py-3 px-4 align-middle text-sm text-gray-900 dark:text-gray-100'

  if (loading) {
    return (
      <Layout>
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600" />
        </div>
      </Layout>
    )
  }

  return (
    <Layout>
      <div className="flex min-h-0 flex-col space-y-6 md:max-h-[calc(100dvh-8rem)]">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 flex-shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-8 w-8 text-primary-600" />
              <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">
                {ledger === 'samples' ? 'Учёт образцов' : 'Учёт заказов'}
              </h1>
            </div>
            <div className="mt-3 ml-10 inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1 dark:border-[#333333] dark:bg-[#292929]">
              <button
                type="button"
                onClick={() => setLedger('orders')}
                className={`rounded-lg px-4 py-1.5 text-sm font-medium transition-colors ${
                  ledger === 'orders'
                    ? 'bg-white text-gray-900 shadow-sm dark:!bg-[#EDC147] dark:!text-[#171717]'
                    : 'text-gray-600 dark:text-[#d4d4d4]'
                }`}
              >
                Заказы
              </button>
              <button
                type="button"
                onClick={() => setLedger('samples')}
                className={`rounded-lg px-4 py-1.5 text-sm font-medium transition-colors ${
                  ledger === 'samples'
                    ? 'bg-white text-gray-900 shadow-sm dark:!bg-[#EDC147] dark:!text-[#171717]'
                    : 'text-gray-600 dark:text-[#d4d4d4]'
                }`}
              >
                Образцы
              </button>
            </div>
            <p className="text-gray-600 dark:text-gray-300 mt-1 ml-10">
              {ledger === 'samples' ? 'Сводная таблица по образцам' : 'Сводная таблица по заказам CRM'}
              {!loading && filteredOrders.length > 0 && (
                <span className="text-gray-500 dark:text-gray-400">
                  {' '}
                  · в базе {filteredOrders.length.toLocaleString('ru-RU')}{' '}
                  {ledger === 'samples' ? 'образцов' : 'заказов'}
                </span>
              )}
            </p>
            <div className="flex flex-wrap items-center gap-3 mt-2 ml-10 text-xs text-gray-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-4 w-1 rounded-full bg-red-500" aria-hidden />
                Не оплачен
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-4 w-1 rounded-full bg-yellow-400" aria-hidden />
                Частичная оплата
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-4 w-1 rounded-full bg-green-600" aria-hidden />
                Оплачен
              </span>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2 rounded-2xl border border-gray-200 bg-white px-3 py-2 shadow-sm dark:!border-transparent dark:!bg-[#202124] dark:shadow-none">
              <Calendar className="h-4 w-4 text-gray-500 shrink-0" />
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className={inputDateClass}
              />
              <span className="text-gray-400">—</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className={inputDateClass}
              />
            </div>
            <button
              type="button"
              onClick={() => void handleExportExcel()}
              disabled={filteredOrders.length === 0}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 border border-green-200 rounded-xl text-sm font-medium text-green-700 bg-green-50 hover:bg-green-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm"
            >
              <FileSpreadsheet className="h-4 w-4" /> Выгрузить Excel
            </button>
            <Link
              href="/orders"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm transition-colors hover:bg-gray-50 dark:!border-transparent dark:!bg-[#202124] dark:!text-[#f3f4f6] dark:shadow-none dark:hover:!bg-[#292929]"
            >
              <ExternalLink className="h-4 w-4" /> К заказам
            </Link>
          </div>
        </div>

        <div className="flex flex-shrink-0 flex-col gap-3 rounded-2xl border border-gray-200 bg-white p-3 shadow-sm dark:!border-transparent dark:!bg-[#202124] dark:shadow-none md:flex-row">
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по номеру, клиенту, бренду, телефону, менеджеру…"
              className={inputSearchClass}
              aria-label="Поиск заказов"
            />
          </div>
          <button
            type="button"
            onClick={() => setUnpaidOnlyFilter((v) => !v)}
            className={`shrink-0 px-4 py-2 rounded-xl text-sm font-medium border transition-colors ${
              unpaidOnlyFilter
                ? 'bg-red-50 text-red-700 border-red-300 hover:bg-red-100'
                : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700'
            }`}
            aria-pressed={unpaidOnlyFilter}
          >
            Неоплаченные заказы
          </button>
          <label className="flex items-center gap-2 shrink-0">
            <UserRound className="h-4 w-4 text-gray-500 dark:text-gray-400 hidden sm:block" />
            <select
              value={managerFilter}
              onChange={(e) => setManagerFilter(e.target.value)}
              className={selectFilterClass}
              aria-label="Фильтр по менеджеру"
            >
              <option value="all">Все пользователи</option>
              {managerOptions.map((manager) => (
                <option key={manager.id} value={manager.id}>
                  {manager.firstName} {manager.lastName}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 flex-shrink-0">
          {[
            { label: 'Итого ед.', value: totals.quantity.toLocaleString('ru-RU') },
            { label: 'Сумма заказов', value: formatRub(totals.orderSum) },
            ...(unpaidOnlyFilter
              ? [{ label: 'Сумма неоплаченных', value: formatRub(totals.unpaidSum) }]
              : [{ label: 'Внесено', value: formatRub(totals.paid) }]),
            { label: 'Заказов', value: String(filteredOrders.length) },
          ].map((card) => (
            <div
              key={card.label}
              className={`rounded-2xl border px-4 py-3 shadow-sm ${
                card.label === 'Сумма неоплаченных'
                  ? 'border-red-200 bg-red-50/80 dark:border-red-800 dark:bg-red-900/20'
                  : 'border-gray-200 bg-white dark:!border-transparent dark:!bg-[#202124]'
              }`}
            >
              <span
                className={`text-[10px] font-medium uppercase tracking-wide ${
                  card.label === 'Сумма неоплаченных'
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-gray-500 dark:text-gray-400'
                }`}
              >
                {card.label}
              </span>
              <div
                className={`text-lg font-semibold mt-0.5 ${
                  card.label === 'Сумма неоплаченных'
                    ? 'text-red-700 dark:text-red-300'
                    : 'text-gray-900 dark:text-gray-100'
                }`}
              >
                {card.value}
              </div>
            </div>
          ))}
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-gray-200 bg-white shadow-xl shadow-primary-900/5 max-md:overflow-visible dark:!border-transparent dark:!bg-[#202124] dark:shadow-none">
          <div className="min-h-0 flex-1 overflow-auto max-md:overflow-visible">
            <table className="phone-table w-full min-w-[48rem] table-fixed border-collapse text-sm md:min-w-[48rem]">
              <thead className="sticky top-0 z-10">
                <tr>
                  <th className={`${thClass} w-10`} aria-label="Развернуть" />
                  <th className={`${thClass} w-[7rem] max-w-[7rem]`}>Статус</th>
                  <th className={thClass}>№ заказа</th>
                  <th className={thClass}>Дата заказа</th>
                  <th className={thClass}>Кто продал</th>
                  <th className={thClass}>Бренд</th>
                  <th className={`${thClass} text-right`}>Сумма заказа</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.map((order) => {
                  const open = expandedId === order.id
                  const paymentStatus = resolvePaymentStatus(order)
                  const rowIndicator = paymentRowIndicatorClass(paymentStatus)
                  const managerName = order.manager
                    ? `${order.manager.firstName} ${order.manager.lastName}`.trim()
                    : '—'
                  const brand = orderBrand(order) || '—'
                  const orderTotal = Number(order.totalAmount ?? 0)
                  const paidAmount = paidAmountForOrder(order)
                  const remaining = Math.max(0, orderTotal - paidAmount)
                  const paymentLabel = order.paymentType
                    ? PAYMENT_LABELS[order.paymentType] ?? order.paymentType
                    : '—'
                  const knownStatus = STATUS_OPTIONS.some((o) => o.value === order.status)
                  const isPartialFormOpen = partialInputOrderId === order.id
                  const isPaymentSaving = paymentSavingId === order.id

                  return (
                    <Fragment key={order.id}>
                      <tr
                        className={`border-b border-gray-100 dark:border-gray-700/80 hover:bg-gray-50/80 dark:hover:bg-gray-700/40 transition-colors ${rowIndicator}`}
                      >
                        <td className="py-2 px-2 align-middle">
                          <button
                            type="button"
                            onClick={() => {
                              if (open) {
                                setExpandedId(null)
                                if (partialInputOrderId === order.id) {
                                  setPartialInputOrderId(null)
                                  setPartialDraft('')
                                }
                              } else {
                                setExpandedId(order.id)
                              }
                            }}
                            className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                            aria-expanded={open}
                            title={open ? 'Свернуть' : 'Подробности заказа'}
                          >
                            {open ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </button>
                        </td>
                        <td className={`${tdClass} w-[7rem] max-w-[7rem]`} data-label="Статус">
                          <select
                            value={order.status}
                            disabled={statusSavingId === order.id}
                            onChange={(e) => handleStatusChange(order, e.target.value)}
                            className={selectStatusClass}
                          >
                            {!knownStatus && <option value={order.status}>{order.status}</option>}
                            {STATUS_OPTIONS.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className={tdClass} data-label="№ заказа">
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{order.orderNumber || '—'}</span>
                            <Link
                              href={`/orders/${order.id}`}
                              className="text-primary-600 dark:text-primary-400 hover:underline text-xs font-medium whitespace-nowrap"
                            >
                              Открыть
                            </Link>
                          </div>
                        </td>
                        <td className={`${tdClass} whitespace-nowrap text-gray-600 dark:text-gray-300`} data-label="Дата">
                          {formatDateRu(order.createdAt)}
                        </td>
                        <td className={`${tdClass} text-gray-700 dark:text-gray-200`} data-label="Кто продал">{managerName}</td>
                        <td className={tdClass} data-label="Бренд">{brand}</td>
                        <td className={`${tdClass} text-right font-semibold tabular-nums`} data-label="Сумма">
                          {formatRub(orderTotal)}
                        </td>
                      </tr>
                      {open && (
                        <tr className={`bg-gray-50/90 dark:bg-gray-900/50 ${rowIndicator}`}>
                          <td colSpan={7} className="p-0 border-b border-gray-200 dark:border-gray-700">
                            <div className="p-4 sm:p-6 text-sm">
                              <div className="flex flex-col xl:flex-row gap-6">
                                <div className="flex-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2 mb-4">
                                <Package className="h-4 w-4 text-primary-600 shrink-0" />
                                <span className="font-semibold text-gray-900 dark:text-gray-100">
                                  Карточка заказа {order.orderNumber || order.id.slice(0, 8)}
                                </span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-3">
                                <dl className="space-y-2">
                                  <div className="flex gap-2">
                                    <dt className="text-gray-500 dark:text-gray-400 w-40 shrink-0">Клиент</dt>
                                    <dd className="text-gray-900 dark:text-gray-100">{order.client?.name ?? '—'}</dd>
                                  </div>
                                  <div className="flex gap-2">
                                    <dt className="text-gray-500 dark:text-gray-400 w-40 shrink-0">Бренд</dt>
                                    <dd className="text-gray-900 dark:text-gray-100">{brand}</dd>
                                  </div>
                                  <div className="flex gap-2">
                                    <dt className="text-gray-500 dark:text-gray-400 w-40 shrink-0">Телефон</dt>
                                    <dd className="text-gray-900 dark:text-gray-100">{order.client?.phone ?? '—'}</dd>
                                  </div>
                                  <div className="flex gap-2">
                                    <dt className="text-gray-500 dark:text-gray-400 w-40 shrink-0">Канал продаж</dt>
                                    <dd className="text-gray-900 dark:text-gray-100">
                                      {order.source?.trim() || '—'}
                                    </dd>
                                  </div>
                                  <div className="flex gap-2">
                                    <dt className="text-gray-500 dark:text-gray-400 w-40 shrink-0">Оплата</dt>
                                    <dd className="text-gray-900 dark:text-gray-100">{paymentLabel}</dd>
                                  </div>
                                </dl>
                                <dl className="space-y-2">
                                  <div className="flex gap-2">
                                    <dt className="text-gray-500 dark:text-gray-400 w-40 shrink-0">Предоплата</dt>
                                    <dd className="tabular-nums">{formatRub(paidAmount)}</dd>
                                  </div>
                                  {order.postpayment != null && (
                                    <div className="flex gap-2">
                                      <dt className="text-gray-500 dark:text-gray-400 w-40 shrink-0">Постоплата</dt>
                                      <dd className="tabular-nums">{formatRub(Number(order.postpayment))}</dd>
                                    </div>
                                  )}
                                  <div className="flex gap-2">
                                    <dt className="text-gray-500 dark:text-gray-400 w-40 shrink-0">Остаток к оплате</dt>
                                    <dd className="tabular-nums">{formatRub(remaining)}</dd>
                                  </div>
                                  <div className="flex gap-2">
                                    <dt className="text-gray-500 dark:text-gray-400 w-40 shrink-0">Позиций (шт.)</dt>
                                    <dd>
                                      {order.items?.reduce((s, i) => s + i.quantity, 0).toLocaleString('ru-RU') ?? '0'}
                                    </dd>
                                  </div>
                                </dl>
                              </div>
                              {order.items && order.items.length > 0 && (
                                <div className="mt-5">
                                  <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2">
                                    Состав заказа
                                  </h4>
                                  <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-600">
                                    <table className="w-full text-xs">
                                      <thead>
                                        <tr className="bg-gray-100 dark:bg-gray-800/80">
                                          <th className="text-left py-2 px-3 font-semibold">Наименование</th>
                                          <th className="text-right py-2 px-3 font-semibold w-16">Кол-во</th>
                                          <th className="text-right py-2 px-3 font-semibold w-28">Цена</th>
                                          <th className="text-left py-2 px-3 font-semibold">Материал</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {order.items.map((item) => (
                                          <tr
                                            key={item.id}
                                            className="border-t border-gray-100 dark:border-gray-700"
                                          >
                                            <td className="py-2 px-3">{item.name}</td>
                                            <td className="py-2 px-3 text-right tabular-nums">{item.quantity}</td>
                                            <td className="py-2 px-3 text-right tabular-nums">
                                              {formatRub(Number(item.price))}
                                            </td>
                                            <td className="py-2 px-3 text-gray-600 dark:text-gray-300">
                                              {item.material?.trim() || '—'}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              )}
                                </div>

                                <div className="xl:w-72 shrink-0 rounded-2xl border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 p-4 shadow-sm">
                                  <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2">
                                    Статус оплаты
                                  </h4>
                                  <p className="text-sm font-medium text-gray-900 dark:text-gray-100 mb-3">
                                    {PAYMENT_STATUS_LABELS[paymentStatus]}
                                  </p>
                                  <div className="flex flex-col gap-2">
                                    <button
                                      type="button"
                                      disabled={isPaymentSaving || paymentStatus === 'PAID'}
                                      onClick={() => void handleMarkPaid(order)}
                                      className="w-full px-3 py-2 rounded-lg text-sm font-medium text-white bg-green-600 hover:bg-green-700 disabled:opacity-50 transition-colors"
                                    >
                                      {isPaymentSaving && !isPartialFormOpen ? 'Сохранение…' : 'Заказ оплачен'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isPaymentSaving}
                                      onClick={() => openPartialPaymentInput(order)}
                                      className="w-full px-3 py-2 rounded-lg text-sm font-medium text-amber-900 bg-yellow-100 hover:bg-yellow-200 border border-yellow-300 disabled:opacity-50 transition-colors"
                                    >
                                      Частичная оплата
                                    </button>
                                  </div>
                                  {isPartialFormOpen && (
                                    <div className="mt-3 space-y-2">
                                      <label className="block text-xs text-gray-500 dark:text-gray-400">
                                        Сумма оплаты, ₽
                                      </label>
                                      <input
                                        type="number"
                                        min={0}
                                        step="0.01"
                                        value={partialDraft}
                                        onChange={(e) => setPartialDraft(e.target.value)}
                                        placeholder="5000"
                                        className="w-full py-2 px-3 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-900"
                                      />
                                      <button
                                        type="button"
                                        disabled={isPaymentSaving}
                                        onClick={() => void handleSavePartialPayment(order)}
                                        className="w-full px-3 py-2 rounded-lg text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 disabled:opacity-50 transition-colors"
                                      >
                                        {isPaymentSaving ? 'Сохранение…' : 'Сохранить сумму'}
                                      </button>
                                    </div>
                                  )}
                                  {paymentStatus === 'PARTIAL' && paidAmount > 0 && (
                                    <p className="mt-3 text-xs leading-relaxed text-gray-600 dark:text-gray-300">
                                      Заказ {formatRub(orderTotal)} · оплачено {formatRub(paidAmount)} ·
                                      осталось {formatRub(remaining)}
                                    </p>
                                  )}
                                  {paymentStatus === 'PAID' && (
                                    <p className="mt-3 text-xs text-green-700 dark:text-green-400">
                                      Заказ полностью оплачен ({formatRub(orderTotal)})
                                    </p>
                                  )}
                                </div>
                              </div>

                              <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                                <div className="flex flex-wrap items-center gap-2">
                                  {!isSameCalendarDay(new Date(order.createdAt), new Date()) && (
                                    <button
                                      type="button"
                                      disabled={moveSavingId === order.id}
                                      onClick={() => handleMoveToCurrentMonth(order)}
                                      className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-amber-900 bg-amber-100 hover:bg-amber-200 dark:bg-amber-900/40 dark:text-amber-100 dark:hover:bg-amber-900/60 border border-amber-200 dark:border-amber-700 disabled:opacity-60 transition-colors"
                                    >
                                      <CalendarClock className="h-4 w-4 shrink-0" />
                                      {moveSavingId === order.id
                                        ? 'Перенос…'
                                        : 'Перенести в текущий месяц'}
                                    </button>
                                  )}
                                  {isSameCalendarDay(new Date(order.createdAt), new Date()) && (
                                    <span className="text-xs text-gray-500 dark:text-gray-400">
                                      Дата оформления уже сегодняшняя
                                    </span>
                                  )}
                                  {auth.isAdmin(currentUser) && (
                                    <button
                                      type="button"
                                      disabled={deletingOrderId === order.id}
                                      onClick={() => void handleDeleteOrder(order)}
                                      className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-red-700 bg-red-50 hover:bg-red-100 dark:bg-red-900/30 dark:text-red-200 dark:hover:bg-red-900/50 border border-red-200 dark:border-red-800 disabled:opacity-60 transition-colors"
                                    >
                                      {deletingOrderId === order.id ? (
                                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-red-600" />
                                      ) : (
                                        <Trash2 className="h-4 w-4 shrink-0" />
                                      )}
                                      {deletingOrderId === order.id ? 'Удаление…' : 'Удалить заказ'}
                                    </button>
                                  )}
                                </div>
                                <Link
                                  href={`/orders/${order.id}`}
                                  className="inline-flex items-center gap-2 text-sm font-medium text-primary-600 dark:text-primary-400 hover:underline"
                                >
                                  <ExternalLink className="h-4 w-4" />
                                  Полная страница заказа
                                </Link>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
            {filteredOrders.length === 0 && (
              <div className="py-12 text-center text-gray-500 dark:text-gray-400 text-sm">
                {hasActiveFilters
                  ? unpaidOnlyFilter
                    ? 'Нет неоплаченных заказов по выбранным фильтрам.'
                    : 'Нет заказов по выбранным фильтрам.'
                  : 'Нет заказов для отображения.'}
              </div>
            )}
          </div>
        </div>
      </div>
    </Layout>
  )
}
