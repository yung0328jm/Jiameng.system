import { useMemo, useState } from 'react'
import { getCurrentUser, getCurrentUserRole } from '../utils/authStorage'
import { getDisplayNameForAccount } from '../utils/displayName'
import { getContractorCheckInSiteNames } from '../utils/dropdownStorage'
import { isGuestSession } from '../utils/guestAuth'
import { useRealtimeKeys } from '../contexts/SyncContext'
import { useRecordingMode } from '../contexts/RecordingModeContext'
import { maskForRecording as m } from '../utils/recordingModeMask'
import {
  COMPANY_TOOLS_KEY,
  getCompanyTools,
  addCompanyTool,
  updateCompanyTool,
  deleteCompanyTool
} from '../utils/companyToolStorage'

const emptyForm = { name: '', code: '', siteName: '', price: '', note: '' }

function formatPrice(n) {
  const x = Number(n)
  if (!Number.isFinite(x)) return '—'
  return x.toLocaleString('zh-TW', { maximumFractionDigits: 2 })
}

function CompanyTools() {
  useRecordingMode()
  const currentUser = getCurrentUser() || ''
  const userRole = getCurrentUserRole()
  const canWrite = !isGuestSession()
  const [tick, setTick] = useState(0)
  const [query, setQuery] = useState('')
  const [siteFilter, setSiteFilter] = useState('')
  const [form, setForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState('')
  const [message, setMessage] = useState(null)

  const reload = () => setTick((t) => t + 1)
  useRealtimeKeys([COMPANY_TOOLS_KEY], reload)

  const tools = useMemo(() => {
    void tick
    return getCompanyTools()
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
    return tools.filter((t) => {
      if (site && String(t.siteName || '').trim() !== site) return false
      if (!q) return true
      return [t.name, t.code, t.siteName, t.note].some((v) => String(v || '').toLowerCase().includes(q))
    })
  }, [tools, query, siteFilter])

  const totalPrice = filtered.reduce((sum, t) => sum + (Number(t.price) || 0), 0)

  const submitMeta = {
    updatedBy: currentUser,
    updatedByName: getDisplayNameForAccount(currentUser) || currentUser
  }

  const resetForm = () => {
    setForm(emptyForm)
    setEditingId('')
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    setMessage(null)
    if (!canWrite) {
      setMessage({ type: 'error', text: '訪客無法修改工具清單' })
      return
    }
    const payload = { ...form, ...submitMeta }
    const result = editingId
      ? updateCompanyTool(editingId, payload)
      : addCompanyTool(payload)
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
      code: row.code || '',
      siteName: row.siteName || '',
      price: row.price == null ? '' : String(row.price),
      note: row.note || ''
    })
    setMessage(null)
  }

  const handleDelete = (row) => {
    if (!canWrite) return
    if (!window.confirm(`確定刪除「${row.name}」（${row.code}）？`)) return
    const result = deleteCompanyTool(row.id)
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '刪除失敗' })
      return
    }
    if (editingId === row.id) resetForm()
    reload()
    setMessage({ type: 'success', text: '已刪除工具' })
  }

  const fieldClass = 'w-full bg-gray-700 border border-gray-600 rounded px-3 py-2 text-white text-sm'

  return (
    <div className="max-w-5xl mx-auto text-white">
      <div className="mb-5">
        <h1 className="text-xl sm:text-2xl font-bold text-yellow-400">工具清單</h1>
        <p className="text-gray-400 text-sm mt-1">
          記錄公司工具名稱、編號、所在案場與價格。工具移到其他案場時可直接改案場。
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

      {canWrite && (
        <form onSubmit={handleSubmit} className="rounded-xl border border-gray-700 bg-gray-800/60 p-4 sm:p-5 space-y-3 mb-6">
          <h2 className="text-sm font-semibold text-yellow-300">{editingId ? '編輯工具' : '新增工具'}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-blue-300 text-xs mb-1">工具名稱</span>
              <input className={fieldClass} value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} required />
            </label>
            <label className="block">
              <span className="block text-blue-300 text-xs mb-1">編號</span>
              <input className={fieldClass} value={form.code} onChange={(e) => setForm((p) => ({ ...p, code: e.target.value }))} required />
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
              <span className="block text-blue-300 text-xs mb-1">價格</span>
              <input
                className={fieldClass}
                inputMode="decimal"
                value={form.price}
                onChange={(e) => setForm((p) => ({ ...p, price: e.target.value }))}
                placeholder="0"
              />
            </label>
          </div>
          <label className="block">
            <span className="block text-blue-300 text-xs mb-1">備註（選填）</span>
            <input className={fieldClass} value={form.note} onChange={(e) => setForm((p) => ({ ...p, note: e.target.value }))} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="min-h-[44px] px-5 py-2 rounded-lg bg-yellow-600 hover:bg-yellow-500 text-gray-900 font-semibold">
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
            <input className={fieldClass} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="名稱、編號、案場" />
          </label>
          <label className="sm:w-56">
            <span className="block text-gray-400 text-xs mb-1">案場</span>
            <select className={fieldClass} value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
              <option value="">全部</option>
              {siteOptions.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-sm text-gray-300 mb-3 tabular-nums">
          共 {filtered.length} 件
          {userRole === 'admin' ? ` · 合計 ${formatPrice(totalPrice)} 元` : ''}
        </p>
        {filtered.length === 0 ? (
          <p className="text-gray-500 text-sm">尚無工具。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse min-w-[640px]">
              <thead>
                <tr className="border-b border-gray-600 text-left text-gray-400">
                  <th className="py-2 pr-3 font-medium">編號</th>
                  <th className="py-2 pr-3 font-medium">名稱</th>
                  <th className="py-2 pr-3 font-medium">案場</th>
                  <th className="py-2 pr-3 font-medium text-right">價格</th>
                  <th className="py-2 pr-3 font-medium">備註</th>
                  {canWrite && <th className="py-2 font-medium text-right">操作</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
                  <tr key={row.id} className="border-b border-gray-700/60 align-top">
                    <td className="py-2.5 pr-3 text-cyan-200 tabular-nums">{m(row.code)}</td>
                    <td className="py-2.5 pr-3 text-white">{m(row.name)}</td>
                    <td className="py-2.5 pr-3 text-gray-200">{m(row.siteName) || '—'}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums text-amber-200">{formatPrice(row.price)}</td>
                    <td className="py-2.5 pr-3 text-gray-400 text-xs">{row.note ? m(row.note) : '—'}</td>
                    {canWrite && (
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <button type="button" onClick={() => startEdit(row)} className="text-cyan-400 hover:text-cyan-300 text-xs mr-3">編輯</button>
                        <button type="button" onClick={() => handleDelete(row)} className="text-red-400 hover:text-red-300 text-xs">刪除</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

export default CompanyTools
