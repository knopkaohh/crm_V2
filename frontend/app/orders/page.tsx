'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Layout from '@/components/Layout'
import api from '@/lib/api'
import { auth, type User } from '@/lib/auth'
import { useCoarsePointer } from '@/lib/use-coarse-pointer'
import MobileStageSelect from '@/components/MobileStageSelect'
import MobileStageBar from '@/components/MobileStageBar'
import { Plus, Search, Package, Trash2, FileText, CheckCircle2, Clock3, Calculator } from 'lucide-react'
import Link from 'next/link'
import { useDebounce } from '@/hooks/useDebounce'
import { orderBrand } from '@/lib/order-brand'

function designChatBadgeLabel(type?: string | null) {
  if (type === 'MAX') return 'MAX'
  if (type === 'TELEGRAM') return 'Telegram'
  return ''
}

interface Order {
  id: string
  orderNumber: string
  status: string
  kind?: 'ORDER' | 'SAMPLE'
  brand?: string | null
  organization?: string | null
  client: {
    id: string
    name: string
    // optional phone from backend
    phone?: string
    company?: string | null
    contactMethod?: string | null
    telegram?: string | null
  }
  manager: {
    id: string
    firstName: string
    lastName: string
  } | null
  totalAmount: number
  // optional source from backend
  source?: string
  designTakenAt?: string | null
  designTakenBy?: string | null
  designStage?: 'IN_DEVELOPMENT' | 'ON_APPROVAL'
  designNeedsRevision?: boolean
  designChatUrl?: string | null
  designChatType?: 'MAX' | 'TELEGRAM' | null
  items: Array<{
    id: string
    name: string
    quantity: number
    price: number
    material?: string | null
    desiredDeadline?: string | null
    productionStartDate?: string | null
    productionEndDate?: string | null
  }> | null
  deadline: string | null
  createdAt: string
  _count?: {
    comments?: number
    files?: number
  }
}

const statusLabels: Record<string, string> = {
  NEW_ORDER: 'Новый заказ',
  DESIGN_APPROVAL: 'Утверждение дизайна',
  AWAITING_MATERIALS: 'Готовы к запуску',
  IN_PRODUCTION: 'В производстве',
  ORDER_READY: 'Заказ готов',
  ORDER_DELIVERED: 'Заказ доставлен',
}

const statusColors: Record<string, string> = {
  NEW_ORDER: 'bg-blue-100 text-blue-800',
  DESIGN_APPROVAL: 'bg-yellow-100 text-yellow-800',
  AWAITING_MATERIALS: 'bg-orange-100 text-orange-800',
  IN_PRODUCTION: 'bg-purple-100 text-purple-800',
  ORDER_READY: 'bg-green-100 text-green-800',
  ORDER_DELIVERED: 'bg-gray-100 text-gray-800',
}

export default function OrdersPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const samplesMode = searchParams.get('kind') === 'sample'
  const initialStatusFilter = searchParams.get('status') ?? ''
  const [orders, setOrders] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebounce(search, 500) // Debounce на 500ms
  const [statusFilter, setStatusFilter] = useState<string>(initialStatusFilter)
  const [draggedOrder, setDraggedOrder] = useState<string | null>(null)
  const [dragOverStatus, setDragOverStatus] = useState<string | null>(null)
  const [designChatModal, setDesignChatModal] = useState<{
    orderId: string
    type: 'MAX' | 'TELEGRAM'
  } | null>(null)
  const [designChatUrlInput, setDesignChatUrlInput] = useState('')
  const [currentUser, setCurrentUser] = useState<User | null>(null)
  const [newQuoteCount, setNewQuoteCount] = useState(0)
  const [openSampleCount, setOpenSampleCount] = useState(0)
  const coarsePointer = useCoarsePointer()
  const [mobileStage, setMobileStage] = useState(
    initialStatusFilter === 'DESIGN_APPROVAL' ? 'DESIGN_IN_DEVELOPMENT' : initialStatusFilter || 'NEW_ORDER'
  )

  useEffect(() => {
    void auth.getCurrentUser().then(setCurrentUser).catch(() => setCurrentUser(null))
  }, [])

  useEffect(() => {
    let cancelled = false
    const loadNewQuotes = async () => {
      try {
        const response = await api.get('/custom-quotes/new-count', {
          headers: { 'X-Skip-Cache': '1' },
        })
        if (!cancelled) setNewQuoteCount(Number(response.data?.count) || 0)
      } catch (error) {
        console.error('Failed to load custom quote count:', error)
      }
    }
    const loadOpenSamples = async () => {
      try {
        const response = await api.get('/orders/samples/open-count', {
          headers: { 'X-Skip-Cache': '1' },
        })
        if (!cancelled) setOpenSampleCount(Number(response.data?.count) || 0)
      } catch (error) {
        console.error('Failed to load open sample count:', error)
      }
    }
    void loadNewQuotes()
    void loadOpenSamples()
    const timer = window.setInterval(() => {
      void loadNewQuotes()
      void loadOpenSamples()
    }, 20000)
    const onFocus = () => {
      void loadNewQuotes()
      void loadOpenSamples()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  const loadOrders = useCallback(async () => {
    try {
      setLoading(true)
      const params: any = {
        page: 1,
        limit: 200,
      }
      if (statusFilter) params.status = statusFilter
      if (debouncedSearch) params.search = debouncedSearch
      params.kind = samplesMode ? 'SAMPLE' : 'ORDER'

      const response = await api.get('/orders', { params })
      
      // Поддержка нового формата с пагинацией и старого формата без пагинации
      let ordersData = response.data.data || response.data
      
      // Если это массив, используем его, иначе это может быть объект
      if (!Array.isArray(ordersData)) {
        ordersData = []
      }
      
      setOrders(ordersData)
    } catch (error) {
      console.error('Failed to load orders:', error)
      console.error('Error details:', error)
      // Показываем ошибку пользователю
      alert('Ошибка при загрузке заказов. Проверьте консоль для деталей.')
    } finally {
      setLoading(false)
    }
  }, [statusFilter, debouncedSearch, samplesMode])

  // Загружаем заказы при изменении фильтра или поиска (с debounce)
  useEffect(() => {
    loadOrders()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, debouncedSearch, samplesMode])

  useEffect(() => {
    const statusParam = searchParams.get('status') ?? ''
    setStatusFilter((prev) => (prev === statusParam ? prev : statusParam))
  }, [searchParams])

  const getDesignStage = useCallback((order: Order): 'IN_DEVELOPMENT' | 'ON_APPROVAL' => {
    const stage = order.designStage
    return stage === 'ON_APPROVAL' ? 'ON_APPROVAL' : 'IN_DEVELOPMENT'
  }, [])

  const handleDragStart = useCallback((e: React.DragEvent, orderId: string) => {
    setDraggedOrder(orderId)
    e.dataTransfer.effectAllowed = 'move'
  }, [])

  const handleDragOver = useCallback((e: React.DragEvent, status: string) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDragOverStatus(status)
  }, [])

  const handleDragLeave = useCallback(() => {
    setDragOverStatus(null)
  }, [])

  const moveOrder = async (orderId: string, newStatus: string) => {
    const order = orders.find((o) => o.id === orderId)
    if (!order) return

    const targetStatus =
      newStatus === 'DESIGN_IN_DEVELOPMENT' || newStatus === 'DESIGN_ON_APPROVAL'
        ? 'DESIGN_APPROVAL'
        : newStatus

    if (
      order.status === targetStatus &&
      !(
        targetStatus === 'DESIGN_APPROVAL' &&
        ((newStatus === 'DESIGN_IN_DEVELOPMENT' && getDesignStage(order) !== 'IN_DEVELOPMENT') ||
          (newStatus === 'DESIGN_ON_APPROVAL' && getDesignStage(order) !== 'ON_APPROVAL'))
      )
    ) {
      return
    }

    const previousStatus = order.status
    const previousStage = order.designStage
    const previousRevision = order.designNeedsRevision
    const nextDesignStage =
      targetStatus === 'DESIGN_APPROVAL'
        ? newStatus === 'DESIGN_ON_APPROVAL'
          ? 'ON_APPROVAL'
          : 'IN_DEVELOPMENT'
        : order.designStage
    const nextDesignNeedsRevision =
      targetStatus === 'DESIGN_APPROVAL' && newStatus === 'DESIGN_ON_APPROVAL'
        ? false
        : order.designNeedsRevision

    setOrders((prevOrders) =>
      prevOrders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: targetStatus,
              designStage: nextDesignStage,
              designNeedsRevision: nextDesignNeedsRevision,
            }
          : o
      )
    )

    try {
      await api.put(`/orders/${orderId}`, {
        status: targetStatus,
        ...(targetStatus === 'DESIGN_APPROVAL'
          ? { designStage: nextDesignStage, designNeedsRevision: nextDesignNeedsRevision }
          : {}),
      })
      if (order.kind === 'SAMPLE') {
        const response = await api.get('/orders/samples/open-count', { headers: { 'X-Skip-Cache': '1' } })
        setOpenSampleCount(Number(response.data?.count) || 0)
      }
    } catch (error) {
      console.error('Failed to update order status:', error)
      setOrders((prevOrders) =>
        prevOrders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                status: previousStatus,
                designStage: previousStage,
                designNeedsRevision: previousRevision,
              }
            : o
        )
      )
      alert('Ошибка при изменении статуса заказа')
    }
  }

  const handleDrop = async (e: React.DragEvent, newStatus: string) => {
    e.preventDefault()
    setDragOverStatus(null)
    const orderId = draggedOrder
    setDraggedOrder(null)
    if (!orderId) return
    await moveOrder(orderId, newStatus)
  }

  const getOrderIndicatorColor = (order: Order) => {
    if (!order) return { border: 'border-l-gray-300', bg: 'bg-gray-50' }

    // Индикатор только по стадии заказа (без "магии" от побочных флагов).
    if (order.status === 'NEW_ORDER') return { border: 'border-l-blue-400', bg: 'bg-blue-50/40' }
    if (order.status === 'DESIGN_APPROVAL' && order.designNeedsRevision) return { border: 'border-l-red-500', bg: 'bg-red-50/50' }
    if (order.status === 'DESIGN_APPROVAL') return { border: 'border-l-yellow-400', bg: 'bg-yellow-50/40' }
    if (order.status === 'AWAITING_MATERIALS') return { border: 'border-l-orange-400', bg: 'bg-orange-50/40' }
    if (order.status === 'IN_PRODUCTION') {
      const effectiveDeadline = getEffectiveDeadline(order)
      if (!effectiveDeadline) return { border: 'border-l-emerald-400', bg: 'bg-emerald-50/40' }

      const today = new Date()
      const now = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
      const deadlineDate = new Date(effectiveDeadline)
      const deadline = new Date(
        deadlineDate.getFullYear(),
        deadlineDate.getMonth(),
        deadlineDate.getDate()
      ).getTime()
      const daysLeft = Math.ceil((deadline - now) / (1000 * 60 * 60 * 24))

      if (daysLeft <= 0) return { border: 'border-l-red-500', bg: 'bg-red-50/50' }
      if (daysLeft <= 2) return { border: 'border-l-yellow-400', bg: 'bg-yellow-50/50' }
      return { border: 'border-l-emerald-400', bg: 'bg-emerald-50/40' }
    }
    if (order.status === 'ORDER_READY') return { border: 'border-l-green-600', bg: 'bg-green-100/40' }
    if (order.status === 'ORDER_DELIVERED') return { border: 'border-l-gray-500', bg: 'bg-gray-100/40' }
    return { border: 'border-l-gray-300', bg: 'bg-gray-50' }
  }

  const chipClass = (tone: 'success' | 'warning' | 'info' | 'neutral') => {
    if (tone === 'success') return 'bg-emerald-50 text-emerald-800 border-emerald-200'
    if (tone === 'warning') return 'bg-amber-50 text-amber-800 border-amber-200'
    if (tone === 'info') return 'bg-blue-50 text-blue-800 border-blue-200'
    return 'bg-gray-50 text-gray-700 border-gray-200'
  }

  const getOrderProgressChips = (order: Order) => {
    const chips: Array<{ label: string; tone: 'success' | 'warning' | 'info' | 'neutral'; icon: 'file' | 'clock' | 'check' }> = []

    const filesCount = Number(order._count?.files || 0)
    if (filesCount > 0) chips.push({ label: `Файлы: ${filesCount}`, tone: 'success', icon: 'file' })
    else if (order.designTakenAt) chips.push({ label: 'Файлы: не загружены', tone: 'warning', icon: 'file' })
    else chips.push({ label: 'Файлы: нет', tone: 'neutral', icon: 'file' })

    if (order.status === 'ORDER_READY') chips.push({ label: 'Готов', tone: 'success', icon: 'check' })
    if (order.status === 'ORDER_DELIVERED') chips.push({ label: 'Доставлен', tone: 'success', icon: 'check' })

    return chips
  }

  const handleTakeDesign = async (orderId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    
    const order = orders.find((o) => o.id === orderId)
    if (!order) return

    // Оптимистичное обновление
    const previousDesignTakenAt = order.designTakenAt
    setOrders((prevOrders) =>
      prevOrders.map((o) =>
        o.id === orderId ? { ...o, designTakenAt: new Date().toISOString() } : o
      )
    )

    try {
      await api.put(`/orders/${orderId}`, { takeDesign: true })
      // Успешно обновлено
    } catch (error) {
      console.error('Failed to take design:', error)
      // Откатываем изменения при ошибке
      setOrders((prevOrders) =>
        prevOrders.map((o) =>
          o.id === orderId ? { ...o, designTakenAt: previousDesignTakenAt } : o
        )
      )
      alert('Ошибка при взятии заказа в работу')
    }
  }

  const handleDesignApproved = async (orderId: string, e: React.MouseEvent) => {
    e.stopPropagation()

    const order = orders.find((o) => o.id === orderId)
    if (!order) return

    // Оптимистичное обновление - перемещаем в "Готовы к запуску"
    const previousStatus = order.status
    setOrders((prevOrders) =>
      prevOrders.map((o) => (o.id === orderId ? { ...o, status: 'AWAITING_MATERIALS' } : o))
    )
    setOrders((prevOrders) =>
      prevOrders.map((o) => (o.id === orderId ? { ...o, designNeedsRevision: false, designStage: 'ON_APPROVAL' } : o))
    )
    
    try {
      // Фиксируем утверждение и переводим в "Готовы к запуску"
      await api.put(`/orders/${orderId}`, { designApproved: true, status: 'AWAITING_MATERIALS', designNeedsRevision: false })
      // Успешно обновлено
    } catch (error) {
      console.error('Failed to approve design:', error)
      // Откатываем изменения при ошибке
      setOrders((prevOrders) =>
        prevOrders.map((o) => (o.id === orderId ? { ...o, status: previousStatus } : o))
      )
      alert('Ошибка при согласовании макета')
    }
  }

  const handleOrderStarted = async (orderId: string, e: React.MouseEvent) => {
    e.stopPropagation()

    const order = orders.find((o) => o.id === orderId)
    if (!order) return
    if (order.status === 'IN_PRODUCTION') return

    const previousStatus = order.status
    setOrders((prevOrders) =>
      prevOrders.map((o) => (o.id === orderId ? { ...o, status: 'IN_PRODUCTION' } : o))
    )

    try {
      await api.put(`/orders/${orderId}`, { status: 'IN_PRODUCTION' })
      if (order.kind === 'SAMPLE') {
        const response = await api.get('/orders/samples/open-count', { headers: { 'X-Skip-Cache': '1' } })
        setOpenSampleCount(Number(response.data?.count) || 0)
      }
    } catch (error) {
      console.error('Failed to start order:', error)
      setOrders((prevOrders) =>
        prevOrders.map((o) => (o.id === orderId ? { ...o, status: previousStatus } : o))
      )
      alert('Ошибка при запуске заказа')
    }
  }

  const handleOrderReady = async (orderId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation()

    const order = orders.find((o) => o.id === orderId)
    if (!order) return
    if (order.status === 'ORDER_READY') return

    const previousStatus = order.status
    setOrders((prevOrders) =>
      prevOrders.map((o) => (o.id === orderId ? { ...o, status: 'ORDER_READY' } : o))
    )

    try {
      await api.put(`/orders/${orderId}`, { status: 'ORDER_READY' })
    } catch (error) {
      console.error('Failed to mark order ready:', error)
      setOrders((prevOrders) =>
        prevOrders.map((o) => (o.id === orderId ? { ...o, status: previousStatus } : o))
      )
      alert('Ошибка при переводе заказа в "Готов"')
    }
  }

  const handleItemReady = async (orderId: string, itemId: string, e: React.MouseEvent) => {
    e.stopPropagation()

    const order = orders.find((o) => o.id === orderId)
    if (!order) return
    const item = (order.items || []).find((it) => it.id === itemId)
    if (!item || item.productionEndDate) return

    setOrders((prevOrders) =>
      prevOrders.map((o) => {
        if (o.id !== orderId) return o
        return {
          ...o,
          items: (o.items || []).map((it) =>
            it.id === itemId ? { ...it, productionEndDate: new Date().toISOString() } : it,
          ),
        }
      }),
    )

    try {
      await api.put(`/orders/${orderId}/items/${itemId}`, {
        productionEndDate: new Date().toISOString(),
      })
      const refreshed = await api.get(`/orders/${orderId}`, { headers: { 'X-Skip-Cache': '1' } })
      const refreshedOrder = refreshed.data
      const itemIds = (refreshedOrder.items || []).map((it: { id: string }) => it.id).filter(Boolean)
      const allReady =
        itemIds.length > 0 &&
        itemIds.every((id: string) => {
          const it = (refreshedOrder.items || []).find((x: { id: string }) => x.id === id)
          return Boolean(it?.productionEndDate)
        })

      setOrders((prevOrders) =>
        prevOrders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                items: refreshedOrder.items,
                status: allReady ? 'ORDER_READY' : o.status,
              }
            : o,
        ),
      )

      if (allReady && refreshedOrder.status !== 'ORDER_READY') {
        await api.put(`/orders/${orderId}`, { status: 'ORDER_READY' })
      }
    } catch (error) {
      console.error('Failed to mark item ready:', error)
      setOrders((prevOrders) =>
        prevOrders.map((o) => (o.id === orderId ? order : o)),
      )
      alert('Не удалось отметить позицию как готовую')
    }
  }

  const handleOrderDelivered = async (orderId: string, e: React.MouseEvent) => {
    e.stopPropagation()

    const order = orders.find((o) => o.id === orderId)
    if (!order) return
    if (order.status === 'ORDER_DELIVERED') return

    const previousStatus = order.status
    setOrders((prevOrders) =>
      prevOrders.map((o) => (o.id === orderId ? { ...o, status: 'ORDER_DELIVERED' } : o))
    )

    try {
      await api.put(`/orders/${orderId}`, { status: 'ORDER_DELIVERED' })
      // После доставки убираем заказ из вкладки "Заказы".
      setOrders((prevOrders) => prevOrders.filter((o) => o.id !== orderId))
    } catch (error) {
      console.error('Failed to mark order delivered:', error)
      setOrders((prevOrders) =>
        prevOrders.map((o) => (o.id === orderId ? { ...o, status: previousStatus } : o))
      )
      alert('Ошибка при переводе заказа в "Доставлен"')
    }
  }

  // Мемоизация группировки для оптимизации производительности
  // Фильтрация теперь происходит на backend
  const groupedOrders = useMemo(() => {
    return orders.reduce((acc, order) => {
      if (!acc[order.status]) {
        acc[order.status] = []
      }
      acc[order.status].push(order)
      return acc
    }, {} as Record<string, Order[]>)
  }, [orders])

  const columns = [
    { key: 'NEW_ORDER', label: 'Новый заказ' },
    { key: 'DESIGN_IN_DEVELOPMENT', label: 'Разработка макетов' },
    { key: 'DESIGN_ON_APPROVAL', label: 'Макеты на согласовании' },
    { key: 'AWAITING_MATERIALS', label: 'Готовы к запуску' },
    { key: 'IN_PRODUCTION', label: 'В производстве' },
    { key: 'ORDER_READY', label: 'Заказ готов' },
  ] as const

  useEffect(() => {
    if (statusFilter === 'DESIGN_APPROVAL') {
      setMobileStage('DESIGN_IN_DEVELOPMENT')
    } else if (columns.some((column) => column.key === statusFilter)) {
      setMobileStage(statusFilter)
    }
  }, [statusFilter])

  const ordersInColumn = (status: string) => {
    if (status === 'DESIGN_IN_DEVELOPMENT') {
      return (groupedOrders.DESIGN_APPROVAL || []).filter((order) => getDesignStage(order) === 'IN_DEVELOPMENT')
    }
    if (status === 'DESIGN_ON_APPROVAL') {
      return (groupedOrders.DESIGN_APPROVAL || []).filter((order) => getDesignStage(order) === 'ON_APPROVAL')
    }
    return groupedOrders[status] || []
  }

  const getEffectiveDeadline = (order: Order): string | null => {
    if (order.deadline) return order.deadline
    const itemDeadlines = (order.items || [])
      .map((item) => item.desiredDeadline)
      .filter((d): d is string => Boolean(d))
      .map((d) => new Date(d))
      .filter((d) => !isNaN(d.getTime()))
    if (itemDeadlines.length === 0) return null
    const earliest = itemDeadlines.reduce((min, current) =>
      current.getTime() < min.getTime() ? current : min
    )
    return earliest.toISOString()
  }

  const handleStatusFilterChange = useCallback((value: string) => {
    setStatusFilter(value)
    const nextParams = new URLSearchParams(searchParams.toString())
    if (value) {
      nextParams.set('status', value)
    } else {
      nextParams.delete('status')
    }
    const query = nextParams.toString()
    router.replace(`/orders${query ? `?${query}` : ''}`, { scroll: false })
  }, [searchParams, router])

  if (loading) {
    return (
      <Layout>
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600"></div>
        </div>
      </Layout>
    )
  }

  return (
    <Layout>
      <div className="space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">
              {samplesMode ? 'Образцы' : 'Заказы'}
            </h1>
            <p className="text-gray-600 dark:text-gray-300 mt-1">
              {samplesMode ? 'Производство образцов' : 'Управление производством и заказами'}
            </p>
            <div className="mt-3 inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1 dark:border-[#333333] dark:bg-[#292929]">
              <button
                type="button"
                onClick={() => {
                  const nextParams = new URLSearchParams(searchParams.toString())
                  nextParams.delete('kind')
                  const query = nextParams.toString()
                  router.replace(`/orders${query ? `?${query}` : ''}`, { scroll: false })
                }}
                className={`rounded-lg px-4 py-1.5 text-sm font-medium transition-colors ${
                  samplesMode ? 'text-gray-600 hover:text-gray-900 dark:text-[#d4d4d4]' : 'bg-white text-gray-900 shadow-sm dark:!bg-[#EDC147] dark:!text-[#171717]'
                }`}
              >
                Заказы
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextParams = new URLSearchParams(searchParams.toString())
                  nextParams.set('kind', 'sample')
                  router.replace(`/orders?${nextParams.toString()}`, { scroll: false })
                }}
                className={`relative rounded-lg px-4 py-1.5 text-sm font-medium transition-colors ${
                  samplesMode ? 'bg-white text-gray-900 shadow-sm dark:!bg-[#EDC147] dark:!text-[#171717]' : 'text-gray-600 hover:text-gray-900 dark:text-[#d4d4d4]'
                }`}
              >
                Образцы
                {openSampleCount > 0 ? (
                  <span className="absolute -right-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-[11px] font-bold leading-none text-white shadow">
                    {openSampleCount > 99 ? '99+' : openSampleCount}
                  </span>
                ) : null}
              </button>
            </div>
          </div>
          <div className="phone-toolbar flex flex-wrap items-center justify-end gap-3">
            <Link
              href="/orders/calculations"
              className="relative inline-flex items-center gap-2 rounded-lg border border-primary-200 bg-white px-4 py-2 font-medium text-primary-700 transition-colors hover:bg-primary-50 dark:!border-[#333333] dark:!bg-[#202124] dark:!text-[#f3f4f6] dark:hover:!bg-[#292929]"
            >
              <Calculator className="h-5 w-5" />
              <span>Индивидуальный просчет</span>
              {newQuoteCount > 0 ? (
                <span className="absolute -right-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-[11px] font-bold leading-none text-white shadow">
                  {newQuoteCount > 99 ? '99+' : newQuoteCount}
                </span>
              ) : null}
            </Link>
            <Link
              href={samplesMode ? '/orders/new?kind=sample' : '/orders/new'}
              className="flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
            >
              <Plus className="h-5 w-5" />
              <span>{samplesMode ? 'Новый образец' : 'Новый заказ'}</span>
            </Link>
          </div>
        </div>

        {/* Filters */}
        <div className="overflow-hidden rounded-3xl border border-gray-200 bg-white p-4 shadow-xl shadow-primary-900/5 dark:border-transparent dark:bg-transparent dark:shadow-none dark:px-0">
          <div className="flex flex-col md:flex-row gap-4">
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-3 h-5 w-5 text-gray-400" />
              <input
                type="text"
                placeholder="Поиск по номеру заказа, клиенту, бренду..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => handleStatusFilterChange(e.target.value)}
              className="px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
            >
              <option value="">Все статусы</option>
              {Object.entries(statusLabels)
                .filter(([value]) => value !== 'ORDER_DELIVERED')
                .map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <MobileStageBar
          stages={columns.map((column) => ({
            id: column.key,
            label: column.label,
            count: ordersInColumn(column.key).length,
          }))}
          value={mobileStage}
          onChange={setMobileStage}
        />

        {/* Kanban Board */}
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-4">
          {columns.map(({ key: status, label }) => {
            const statusOrders = ordersInColumn(status)
            return (
              <div
                key={status}
                className={`${mobileStage === status ? '' : 'max-md:hidden'} overflow-hidden rounded-3xl border shadow-sm transition-colors ${
                  dragOverStatus === status
                    ? 'border-primary-500 bg-primary-50 dark:!border-[#EDC147] dark:!bg-[#292929]'
                    : 'border-gray-200 bg-white dark:!border-[#333333] dark:!bg-[#202124] dark:shadow-none'
                }`}
                onDragOver={(e) => handleDragOver(e, status)}
                onDragLeave={handleDragLeave}
                onDrop={(e) => handleDrop(e, status)}
              >
                <div className="relative border-b border-gray-200 bg-gradient-to-r from-primary-600/10 via-primary-500/10 to-transparent px-4 py-3 dark:!border-[#333333] dark:bg-none">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-gray-900 text-sm">{label}</h3>
                    <span className="text-xs text-gray-700 bg-white/80 border border-gray-200 px-2 py-1 rounded-lg">
                      {statusOrders.length}
                    </span>
                  </div>
                </div>
                <div className="board-column-scroll max-h-[650px] space-y-3 overflow-y-auto p-4">
                  {statusOrders.filter(order => order).map((order) => {
                    const indicatorColors = getOrderIndicatorColor(order)
                    const chips = getOrderProgressChips(order)
                    return (
                    <div
                      key={order.id}
                      draggable={!coarsePointer}
                      onDragStart={(e) => handleDragStart(e, order.id)}
                      className={`relative rounded-2xl border border-l-4 border-gray-200 p-3 shadow-sm transition-shadow hover:shadow-md ${indicatorColors.border} ${indicatorColors.bg} ${
                        coarsePointer ? 'cursor-pointer' : 'cursor-move'
                      } ${draggedOrder === order.id ? 'opacity-50' : ''}`}
                      onClick={() => router.push(`/orders/${order.id}`)}
                    >
                      <div className="flex items-start justify-between mb-2 gap-2">
                        <h4 className="font-medium text-gray-900 text-sm">{order.orderNumber || `Заказ #${order.id.slice(0, 8)}`}</h4>
                        <div className="flex items-center gap-1 shrink-0">
                          {designChatBadgeLabel(order.designChatType) && (
                            <span
                              className={`text-[10px] font-semibold tracking-tight text-primary-700 ${
                                order.designChatType === 'MAX' ? 'uppercase' : ''
                              }`}
                            >
                              {designChatBadgeLabel(order.designChatType)}
                            </span>
                          )}
                          <Package className="h-4 w-4 text-gray-400" />
                        </div>
                      </div>
                      <p className="text-sm text-gray-600 mb-1">{order.client?.name || 'Без имени'}</p>
                      {order.client?.phone && (
                        <p className="text-xs text-gray-500 mb-1">{order.client.phone}</p>
                      )}
                      {orderBrand(order) && (
                        <p className="text-sm text-gray-900 font-semibold mb-1">{orderBrand(order)}</p>
                      )}
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-semibold text-primary-600">
                          {new Intl.NumberFormat('ru-RU', {
                            style: 'currency',
                            currency: 'RUB',
                          }).format(Number(order.totalAmount || 0))}
                        </span>
                        <span className="text-xs text-gray-500">
                          {order.items?.length || 0} позиц.
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2 mt-2">
                        {chips.map((chip, idx) => (
                          <span
                            key={`${order.id}-chip-${idx}`}
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${chipClass(chip.tone)}`}
                          >
                            {chip.icon === 'file' && <FileText className="h-3.5 w-3.5" />}
                            {chip.icon === 'clock' && <Clock3 className="h-3.5 w-3.5" />}
                            {chip.icon === 'check' && <CheckCircle2 className="h-3.5 w-3.5" />}
                            {chip.label}
                          </span>
                        ))}
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs text-gray-500 truncate min-w-0 flex-1">
                          {[order.manager?.firstName, order.manager?.lastName].filter(Boolean).join(' ') || '—'}
                        </p>
                        {getEffectiveDeadline(order) && (
                          <p className="text-xs text-red-600 shrink-0">
                            {new Date(getEffectiveDeadline(order) as string).toLocaleDateString('ru-RU')}
                          </p>
                        )}
                      </div>
                      
                      {coarsePointer ? (
                        <MobileStageSelect
                          value={
                            order.status === 'DESIGN_APPROVAL'
                              ? getDesignStage(order) === 'ON_APPROVAL'
                                ? 'DESIGN_ON_APPROVAL'
                                : 'DESIGN_IN_DEVELOPMENT'
                              : order.status
                          }
                          options={columns.map((column) => ({ value: column.key, label: column.label }))}
                          onChange={(status) => {
                            void moveOrder(order.id, status)
                          }}
                        />
                      ) : null}

                      {/* Кнопка "Взять в работу" для новых заказов */}
                      {order.status === 'NEW_ORDER' && !order.designTakenAt && (
                        <div className="mt-3 pt-3 border-t border-gray-200">
                          <button
                            onClick={(e) => handleTakeDesign(order.id, e)}
                            className="w-full rounded-lg bg-primary-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-primary-700 dark:!border dark:!border-[#EDC147] dark:!bg-transparent dark:!text-[#EDC147] dark:hover:!bg-[#EDC147]/10"
                          >
                            Взять в работу
                          </button>
                        </div>
                      )}
                      
                      {/* Отправить на согласование: только в колонке "Макеты в разработку" */}
                      {order.status === 'DESIGN_APPROVAL' && getDesignStage(order) === 'IN_DEVELOPMENT' && (
                        <div className="mt-3 pt-3 border-t border-gray-200 space-y-2">
                          <button
                            onClick={async (e) => {
                              e.stopPropagation()
                              setOrders((prevOrders) =>
                                prevOrders.map((o) => (o.id === order.id ? { ...o, designStage: 'ON_APPROVAL', designNeedsRevision: false } : o))
                              )
                              try {
                                await api.put(`/orders/${order.id}`, { sendForApproval: true, designStage: 'ON_APPROVAL', designNeedsRevision: false })
                              } catch (error) {
                                setOrders((prevOrders) =>
                                  prevOrders.map((o) => (o.id === order.id ? { ...o, designStage: 'IN_DEVELOPMENT', designNeedsRevision: true } : o))
                                )
                                console.error('Failed to send for approval:', error)
                                alert('Ошибка при отправке на согласование')
                              }
                            }}
                            className="w-full rounded-lg bg-primary-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-primary-700 dark:!border dark:!border-[#EDC147] dark:!bg-transparent dark:!text-[#EDC147] dark:hover:!bg-[#EDC147]/10"
                          >
                            Отправить на согласование
                          </button>
                          {!order.designChatUrl?.trim() && (
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setDesignChatUrlInput('')
                                  setDesignChatModal({ orderId: order.id, type: 'MAX' })
                                }}
                                className="flex-1 px-2 py-2 text-xs border border-gray-300 rounded-lg hover:bg-gray-50 font-semibold text-gray-800 transition-colors"
                              >
                                MAX
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setDesignChatUrlInput('')
                                  setDesignChatModal({ orderId: order.id, type: 'TELEGRAM' })
                                }}
                                className="flex-1 px-2 py-2 text-xs border border-gray-300 rounded-lg hover:bg-gray-50 font-semibold text-gray-800 transition-colors"
                              >
                                Telegram
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* На согласовании: согласовать или вернуть на правки */}
                      {order.status === 'DESIGN_APPROVAL' && getDesignStage(order) === 'ON_APPROVAL' && (
                        <div className="mt-3 pt-3 border-t border-gray-200 space-y-2">
                          <button
                            onClick={(e) => handleDesignApproved(order.id, e)}
                            className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 dark:!border dark:!border-emerald-400 dark:!bg-transparent dark:!text-emerald-300 dark:hover:!bg-emerald-400/10"
                          >
                            Макет согласован
                          </button>
                          <button
                            onClick={async (e) => {
                              e.stopPropagation()
                              const prevStage = order.designStage
                              const prevRevision = order.designNeedsRevision
                              setOrders((prevOrders) =>
                                prevOrders.map((o) =>
                                  o.id === order.id
                                    ? { ...o, designStage: 'IN_DEVELOPMENT', designNeedsRevision: true }
                                    : o,
                                ),
                              )
                              try {
                                await api.put(`/orders/${order.id}`, {
                                  designStage: 'IN_DEVELOPMENT',
                                  designNeedsRevision: true,
                                })
                              } catch (error) {
                                console.error('Failed to request design revision:', error)
                                setOrders((prevOrders) =>
                                  prevOrders.map((o) =>
                                    o.id === order.id
                                      ? { ...o, designStage: prevStage, designNeedsRevision: prevRevision }
                                      : o,
                                  ),
                                )
                                alert('Не удалось вернуть макет на правки')
                              }
                            }}
                            className="w-full px-3 py-2 text-xs border border-red-300 text-red-600 rounded-lg hover:bg-red-50 transition-colors font-medium"
                          >
                            Внести правки
                          </button>
                        </div>
                      )}

                      {/* Кнопка "Заказ запущен" для этапа "Готовы к запуску" */}
                      {order.status === 'AWAITING_MATERIALS' && (
                        <div className="mt-3 pt-3 border-t border-gray-200">
                          <button
                            onClick={(e) => handleOrderStarted(order.id, e)}
                            className="w-full rounded-lg bg-purple-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-purple-700 dark:!border dark:!border-purple-400 dark:!bg-transparent dark:!text-purple-300 dark:hover:!bg-purple-400/10"
                          >
                            Заказ запущен
                          </button>
                        </div>
                      )}

                      {/* Позиции и готовность на этапе «В производстве» */}
                      {order.status === 'IN_PRODUCTION' && (order.items || []).length > 0 && (
                        <div className="mt-3 pt-3 border-t border-gray-200 space-y-2">
                          <p className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide">
                            Позиции
                          </p>
                          {(order.items || []).map((item) => {
                            const label =
                              (item.name || item.material || '').trim() || 'Позиция'
                            return (
                              <div
                                key={item.id}
                                className="flex items-center justify-between gap-2 rounded-lg bg-white/70 border border-gray-100 px-2 py-1.5"
                              >
                                <span className="text-xs text-gray-800 truncate min-w-0">
                                  {label}
                                  <span className="text-gray-400"> · x{item.quantity}</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => handleItemReady(order.id, item.id, e)}
                                  disabled={Boolean(item.productionEndDate)}
                                  className={`shrink-0 rounded-md px-2 py-1 text-[10px] font-medium transition-colors ${
                                    item.productionEndDate
                                      ? 'cursor-not-allowed border border-emerald-200 bg-emerald-100 text-emerald-700 dark:!border-emerald-400 dark:!bg-transparent dark:!text-emerald-300'
                                      : 'bg-emerald-600 text-white hover:bg-emerald-700 dark:!border dark:!border-emerald-400 dark:!bg-transparent dark:!text-emerald-300 dark:hover:!bg-emerald-400/10'
                                  }`}
                                >
                                  Готов
                                </button>
                              </div>
                            )
                          })}
                        </div>
                      )}

                      {/* Кнопка "Заказ готов" для этапа "В производстве" */}
                      {order.status === 'IN_PRODUCTION' && (
                        <div className="mt-3 pt-3 border-t border-gray-200">
                          <button
                            onClick={(e) => handleOrderReady(order.id, e)}
                            className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 dark:!border dark:!border-emerald-400 dark:!bg-transparent dark:!text-emerald-300 dark:hover:!bg-emerald-400/10"
                          >
                            Заказ готов
                          </button>
                        </div>
                      )}

                      {/* Кнопка "Доставлен" для этапа "Заказ готов" */}
                      {order.status === 'ORDER_READY' && (
                        <div className="mt-3 pt-3 border-t border-gray-200">
                          <button
                            onClick={(e) => handleOrderDelivered(order.id, e)}
                            className="w-full rounded-lg bg-gray-700 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-gray-800 dark:!border dark:!border-[#d4d4d4] dark:!bg-transparent dark:!text-[#d4d4d4] dark:hover:!bg-white/5"
                          >
                            Доставлен
                          </button>
                        </div>
                      )}
                      
                      {currentUser?.role === 'ADMIN' && (
                        <div className="flex justify-end mt-2">
                          <button
                            className="text-red-600 hover:text-red-700 text-xs inline-flex items-center gap-1"
                            onClick={(e) => {
                              e.stopPropagation()
                              if (confirm('Вы уверены, что хотите удалить этот заказ?')) {
                                api.delete(`/orders/${order.id}`)
                                  .then(() => {
                                    setOrders((prev) => prev.filter((o) => o.id !== order.id))
                                  })
                                  .catch((err) => {
                                    const msg = err?.response?.data?.error || err?.message || 'Не удалось удалить заказ'
                                    alert(msg)
                                  })
                              }
                            }}
                            title="Удалить заказ"
                          >
                            <Trash2 className="h-4 w-4" />
                            Удалить
                          </button>
                        </div>
                      )}
                    </div>
                    )
                  })}
                  {statusOrders.length === 0 && (
                    <p className="text-sm text-gray-400 text-center py-4">Нет заказов</p>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {designChatModal && (
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"
            onClick={() => {
              setDesignChatModal(null)
              setDesignChatUrlInput('')
            }}
          >
            <div
              className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl border border-gray-200"
              onClick={(e) => e.stopPropagation()}
            >
              <p className="text-sm font-medium text-gray-900 mb-3">Вставьте ссылку на чат</p>
              <input
                type="url"
                autoFocus
                value={designChatUrlInput}
                onChange={(e) => setDesignChatUrlInput(e.target.value)}
                placeholder="https://…"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent mb-4"
              />
              <div className="flex gap-2 justify-end">
                <button
                  type="button"
                  className="px-3 py-2 text-sm rounded-lg border border-gray-300 hover:bg-gray-50"
                  onClick={() => {
                    setDesignChatModal(null)
                    setDesignChatUrlInput('')
                  }}
                >
                  Отмена
                </button>
                <button
                  type="button"
                  className="px-3 py-2 text-sm rounded-lg bg-primary-600 text-white hover:bg-primary-700"
                  onClick={async () => {
                    const url = designChatUrlInput.trim()
                    if (!url) {
                      alert('Вставьте ссылку')
                      return
                    }
                    const type = designChatModal.type
                    try {
                      await api.put(`/orders/${designChatModal.orderId}`, {
                        designChatUrl: url,
                        designChatType: type,
                      })
                      setOrders((prev) =>
                        prev.map((o) =>
                          o.id === designChatModal.orderId ? { ...o, designChatUrl: url, designChatType: type } : o,
                        ),
                      )
                      setDesignChatModal(null)
                      setDesignChatUrlInput('')
                    } catch (err) {
                      console.error(err)
                      alert('Не удалось сохранить ссылку')
                    }
                  }}
                >
                  Сохранить
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Layout>
  )
}
