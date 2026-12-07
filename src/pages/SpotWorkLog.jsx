import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { getCurrentUser, getCurrentUserRole } from '../utils/authStorage'
import { useRealtimeKeys } from '../contexts/SyncContext'
import { useRecordingMode } from '../contexts/RecordingModeContext'
import { maskForRecording as m } from '../utils/recordingModeMask'
import {
  hiddenSpotWorkStore,
  SPOT_WORK_SETTLE_KEY,
  DIAN_WORK_SETTLE_KEY,
  SPOT_WORK_RATES_KEY,
  DIAN_WORK_RATES_KEY,
  getSpotWorkSettleMap,
  setSpotWorkSiteSettled,
  isSpotWorkCellSettled,
  normalizeSite,
  spotWorkDaysForStartTime,
  SPOT_WORK_READONLY_CLOSED_MONTHS_KEY,
  isSpotWorkReadonlyMonthClosed,
  setSpotWorkReadonlyMonthClosed
} from '../utils/spotWorkStorage'
import { getContractorCheckInSiteNames, getDropdownOptionsByCategory } from '../utils/dropdownStorage'
import SpotWorkMonthReport from '../components/SpotWorkMonthReport'
import SpotWorkFinancePanel from '../components/SpotWorkFinancePanel'

function todayDateStr() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function normalizeDateParam(raw) {
  const d = String(raw || '').trim().replace(/\//g, '-').slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : ''
}

function currentYearMonth() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function getSpotWorkSiteOptions() {
  const checked = getContractorCheckInSiteNames()
  if (checked.length > 0) return checked
  const seen = new Set()
  const out = []
  ;(getDropdownOptionsByCategory('work_report_sites') || []).forEach((o) => {
    const v = String(o?.value || '').trim()
    if (!v || seen.has(v)) return
    seen.add(v)
    out.push(v)
  })
  return out.sort((a, b) => a.localeCompare(b, 'zh-Hant'))
}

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

export default function SpotWorkLog({ store = hiddenSpotWorkStore, variant = 'hidden' }) {
  const { enabled: recording } = useRecordingMode()
  const [searchParams] = useSearchParams()
  const dateFromQuery = normalizeDateParam(searchParams.get('date'))
  const groupFromQuery = String(searchParams.get('group') || '').trim()
  const siteFromQuery = String(searchParams.get('site') || '').trim()
  const [groups, setGroups] = useState(() => store.getGroups())
  const [groupId, setGroupId] = useState('')
  const [newGroupName, setNewGroupName] = useState('')
  const [date, setDate] = useState(() => dateFromQuery || todayDateStr())
  const [yearMonth, setYearMonth] = useState(() => (dateFromQuery || currentYearMonth()).slice(0, 7))
  const [siteName, setSiteName] = useState(() => siteFromQuery)
  const [siteOptions, setSiteOptions] = useState(() => getSpotWorkSiteOptions())
  const [entriesByName, setEntriesByName] = useState({})
  const [count, setCount] = useState('')
  const [defaultStart, setDefaultStart] = useState('08:00')
  const [note, setNote] = useState('')
  const [customName, setCustomName] = useState('')
  const [logs, setLogs] = useState(() => store.getLogs())
  const [message, setMessage] = useState(null)
  const [roster, setRoster] = useState([])
  const [editingLogId, setEditingLogId] = useState('')
  const [openSettleId, setOpenSettleId] = useState('')
  const [settleTick, setSettleTick] = useState(0)
  const [showFinance, setShowFinance] = useState(false)
  const editingLogIdRef = useRef('')
  const siteNameRef = useRef(siteName)
  const dateRef = useRef(date)
  /** 表單有未存變更時，禁止 realtime refetch 用舊資料蓋掉勾選 */
  const formDirtyRef = useRef(false)

  const group = groups.find((g) => g.id === groupId) || null

  useEffect(() => {
    siteNameRef.current = siteName
  }, [siteName])
  useEffect(() => {
    dateRef.current = date
  }, [date])

  const setEditId = (id) => {
    const tid = String(id || '')
    editingLogIdRef.current = tid
    setEditingLogId(tid)
  }

  const markFormDirty = () => {
    formDirtyRef.current = true
  }
  const clearFormDirty = () => {
    formDirtyRef.current = false
  }

  /** 表單案場與正在編輯的紀錄是否同一筆（避免同日換案場時被早班那筆 08:00 蓋回） */
  const editingMatchesFormSite = (rec, formSite = siteNameRef.current) => {
    if (!rec) return false
    return normalizeSite(rec.siteName) === normalizeSite(formSite)
  }

  const fillFromRecord = useCallback((rec, d, site, { preserveSite } = {}) => {
    clearFormDirty()
    if (rec) {
      setEditId(rec.id)
      setDate(String(rec.date || d || '').slice(0, 10))
      const storedSite = String(rec.siteName || '').trim()
      if (!preserveSite || storedSite) setSiteName(storedSite)
      const map = {}
      ;(rec.entries || []).forEach((e) => {
        if (!e?.name) return
        const start = String(e.startTime || '').trim()
        const otHrs = Number(e.overtimeHours) || 0
        const otOnly = otHrs > 0 && !start
        map[e.name] = {
          startTime: start,
          overtimeHours: otHrs > 0 ? String(otHrs) : '',
          overtime: otHrs > 0,
          otOnly
        }
      })
      setEntriesByName(map)
      setCount(String(rec.count ?? ''))
      setNote(rec.note || '')
      return
    }
    setEditId('')
    if (d) setDate(d)
    if (!preserveSite && site != null) setSiteName(site)
    setEntriesByName({})
    setCount('')
    setNote('')
  }, [])

  const loadDate = useCallback((gid, d, site, logId) => {
    let rec = logId ? store.getLogById(logId) : null
    if (!rec) rec = store.getLogByDate(gid, d, site)
    fillFromRecord(rec, d, site)
  }, [store, fillFromRecord])

  const refetch = useCallback(() => {
    const gs = store.getGroups()
    setGroups(gs)
    setLogs(store.getLogs())
    if (groupId) {
      setRoster(store.getPeople(groupId))
      // 正在勾人選／改時間尚未儲存：只刷新列表，不要把表單蓋回舊存檔（否則會「閃一下又取消」）
      if (formDirtyRef.current) return
      const rec = editingLogIdRef.current ? store.getLogById(editingLogIdRef.current) : null
      // 只在「仍編輯同一案場那筆」時回填；換案場草稿中不要把早班時間蓋回來
      if (rec && normalizeSite(rec.siteName) === normalizeSite(siteNameRef.current)) {
        fillFromRecord(rec, rec.date, rec.siteName || '', { preserveSite: true })
      }
    }
  }, [groupId, fillFromRecord, store])

  const settleKey = variant === 'hidden' ? SPOT_WORK_SETTLE_KEY : DIAN_WORK_SETTLE_KEY
  const ratesKey = variant === 'hidden' ? SPOT_WORK_RATES_KEY : DIAN_WORK_RATES_KEY
  const isAdmin = getCurrentUserRole() === 'admin'

  useRealtimeKeys(
    [
      ...store.syncKeys,
      'jiameng_dropdown_options',
      settleKey,
      ratesKey,
      ...(variant === 'hidden' ? [SPOT_WORK_READONLY_CLOSED_MONTHS_KEY] : [])
    ],
    () => {
      refetch()
      setSettleTick((t) => t + 1)
    }
  )

  useEffect(() => {
    setSiteOptions(getSpotWorkSiteOptions())
  }, [logs])

  useEffect(() => {
    if (!dateFromQuery) return
    setDate(dateFromQuery)
    setYearMonth(dateFromQuery.slice(0, 7))
  }, [dateFromQuery])

  useEffect(() => {
    if (groupFromQuery && store.getGroups().some((g) => g.id === groupFromQuery)) {
      setGroupId(groupFromQuery)
    }
  }, [groupFromQuery, store])

  useEffect(() => {
    if (siteFromQuery) setSiteName(siteFromQuery)
  }, [siteFromQuery])

  useEffect(() => {
    if (!groupId) {
      setRoster([])
      setEditId('')
      return
    }
    setRoster(store.getPeople(groupId))
    const current = editingLogIdRef.current ? store.getLogById(editingLogIdRef.current) : null
    if (
      current &&
      String(current.groupId || '') === String(groupId) &&
      String(current.date || '').slice(0, 10) === String(date).slice(0, 10) &&
      editingMatchesFormSite(current, siteNameRef.current)
    ) {
      fillFromRecord(current, date, current.siteName || siteNameRef.current, { preserveSite: true })
      return
    }
    // 編輯中紀錄與目前案場不一致 → 清掉編輯 id，改載「此案場」當日筆（沒有就空白草稿）
    if (current && !editingMatchesFormSite(current, siteNameRef.current)) {
      setEditId('')
    }
    const formSite = siteNameRef.current
    const rec = formSite
      ? store.getLogByDate(groupId, date, formSite)
      : store.getLogByDate(groupId, date, '')
    fillFromRecord(rec, date, formSite, { preserveSite: Boolean(formSite) && !rec })
  }, [groupId, date, fillFromRecord, store])

  const selectedNames = useMemo(() => Object.keys(entriesByName), [entriesByName])

  const toggleName = (name) => {
    const t = String(name || '').trim()
    if (!t) return
    markFormDirty()
    setEntriesByName((prev) => {
      if (prev[t]) {
        const next = { ...prev }
        delete next[t]
        return next
      }
      return {
        ...prev,
        [t]: { startTime: defaultStart, overtime: false, overtimeHours: '' }
      }
    })
    setCount((c) => {
      const n = Math.floor(Number(c) || 0)
      const nextLen = entriesByName[t] ? selectedNames.length - 1 : selectedNames.length + 1
      if (!entriesByName[t] && n < nextLen) return String(nextLen)
      return c
    })
  }

  const patchEntry = (name, patch) => {
    markFormDirty()
    setEntriesByName((prev) => {
      if (!prev[name]) return prev
      return { ...prev, [name]: { ...prev[name], ...patch } }
    })
  }

  const addGroup = () => {
    const result = store.addGroup(newGroupName)
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '新增失敗' })
      return
    }
    setGroups(store.getGroups())
    setNewGroupName('')
    setGroupId(result.group.id)
    setMessage({ type: 'success', text: `已新增群組 ${result.group.name}` })
  }

  const removeGroup = (id, name) => {
    if (!window.confirm(`確定刪除群組「${name}」？該群人員與出工紀錄都會刪除。`)) return
    const result = store.deleteGroup(id)
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '刪除失敗' })
      return
    }
    if (groupId === id) setGroupId('')
    setGroups(store.getGroups())
    setLogs(store.getLogs())
    setMessage({ type: 'success', text: `已刪除 ${name}` })
  }

  const addPerson = () => {
    const t = customName.trim()
    const result = store.addPerson(groupId, t)
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '新增失敗' })
      return
    }
    setRoster(result.names)
    toggleName(t)
    setCustomName('')
    setMessage({ type: 'success', text: `已新增 ${t}` })
  }

  const removePerson = (name) => {
    if (!window.confirm(`從「${group?.name || ''}」名單刪除「${name}」？`)) return
    const result = store.deletePerson(groupId, name)
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '刪除失敗' })
      return
    }
    setRoster(result.names)
    setEntriesByName((prev) => {
      const next = { ...prev }
      delete next[name]
      return next
    })
    setMessage({ type: 'success', text: `已刪除 ${name}` })
  }

  const changeSite = (next) => {
    const nextSite = String(next || '')
    const editing = editingLogIdRef.current ? store.getLogById(editingLogIdRef.current) : null
    const switchingAway =
      editing && normalizeSite(editing.siteName) !== normalizeSite(nextSite)
    setSiteName(nextSite)
    siteNameRef.current = nextSite

    if (!groupId) return

    // 換到另一案場：優先載入該案場既有紀錄；沒有就開新草稿（保留人員，時間改預設，並清掉早班那筆的 edit id）
    if (switchingAway) {
      const existing = nextSite ? store.getLogByDate(groupId, date, nextSite) : null
      if (existing) {
        fillFromRecord(existing, date, nextSite)
        return
      }
      setEditId('')
      markFormDirty()
      setEntriesByName((prev) => {
        const names = Object.keys(prev)
        if (names.length === 0) return prev
        const map = {}
        names.forEach((name) => {
          map[name] = { startTime: defaultStart, overtime: false, overtimeHours: '' }
        })
        return map
      })
      setNote('')
      return
    }

    const keepPeople =
      Boolean(editingLogIdRef.current) || Object.keys(entriesByName).length > 0
    if (keepPeople) {
      markFormDirty()
      return
    }
    const rec = nextSite
      ? store.getLogByDate(groupId, date, nextSite)
      : store.getLogByDate(groupId, date, '')
    fillFromRecord(rec, date, nextSite, { preserveSite: Boolean(nextSite) && !rec })
  }

  const save = () => {
    const entries = selectedNames.map((name) => {
      const e = entriesByName[name] || {}
      const otOnly = !!e.otOnly
      const otHrs =
        otOnly || e.overtime ? Number(e.overtimeHours) || 0 : 0
      return {
        name,
        // 僅加班：強制不寫上班時間，避免預設 08:00 又被算成一工
        startTime: otOnly ? '' : e.startTime || '',
        overtimeHours: otHrs
      }
    })
    // 改日期／案場時不可沿用舊筆 id，否則會把別天紀錄「搬」過去，看起來像 12/1、12/2 登記不上
    let saveId = String(editingLogId || '').trim()
    if (saveId) {
      const editing = store.getLogById(saveId)
      const sameDay =
        editing &&
        String(editing.groupId || '') === String(groupId || '') &&
        String(editing.date || '').slice(0, 10) === String(date || '').slice(0, 10) &&
        String(editing.siteName || '').trim() === String(siteName || '').trim()
      if (!sameDay) saveId = ''
    }
    const other = store.getLogByDate(groupId, date, siteName)
    if (other && String(other.id || '') !== String(saveId || '')) {
      if (
        !window.confirm(
          `當天「${siteName}」已有另一筆點工紀錄。儲存會改到此案場並覆蓋那筆。繼續？`
        )
      ) {
        return
      }
    }
    const result = store.upsertLog({
      id: saveId,
      groupId,
      date,
      siteName,
      entries,
      count,
      note,
      createdBy: getCurrentUser() || ''
    })
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '儲存失敗' })
      return
    }
    clearFormDirty()
    setEditId(result.record.id)
    setLogs(store.getLogs())
    setCount(String(result.record.count))
    // 以存檔結果回填，避免之後 refetch 用舊快取蓋掉剛存的人
    fillFromRecord(result.record, date, siteName, { preserveSite: true })
    const otSum = (result.record.entries || []).reduce(
      (s, e) => s + (Number(e?.overtimeHours) || 0),
      0
    )
    setMessage({
      type: 'success',
      text:
        otSum > 0
          ? `已記錄 ${date}：${result.record.count} 人（含加班 ${formatHours(otSum)}h）`
          : `已記錄 ${date}：${result.record.count} 人`
    })
  }

  const removeDay = () => {
    const rec =
      (editingLogId && store.getLogById(editingLogId)) || store.getLogByDate(groupId, date, siteName)
    if (!rec) return
    const label = rec.siteName || siteName || '未填案場'
    if (!window.confirm(`確定刪除 ${group?.name || ''} ${rec.date || date}「${label}」的點工紀錄？`)) return
    const result = store.deleteLog(groupId, rec.date || date, rec.siteName || siteName, rec.id)
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '刪除失敗' })
      return
    }
    setEditId('')
    setEntriesByName({})
    setCount('')
    setNote('')
    setLogs(store.getLogs())
    setMessage({ type: 'success', text: `已刪除 ${date}` })
  }

  const groupLogs = useMemo(() => {
    return logs
      .filter((r) => String(r.groupId) === groupId)
      .slice()
      .sort(
        (a, b) =>
          String(b?.date || '').localeCompare(String(a?.date || '')) ||
          String(a?.siteName || '').localeCompare(String(b?.siteName || ''), 'zh-Hant')
      )
  }, [logs, groupId])

  const groupLogsByMonth = useMemo(() => {
    const map = new Map()
    groupLogs.forEach((r) => {
      const ym = String(r?.date || '').slice(0, 7)
      if (!/^\d{4}-\d{2}$/.test(ym)) return
      if (!map.has(ym)) map.set(ym, [])
      map.get(ym).push(r)
    })
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [groupLogs])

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

  const togglePersonSettled = (r, name, settled) => {
    const date = String(r?.date || '').slice(0, 10)
    const y = Number(date.slice(0, 4))
    const mo = Number(date.slice(5, 7))
    const res = setSpotWorkSiteSettled(
      y,
      mo,
      r.groupId,
      name,
      normalizeSite(r.siteName),
      settled,
      settleKey,
      date
    )
    if (!res.success) {
      setMessage({ type: 'error', text: res.message || '儲存失敗' })
      return
    }
    setSettleTick((t) => t + 1)
  }

  const stats = useMemo(
    () => (groupId ? store.getMonthStats(groupId, yearMonth) : null),
    [groupId, yearMonth, logs]
  )

  // 本機存檔後月報／收支要立刻重算（不能只等 realtime）
  const logsRefreshToken = useMemo(
    () =>
      logs
        .map((r) => {
          const ents = Array.isArray(r?.entries) ? r.entries : []
          const ot = ents.reduce((s, e) => s + (Number(e?.overtimeHours) || 0), 0)
          return `${r.id}:${r.updatedAt || ''}:${ents.length}:${ot}`
        })
        .join('|'),
    [logs]
  )

  const reportYear = Number(String(yearMonth || '').slice(0, 4)) || new Date().getFullYear()
  const reportMonth = Number(String(yearMonth || '').slice(5, 7)) || new Date().getMonth() + 1

  const monthReportBlock = (
    <SpotWorkMonthReport
      className="mb-4"
      store={store}
      settleKey={settleKey}
      ratesKey={ratesKey}
      year={reportYear}
      month={reportMonth}
      showMonthPicker
      yearMonthValue={yearMonth}
      onYearMonthChange={(v) => setYearMonth(v || currentYearMonth())}
      title="點工整月報表"
      hint={
        variant === 'hidden'
          ? '窗花隱藏點工，與行事曆點工登記分開統計。已結／未結與近期紀錄同步。'
          : '與案場月報同一套已結／未結，近期紀錄勾選會兩邊同步。'
      }
      emptyText="此月份尚無點工紀錄。"
      refreshToken={logsRefreshToken}
    />
  )

  const financeBlock = isAdmin ? (
    <SpotWorkFinancePanel
      className="mb-4"
      store={store}
      ratesKey={ratesKey}
      year={reportYear}
      month={reportMonth}
      yearMonthValue={yearMonth}
      onYearMonthChange={(v) => setYearMonth(v || currentYearMonth())}
      defaultOpen
      peopleMode={variant === 'hidden' ? 'people' : 'groups'}
      settleKey={settleKey}
      refreshToken={logsRefreshToken}
    />
  ) : null

  const flash = message && (
    <div
      className={`mb-4 rounded-lg border px-4 py-3 text-sm ${
        message.type === 'success'
          ? 'border-emerald-600/50 bg-emerald-950/30 text-emerald-200'
          : 'border-red-600/50 bg-red-950/30 text-red-200'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span>{message.text}</span>
        <button type="button" className="text-xs text-gray-400" onClick={() => setMessage(null)}>
          ✕
        </button>
      </div>
    </div>
  )

  if (showFinance && isAdmin) {
    return (
      <div className="max-w-3xl mx-auto text-cn-parchment">
        <div className="flex items-start justify-between gap-2 mb-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-cn-gold font-serif">
              {variant === 'hidden' ? '隱藏點工收支' : '點工收支'}
            </h1>
            <p className="text-cn-mist text-sm">
              {variant === 'hidden'
                ? '僅管理員 · 窗花隱藏點工，單價與點工登記、系統出工分開'
                : '僅管理員 · 點工登記，單價與隱藏點工、系統出工分開'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowFinance(false)}
            className="shrink-0 text-sm text-cn-gold hover:text-amber-200"
          >
            {variant === 'hidden' ? '回點工紀錄' : '回點工登記'}
          </button>
        </div>
        {flash}
        {financeBlock}
      </div>
    )
  }

  if (!group) {
    return (
      <div className="max-w-3xl mx-auto text-cn-parchment">
        <h1 className="text-xl sm:text-2xl font-bold text-cn-gold font-serif mb-1">
          {variant === 'hidden' ? '點工紀錄系統' : '點工登記'}
        </h1>
        <p className="text-cn-mist text-sm mb-4">
          {variant === 'hidden'
            ? '隱藏入口。先選公司／群組，進去後再新增人員與當日出工。'
            : '先選公司／群組，進去後再新增人員與當日出工。'}
        </p>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setShowFinance(true)}
            className="mb-4 w-full sm:w-auto px-4 py-2.5 rounded-lg border border-emerald-700/60 bg-emerald-950/30 text-emerald-200 font-semibold text-sm hover:bg-emerald-950/50"
          >
            點工收支
          </button>
        )}
        {dateFromQuery && (
          <p className="text-amber-200/90 text-sm mb-3 tabular-nums">行事曆帶入日期：{dateFromQuery.replace(/-/g, '/')}</p>
        )}
        {flash}
        <div className="rounded-xl border border-cn-gold/35 bg-cn-panel/40 p-4 sm:p-5 space-y-3">
          <div className="flex gap-2">
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addGroup())}
              placeholder="例如：A公司"
              className="flex-1 bg-gray-800 border border-gray-600 rounded px-3 py-2 text-white text-sm"
            />
            <button
              type="button"
              onClick={addGroup}
              className="shrink-0 px-3 py-2 rounded bg-gradient-to-b from-cyan-100 to-teal-300 text-cn-ink font-semibold text-sm"
            >
              新增群組
            </button>
          </div>
          {groups.length === 0 ? (
            <p className="text-gray-500 text-sm py-3">還沒有群組</p>
          ) : (
            <ul className="space-y-1.5">
              {groups.map((g) => (
                <li key={g.id} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditId('')
                      setSiteName(siteFromQuery || '')
                      setGroupId(g.id)
                    }}
                    className="flex-1 text-left rounded-lg border border-gray-600 bg-gray-900/50 px-3 py-2.5 hover:border-amber-500/50"
                  >
                    <span className="text-amber-100 font-medium">{m(g.name)}</span>
                    <span className="text-gray-500 text-xs ml-2">{(g.people || []).length} 人</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeGroup(g.id, g.name)}
                    className="shrink-0 text-xs text-rose-300 px-2 py-2"
                  >
                    刪除
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {monthReportBlock}
      </div>
    )
  }

  return (
    <div className="max-w-3xl mx-auto text-cn-parchment">
      <div className="flex items-start justify-between gap-2 mb-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-cn-gold font-serif">{m(group.name)}</h1>
          <p className="text-cn-mist text-sm">點工紀錄 · 上班時間與加班</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditId('')
            setGroupId('')
          }}
          className="shrink-0 text-sm text-cn-gold hover:text-amber-200"
        >
          回群組
        </button>
      </div>
      {flash}

      {isAdmin && (
        <button
          type="button"
          onClick={() => setShowFinance(true)}
          className="mb-4 px-3 py-2 rounded-lg border border-emerald-700/60 bg-emerald-950/30 text-emerald-200 text-sm hover:bg-emerald-950/50"
        >
          點工收支
        </button>
      )}
      {monthReportBlock}

      {variant !== 'hidden' && stats && (
        <div className="mb-4 rounded-xl border border-amber-700/40 bg-amber-950/20 p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h2 className="text-sm font-semibold text-cn-gold">整月統計</h2>
            <input
              type="month"
              value={yearMonth}
              onChange={(e) => setYearMonth(e.target.value || currentYearMonth())}
              className="bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white text-sm"
            />
          </div>
          <div className="grid grid-cols-3 gap-2 text-center mb-3">
            <div className="rounded bg-gray-900/50 px-2 py-2">
              <div className="text-[11px] text-gray-400">總工</div>
              <div className="text-amber-200 font-semibold tabular-nums">{stats.totalWork} 工</div>
            </div>
            <div className="rounded bg-gray-900/50 px-2 py-2">
              <div className="text-[11px] text-gray-400">總加班</div>
              <div className="text-red-300 font-semibold tabular-nums">{formatHours(stats.overtimeHours)} 小時</div>
            </div>
            <div className="rounded bg-gray-900/50 px-2 py-2">
              <div className="text-[11px] text-gray-400">出工日</div>
              <div className="text-gray-200 font-semibold tabular-nums">{stats.dayCount} 天</div>
            </div>
          </div>
          {stats.people.length === 0 ? (
            <p className="text-gray-500 text-xs">本月尚無具名出工</p>
          ) : (
            <ul className="space-y-1">
              {stats.people.map((p) => (
                <li key={p.name} className="flex justify-between gap-2 text-sm border-b border-gray-800/80 pb-1">
                  <span className="text-gray-200 truncate">{recording ? m(p.name) : p.name}</span>
                  <span className="shrink-0 tabular-nums text-gray-300">
                    {p.days} 天
                    {p.overtimeHours > 0 ? (
                      <span className="text-red-300 ml-2">加班 {formatHours(p.overtimeHours)} 小時</span>
                    ) : (
                      <span className="text-gray-500 ml-2">無加班</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="rounded-xl border border-cn-gold/35 bg-cn-panel/40 p-4 sm:p-5 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="text-cn-mist text-xs">日期</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value || todayDateStr())}
              className="w-full mt-1 bg-gray-800 border border-gray-600 rounded px-3 py-2 text-white"
            />
          </label>
          <label className="block">
            <span className="text-cn-mist text-xs">出工人數</span>
            <input
              type="number"
              min={0}
              step={1}
              value={count}
              onChange={(e) => setCount(e.target.value)}
              placeholder="幾個人"
              className="w-full mt-1 bg-gray-800 border border-gray-600 rounded px-3 py-2 text-white tabular-nums"
            />
          </label>
        </div>
        <label className="block">
          <span className="text-cn-mist text-xs">案場</span>
          <select
            value={siteName}
            onChange={(e) => changeSite(e.target.value)}
            className="w-full mt-1 bg-gray-800 border border-gray-600 rounded px-3 py-2 text-white"
          >
            <option value="">請選擇案場</option>
            {siteOptions.map((s) => (
              <option key={s} value={s}>
                {recording ? m(s) : s}
              </option>
            ))}
            {siteName && !siteOptions.includes(siteName) && (
              <option value={siteName}>{recording ? m(siteName) : siteName}</option>
            )}
          </select>
          {editingLogId &&
            !String(logs.find((r) => r.id === editingLogId)?.siteName || '').trim() && (
              <p className="text-amber-300/90 text-xs mt-1">此筆尚未選案場，請選擇後按「儲存當天紀錄」。</p>
            )}
        </label>
        <label className="block">
          <span className="text-cn-mist text-xs">預設上班時間（勾選人員時帶入）</span>
          <input
            type="time"
            value={defaultStart}
            onChange={(e) => setDefaultStart(e.target.value)}
            className="w-full mt-1 bg-gray-800 border border-gray-600 rounded px-3 py-2 text-white"
          />
        </label>

        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-cn-mist text-xs">出工有誰</span>
            <span className="text-amber-200 text-xs tabular-nums">已選 {selectedNames.length} 人</span>
          </div>
          <div className="max-h-[22rem] overflow-y-auto rounded-lg border border-gray-700 bg-gray-900/40 p-2 space-y-2">
            {roster.map((n) => {
              const on = !!entriesByName[n]
              const e = entriesByName[n]
              return (
                <div
                  key={n}
                  className={`rounded px-2 py-2 ${on ? 'bg-amber-900/30' : 'bg-transparent'}`}
                >
                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-1.5 min-w-0 flex-1 cursor-pointer text-sm">
                      <input type="checkbox" checked={on} onChange={() => toggleName(n)} className="accent-amber-500" />
                      <span className={`truncate ${on ? 'text-amber-100' : 'text-gray-300'}`}>
                        {recording ? m(n) : n}
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => removePerson(n)}
                      className="shrink-0 text-xs text-rose-300/90 hover:text-rose-200"
                    >
                      刪除
                    </button>
                  </div>
                  {on && (
                    <div className="mt-2 space-y-2 pl-6">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          className="accent-cyan-400"
                          checked={!!e.otOnly}
                          onChange={(ev) => {
                            if (ev.target.checked) {
                              // 勾「僅加班」：清掉預設 08:00，不算工，只填加班時數
                              patchEntry(n, {
                                otOnly: true,
                                startTime: '',
                                overtime: true,
                                overtimeHours: e.overtimeHours || ''
                              })
                            } else {
                              patchEntry(n, {
                                otOnly: false,
                                startTime: defaultStart,
                                overtime: false,
                                overtimeHours: ''
                              })
                            }
                          }}
                        />
                        <span className="text-xs text-cyan-200 font-semibold">僅加班（不算工）</span>
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block">
                          <span className="text-[10px] text-gray-400">上班時間</span>
                          <input
                            type="time"
                            value={e.otOnly ? '' : e.startTime || ''}
                            disabled={!!e.otOnly}
                            onChange={(ev) =>
                              patchEntry(n, {
                                startTime: ev.target.value,
                                otOnly: false
                              })
                            }
                            className="w-full mt-0.5 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white text-xs disabled:opacity-40"
                          />
                          {e.otOnly ? (
                            <span className="text-[10px] text-cyan-300/90">已停用 · 不算工</span>
                          ) : spotWorkDaysForStartTime(e.startTime, 0) < 1 ? (
                            <span className="text-[10px] text-amber-200/90">下午 1 點起算 0.5 工</span>
                          ) : null}
                        </label>
                        <label className="block">
                          <span className="text-[10px] text-gray-400">
                            {e.otOnly ? '加班時數' : '加班'}
                          </span>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            {!e.otOnly && (
                              <input
                                type="checkbox"
                                checked={!!e.overtime}
                                onChange={(ev) =>
                                  patchEntry(n, {
                                    overtime: ev.target.checked,
                                    overtimeHours: ev.target.checked ? e.overtimeHours || '' : ''
                                  })
                                }
                                className="accent-red-400"
                              />
                            )}
                            <input
                              type="number"
                              min={0}
                              step={0.5}
                              disabled={!e.otOnly && !e.overtime}
                              value={e.overtimeHours || ''}
                              onChange={(ev) =>
                                patchEntry(n, {
                                  overtimeHours: ev.target.value,
                                  overtime: true,
                                  ...(e.otOnly ? { startTime: '', otOnly: true } : {})
                                })
                              }
                              placeholder="小時"
                              className="flex-1 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white text-xs tabular-nums disabled:opacity-40"
                            />
                          </div>
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
            {roster.length === 0 && (
              <p className="text-gray-500 text-sm px-2 py-3">尚無名單，請在下方新增人員</p>
            )}
          </div>
          <div className="flex gap-2 mt-2">
            <input
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addPerson())}
              placeholder="輸入姓名後新增到此群組"
              className="flex-1 bg-gray-800 border border-gray-600 rounded px-3 py-2 text-white text-sm"
            />
            <button
              type="button"
              onClick={addPerson}
              className="shrink-0 px-3 py-2 rounded bg-gray-700 hover:bg-gray-600 text-sm text-white"
            >
              新增人員
            </button>
          </div>
        </div>

        <label className="block">
          <span className="text-cn-mist text-xs">備註（可空）</span>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full mt-1 bg-gray-800 border border-gray-600 rounded px-3 py-2 text-white text-sm"
          />
        </label>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={save}
            className="px-4 py-2 rounded-md bg-gradient-to-b from-cyan-100 to-teal-300 text-cn-ink font-semibold text-sm"
          >
            儲存當天紀錄
          </button>
          <button
            type="button"
            onClick={removeDay}
            className="px-4 py-2 rounded-md border border-rose-800/60 text-rose-300 text-sm hover:bg-rose-950/30"
          >
            刪除這天
          </button>
        </div>
      </div>

      <div className="mt-5 rounded-xl border border-gray-700 bg-gray-900/30 p-4">
        <h2 className="text-sm font-semibold text-cn-gold mb-2">近期紀錄（依月份）</h2>
        {groupLogsByMonth.length === 0 ? (
          <p className="text-gray-500 text-sm">還沒有點工紀錄</p>
        ) : (
          <div className="space-y-4">
            {groupLogsByMonth.map(([ym, rows]) => {
              const [yy, mm] = ym.split('-')
              const readonlyClosed = variant === 'hidden' && isSpotWorkReadonlyMonthClosed(ym)
              void settleTick
              return (
                <div key={ym}>
                  <div className="sticky top-0 z-[1] -mx-1 mb-1.5 px-1 py-1 bg-gray-900/95 border-b border-amber-800/40 text-amber-200 text-sm font-semibold tabular-nums flex items-center gap-2">
                    <span className="min-w-0 flex-1">
                      {yy}年{Number(mm)}月
                      <span className="text-gray-500 font-normal ml-2 text-xs">{rows.length} 筆</span>
                      {readonlyClosed && (
                        <span className="text-rose-300/90 font-normal ml-2 text-[10px] sm:text-xs">連結已關閉</span>
                      )}
                    </span>
                    {variant === 'hidden' && (
                      <button
                        type="button"
                        onClick={() => {
                          const label = `${yy}年${Number(mm)}月`
                          if (readonlyClosed) {
                            if (!window.confirm(`恢復「${label}」在唯讀連結的顯示？`)) return
                            setSpotWorkReadonlyMonthClosed(ym, false)
                          } else {
                            if (!window.confirm(`關閉「${label}」？關閉後唯讀連結不再顯示該月明細。`)) return
                            setSpotWorkReadonlyMonthClosed(ym, true)
                          }
                          setSettleTick((t) => t + 1)
                        }}
                        className={`shrink-0 px-2 py-0.5 rounded text-xs font-normal border ${
                          readonlyClosed
                            ? 'border-amber-700/60 text-amber-200 hover:bg-amber-950/40'
                            : 'border-gray-600 text-gray-300 hover:border-rose-700/70 hover:text-rose-200 hover:bg-rose-950/40'
                        }`}
                      >
                        {readonlyClosed ? '恢復連結顯示' : '關閉連結顯示'}
                      </button>
                    )}
                  </div>
                  <ul className="space-y-1">
                    {rows.map((r) => {
                      const ot = (r.entries || []).reduce((s, e) => s + (Number(e.overtimeHours) || 0), 0)
                      const people = logPeople(r)
                      const settledCount = people.filter((name) => isPersonSettled(r, name)).length
                      const allSettled = people.length > 0 && settledCount === people.length
                      const noneSettled = settledCount === 0
                      const open = openSettleId === r.id
                      return (
                        <li key={r.id} className="rounded">
                          <div className="flex items-start gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              loadDate(groupId, r.date, r.siteName || '', r.id)
                              setOpenSettleId(open ? '' : r.id)
                            }}
                            className={`min-w-0 flex-1 text-left rounded px-2 py-1.5 text-sm hover:bg-gray-800/80 ${
                              r.id === editingLogId
                                ? 'bg-amber-950/40 border border-amber-700/40'
                                : ''
                            }`}
                          >
                            <span className="text-amber-200 tabular-nums">{r.date}</span>
                            {r.siteName ? (
                              <span className="text-sky-300 ml-2">{recording ? m(r.siteName) : r.siteName}</span>
                            ) : (
                              <span className="text-amber-400/90 ml-2">未填案場</span>
                            )}
                            <span className="text-white font-medium ml-2">{r.count} 人</span>
                            {ot > 0 && (
                              <span className="text-red-300 ml-2">加班 {formatHours(ot)}h</span>
                            )}
                            {people.length > 0 && (
                              <span className="text-gray-400 ml-2 truncate">
                                {(recording ? people.map((n) => m(n)) : people).join('、')}
                              </span>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              loadDate(groupId, r.date, r.siteName || '', r.id)
                              setOpenSettleId(open ? '' : r.id)
                            }}
                            className="shrink-0 flex items-center gap-0.5 pt-1 pr-1"
                            title="點開後可每人勾選"
                          >
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] sm:text-xs border ${
                                noneSettled
                                  ? 'border-amber-700/60 bg-amber-950/40 text-amber-200'
                                  : 'border-gray-700 bg-gray-900/40 text-gray-500'
                              }`}
                            >
                              未結{!noneSettled && !allSettled ? ` ${people.length - settledCount}` : ''}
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
                              已結{settledCount > 0 && !allSettled ? ` ${settledCount}` : ''}
                            </span>
                          </button>
                          </div>
                          {open && (
                            <ul className="ml-2 mr-1 mb-1 mt-0.5 rounded border border-gray-800 bg-gray-950/40 px-2 py-1 space-y-0.5">
                              {people.length === 0 ? (
                                <li className="text-gray-500 text-[11px] py-1">這筆沒有具名人員</li>
                              ) : (
                                people.map((name) => {
                                  const settled = isPersonSettled(r, name)
                                  return (
                                    <li key={name} className="flex items-center gap-2 py-0.5">
                                      <span className="min-w-0 flex-1 truncate text-gray-200 text-[12px] sm:text-sm">
                                        {recording ? m(name) : name}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          togglePersonSettled(r, name, false)
                                        }}
                                        className={`px-1.5 py-0.5 rounded text-[10px] sm:text-xs border ${
                                          settled
                                            ? 'border-gray-700 bg-gray-900/40 text-gray-500'
                                            : 'border-amber-700/60 bg-amber-950/40 text-amber-200'
                                        }`}
                                      >
                                        未結
                                      </button>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          togglePersonSettled(r, name, true)
                                        }}
                                        className={`px-1.5 py-0.5 rounded text-[10px] sm:text-xs border ${
                                          settled
                                            ? 'border-emerald-700/60 bg-emerald-950/50 text-emerald-300'
                                            : 'border-gray-700 bg-gray-900/40 text-gray-500'
                                        }`}
                                      >
                                        已結
                                      </button>
                                    </li>
                                  )
                                })
                              )}
                            </ul>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
