'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Layout from '@/components/Layout'
import api from '@/lib/api'
import { useCoarsePointer } from '@/lib/use-coarse-pointer'
import MobileStageSelect from '@/components/MobileStageSelect'
import { downloadProtectedFile } from '@/lib/downloadProtectedFile'
import { Calculator, Paperclip, Plus, X } from 'lucide-react'

type QuoteStatus = 'NEW' | 'IN_CALCULATION' | 'DONE' | 'REJECTED'

interface QuoteItem {
  id: string
  name: string
  quantity: number
  specification: string
  price: number | null
  sortOrder: number
}

interface QuoteFile {
  id: string
  originalName: string
  size: number
  mimeType: string
}

interface Quote {
  id: string
  number: number
  status: QuoteStatus
  createdAt: string
  createdBy: {
    id: string
    firstName: string
    lastName: string
  }
  items: QuoteItem[]
  files?: QuoteFile[]
  resultNote?: string | null
  totalAmount: number | null
}

interface DraftItem {
  key: string
  name: string
  quantity: string
  specification: string
}

const COLUMNS: Array<{ key: QuoteStatus; label: string }> = [
  { key: 'NEW', label: 'Новые просчеты' },
  { key: 'IN_CALCULATION', label: 'На просчете' },
  { key: 'DONE', label: 'Готово' },
  { key: 'REJECTED', label: 'Отклонено' },
]

const DRAG_TARGETS = new Set<QuoteStatus>(['NEW', 'IN_CALCULATION', 'REJECTED'])

function formatQuoteNumber(number: number) {
  return `ПР-${String(number).padStart(4, '0')}`
}

function formatMoney(value: number) {
  return new Intl.NumberFormat('ru-RU', {
    style: 'currency',
    currency: 'RUB',
    maximumFractionDigits: 2,
  }).format(value)
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function personName(person: { firstName: string; lastName: string }) {
  return [person.firstName, person.lastName].filter(Boolean).join(' ')
}

function parseMoney(value: string): number | null {
  const normalized = value.replace(/\s/g, '').replace(',', '.')
  if (!normalized) return null
  const number = Number(normalized)
  if (!Number.isFinite(number) || number < 0) return null
  return Math.round(number * 100) / 100
}

function emptyDraft(key: string): DraftItem {
  return { key, name: '', quantity: '', specification: '' }
}

async function downloadQuoteFile(file: QuoteFile) {
  try {
    await downloadProtectedFile(file.id, file.originalName)
  } catch (error) {
    alert(error instanceof Error ? error.message : 'Не удалось скачать файл')
  }
}

function apiErrorMessage(error: unknown, fallback: string) {
  if (typeof error === 'object' && error && 'response' in error) {
    const message = (error as { response?: { data?: { error?: string } } }).response?.data?.error
    if (message) return message
  }
  return fallback
}

export default function CustomQuotesPage() {
  const [quotes, setQuotes] = useState<Quote[]>([])
  const [loading, setLoading] = useState(true)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState<QuoteStatus | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [drafts, setDrafts] = useState<DraftItem[]>([emptyDraft('1')])
  const [attachments, setAttachments] = useState<File[]>([])
  const [saving, setSaving] = useState(false)
  const [detail, setDetail] = useState<Quote | null>(null)
  const [priceDialog, setPriceDialog] = useState<{
    quote: Quote
    values: Record<string, string>
    comment: string
  } | null>(null)
  const draftKey = useRef(2)
  const suppressClickRef = useRef(false)
  const coarsePointer = useCoarsePointer()

  const loadQuotes = useCallback(async () => {
    const response = await api.get('/custom-quotes', { headers: { 'X-Skip-Cache': '1' } })
    setQuotes(Array.isArray(response.data) ? response.data : [])
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    loadQuotes()
      .catch((error) => {
        console.error('Failed to load custom quotes:', error)
        if (!cancelled) alert('Ошибка при загрузке просчетов')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [loadQuotes])

  const grouped = useMemo(() => {
    return quotes.reduce<Record<QuoteStatus, Quote[]>>(
      (acc, quote) => {
        acc[quote.status].push(quote)
        return acc
      },
      { NEW: [], IN_CALCULATION: [], DONE: [], REJECTED: [] },
    )
  }, [quotes])

  const openCreate = () => {
    draftKey.current = 2
    setDrafts([emptyDraft('1')])
    setAttachments([])
    setCreateOpen(true)
  }

  const updateDraft = (key: string, patch: Partial<DraftItem>) => {
    setDrafts((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)))
  }

  const addDraft = () => {
    const key = String(draftKey.current)
    draftKey.current += 1
    setDrafts((current) => [...current, emptyDraft(key)])
  }

  const removeDraft = (key: string) => {
    setDrafts((current) => (current.length === 1 ? current : current.filter((item) => item.key !== key)))
  }

  const submitCreate = async () => {
    for (const item of drafts) {
      if (!item.name.trim()) {
        alert('Укажите название позиции')
        return
      }
      const quantity = Number(item.quantity)
      if (!Number.isInteger(quantity) || quantity < 1) {
        alert('Укажите количество больше нуля')
        return
      }
    }

    if (attachments.length > 15) {
      alert('Можно прикрепить не больше 15 файлов')
      return
    }
    if (attachments.some((file) => file.size > 50 * 1024 * 1024)) {
      alert('Каждый файл должен быть не больше 50 МБ')
      return
    }

    const formData = new FormData()
    formData.append(
      'items',
      JSON.stringify(
        drafts.map((item) => ({
          name: item.name.trim(),
          quantity: Number(item.quantity),
          specification: item.specification.trim(),
        })),
      ),
    )
    attachments.forEach((file) => formData.append('files', file))

    setSaving(true)
    try {
      await api.post('/custom-quotes', formData)
      setCreateOpen(false)
      await loadQuotes()
    } catch (error) {
      alert(apiErrorMessage(error, 'Ошибка при создании просчета'))
    } finally {
      setSaving(false)
    }
  }

  const openPrices = (quote: Quote) => {
    setPriceDialog({
      quote,
      values: Object.fromEntries(
        quote.items.map((item) => [item.id, item.price == null ? '' : String(item.price).replace('.', ',')]),
      ),
      comment: quote.resultNote ?? '',
    })
  }

  const handleDrop = async (status: QuoteStatus, id: string) => {
    setDragOver(null)
    setDraggedId(null)
    if (!id) return

    const quote = quotes.find((item) => item.id === id)
    if (!quote || quote.status === status) return

    if (status === 'DONE') {
      openPrices(quote)
      return
    }

    if (!DRAG_TARGETS.has(status)) return

    const previous = quotes
    setQuotes((current) => current.map((item) => (item.id === id ? { ...item, status } : item)))
    try {
      await api.patch(`/custom-quotes/${id}/status`, { status })
    } catch (error) {
      setQuotes(previous)
      alert(apiErrorMessage(error, 'Ошибка при переносе просчета'))
    }
  }

  const savePrices = async () => {
    if (!priceDialog) return
    const items = priceDialog.quote.items.map((item) => {
      const price = parseMoney(priceDialog.values[item.id] ?? '')
      return price == null ? null : { id: item.id, price }
    })
    if (items.some((item) => item == null)) {
      alert('Укажите стоимость по каждой позиции')
      return
    }

    setSaving(true)
    try {
      const response = await api.patch(`/custom-quotes/${priceDialog.quote.id}/result`, {
        items,
        comment: priceDialog.comment,
      })
      const saved = response.data as Quote
      setQuotes((current) => current.map((item) => (item.id === saved.id ? saved : item)))
      setDetail((current) => (current?.id === saved.id ? saved : current))
      setPriceDialog(null)
    } catch (error) {
      alert(apiErrorMessage(error, 'Ошибка при сохранении стоимости'))
    } finally {
      setSaving(false)
    }
  }

  const deleteQuote = async (quote: Quote) => {
    if (!confirm(`Удалить просчет ${formatQuoteNumber(quote.number)}?`)) return
    const previous = quotes
    setQuotes((current) => current.filter((item) => item.id !== quote.id))
    setDetail((current) => (current?.id === quote.id ? null : current))
    try {
      await api.delete(`/custom-quotes/${quote.id}`)
    } catch (error) {
      setQuotes(previous)
      alert(apiErrorMessage(error, 'Ошибка при удалении просчета'))
    }
  }

  const priceTotal = priceDialog
    ? priceDialog.quote.items.reduce((sum, item) => {
        const price = parseMoney(priceDialog.values[item.id] ?? '')
        return price == null ? sum : sum + price
      }, 0)
    : 0
  const pricesComplete = priceDialog
    ? priceDialog.quote.items.every((item) => parseMoney(priceDialog.values[item.id] ?? '') != null)
    : false

  if (loading) {
    return (
      <Layout>
        <div className="flex h-64 items-center justify-center">
          <div className="h-12 w-12 animate-spin rounded-full border-b-2 border-primary-600"></div>
        </div>
      </Layout>
    )
  }

  return (
    <Layout>
      <div className="space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">Индивидуальные просчеты</h1>
            <p className="mt-1 text-gray-600">Запросы менеджеров на просчет технологу</p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary-600 px-4 py-2 text-white transition-colors hover:bg-primary-700"
          >
            <Plus className="h-5 w-5" />
            Новый просчет
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {COLUMNS.map((column) => {
            const columnQuotes = grouped[column.key]
            return (
              <div
                key={column.key}
                className={`overflow-hidden rounded-3xl border shadow-xl shadow-primary-900/5 transition-colors ${
                  dragOver === column.key ? 'border-primary-500 bg-primary-50' : 'border-gray-200 bg-white'
                }`}
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragOver(column.key)
                }}
                onDragLeave={() => setDragOver((current) => (current === column.key ? null : current))}
                onDrop={(event) => {
                  event.preventDefault()
                  void handleDrop(column.key, event.dataTransfer.getData('text/plain'))
                }}
              >
                <div className="border-b border-gray-200 bg-gradient-to-r from-primary-600/10 via-primary-500/10 to-transparent px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-gray-900">{column.label}</h3>
                    <span className="rounded-lg border border-gray-200 bg-white/80 px-2 py-1 text-xs text-gray-700">
                      {columnQuotes.length}
                    </span>
                  </div>
                </div>
                <div className="board-column-scroll max-h-[700px] space-y-3 overflow-y-auto p-4">
                  {columnQuotes.length === 0 ? (
                    <p className="py-6 text-center text-sm text-gray-400">Пусто</p>
                  ) : null}
                  {columnQuotes.map((quote) => (
                    <article
                      key={quote.id}
                      draggable={!coarsePointer}
                      onDragStart={(event) => {
                        suppressClickRef.current = true
                        setDraggedId(quote.id)
                        event.dataTransfer.effectAllowed = 'move'
                        event.dataTransfer.setData('text/plain', quote.id)
                      }}
                      onDragEnd={() => {
                        setDraggedId(null)
                        setDragOver(null)
                        window.setTimeout(() => {
                          suppressClickRef.current = false
                        }, 80)
                      }}
                      onClick={() => {
                        if (suppressClickRef.current) return
                        setDetail(quote)
                      }}
                      className={`cursor-grab rounded-2xl border border-gray-200 border-l-4 p-3 shadow-sm transition-shadow hover:shadow-md ${
                        quote.status === 'DONE'
                          ? 'border-l-green-500 bg-green-50/40'
                          : quote.status === 'REJECTED'
                            ? 'border-l-gray-300 bg-gray-50'
                            : quote.status === 'IN_CALCULATION'
                              ? 'border-l-amber-400 bg-amber-50/40'
                              : 'border-l-blue-500 bg-white'
                      } ${draggedId === quote.id ? 'opacity-50' : ''}`}
                    >
                      <div className="mb-2 flex items-start justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-semibold text-gray-900">{formatQuoteNumber(quote.number)}</h4>
                          <p className="text-xs text-gray-500">{formatDate(quote.createdAt)}</p>
                        </div>
                        <button
                          type="button"
                          draggable={false}
                          title="Удалить"
                          onMouseDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation()
                            void deleteQuote(quote)
                          }}
                          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-gray-400 transition hover:bg-red-50 hover:text-red-600"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                      <p className="mb-2 text-xs font-medium text-gray-600">{personName(quote.createdBy)}</p>
                      <ul className="space-y-1.5">
                        {quote.items.map((item) => (
                          <li key={item.id} className="text-sm text-gray-900">
                            <span className="font-medium">{item.name}</span>
                            <span className="text-gray-500"> · {item.quantity} шт.</span>
                            {item.specification.trim() ? (
                              <span className="mt-0.5 line-clamp-2 block text-xs text-gray-500">{item.specification}</span>
                            ) : null}
                            {item.price != null ? (
                              <span className="mt-0.5 block text-xs font-semibold text-primary-700">
                                {formatMoney(item.price)}
                              </span>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                      {(quote.files ?? []).length > 0 ? (
                        <ul className="mt-2 space-y-1">
                          {(quote.files ?? []).map((file) => (
                            <li key={file.id}>
                              <button
                                type="button"
                                draggable={false}
                                onMouseDown={(event) => event.stopPropagation()}
                                onClick={(event) => {
                                  event.stopPropagation()
                                  void downloadQuoteFile(file)
                                }}
                                className="inline-flex max-w-full items-center gap-1 text-left text-xs font-medium text-primary-700 hover:underline"
                              >
                                <Paperclip className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">{file.originalName}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {coarsePointer ? (
                        <MobileStageSelect
                          value={quote.status}
                          options={COLUMNS.map((column) => ({ value: column.key, label: column.label }))}
                          onChange={(status) => {
                            if (status === 'DONE') {
                              openPrices(quote)
                              return
                            }
                            void handleDrop(status as QuoteStatus, quote.id)
                          }}
                        />
                      ) : null}
                      {quote.totalAmount != null ? (
                        <p className="mt-2 text-sm font-semibold text-primary-700">
                          Сумма {formatMoney(quote.totalAmount)}
                        </p>
                      ) : null}
                      {quote.resultNote?.trim() ? (
                        <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-xs text-gray-600">{quote.resultNote}</p>
                      ) : null}
                      {quote.status === 'DONE' ? (
                        <button
                          type="button"
                          draggable={false}
                          onMouseDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation()
                            openPrices(quote)
                          }}
                          className="mt-3 w-full rounded-lg border border-primary-200 bg-white px-3 py-1.5 text-xs font-medium text-primary-700 transition hover:bg-primary-50"
                        >
                          Изменить результат
                        </button>
                      ) : null}
                    </article>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {createOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-black/50"
            aria-label="Закрыть"
            onClick={() => {
              if (!saving) setCreateOpen(false)
            }}
          />
          <div className="relative flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
              <div className="flex items-center gap-2">
                <Calculator className="h-5 w-5 text-primary-600" />
                <h2 className="text-lg font-semibold text-gray-900">Новый просчет</h2>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-4 overflow-y-auto px-5 py-4">
              {drafts.map((item, index) => (
                <div key={item.key} className="rounded-xl border border-gray-200 p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <p className="text-sm font-semibold text-gray-800">Позиция {index + 1}</p>
                    {drafts.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => removeDraft(item.key)}
                        className="text-xs font-medium text-red-600 hover:text-red-700"
                      >
                        Удалить
                      </button>
                    ) : null}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
                    <label className="block text-sm text-gray-700">
                      Название позиции
                      <input
                        value={item.name}
                        onChange={(event) => updateDraft(item.key, { name: event.target.value })}
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 focus:border-transparent focus:ring-2 focus:ring-primary-500"
                        placeholder="Например, жаккардовая бирка"
                      />
                    </label>
                    <label className="block text-sm text-gray-700">
                      Количество
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={item.quantity}
                        onChange={(event) => updateDraft(item.key, { quantity: event.target.value })}
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 focus:border-transparent focus:ring-2 focus:ring-primary-500"
                        placeholder="1000"
                      />
                    </label>
                  </div>
                  <label className="mt-3 block text-sm text-gray-700">
                    ТЗ
                    <textarea
                      value={item.specification}
                      onChange={(event) => updateDraft(item.key, { specification: event.target.value })}
                      rows={3}
                      className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 focus:border-transparent focus:ring-2 focus:ring-primary-500"
                      placeholder="Материал, размер, цвет и другие требования"
                    />
                  </label>
                </div>
              ))}
              <button
                type="button"
                onClick={addDraft}
                className="inline-flex items-center gap-2 rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm font-medium text-primary-700 hover:bg-primary-100"
              >
                + позицию
              </button>
              <div className="rounded-xl border border-dashed border-gray-300 p-4">
                <label className="block text-sm font-medium text-gray-700">
                  Файлы
                  <input
                    type="file"
                    multiple
                    accept="image/*,.pdf,.doc,.docx,.txt,.zip,.rar,.heic,.heif,.ai,.psd,.cdr"
                    onChange={(event) => {
                      const picked = Array.from(event.target.files ?? [])
                      setAttachments((current) => [...current, ...picked].slice(0, 15))
                      event.target.value = ''
                    }}
                    className="mt-2 block w-full text-sm text-gray-600"
                  />
                </label>
                <p className="mt-1 text-xs text-gray-500">Фото, PDF, документы. До 15 файлов, каждый до 50 МБ.</p>
                {attachments.length > 0 ? (
                  <ul className="mt-3 space-y-1">
                    {attachments.map((file, index) => (
                      <li key={`${file.name}-${file.size}-${index}`} className="flex items-center justify-between gap-2 text-sm text-gray-700">
                        <span className="truncate">{file.name}</span>
                        <button
                          type="button"
                          onClick={() => setAttachments((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                          className="shrink-0 text-xs font-medium text-red-600"
                        >
                          Убрать
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-gray-200 px-5 py-4">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void submitCreate()}
                className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60"
              >
                {saving ? 'Сохраняем...' : 'Создать просчет'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {detail ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button type="button" className="absolute inset-0 bg-black/50" aria-label="Закрыть" onClick={() => setDetail(null)} />
          <div className="relative flex max-h-[90vh] w-full max-w-xl flex-col rounded-2xl bg-white shadow-xl">
            <div className="flex items-start justify-between border-b border-gray-200 px-5 py-4">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">{formatQuoteNumber(detail.number)}</h2>
                <p className="text-sm text-gray-500">
                  {personName(detail.createdBy)} · {formatDate(detail.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3 overflow-y-auto px-5 py-4">
              {detail.items.map((item, index) => (
                <div key={item.id} className="rounded-xl border border-gray-200 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-medium text-gray-900">
                      {index + 1}. {item.name}
                    </p>
                    <p className="shrink-0 text-sm text-gray-600">{item.quantity} шт.</p>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm text-gray-700">
                    {item.specification.trim() || 'ТЗ не указано'}
                  </p>
                  {item.price != null ? (
                    <p className="mt-2 text-sm font-semibold text-primary-700">{formatMoney(item.price)}</p>
                  ) : null}
                </div>
              ))}
              {(detail.files ?? []).length > 0 ? (
                <div className="rounded-xl border border-gray-200 p-4">
                  <p className="text-sm font-semibold text-gray-800">Файлы</p>
                  <ul className="mt-2 space-y-2">
                    {(detail.files ?? []).map((file) => (
                      <li key={file.id}>
                        <button
                          type="button"
                          onClick={() => void downloadQuoteFile(file)}
                          className="inline-flex max-w-full items-center gap-2 text-left text-sm font-medium text-primary-700 hover:underline"
                        >
                          <Paperclip className="h-4 w-4 shrink-0" />
                          <span className="truncate">{file.originalName}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {detail.resultNote?.trim() ? (
                <div className="rounded-xl border border-gray-200 p-4">
                  <p className="text-sm font-semibold text-gray-800">Комментарий</p>
                  <p className="mt-2 whitespace-pre-wrap text-sm text-gray-700">{detail.resultNote}</p>
                </div>
              ) : null}
              {detail.totalAmount != null ? (
                <p className="text-right text-base font-semibold text-gray-900">
                  Сумма просчета {formatMoney(detail.totalAmount)}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {priceDialog ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-black/50"
            aria-label="Закрыть"
            onClick={() => {
              if (!saving) setPriceDialog(null)
            }}
          />
          <div className="relative flex max-h-[90vh] w-full max-w-xl flex-col rounded-2xl bg-white shadow-xl">
            <div className="border-b border-gray-200 px-5 py-4">
              <h2 className="text-lg font-semibold text-gray-900">Результат просчета</h2>
              <p className="text-sm text-gray-500">
                {formatQuoteNumber(priceDialog.quote.number)} · укажите стоимость каждой позиции и, если нужно, комментарий
              </p>
            </div>
            <div className="space-y-3 overflow-y-auto px-5 py-4">
              {priceDialog.quote.items.map((item) => (
                <div key={item.id} className="rounded-xl border border-gray-200 p-4">
                  <p className="font-medium text-gray-900">{item.name}</p>
                  <p className="text-sm text-gray-500">{item.quantity} шт.</p>
                  {item.specification.trim() ? (
                    <p className="mt-1 line-clamp-2 text-xs text-gray-500">{item.specification}</p>
                  ) : null}
                  <label className="mt-3 block text-sm text-gray-700">
                    Стоимость позиции, ₽
                    <input
                      inputMode="decimal"
                      value={priceDialog.values[item.id] ?? ''}
                      onChange={(event) =>
                        setPriceDialog((current) =>
                          current
                            ? { ...current, values: { ...current.values, [item.id]: event.target.value } }
                            : current,
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 focus:border-transparent focus:ring-2 focus:ring-primary-500"
                      placeholder="0"
                    />
                  </label>
                </div>
              ))}
              <p className="text-right text-base font-semibold text-gray-900">
                Сумма просчета {pricesComplete ? formatMoney(priceTotal) : '—'}
              </p>
              <label className="block text-sm text-gray-700">
                Комментарий
                <textarea
                  value={priceDialog.comment}
                  onChange={(event) =>
                    setPriceDialog((current) => (current ? { ...current, comment: event.target.value } : current))
                  }
                  rows={3}
                  maxLength={4000}
                  className="mt-1 w-full resize-y rounded-lg border border-gray-300 px-3 py-2 focus:border-transparent focus:ring-2 focus:ring-primary-500"
                  placeholder="Необязательно"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 border-t border-gray-200 px-5 py-4">
              <button
                type="button"
                onClick={() => setPriceDialog(null)}
                className="rounded-lg px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={saving || !pricesComplete}
                onClick={() => void savePrices()}
                className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60"
              >
                {saving ? 'Сохраняем...' : 'Сохранить'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Layout>
  )
}
