import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  hiddenSpotWorkStore,
  SPOT_WORK_SETTLE_KEY,
  SPOT_WORK_STORAGE_KEY,
  SPOT_WORK_GROUPS_KEY,
  SPOT_WORK_READONLY_CLOSED_MONTHS_KEY,
  getSpotWorkSettleMap,
  isSpotWorkCellSettled,
  getSpotWorkReadonlyClosedMonths
} from '../utils/spotWorkStorage'
import { getSupabaseClient, isSupabaseEnabled } from '../utils/supabaseClient'
import { parseSpotWorkArray } from '../utils/spotWorkSyncMerge'
import { REALTIME_UPDATE_EVENT } from '../utils/supabaseRealtime'
import { useRealtimeKeys } from '../contexts/SyncContext'
import { displayNameVi } from '../utils/hanVietName'

function formatHours(n) {
  const x = Number(n) || 0
  if (x <= 0) return '0'
  const r = Math.round(x * 10) / 10
  return Number.isInteger(r) ? String(r) : String(r)
}

function logPeople(r) {
  const fromEntries = (Array.isArray(r?.entries) ? r.entries : [])
    .map((e) => String(e?.name || '').trim())
    .filter(Boolean)
  if (fromEntries.length) return [...new Set(fromEntries)]
  return [...new Set((Array.isArray(r?.names) ? r.names : []).map((n) => String(n || '').trim()).filter(Boolean))]
}

function formatYmVi(ym) {
  const m = String(ym || '').match(/^(\d{4})-(\d{2})$/)
  if (!m) return ym
  return `Tháng ${Number(m[2])}/${m[1]}`
}

const PULL_KEYS = [
  SPOT_WORK_STORAGE_KEY,
  SPOT_WORK_GROUPS_KEY,
  SPOT_WORK_SETTLE_KEY,
  SPOT_WORK_READONLY_CLOSED_MONTHS_KEY
]

/** 唯讀頁專用：直接把雲端隱藏點工寫進本機（不走可能失敗的合併捷徑） */
async function pullHiddenSpotFromCloud() {
  if (!isSupabaseEnabled()) return { ok: false, reason: 'no-supabase' }
  const sb = getSupabaseClient()
  if (!sb) return { ok: false, reason: 'no-client' }
  try {
    const { data, error } = await sb.from('app_data').select('key, data').in('key', PULL_KEYS)
    if (error) return { ok: false, reason: error.message || 'fetch-error' }
    const byKey = new Map()
    ;(Array.isArray(data) ? data : []).forEach((r) => {
      if (r?.key) byKey.set(r.key, r.data)
    })
    for (const key of PULL_KEYS) {
      if (!byKey.has(key)) continue
      const raw = byKey.get(key)
      if (key === SPOT_WORK_SETTLE_KEY || key === SPOT_WORK_READONLY_CLOSED_MONTHS_KEY) {
        const val = typeof raw === 'string' ? raw : JSON.stringify(raw ?? {})
        localStorage.setItem(key, val)
      } else {
        // 隱藏點工 logs／groups：雲端為準寫入（唯讀頁不保留本機半包）
        const arr = parseSpotWorkArray(raw)
        localStorage.setItem(key, JSON.stringify(arr))
      }
      try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
    }
    return { ok: true }
  } catch (e) {
    return { ok: false, reason: e?.message || 'exception' }
  }
}

/**
 * 隱藏唯讀入口：窗花隱藏點工明細＋已結／未結，無任何操作。
 * 僅能由專用網址進入；月份顯示／關閉由系統端控制。
 */
export default function SpotWorkReadonlyView() {
  const store = hiddenSpotWorkStore
  const settleKey = SPOT_WORK_SETTLE_KEY
  const [groups, setGroups] = useState(() => store.getGroups())
  const [groupId, setGroupId] = useState('')
  const [logs, setLogs] = useState(() => store.getLogs())
  const [settleTick, setSettleTick] = useState(0)
  const [openId, setOpenId] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [closedTick, setClosedTick] = useState(0)

  const refresh = useCallback(() => {
    setGroups(store.getGroups())
    setLogs(store.getLogs())
    setSettleTick((t) => t + 1)
    setClosedTick((t) => t + 1)
  }, [store])

  useRealtimeKeys([...store.syncKeys, settleKey, SPOT_WORK_READONLY_CLOSED_MONTHS_KEY], refresh)

  useEffect(() => {
    const prevTitle = document.title
    const prevLang = document.documentElement.lang
    document.title = '範例'
    document.documentElement.lang = 'vi'
    return () => {
      document.title = prevTitle || '毓承事業群 - 企業管理系統'
      document.documentElement.lang = prevLang || 'zh-TW'
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const load = async (first) => {
      if (first) setLoading(true)
      const res = await pullHiddenSpotFromCloud()
      if (!cancelled) {
        if (!res.ok && first) setLoadError(res.reason || '載入失敗')
        else if (res.ok) setLoadError('')
        refresh()
        if (first) setLoading(false)
      }
    }
    load(true)
    const t = window.setInterval(() => load(false), 15000)
    return () => {
      cancelled = true
      window.clearInterval(t)
    }
  }, [refresh])

  useEffect(() => {
    const list = store.getGroups()
    if (!groupId && list.length >= 1) setGroupId(list[0].id)
  }, [groups, groupId, store])

  const closedMonths = useMemo(() => {
    void closedTick
    return getSpotWorkReadonlyClosedMonths()
  }, [closedTick])

  const groupLogs = useMemo(() => {
    const gid = String(groupId || '')
    return logs
      .filter((r) => !gid || String(r.groupId) === gid)
      .slice()
      .sort(
        (a, b) =>
          String(b?.date || '').localeCompare(String(a?.date || '')) ||
          String(a?.siteName || '').localeCompare(String(b?.siteName || ''), 'zh-Hant')
      )
  }, [logs, groupId])

  const byMonth = useMemo(() => {
    const map = new Map()
    groupLogs.forEach((r) => {
      const ym = String(r?.date || '').slice(0, 7)
      if (!/^\d{4}-\d{2}$/.test(ym)) return
      if (closedMonths.has(ym)) return
      if (!map.has(ym)) map.set(ym, [])
      map.get(ym).push(r)
    })
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [groupLogs, closedMonths])

  const settleMaps = useMemo(() => {
    void settleTick
    const months = new Set()
    groupLogs.forEach((r) => {
      const ym = String(r?.date || '').slice(0, 7)
      if (/^\d{4}-\d{2}$/.test(ym)) months.add(ym)
    })
    const out = {}
    months.forEach((ym) => {
      out[ym] = getSpotWorkSettleMap(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), settleKey)
    })
    return out
  }, [groupLogs, settleKey, settleTick])

  const isPersonSettled = (r, name) => {
    const date = String(r?.date || '').slice(0, 10)
    const map = settleMaps[date.slice(0, 7)] || {}
    return isSpotWorkCellSettled(map, r.groupId, name, r.siteName, date)
  }

  const groupName = groups.find((g) => g.id === groupId)?.name || ''

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100">
      <div className="max-w-3xl mx-auto px-4 py-6">
        <h1 className="text-xl font-bold text-amber-300 mb-1">Chi tiết công nhật (chỉ xem)</h1>
        <p className="text-gray-500 text-sm mb-4">Chỉ xem chi tiết và trạng thái tất toán, không thể thao tác.</p>

        {groups.length > 1 && (
          <label className="block mb-4">
            <span className="text-gray-400 text-xs">Nhóm</span>
            <select
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              className="w-full mt-1 bg-gray-900 border border-gray-700 rounded px-3 py-2 text-white"
            >
              <option value="">Tất cả nhóm</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>{displayNameVi(g.name)}</option>
              ))}
            </select>
          </label>
        )}

        {groupName && (
          <div className="text-amber-200 font-medium mb-3">{displayNameVi(groupName)}</div>
        )}

        {loading && <p className="text-gray-500 text-sm mb-3">Đang tải…</p>}
        {loadError && !loading && (
          <p className="text-rose-300 text-sm mb-3">Tải thất bại: {loadError}</p>
        )}

        {byMonth.length === 0 ? (
          <p className="text-gray-500 text-sm">{loading ? '' : 'Chưa có bản ghi'}</p>
        ) : (
          <div className="space-y-5">
            {byMonth.map(([ym, rows]) => (
              <section key={ym} className="rounded-xl border border-gray-800 bg-gray-900/40 p-3 sm:p-4">
                <div className="mb-2 text-amber-200 text-sm font-semibold tabular-nums border-b border-amber-900/40 pb-1">
                  {formatYmVi(ym)}
                  <span className="text-gray-500 font-normal ml-2 text-xs">{rows.length} mục</span>
                </div>
                <ul className="space-y-1">
                  {rows.map((r) => {
                    const people = logPeople(r)
                    const ot = (r.entries || []).reduce((s, e) => s + (Number(e.overtimeHours) || 0), 0)
                    const settledCount = people.filter((name) => isPersonSettled(r, name)).length
                    const allSettled = people.length > 0 && settledCount === people.length
                    const noneSettled = settledCount === 0
                    const open = openId === r.id
                    return (
                      <li key={r.id} className="rounded">
                        <button
                          type="button"
                          onClick={() => setOpenId(open ? '' : r.id)}
                          className="w-full text-left flex items-start gap-1 rounded px-2 py-1.5 text-sm hover:bg-gray-800/60"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="text-amber-200 tabular-nums">{r.date}</span>
                            <span className="text-white font-medium ml-2">{r.count} người</span>
                            {ot > 0 && (
                              <span className="text-red-300 ml-2">Tăng ca {formatHours(ot)}h</span>
                            )}
                            {people.length > 0 && (
                              <span className="text-gray-400 ml-2">
                                {people.map((n) => displayNameVi(n)).join(', ')}
                              </span>
                            )}
                          </span>
                          <span className="shrink-0 flex items-center gap-0.5 pt-0.5">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] sm:text-xs border ${
                                noneSettled
                                  ? 'border-amber-700/60 bg-amber-950/40 text-amber-200'
                                  : 'border-gray-700 bg-gray-900/40 text-gray-500'
                              }`}
                            >
                              Chưa TT{!noneSettled && !allSettled ? ` ${people.length - settledCount}` : ''}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] sm:text-xs border ${
                                allSettled
                                  ? 'border-emerald-700/60 bg-emerald-950/50 text-emerald-300'
                                  : settledCount > 0
                                    ? 'border-emerald-800/40 bg-emerald-950/20 text-emerald-400/80'
                                    : 'border-gray-700 bg-gray-900/40 text-gray-500'
                              }`}
                            >
                              Đã TT{settledCount > 0 && !allSettled ? ` ${settledCount}` : ''}
                            </span>
                          </span>
                        </button>
                        {open && people.length > 0 && (
                          <ul className="ml-2 mr-1 mb-1 mt-0.5 rounded border border-gray-800 bg-gray-950/50 px-2 py-1 space-y-0.5">
                            {people.map((name) => {
                              const settled = isPersonSettled(r, name)
                              return (
                                <li key={name} className="flex items-center gap-2 py-0.5 text-[12px] sm:text-sm">
                                  <span className="min-w-0 flex-1 truncate text-gray-200">{displayNameVi(name)}</span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] border ${
                                      settled
                                        ? 'border-emerald-700/60 text-emerald-300'
                                        : 'border-amber-700/60 text-amber-200'
                                    }`}
                                  >
                                    {settled ? 'Đã TT' : 'Chưa TT'}
                                  </span>
                                </li>
                              )
                            })}
                          </ul>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
