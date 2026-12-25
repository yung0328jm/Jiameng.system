import { useEffect, useMemo, useState } from 'react'
import { getCurrentUser, getCurrentUserRole } from '../utils/authStorage'
import { getDisplayNameForAccount } from '../utils/displayName'
import { getContractorCheckInSiteNames } from '../utils/dropdownStorage'
import { isGuestSession } from '../utils/guestAuth'
import { refreshAppDataKeyFromSupabase } from '../utils/supabaseSync'
import { useRealtimeKeys } from '../contexts/SyncContext'
import { useRecordingMode } from '../contexts/RecordingModeContext'
import { maskForRecording as m } from '../utils/recordingModeMask'
import {
  COMPANY_TOOLS_KEY,
  COMPANY_TOOL_TRANSFERS_KEY,
  TOOL_CATEGORIES,
  TOOL_STOCK_STATUSES,
  getCompanyTools,
  getCompanyToolTransfers,
  getPendingCompanyToolTransfers,
  getPendingTransferForTool,
  addCompanyTool,
  updateCompanyTool,
  deleteCompanyTool,
  requestCompanyToolTransfer,
  requestCompanyToolReturn,
  requestCompanyToolFault,
  reviewCompanyToolTransfer,
  stockStatusLabel,
  compressToolPhotoFile,
  isWarehouseSite,
  isToolReturnRequest,
  isToolFaultRequest,
  isLostStockStatus,
  isBrokenStockStatus,
  markCompanyToolChecked,
  WAREHOUSE_SITE
} from '../utils/companyToolStorage'
import { hydrateCompanyToolLocalCache } from '../utils/companyToolSyncMerge'

const emptyForm = {
  name: '',
  brand: '',
  code: '',
  category: '電動工具',
  quantity: '1',
  siteName: '',
  stockStatus: 'in_stock',
  price: '',
  note: '',
  photoUrl: ''
}

function formatPrice(n) {
  const x = Number(n)
  if (!Number.isFinite(x)) return '—'
  return x.toLocaleString('zh-TW', { maximumFractionDigits: 2 })
}

function formatLogTime(raw) {
  const t = Date.parse(raw || '')
  if (!Number.isFinite(t)) return '—'
  return new Date(t).toLocaleString('zh-TW', { hour12: false })
}

function transferStatusLabel(status) {
  if (status === 'approved') return '已核准'
  if (status === 'rejected') return '已駁回'
  return '待審核'
}

function requestKindLabel(row) {
  if (isToolFaultRequest(row)) return '申報故障'
  return isToolReturnRequest(row) ? '入庫歸還' : '轉移案場'
}

function ToolThumb({ src, alt, onClick }) {
  if (src) {
    return (
      <button type="button" onClick={onClick} className="block" title="查看照片">
        <img src={src} alt={alt || '工具照片'} className="w-11 h-11 rounded-lg object-cover border border-gray-600 bg-gray-900" />
      </button>
    )
  }
  return (
    <div className="w-11 h-11 rounded-lg border border-gray-600 bg-gray-900/80 flex items-center justify-center text-gray-500" title="尚無照片">
      <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.6">
        <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17v3h3l5.3-5.3a4 4 0 0 0 5.4-5.4l-2.1 2.1-1.9-1.9 2-2.2z" />
        <path d="M16 5l3 3" />
      </svg>
    </div>
  )
}

function CompanyTools() {
  useRecordingMode()
  const currentUser = getCurrentUser() || ''
  const userRole = getCurrentUserRole()
  const isAdmin = userRole === 'admin'
  const canRequest = !isGuestSession()
  const [tick, setTick] = useState(0)
  const [query, setQuery] = useState('')
  const [siteFilter, setSiteFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [form, setForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState('')
  const [transferTool, setTransferTool] = useState(null)
  const [transferKind, setTransferKind] = useState('transfer')
  const [transferSite, setTransferSite] = useState('')
  const [transferQty, setTransferQty] = useState('1')
  const [faultTool, setFaultTool] = useState(null)
  const [faultReason, setFaultReason] = useState('')
  const [previewPhoto, setPreviewPhoto] = useState(null)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const [toolsReady, setToolsReady] = useState(false)

  const reload = () => setTick((t) => t + 1)
  useRealtimeKeys([COMPANY_TOOLS_KEY, COMPANY_TOOL_TRANSFERS_KEY], reload)
  useEffect(() => {
    let cancelled = false
    hydrateCompanyToolLocalCache()
      .catch(() => {})
      .then(() => {
        if (!cancelled) reload()
        return Promise.all([
          refreshAppDataKeyFromSupabase(COMPANY_TOOLS_KEY),
          refreshAppDataKeyFromSupabase(COMPANY_TOOL_TRANSFERS_KEY)
        ])
      })
      .finally(() => {
        if (cancelled) return
        setToolsReady(true)
        reload()
      })
    return () => { cancelled = true }
  }, [])

  const tools = useMemo(() => {
    void tick
    return getCompanyTools()
  }, [tick])

  const transfers = useMemo(() => {
    void tick
    return getCompanyToolTransfers()
  }, [tick])

  const pendingTransfers = useMemo(() => {
    void tick
    return getPendingCompanyToolTransfers()
  }, [tick])

  const siteOptions = useMemo(() => {
    void tick
    const seen = new Set()
    const out = []
    const add = (s) => {
      const v = String(s || '').trim()
      if (!v || seen.has(v)) return
      seen.add(v)
      out.push(v)
    }
    add('倉庫')
    add('公司')
    ;(getContractorCheckInSiteNames() || []).forEach(add)
    tools.forEach((t) => add(t.siteName))
    return out
  }, [tick, tools])

  const filtered = useMemo(() => {
    const q = String(query || '').trim().toLowerCase()
    const site = String(siteFilter || '').trim()
    const cat = String(categoryFilter || '').trim()
    return tools.filter((t) => {
      const rowSite = String(t.siteName || '').trim() || '未指定'
      if (site === '__sites__') {
        if (isWarehouseSite(t.siteName)) return false
      } else if (site && rowSite !== site) return false
      if (cat && String(t.category || '') !== cat) return false
      if (!q) return true
      return [t.name, t.brand, t.code, t.siteName, t.category, t.note, t.faultReason].some((v) => String(v || '').toLowerCase().includes(q))
    })
  }, [tools, query, siteFilter, categoryFilter])

  const totalQty = filtered.reduce((sum, t) => sum + (Number(t.quantity) || 0), 0)
  const totalPrice = filtered.reduce((sum, t) => sum + (Number(t.price) || 0) * (Number(t.quantity) || 0), 0)
  const toolsForCategoryCounts = siteFilter === '__sites__'
    ? tools.filter((t) => !isWarehouseSite(t.siteName))
    : siteFilter
      ? tools.filter((t) => (String(t.siteName || '').trim() || '未指定') === siteFilter)
      : tools
  const categoryCounts = [
    {
      cat: '',
      label: '全部',
      rows: toolsForCategoryCounts.length,
      qty: toolsForCategoryCounts.reduce((s, t) => s + (Number(t.quantity) || 0), 0)
    },
    ...TOOL_CATEGORIES.map((cat) => ({
      cat,
      label: cat,
      rows: toolsForCategoryCounts.filter((t) => t.category === cat).length,
      qty: toolsForCategoryCounts.filter((t) => t.category === cat).reduce((s, t) => s + (Number(t.quantity) || 0), 0)
    }))
  ]
  const toolsForSiteCounts = categoryFilter
    ? tools.filter((t) => String(t.category || '') === categoryFilter)
    : tools
  const summarizeSite = (site, list) => {
    const rows = list.length
    const qty = list.reduce((s, t) => s + (Number(t.quantity) || 0), 0)
    const lostQty = list.filter((t) => isLostStockStatus(t.stockStatus, t.siteName)).reduce((s, t) => s + (Number(t.quantity) || 0), 0)
    const brokenQty = list.filter((t) => isBrokenStockStatus(t.stockStatus, t.siteName)).reduce((s, t) => s + (Number(t.quantity) || 0), 0)
    return { site, rows, qty, lostQty, brokenQty }
  }
  const warehouseSummary = summarizeSite(
    WAREHOUSE_SITE,
    toolsForSiteCounts.filter((t) => isWarehouseSite(t.siteName))
  )
  const siteOnlyTools = toolsForSiteCounts.filter((t) => !isWarehouseSite(t.siteName))
  const siteCounts = (() => {
    const map = new Map()
    siteOnlyTools.forEach((t) => {
      const site = String(t.siteName || '').trim() || '未指定'
      const prev = map.get(site) || { site, rows: 0, qty: 0, lostQty: 0, brokenQty: 0 }
      prev.rows += 1
      prev.qty += Number(t.quantity) || 0
      if (isLostStockStatus(t.stockStatus, t.siteName)) prev.lostQty += Number(t.quantity) || 0
      if (isBrokenStockStatus(t.stockStatus, t.siteName)) prev.brokenQty += Number(t.quantity) || 0
      map.set(site, prev)
    })
    return Array.from(map.values()).sort((a, b) => a.site.localeCompare(b.site, 'zh-Hant'))
  })()
  const selectedSiteSummary = !siteFilter || siteFilter === '__sites__'
    ? null
    : isWarehouseSite(siteFilter)
      ? warehouseSummary
      : (siteCounts.find((s) => s.site === siteFilter) || { site: siteFilter, rows: 0, qty: 0, lostQty: 0, brokenQty: 0 })

  const submitMeta = {
    updatedBy: currentUser,
    updatedByName: getDisplayNameForAccount(currentUser) || currentUser
  }

  const resetForm = () => {
    setForm(emptyForm)
    setEditingId('')
  }

  const handlePhotoPick = async (file) => {
    if (!file) return
    setPhotoBusy(true)
    setMessage(null)
    try {
      const photoUrl = await compressToolPhotoFile(file)
      setForm((p) => ({ ...p, photoUrl }))
    } catch (e) {
      setMessage({ type: 'error', text: e?.message || '照片處理失敗' })
    } finally {
      setPhotoBusy(false)
    }
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    setMessage(null)
    if (!isAdmin) {
      setMessage({ type: 'error', text: '僅管理員可建立或修改工具清單' })
      return
    }
    const payload = { ...form, ...submitMeta }
    const result = editingId ? updateCompanyTool(editingId, payload) : addCompanyTool(payload)
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '儲存失敗' })
      return
    }
    resetForm()
    reload()
    setMessage({ type: 'success', text: editingId ? '已更新工具' : '已新增工具' })
  }

  const startEdit = (row) => {
    setEditingId(row.id)
    setForm({
      name: row.name || '',
      brand: row.brand || '',
      code: row.code || '',
      category: row.category || '其他',
      quantity: String(row.quantity ?? 1),
      siteName: row.siteName || '',
      stockStatus: row.stockStatus || 'in_stock',
      price: row.price == null ? '' : String(row.price),
      note: row.note || '',
      photoUrl: row.photoUrl || ''
    })
    setMessage(null)
  }

  const handleDelete = (row) => {
    if (!isAdmin) return
    if (!window.confirm(`確定刪除「${row.name}」（${row.code}）？`)) return
    const result = deleteCompanyTool(row.id, submitMeta)
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '刪除失敗' })
      return
    }
    if (editingId === row.id) resetForm()
    reload()
    setMessage({ type: 'success', text: '已刪除工具' })
  }

  const openTransfer = (row, kind = 'transfer') => {
    setTransferTool(row)
    setTransferKind(kind)
    setTransferSite(kind === 'return' ? WAREHOUSE_SITE : '')
    setTransferQty(String(row.quantity || 1))
    setMessage(null)
  }

  const submitTransfer = () => {
    if (!transferTool) return
    const payload = {
      toolId: transferTool.id,
      toSite: transferKind === 'return' ? WAREHOUSE_SITE : transferSite,
      quantity: transferQty,
      requestedBy: currentUser,
      requestedByName: getDisplayNameForAccount(currentUser) || currentUser
    }
    const result = transferKind === 'return'
      ? requestCompanyToolReturn(payload)
      : requestCompanyToolTransfer(payload)
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '申請失敗' })
      return
    }
    setTransferTool(null)
    reload()
    setMessage({ type: 'success', text: transferKind === 'return' ? '已送出入庫歸還申請，待管理員審核' : '已送出轉移申請，待管理員審核' })
  }

  const openFault = (row) => {
    setFaultTool(row)
    setFaultReason('')
    setMessage(null)
  }

  const submitFault = () => {
    if (!faultTool) return
    const reason = String(faultReason || '').trim()
    if (!reason) {
      setMessage({ type: 'error', text: '請填寫故障原因' })
      return
    }
    const result = requestCompanyToolFault({
      toolId: faultTool.id,
      reason,
      requestedBy: currentUser,
      requestedByName: getDisplayNameForAccount(currentUser) || currentUser
    })
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '申報失敗' })
      return
    }
    setFaultTool(null)
    setFaultReason('')
    reload()
    setMessage({ type: 'success', text: '已送出故障申報，待管理員審核' })
  }

  const handleReview = (row, decision) => {
    let rejectReason = ''
    if (decision === 'rejected') {
      rejectReason = window.prompt('駁回原因（可空白）', '')
      if (rejectReason == null) return
    }
    const result = reviewCompanyToolTransfer(row.id, decision, {
      reviewedBy: currentUser,
      reviewedByName: getDisplayNameForAccount(currentUser) || currentUser,
      rejectReason
    })
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '審核失敗' })
      return
    }
    reload()
    const kindText = isToolFaultRequest(row) ? '故障申報' : isToolReturnRequest(row) ? '入庫歸還' : '轉移'
    setMessage({ type: 'success', text: decision === 'approved' ? `已核准${kindText}` : `已駁回${kindText}` })
  }

  const fieldClass = 'w-full bg-gray-700 border border-gray-600 rounded px-3 py-2 text-white text-sm'
  const stickyPhotoClass = 'max-lg:sticky max-lg:left-0 max-lg:z-20 max-lg:w-[3.5rem] max-lg:min-w-[3.5rem] max-lg:bg-[#0b2433] max-lg:overflow-hidden'
  const stickyCodeClass = 'max-lg:sticky max-lg:left-[3.5rem] max-lg:z-20 max-lg:w-[4.75rem] max-lg:min-w-[4.75rem] max-lg:bg-[#0b2433] max-lg:shadow-[6px_0_10px_-6px_rgba(0,0,0,0.75)]'

  const handleCheckTool = (row) => {
    setMessage(null)
    const result = markCompanyToolChecked(row.id, {
      checkedBy: currentUser,
      checkedByName: getDisplayNameForAccount(currentUser) || currentUser
    })
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '盤點失敗' })
      return
    }
    reload()
  }

  return (
    <div className="max-w-6xl mx-auto text-white">
      <div className="mb-5">
        <h1 className="text-xl sm:text-2xl font-bold text-yellow-400">工具清單</h1>
        <p className="text-gray-400 text-sm mt-1">
          {isAdmin
            ? '管理員建立工具清單。倉庫與案場分開計算。使用者申請轉移案場、入庫歸還或申報故障後，需經審核才會更新庫存狀況。'
            : '可查看倉庫庫存、各分類數量與所在案場。轉移案場、入庫歸還或申報故障請送出申請，待管理員審核。'}
        </p>
      </div>

      {message && (
        <div
          className={`mb-4 rounded-lg border px-4 py-3 text-sm ${
            message.type === 'success'
              ? 'border-emerald-600/50 bg-emerald-950/30 text-emerald-200'
              : 'border-red-600/50 bg-red-950/30 text-red-200'
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-5">
        {categoryCounts.map((c) => (
          <button
            key={c.label}
            type="button"
            onClick={() => setCategoryFilter(c.cat)}
            className={`rounded-xl border px-4 py-3 text-left ${
              categoryFilter === c.cat
                ? 'border-yellow-500/70 bg-yellow-950/30'
                : 'border-gray-700 bg-gray-800/50'
            }`}
          >
            <div className="text-sm text-yellow-300">{c.label}</div>
            <div className="text-lg font-semibold tabular-nums mt-1">{c.qty} 件</div>
            <div className="text-xs text-gray-400">{c.rows} 筆清單</div>
          </button>
        ))}
      </div>

      <div className="mb-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <h2 className="text-sm font-semibold text-gray-200">倉庫庫存</h2>
          {isWarehouseSite(siteFilter) && (
            <button type="button" onClick={() => setSiteFilter('')} className="text-xs text-cyan-300 hover:text-cyan-200">
              返回全部
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setSiteFilter(WAREHOUSE_SITE)}
          className={`w-full sm:w-64 rounded-xl border px-4 py-3 text-left ${
            isWarehouseSite(siteFilter)
              ? 'border-emerald-500/70 bg-emerald-950/30'
              : 'border-gray-700 bg-gray-800/50'
          }`}
        >
          <div className="text-sm text-emerald-200">倉庫</div>
          <div className="text-lg font-semibold tabular-nums mt-1">{warehouseSummary.qty} 件</div>
          <div className="text-xs text-gray-400">
            {warehouseSummary.rows} 筆清單
            {warehouseSummary.brokenQty > 0 ? ` · 故障 ${warehouseSummary.brokenQty}` : ''}
            {warehouseSummary.lostQty > 0 ? ` · 遺失 ${warehouseSummary.lostQty}` : ''}
          </div>
        </button>
        {isWarehouseSite(siteFilter) && (
          <p className="text-sm text-emerald-100 mt-3 tabular-nums">
            倉庫 共 {warehouseSummary.rows} 筆 · 合計 {warehouseSummary.qty} 件
            {warehouseSummary.brokenQty > 0 ? ` · 故障 ${warehouseSummary.brokenQty} 件` : ''}
            {warehouseSummary.lostQty > 0 ? ` · 遺失 ${warehouseSummary.lostQty} 件` : ''}
          </p>
        )}
      </div>

      <div className="mb-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <h2 className="text-sm font-semibold text-gray-200">案場庫存</h2>
          {siteFilter && !isWarehouseSite(siteFilter) && (
            <button type="button" onClick={() => setSiteFilter('')} className="text-xs text-cyan-300 hover:text-cyan-200">
              返回全部案場
            </button>
          )}
        </div>
        {siteCounts.length === 0 ? (
          <p className="text-gray-500 text-sm">尚無登記案場。</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => setSiteFilter('__sites__')}
              className={`rounded-xl border px-4 py-3 text-left ${
                siteFilter === '__sites__'
                  ? 'border-cyan-500/70 bg-cyan-950/30'
                  : 'border-gray-700 bg-gray-800/50'
              }`}
            >
              <div className="text-sm text-cyan-200">全部案場</div>
              <div className="text-lg font-semibold tabular-nums mt-1">
                {siteOnlyTools.reduce((s, t) => s + (Number(t.quantity) || 0), 0)} 件
              </div>
              <div className="text-xs text-gray-400">{siteOnlyTools.length} 筆清單</div>
            </button>
            {siteCounts.map((s) => (
              <button
                key={s.site}
                type="button"
                onClick={() => setSiteFilter(s.site)}
                className={`rounded-xl border px-4 py-3 text-left ${
                  siteFilter === s.site
                    ? 'border-cyan-500/70 bg-cyan-950/30'
                    : 'border-gray-700 bg-gray-800/50'
                }`}
              >
                <div className="text-sm text-cyan-200">{m(s.site)}</div>
                <div className="text-lg font-semibold tabular-nums mt-1">{s.qty} 件</div>
                <div className="text-xs text-gray-400">
                  {s.rows} 筆清單{s.lostQty > 0 ? ` · 遺失 ${s.lostQty}` : ''}{s.brokenQty > 0 ? ` · 故障 ${s.brokenQty}` : ''}
                </div>
              </button>
            ))}
          </div>
        )}
        {selectedSiteSummary && !isWarehouseSite(siteFilter) && (
          <p className="text-sm text-cyan-100 mt-3 tabular-nums">
            {m(selectedSiteSummary.site)} 共 {selectedSiteSummary.rows} 筆 · 合計 {selectedSiteSummary.qty} 件
            {selectedSiteSummary.lostQty > 0 ? ` · 遺失 ${selectedSiteSummary.lostQty} 件` : ''}
            {selectedSiteSummary.brokenQty > 0 ? ` · 故障 ${selectedSiteSummary.brokenQty} 件` : ''}
          </p>
        )}
      </div>

      {isAdmin && pendingTransfers.length > 0 && (
        <div className="rounded-xl border border-amber-700/50 bg-amber-950/20 p-4 mb-5">
          <h2 className="text-sm font-semibold text-amber-200 mb-3">待審核申請（{pendingTransfers.length}）</h2>
          <div className="space-y-2">
            {pendingTransfers.map((row) => (
              <div key={row.id} className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-lg border border-amber-800/40 bg-gray-900/40 px-3 py-2">
                <div className="flex-1 text-sm">
                  <div className="text-white">{requestKindLabel(row)} · {m(row.toolName)}（{m(row.toolCode)}）× {row.quantity}</div>
                  <div className="text-xs text-gray-400 mt-0.5">
                    {isToolFaultRequest(row)
                      ? `${m(row.fromSite) || '未指定'} · 原因 ${m(row.reason) || '—'}`
                      : `${m(row.fromSite) || '未指定'} → ${m(row.toSite)}`}
                    {' · '}申請人 {m(row.requestedByName || row.requestedBy)}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => handleReview(row, 'approved')} className="px-3 py-1.5 rounded bg-emerald-700 text-white text-xs">核准</button>
                  <button type="button" onClick={() => handleReview(row, 'rejected')} className="px-3 py-1.5 rounded bg-red-800 text-white text-xs">駁回</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {isAdmin && (
        <form onSubmit={handleSubmit} className="rounded-xl border border-gray-700 bg-gray-800/60 p-4 sm:p-5 space-y-3 mb-6">
          <h2 className="text-sm font-semibold text-yellow-300">{editingId ? '編輯工具' : '新增工具'}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-blue-300 text-xs mb-1">工具名稱</span>
              <input className={fieldClass} value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} required />
            </label>
            <label className="block">
              <span className="block text-blue-300 text-xs mb-1">廠牌</span>
              <input className={fieldClass} value={form.brand} onChange={(e) => setForm((p) => ({ ...p, brand: e.target.value }))} placeholder="例如 牧田、得偉" />
            </label>
            <label className="block">
              <span className="block text-blue-300 text-xs mb-1">編號</span>
              <input className={fieldClass} value={form.code} onChange={(e) => setForm((p) => ({ ...p, code: e.target.value }))} required />
            </label>
            <label className="block">
              <span className="block text-blue-300 text-xs mb-1">分類</span>
              <select className={fieldClass} value={form.category} onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}>
                {TOOL_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="block text-blue-300 text-xs mb-1">數量</span>
              <input className={fieldClass} inputMode="numeric" value={form.quantity} onChange={(e) => setForm((p) => ({ ...p, quantity: e.target.value }))} />
            </label>
            <label className="block">
              <span className="block text-blue-300 text-xs mb-1">案場</span>
              <input
                className={fieldClass}
                list="company-tool-sites"
                value={form.siteName}
                onChange={(e) => setForm((p) => ({ ...p, siteName: e.target.value }))}
                placeholder="選案場或自行輸入"
              />
              <datalist id="company-tool-sites">
                {siteOptions.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </label>
            <label className="block">
              <span className="block text-blue-300 text-xs mb-1">庫存狀況</span>
              <select className={fieldClass} value={form.stockStatus} onChange={(e) => setForm((p) => ({ ...p, stockStatus: e.target.value }))}>
                {TOOL_STOCK_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="block text-blue-300 text-xs mb-1">單價</span>
              <input className={fieldClass} inputMode="decimal" value={form.price} onChange={(e) => setForm((p) => ({ ...p, price: e.target.value }))} placeholder="0" />
            </label>
          </div>
          <label className="block">
            <span className="block text-blue-300 text-xs mb-1">備註（選填）</span>
            <input className={fieldClass} value={form.note} onChange={(e) => setForm((p) => ({ ...p, note: e.target.value }))} />
          </label>
          <div>
            <span className="block text-blue-300 text-xs mb-1">工具照片</span>
            <div className="flex items-center gap-3">
              <ToolThumb
                src={form.photoUrl}
                alt={form.name}
                onClick={() => form.photoUrl && setPreviewPhoto({ src: form.photoUrl, title: form.name || '工具照片' })}
              />
              <label className="min-h-[44px] px-4 py-2 rounded-lg border border-gray-500 text-gray-200 text-sm cursor-pointer">
                {photoBusy ? '處理中…' : (form.photoUrl ? '更換照片' : '上傳照片')}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={photoBusy}
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    handlePhotoPick(file)
                  }}
                />
              </label>
              {form.photoUrl && (
                <button type="button" onClick={() => setForm((p) => ({ ...p, photoUrl: '' }))} className="text-red-300 text-xs">
                  移除照片
                </button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={photoBusy} className="min-h-[44px] px-5 py-2 rounded-lg bg-yellow-600 hover:bg-yellow-500 text-gray-900 font-semibold disabled:opacity-60">
              {editingId ? '儲存修改' : '新增'}
            </button>
            {editingId && (
              <button type="button" onClick={resetForm} className="min-h-[44px] px-4 py-2 rounded-lg border border-gray-500 text-gray-200">
                取消
              </button>
            )}
          </div>
        </form>
      )}

      <div className="rounded-xl border border-gray-700 bg-gray-800/40 p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-end gap-3 mb-4">
          <label className="flex-1">
            <span className="block text-gray-400 text-xs mb-1">搜尋</span>
            <input className={fieldClass} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="名稱、廠牌、編號、案場、分類" />
          </label>
          <label className="sm:w-44">
            <span className="block text-gray-400 text-xs mb-1">分類</span>
            <select className={fieldClass} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
              <option value="">全部</option>
              {TOOL_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="sm:w-52">
            <span className="block text-gray-400 text-xs mb-1">案場</span>
            <select className={fieldClass} value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
              <option value="">全部</option>
              <option value={WAREHOUSE_SITE}>{WAREHOUSE_SITE}</option>
              <option value="__sites__">全部案場</option>
              {siteFilter && siteFilter !== '__sites__' && !isWarehouseSite(siteFilter) && !siteCounts.some((s) => s.site === siteFilter) && (
                <option value={siteFilter}>{siteFilter}</option>
              )}
              {siteCounts.map((s) => (
                <option key={s.site} value={s.site}>{s.site}</option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-sm text-gray-300 mb-3 tabular-nums">
          {siteFilter === '__sites__' ? '全部案場 · ' : siteFilter ? `${m(siteFilter)} · ` : ''}共 {filtered.length} 筆 · 庫存 {totalQty} 件
          {isAdmin ? ` · 合計 ${formatPrice(totalPrice)} 元` : ''}
        </p>
        {!toolsReady && filtered.length === 0 ? (
          <p className="text-gray-500 text-sm">載入工具清單…</p>
        ) : filtered.length === 0 ? (
          <p className="text-gray-500 text-sm">{isWarehouseSite(siteFilter) ? '倉庫目前沒有工具。' : '尚無工具。'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse min-w-[1040px]">
              <thead>
                <tr className="border-b border-gray-600 text-left text-gray-400">
                  <th className={`py-2 pr-3 font-medium ${stickyPhotoClass}`}>照片</th>
                  <th className={`py-2 pr-3 font-medium ${stickyCodeClass}`}>編號</th>
                  <th className="py-2 pr-3 font-medium">名稱</th>
                  <th className="py-2 pr-3 font-medium">廠牌</th>
                  <th className="py-2 pr-3 font-medium text-right">數量</th>
                  <th className="py-2 pr-3 font-medium">案場</th>
                  <th className="py-2 pr-3 font-medium">庫存狀況</th>
                  <th className="py-2 pr-3 font-medium text-right">單價</th>
                  <th className="py-2 pr-3 font-medium">備註</th>
                  <th className="py-2 pr-3 font-medium">分類</th>
                  <th className="py-2 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => {
                  const pending = getPendingTransferForTool(row.id)
                  const lost = isLostStockStatus(row.stockStatus, row.siteName)
                  const broken = isBrokenStockStatus(row.stockStatus, row.siteName)
                  const rowSite = String(row.siteName || '').trim() || '未指定'
                  return (
                    <tr key={row.id} className="border-b border-gray-700/60 align-middle">
                      <td className={`py-2.5 pr-3 ${stickyPhotoClass}`}>
                        <ToolThumb
                          src={row.photoUrl}
                          alt={row.name}
                          onClick={() => row.photoUrl && setPreviewPhoto({ src: row.photoUrl, title: `${row.name}（${row.code}）` })}
                        />
                      </td>
                      <td className={`py-2.5 pr-3 text-cyan-200 tabular-nums ${stickyCodeClass}`}>
                        <div className="whitespace-nowrap">{m(row.code)}</div>
                        <button
                          type="button"
                          onClick={() => handleCheckTool(row)}
                          className="mt-1 min-h-[32px] px-2 py-0.5 rounded-md border border-cyan-500/70 text-cyan-200 hover:bg-cyan-500/15 text-xs"
                        >
                          盤點
                        </button>
                      </td>
                      <td className="py-2.5 pr-3 text-white">
                        <div>{m(row.name)}</div>
                        <div className="text-[11px] text-gray-400 mt-0.5 tabular-nums">
                          {row.lastCheckedAt
                            ? `盤點 ${formatLogTime(row.lastCheckedAt)} · ${m(row.lastCheckedByName || getDisplayNameForAccount(row.lastCheckedBy) || row.lastCheckedBy || '—')}`
                            : '尚未盤點'}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-gray-200">{row.brand ? m(row.brand) : '—'}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{row.quantity}</td>
                      <td className="py-2.5 pr-3">
                        <button
                          type="button"
                          onClick={() => setSiteFilter(rowSite)}
                          className="text-cyan-200 hover:text-cyan-100 underline-offset-2 hover:underline"
                        >
                          {m(rowSite)}
                        </button>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className={pending ? 'text-amber-300' : lost ? 'text-red-300' : broken ? 'text-orange-300' : 'text-emerald-300/90'}>
                          {stockStatusLabel(row, pending)}
                        </span>
                        {broken && row.faultReason ? (
                          <div className="text-xs text-orange-200/80 mt-0.5">{m(row.faultReason)}</div>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums text-amber-200">{formatPrice(row.price)}</td>
                      <td className="py-2.5 pr-3 text-gray-400 text-xs">{row.note ? m(row.note) : '—'}</td>
                      <td className="py-2.5 pr-3 text-yellow-200/90 whitespace-nowrap">{row.category}</td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        {canRequest && !pending && !lost && !broken && (
                          <button type="button" onClick={() => openTransfer(row, 'transfer')} className="text-amber-300 hover:text-amber-200 text-xs mr-3">轉移案場</button>
                        )}
                        {canRequest && !pending && !lost && !isWarehouseSite(row.siteName) && (
                          <button type="button" onClick={() => openTransfer(row, 'return')} className="text-emerald-300 hover:text-emerald-200 text-xs mr-3">入庫歸還</button>
                        )}
                        {canRequest && !pending && !lost && !broken && (
                          <button type="button" onClick={() => openFault(row)} className="text-orange-300 hover:text-orange-200 text-xs mr-3">申報故障</button>
                        )}
                        {pending && <span className="text-amber-300/80 text-xs mr-3">待審核</span>}
                        {isAdmin && (
                          <>
                            <button type="button" onClick={() => startEdit(row)} className="text-cyan-400 hover:text-cyan-300 text-xs mr-3">編輯</button>
                            <button type="button" onClick={() => handleDelete(row)} className="text-red-400 hover:text-red-300 text-xs">刪除</button>
                          </>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-gray-700 bg-gray-800/30 p-4 mt-5">
        <h2 className="text-sm font-semibold text-gray-200 mb-3">案場轉移／入庫／故障紀錄</h2>
        {transfers.length === 0 ? (
          <p className="text-gray-500 text-sm">尚無轉移、歸還或故障紀錄。</p>
        ) : (
          <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
            {transfers.slice(0, 120).map((row) => (
              <div key={row.id} className="rounded-lg border border-gray-700/70 bg-gray-900/30 px-3 py-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-400">
                  <span className="tabular-nums">{formatLogTime(row.createdAt)}</span>
                  <span className="text-yellow-300/90">{requestKindLabel(row)}</span>
                  <span className="text-yellow-300/90">{transferStatusLabel(row.status)}</span>
                  <span>申請人 {m(row.requestedByName || row.requestedBy) || '—'}</span>
                </div>
                <div className="text-sm text-gray-200 mt-1">
                  {m(row.toolName) || '工具'}（{m(row.toolCode) || '—'}）× {row.quantity}
                </div>
                <div className="text-xs text-gray-400 mt-0.5">
                  {isToolFaultRequest(row)
                    ? `原因 ${m(row.reason) || '—'}`
                    : `${m(row.fromSite) || '未指定'} → ${m(row.toSite)}`}
                  {row.reviewedAt ? ` · 審核 ${formatLogTime(row.reviewedAt)} ${m(row.reviewedByName || row.reviewedBy) || ''}` : ''}
                  {row.status === 'rejected' && row.rejectReason ? ` · ${row.rejectReason}` : ''}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {transferTool && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-gray-900 border border-gray-600 rounded-xl p-5 w-full max-w-sm space-y-3">
            <h3 className="text-lg font-semibold text-yellow-400">{transferKind === 'return' ? '申請入庫歸還' : '申請轉移案場'}</h3>
            <p className="text-sm text-gray-300">
              {m(transferTool.name)}（{m(transferTool.code)}）目前在 {m(transferTool.siteName) || '未指定'}，庫存 {transferTool.quantity}
            </p>
            {transferKind === 'return' ? (
              <p className="text-sm text-emerald-200">歸還到倉庫，審核通過後才會入庫。</p>
            ) : (
              <label className="block">
                <span className="block text-blue-300 text-xs mb-1">轉移到</span>
                <input className={fieldClass} list="company-tool-sites-transfer" value={transferSite} onChange={(e) => setTransferSite(e.target.value)} placeholder="選案場或自行輸入" />
                <datalist id="company-tool-sites-transfer">
                  {siteOptions.map((s) => <option key={s} value={s} />)}
                </datalist>
              </label>
            )}
            <label className="block">
              <span className="block text-blue-300 text-xs mb-1">數量</span>
              <input className={fieldClass} inputMode="numeric" value={transferQty} onChange={(e) => setTransferQty(e.target.value)} />
            </label>
            <div className="flex gap-2">
              <button type="button" onClick={submitTransfer} className="flex-1 min-h-[44px] rounded-lg bg-yellow-600 text-gray-900 font-semibold">送出申請</button>
              <button type="button" onClick={() => setTransferTool(null)} className="flex-1 min-h-[44px] rounded-lg border border-gray-500 text-gray-200">取消</button>
            </div>
          </div>
        </div>
      )}

      {faultTool && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-gray-900 border border-gray-600 rounded-xl p-5 w-full max-w-sm space-y-3">
            <h3 className="text-lg font-semibold text-yellow-400">申報故障</h3>
            <p className="text-sm text-gray-300">
              {m(faultTool.name)}（{m(faultTool.code)}）目前在 {m(faultTool.siteName) || '未指定'}，庫存 {faultTool.quantity}
            </p>
            <label className="block">
              <span className="block text-blue-300 text-xs mb-1">故障原因</span>
              <textarea
                className={`${fieldClass} min-h-[96px]`}
                value={faultReason}
                onChange={(e) => setFaultReason(e.target.value)}
                placeholder="請填寫故障原因"
              />
            </label>
            {!String(faultReason || '').trim() && (
              <p className="text-xs text-amber-200">填寫原因後才可送出。</p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={submitFault}
                disabled={!String(faultReason || '').trim()}
                className="flex-1 min-h-[44px] rounded-lg bg-yellow-600 text-gray-900 font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
              >
                送出申請
              </button>
              <button type="button" onClick={() => { setFaultTool(null); setFaultReason('') }} className="flex-1 min-h-[44px] rounded-lg border border-gray-500 text-gray-200">取消</button>
            </div>
          </div>
        </div>
      )}

      {previewPhoto && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-50 p-4" onClick={() => setPreviewPhoto(null)}>
          <div className="max-w-3xl w-full" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-2">
              <div className="text-sm text-gray-200">{m(previewPhoto.title)}</div>
              <button type="button" onClick={() => setPreviewPhoto(null)} className="text-gray-300 text-sm">關閉</button>
            </div>
            <img src={previewPhoto.src} alt={previewPhoto.title || '工具照片'} className="w-full max-h-[75vh] object-contain rounded-xl border border-gray-600 bg-black" />
          </div>
        </div>
      )}
    </div>
  )
}

export default CompanyTools
