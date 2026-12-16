import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { getCurrentUser, getCurrentUserRole } from '../utils/authStorage'
import { getDisplayNameForAccount } from '../utils/displayName'
import { useRecordingMode } from '../contexts/RecordingModeContext'
import { maskForRecording as m } from '../utils/recordingModeMask'
import {
  getDropdownOptionsByCategory,
  findBoundAccountForDisplayName,
  getDisplayNamesForAccount,
  addDropdownOption,
  deleteDropdownOption,
  setDropdownSiteContractorCheckIn,
  getContractorCheckInSiteNames
} from '../utils/dropdownStorage'

const WORK_REPORT_SITE_CATEGORY = 'work_report_sites'
import {
  getWorkReports,
  getWorkReportsForMonth,
  groupWorkReportsByDate,
  calcWorkReportHours,
  deleteWorkReport,
  updateWorkReport,
  registerWorkReportTime,
  formatWorkReportTimeLabel,
  isWorkReportTimeFilled,
  formatContractorPersonName,
  parseWorkReportBaseName,
  getWorkReportRowTotalHours,
  parseWorkReportHeadcount,
  getWorkReportStatsPersonKey,
  groupWorkReportRowsForDisplay,
  isWorkReportContractorName,
  getWorkReportRowShiftSummary,
  formatWorkReportHours,
  getPersonSitesMapForDate,
  findWorkReportTimeOverlap,
  healDuplicateWorkReports,
  normalizeWorkReportSiteKey
} from '../utils/workReportStorage'
import { getUsers } from '../utils/storage'
import { isSupabaseEnabled as isAuthSupabase } from '../utils/authSupabase'
import { getSupabaseClient } from '../utils/supabaseClient'
import { useRealtimeKeys } from '../contexts/SyncContext'
import { getOvertimeApplicationsByWorkReportRowId, ensureWorkReportOvertimeApplication } from '../utils/overtimeApplicationStorage'
import SpotWorkFinancePanel from '../components/SpotWorkFinancePanel'
import { WORK_REPORT_RATES_KEY } from '../utils/spotWorkStorage'
import { workReportFinanceStore } from '../utils/workReportFinanceStore'

function WorkReportShiftSummary({ summary, className = '' }) {
  if (!summary || (summary.totalHeadcount == null && summary.headcount == null)) {
    return <span className="text-gray-500">—</span>
  }
  const n = summary.totalHeadcount ?? summary.headcount
  const ot = summary.totalOvertimeHours ?? 0
  const underN = summary.underHeadcount ?? 0
  const underHours = summary.underActualHours ?? 0
  const underPer = summary.underPerPersonHours ?? 0
  if (summary.continuationOt) {
    return (
      <div className={`text-right tabular-nums ${className}`}>
        <div className="text-cyan-200/90 font-semibold">接續加班</div>
        {ot > 0 ? (
          <div className="text-red-400/90 text-xs mt-0.5 font-medium">
            緊急入場時數 {formatWorkReportHours(ot)} 小時
          </div>
        ) : (
          <div className="text-gray-500 text-xs mt-0.5">待填完整時間</div>
        )}
      </div>
    )
  }
  // 單人且未滿 8 小時：直接顯示時數，不顯示「出工 1 人」
  if (n === 1 && summary.hasUnderHours) {
    const hrs = underPer || underHours
    return (
      <div className={`text-right tabular-nums ${className}`}>
        <div className="text-orange-300/90 font-semibold">{formatWorkReportHours(hrs)} 小時</div>
      </div>
    )
  }
  return (
    <div className={`text-right tabular-nums ${className}`}>
      <div className="text-amber-200/90 font-semibold">出工 {n} 人</div>
      {summary.hasOvertime && (
        <div className="text-red-400/90 text-xs mt-0.5 font-medium">
          緊急入場時數 {formatWorkReportHours(ot)} 小時
        </div>
      )}
      {summary.hasUnderHours && !summary.hasOvertime && n > 1 && (
        <div className="text-orange-300/90 text-xs mt-0.5 font-medium">
          {underN} 人未滿 8 小時（共 {formatWorkReportHours(underHours)} 小時）
        </div>
      )}
      {!summary.hasOvertime && !summary.hasUnderHours && (
        <div className="text-gray-500 text-xs mt-0.5">滿 8 小時</div>
      )}
    </div>
  )
}



const pad2 = (n) => String(n).padStart(2, '0')
const HOUR_OPTIONS_24 = Array.from({ length: 24 }, (_, i) => pad2(i))
const MINUTE_OPTIONS = Array.from({ length: 60 }, (_, i) => pad2(i))

function parseTime24(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim())
  if (!m) return { hour: '', minute: '' }
  const hour = pad2(Math.min(23, Math.max(0, parseInt(m[1], 10) || 0)))
  const minute = pad2(Math.min(59, Math.max(0, parseInt(m[2], 10) || 0)))
  return { hour, minute }
}

/** 24 小時制時分選擇（避免 type=time 在中文環境顯示上午/下午） */
function TimeInput24({ label, value, onChange, required, compact }) {
  const { hour, minute } = parseTime24(value)
  const selectClass = compact
    ? 'w-[4.25rem] min-w-0 bg-gray-700 border border-gray-600 rounded px-1 py-1 text-white text-xs tabular-nums'
    : 'flex-1 min-w-0 bg-gray-700 border border-gray-600 rounded px-2 py-2 text-white text-sm tabular-nums'

  const setPart = (nextHour, nextMinute) => {
    if (nextHour !== '' && nextMinute !== '') onChange(`${nextHour}:${nextMinute}`)
    else onChange('')
  }

  const timeRow = (
    <div className={`flex items-center ${compact ? 'gap-1' : 'gap-2'}`}>
      <select
        value={hour}
        onChange={(e) => setPart(e.target.value, minute || '00')}
        className={selectClass}
        required={required}
        aria-label={`${label || '時間'} 時`}
      >
        <option value="">時</option>
        {HOUR_OPTIONS_24.map((h) => (
          <option key={h} value={h}>{h}</option>
        ))}
      </select>
      <span className="text-gray-400 font-mono">:</span>
      <select
        value={minute}
        onChange={(e) => setPart(hour || '00', e.target.value)}
        className={selectClass}
        required={required}
        aria-label={`${label || '時間'} 分`}
      >
        <option value="">分</option>
        {MINUTE_OPTIONS.map((m) => (
          <option key={m} value={m}>{m}</option>
        ))}
      </select>
    </div>
  )

  if (compact) return timeRow

  return (
    <div>
      <label className="block text-blue-300 text-sm mb-1">
        {label}
        <span className="text-gray-500 font-normal ml-1">（24小時制）</span>
      </label>
      {timeRow}
    </div>
  )
}

function todayStr() {
  const d = new Date()
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function collectResignedSnapshotSync() {
  const accounts = new Set()
  const names = new Set()
  ;(getUsers() || []).forEach((u) => {
    if (u?.role !== 'resigned') return
    const acc = String(u?.account || '').trim()
    const uname = String(u?.name || '').trim()
    if (acc) {
      accounts.add(acc)
      ;(getDisplayNamesForAccount(acc) || []).forEach((n) => {
        const t = String(n || '').trim()
        if (t) names.add(t)
      })
    }
    if (uname) names.add(uname)
  })
  return { accounts: [...accounts], names: [...names] }
}

function profileRowIsResigned(p) {
  const v = p?.is_resigned
  return v === true || v === 't' || v === 1
}

async function fetchResignedProfileIdentifiers() {
  const sb = getSupabaseClient()
  if (!sb) return []
  const { data, error } = await sb.rpc('get_resigned_profile_identifiers')
  if (error) {
    console.warn('fetchResignedProfileIdentifiers', error)
    return []
  }
  return Array.isArray(data) ? data : []
}

async function mergeSupabaseResignedIntoSnapshot(snap, userRole) {
  const accounts = new Set(snap.accounts)
  const names = new Set(snap.names)
  if (!isAuthSupabase()) return snap

  const addResignedRow = (p) => {
    const acc = String(p?.account || '').trim()
    if (acc) {
      accounts.add(acc)
      ;(getDisplayNamesForAccount(acc) || []).forEach((n) => {
        const t = String(n || '').trim()
        if (t) names.add(t)
      })
    }
    const dn = String(p?.display_name || '').trim()
    if (dn) names.add(dn)
  }

  try {
    const rows = await fetchResignedProfileIdentifiers()
    ;(rows || []).forEach(addResignedRow)
  } catch (_) {}

  return { accounts: [...accounts], names: [...names] }
}

function isResignedPersonName(name, snap) {
  const t = String(name || '').trim()
  if (!t || !snap) return false
  const accounts = new Set(snap.accounts || [])
  const names = new Set(snap.names || [])
  if (names.has(t) || accounts.has(t)) return true
  const bound = findBoundAccountForDisplayName(t)
  if (bound && accounts.has(bound)) return true
  const user = (getUsers() || []).find((u) => String(u?.name || '').trim() === t)
  return user?.role === 'resigned'
}

function getParticipantNames(snap) {
  const seen = new Set()
  const names = []
  const add = (n) => {
    const t = String(n || '').trim()
    if (!t || seen.has(t) || isResignedPersonName(t, snap)) return
    seen.add(t)
    names.push(t)
  }
  const addFromOptions = (options) => {
    const accSet = new Set(snap.accounts || [])
    ;(options || []).forEach((opt) => {
      const bound = String(opt?.boundAccount || '').trim()
      if (bound && accSet.has(bound)) return
      add(opt?.value)
    })
  }
  addFromOptions(getDropdownOptionsByCategory('participants'))
  addFromOptions(getDropdownOptionsByCategory('responsible_persons'))
  return names.sort((a, b) => a.localeCompare(b, 'zh-Hant'))
}

function getSiteNameOptions() {
  return getContractorCheckInSiteNames()
}

function DayRegisterTable({ rows, labelName, userRole, onDelete, onSaveTimes }) {
  const isAdmin = userRole === 'admin'
  const [editingId, setEditingId] = useState(null)
  const [editArrival, setEditArrival] = useState('')
  const [editDeparture, setEditDeparture] = useState('')
  const [editContinuation, setEditContinuation] = useState(false)

  const startEdit = (row) => {
    setEditingId(row.id)
    setEditArrival(row.arrivalTime || '')
    setEditDeparture(row.departureTime || '')
    setEditContinuation(!!row.continuationOt)
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditArrival('')
    setEditDeparture('')
    setEditContinuation(false)
  }

  const saveEdit = (row) => {
    if (!isWorkReportTimeFilled(editArrival) && !isWorkReportTimeFilled(editDeparture)) return
    onSaveTimes(row.id, {
      arrivalTime: editArrival,
      departureTime: editDeparture,
      continuationOt: editContinuation
    })
    cancelEdit()
  }

  if (!rows?.length) return null
  return (
    <div className="rounded-lg border border-gray-600/80 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse min-w-[520px]">
          <thead>
            <tr className="border-b border-gray-700/60 text-left text-gray-500 text-xs">
              <th className="py-2 px-2 font-medium">案場</th>
              <th className="py-2 px-2 font-medium">{labelName}</th>
              <th className="py-2 px-2 font-medium">時間</th>
              <th className="py-2 px-2 font-medium text-right">工時</th>
              {isAdmin && <th className="py-2 px-2 font-medium w-28">操作</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const isEditing = editingId === row.id
              return (
                <tr key={row.id} className="border-b border-gray-700/40 align-top">
                  <td className="py-2 px-2 text-gray-400 text-xs">{m(row.siteName)}</td>
                  <td className="py-2 px-2 text-teal-100">
                    {m(row.personName)}
                    {row.continuationOt && !isEditing ? (
                      <span className="block text-[10px] text-cyan-300/90">接續加班</span>
                    ) : null}
                  </td>
                  <td className="py-2 px-2 text-cyan-200 tabular-nums text-xs min-w-[10rem]">
                    {isEditing ? (
                      <div className="space-y-2">
                        <TimeInput24 label="進廠" value={editArrival} onChange={setEditArrival} compact />
                        <TimeInput24 label="離廠" value={editDeparture} onChange={setEditDeparture} compact />
                        <label className="flex items-center gap-1.5 text-[11px] text-cyan-200 cursor-pointer">
                          <input
                            type="checkbox"
                            className="accent-cyan-400"
                            checked={editContinuation}
                            onChange={(e) => setEditContinuation(e.target.checked)}
                          />
                          接續加班
                        </label>
                      </div>
                    ) : (
                      formatWorkReportTimeLabel(row.arrivalTime, row.departureTime)
                    )}
                  </td>
                  <td className="py-2 px-2 text-right">
                    <WorkReportShiftSummary summary={getWorkReportRowShiftSummary(row)} className="text-xs" />
                  </td>
                  {isAdmin && (
                    <td className="py-2 px-2">
                      <div className="flex flex-col gap-1 items-end">
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              onClick={() => saveEdit(row)}
                              disabled={
                                !isWorkReportTimeFilled(editArrival) &&
                                !isWorkReportTimeFilled(editDeparture)
                              }
                              className="text-yellow-400 hover:text-yellow-300 text-xs disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              儲存
                            </button>
                            <button
                              type="button"
                              onClick={cancelEdit}
                              className="text-gray-400 hover:text-gray-200 text-xs"
                            >
                              取消
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => startEdit(row)}
                              className="text-cyan-400 hover:text-cyan-300 text-xs"
                            >
                              編輯
                            </button>
                            <button
                              type="button"
                              onClick={() => onDelete(row)}
                              className="text-red-400 hover:text-red-300 text-xs"
                            >
                              刪
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function WorkReport() {
  useRecordingMode()
  const location = useLocation()
  const [userRole, setUserRole] = useState(() => getCurrentUserRole())
  const [currentUser, setCurrentUser] = useState(() => getCurrentUser() || '')
  const [participantNames, setParticipantNames] = useState([])
  const [siteTick, setSiteTick] = useState(0)
  const siteOptions = useMemo(() => {
    void siteTick
    return getSiteNameOptions()
  }, [siteTick])

  const [date, setDate] = useState(() => {
    const fromCalendar = location.state?.date
    return typeof fromCalendar === 'string' && fromCalendar ? fromCalendar : todayStr
  })
  const [siteSelect, setSiteSelect] = useState('')
  const [laborNames, setLaborNames] = useState([])
  const [laborArrival, setLaborArrival] = useState('')
  const [laborDeparture, setLaborDeparture] = useState('')
  const [laborContinuationOt, setLaborContinuationOt] = useState(false)
  const [laborOpen, setLaborOpen] = useState(false)
  const [listsOpen, setListsOpen] = useState(false)
  const [newSiteName, setNewSiteName] = useState('')
  const [message, setMessage] = useState(null)
  const [adminEditRow, setAdminEditRow] = useState(null)
  const [adminEditArrival, setAdminEditArrival] = useState('')
  const [adminEditDeparture, setAdminEditDeparture] = useState('')
  const [adminEditContinuation, setAdminEditContinuation] = useState(false)

  const now = new Date()
  const [filterYear, setFilterYear] = useState(now.getFullYear())
  const [filterMonth, setFilterMonth] = useState(now.getMonth() + 1)
  const [monthRecords, setMonthRecords] = useState([])
  const [resignedSnapshot, setResignedSnapshot] = useState({ accounts: [], names: [] })
  const [flashDateKey, setFlashDateKey] = useState(null)
  const [showFinance, setShowFinance] = useState(false)
  const pendingJumpRef = useRef(null)

  const laborOpenRef = useRef(false)
  const pendingMonthRefreshRef = useRef(false)
  const occupiedFreezeRef = useRef(null)
  const participantNamesKeyRef = useRef('')

  const applyMonthRecords = useCallback(() => {
    setMonthRecords(getWorkReportsForMonth(filterYear, filterMonth))
  }, [filterYear, filterMonth])

  const refreshMonthRecords = useCallback(() => {
    // 勞務勾選面板開啟時先不刷新占用狀態，避免「已在xx」閃現造成格子重排、人名跳來跳去
    if (laborOpenRef.current) {
      pendingMonthRefreshRef.current = true
      return
    }
    applyMonthRecords()
  }, [applyMonthRecords])

  const setParticipantNamesStable = useCallback((next) => {
    const list = Array.isArray(next) ? next : []
    const key = list.join('\u0001')
    if (key === participantNamesKeyRef.current) return
    participantNamesKeyRef.current = key
    setParticipantNames(list)
  }, [])

  const refetch = useCallback(async () => {
    const role = getCurrentUserRole()
    setUserRole(role)
    const user = getCurrentUser() || ''
    setCurrentUser(user)
    setSiteTick((t) => t + 1)
    let snap = collectResignedSnapshotSync()
    setResignedSnapshot(snap)
    setParticipantNamesStable(getParticipantNames(snap))
    if (!laborOpenRef.current) applyMonthRecords()
    else pendingMonthRefreshRef.current = true
    const sitesNow = getSiteNameOptions()
    setSiteSelect((prev) => {
      if (!prev) return ''
      if (!sitesNow.length) return prev
      return sitesNow.includes(prev) ? prev : ''
    })
    snap = await mergeSupabaseResignedIntoSnapshot(snap, role)
    setResignedSnapshot(snap)
    const nextNames = getParticipantNames(snap)
    setParticipantNamesStable(nextNames)
    // 只拿掉已不存在／離職者；面板開啟時完全不動勾選
    if (laborOpenRef.current) return
    setLaborNames((prev) => {
      if (!Array.isArray(prev) || prev.length === 0) return prev
      const valid = new Set(nextNames)
      const next = prev.filter((n) => valid.has(n))
      return next.length === prev.length ? prev : next
    })
  }, [applyMonthRecords, setParticipantNamesStable])

  // 出工資料變動：只刷新月資料，不要整頁 refetch（避免勾選名單跳來跳去）
  useRealtimeKeys(
    ['jiameng_work_reports', 'jiameng_overtime_applications'],
    refreshMonthRecords
  )
  useRealtimeKeys(
    ['jiameng_dropdown_options', 'jiameng_projects', 'jiameng_users'],
    refetch
  )

  useEffect(() => {
    try { healDuplicateWorkReports() } catch (_) {}
    refetch()
  }, [refetch])

  useEffect(() => {
    laborOpenRef.current = laborOpen
    if (laborOpen) {
      // 開啟當下凍結占用表，同步進來也不改格子
      if (!occupiedFreezeRef.current) {
        occupiedFreezeRef.current = getPersonSitesMapForDate(date)
      }
      return
    }
    occupiedFreezeRef.current = null
    if (pendingMonthRefreshRef.current) {
      pendingMonthRefreshRef.current = false
      applyMonthRecords()
    }
  }, [laborOpen, date, applyMonthRecords])

  useEffect(() => {
    const onFocus = () => {
      if (laborOpenRef.current) {
        pendingMonthRefreshRef.current = true
        return
      }
      refreshMonthRecords()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refreshMonthRecords])

  const resolvedSite = siteSelect.trim()

  const dayLaborRecords = useMemo(() => {
    const d = String(date || '').slice(0, 10)
    if (!d) return []
    const raw = getWorkReports({ date: d }).filter((r) => !isWorkReportContractorName(r.personName))
    // 同人同案場只留一列（A/B 各自登記造成的重複）
    return groupWorkReportRowsForDisplay(raw).map((g) => {
      const row = g.rows?.[0] || g.sourceRows?.[0]
      return {
        ...(row || {}),
        id: g.id || row?.id,
        siteName: g.siteName || row?.siteName,
        personName: g.personName || row?.personName,
        arrivalTime: g.arrivalTime ?? row?.arrivalTime,
        departureTime: g.departureTime ?? row?.departureTime
      }
    })
  }, [date, monthRecords])

  const laborPerHours = useMemo(
    () => calcWorkReportHours(laborArrival, laborDeparture),
    [laborArrival, laborDeparture]
  )

  const laborPreviewSummary = useMemo(() => {
    if (laborPerHours == null || laborNames.length === 0) return null
    return getWorkReportRowShiftSummary({
      arrivalTime: laborArrival,
      departureTime: laborDeparture,
      headcount: laborNames.length,
      personName: laborNames[0],
      continuationOt: laborContinuationOt
    })
  }, [laborPerHours, laborArrival, laborDeparture, laborNames, laborContinuationOt])

  const refreshMonthForDate = (dateStr) => {
    const d = new Date(`${dateStr}T00:00:00`)
    let y = filterYear
    let m = filterMonth
    if (!Number.isNaN(d.getTime())) {
      y = d.getFullYear()
      m = d.getMonth() + 1
      setFilterYear(y)
      setFilterMonth(m)
    }
    setMonthRecords(getWorkReportsForMonth(y, m))
  }

  const submitterMeta = {
    submittedBy: currentUser,
    submittedByName: getDisplayNameForAccount(currentUser) || currentUser
  }

  const handleSaveTimes = (id, times) => {
    const result = updateWorkReport(id, times)
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '儲存失敗' })
      return
    }
    if (result.record) ensureWorkReportOvertimeApplication(result.record, { replaceRejected: true })
    refreshMonthForDate(date)
    setMessage({ type: 'success', text: '已更新時間' })
  }

  const openAdminEditRow = (row) => {
    setAdminEditRow(row)
    setAdminEditArrival(row?.arrivalTime || '')
    setAdminEditDeparture(row?.departureTime || '')
    setAdminEditContinuation(!!row?.continuationOt)
  }

  const closeAdminEditRow = () => {
    setAdminEditRow(null)
    setAdminEditArrival('')
    setAdminEditDeparture('')
    setAdminEditContinuation(false)
  }

  const saveAdminEditRow = () => {
    if (!adminEditRow?.id) return
    if (!isWorkReportTimeFilled(adminEditArrival) && !isWorkReportTimeFilled(adminEditDeparture)) {
      setMessage({ type: 'error', text: '請至少填寫進廠或離廠時間' })
      return
    }
    handleSaveTimes(adminEditRow.id, {
      arrivalTime: adminEditArrival,
      departureTime: adminEditDeparture,
      continuationOt: adminEditContinuation
    })
    closeAdminEditRow()
  }

  const registerLaborEntry = () => {
    setMessage(null)
    const siteName = resolvedSite
    if (!siteName) {
      setMessage({ type: 'error', text: '請選擇案場' })
      return
    }
    const names = (laborNames || [])
      .map((n) => String(n).trim())
      .filter((n) => n && selectableLaborNames.includes(n))
    if (names.length === 0) {
      setMessage({ type: 'error', text: '請至少選擇一位可登記的承攬者' })
      return
    }
    if (!isWorkReportTimeFilled(laborArrival)) {
      setMessage({ type: 'error', text: '請填寫進廠時間' })
      return
    }
    const resigned = names.filter((n) => isResignedPersonName(n, resignedSnapshot))
    if (resigned.length > 0) {
      setMessage({ type: 'error', text: `不可填寫離職人員：${resigned.join('、')}` })
      return
    }
    for (const name of names) {
      const overlap = findWorkReportTimeOverlap(date, name, siteName, laborArrival, '')
      if (overlap) {
        setMessage({
          type: 'error',
          text: `「${name}」時段與「${overlap.siteName}」（${overlap.arrivalTime}–${overlap.departureTime}）重疊`
        })
        return
      }
    }
    for (const name of names) {
      const result = registerWorkReportTime('entry', {
        date,
        siteName,
        personName: name,
        arrivalTime: laborArrival,
        continuationOt: laborContinuationOt,
        ...submitterMeta
      })
      if (!result.success) {
        setMessage({ type: 'error', text: result.message || `「${name}」進廠登記失敗` })
        return
      }
      const rec = result.record || result.records?.[0]
      if (rec) ensureWorkReportOvertimeApplication(rec, { replaceRejected: true })
    }
    setLaborArrival('')
    refreshMonthForDate(date)
    setMessage({ type: 'success', text: `已進廠登記：${names.join('、')}（${date}）` })
  }

  const registerLaborExit = () => {
    setMessage(null)
    const siteName = resolvedSite
    if (!siteName) {
      setMessage({ type: 'error', text: '請選擇案場' })
      return
    }
    const names = (laborNames || [])
      .map((n) => String(n).trim())
      .filter((n) => n && selectableLaborNames.includes(n))
    if (names.length === 0) {
      setMessage({ type: 'error', text: '請至少選擇一位可登記的承攬者' })
      return
    }
    if (!isWorkReportTimeFilled(laborDeparture)) {
      setMessage({ type: 'error', text: '請填寫離廠時間' })
      return
    }
    for (const name of names) {
      const overlap = findWorkReportTimeOverlap(date, name, siteName, '', laborDeparture)
      if (overlap) {
        setMessage({
          type: 'error',
          text: `「${name}」時段與「${overlap.siteName}」（${overlap.arrivalTime}–${overlap.departureTime}）重疊`
        })
        return
      }
    }
    for (const name of names) {
      const result = registerWorkReportTime('exit', {
        date,
        siteName,
        personName: name,
        departureTime: laborDeparture,
        continuationOt: laborContinuationOt,
        ...submitterMeta
      })
      if (!result.success) {
        setMessage({ type: 'error', text: result.message || `「${name}」離廠登記失敗` })
        return
      }
      const rec = result.record || result.records?.[0]
      if (rec) ensureWorkReportOvertimeApplication(rec, { replaceRejected: true })
    }
    setLaborDeparture('')
    refreshMonthForDate(date)
    setMessage({ type: 'success', text: `已離廠登記：${names.join('、')}（${date}）` })
  }

  const occupiedSitesByPerson = useMemo(() => {
    void monthRecords
    if (laborOpen && occupiedFreezeRef.current) return occupiedFreezeRef.current
    const live = getPersonSitesMapForDate(date)
    if (laborOpen) {
      occupiedFreezeRef.current = live
      return live
    }
    return live
  }, [date, monthRecords, laborOpen])

  // 同一天可跨案場登記；同案場同名仍合併。名單皆可選。
  const selectableLaborNames = useMemo(() => participantNames.slice(), [participantNames])

  // 不在 selectable 變化時自動清勾選：鎖定者以 disabled 處理即可，避免同步時勾選閃爍

  const laborCanEntry =
    !!resolvedSite &&
    laborNames.length > 0 &&
    isWorkReportTimeFilled(laborArrival)
  const laborCanExit =
    !!resolvedSite &&
    laborNames.length > 0 &&
    isWorkReportTimeFilled(laborDeparture)

  const addSiteToList = () => {
    const v = newSiteName.trim()
    if (!v) return
    const result = addDropdownOption(v, WORK_REPORT_SITE_CATEGORY)
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '新增案場失敗' })
      return
    }
    setSiteTick((t) => t + 1)
    setSiteSelect(v)
    setNewSiteName('')
    setMessage({ type: 'success', text: `已新增案場「${v}」` })
  }

  const removeSiteFromList = (opt) => {
    const name = String(opt?.value || '').trim()
    const id = String(opt?.id || '').trim()
    if (!name || !id) return
    if (!window.confirm(`確定要刪除案場「${name}」嗎？\n（選單將不再顯示此案場，既有出工紀錄不受影響）`)) return
    const result = deleteDropdownOption(id)
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '刪除案場失敗' })
      return
    }
    setSiteTick((t) => t + 1)
    if (siteSelect === name) setSiteSelect('')
    setMessage({ type: 'success', text: `已刪除案場「${name}」` })
  }

  const siteDropdownRecords = useMemo(() => {
    void siteOptions
    return (getDropdownOptionsByCategory(WORK_REPORT_SITE_CATEGORY) || [])
      .map((o) => ({
        id: o.id,
        value: String(o?.value || '').trim(),
        contractorCheckIn: o?.contractorCheckIn !== false
      }))
      .filter((o) => o.value)
      .sort((a, b) => a.value.localeCompare(b.value, 'zh-Hant'))
  }, [siteOptions])

  const toggleSiteContractorCheckIn = (opt, checked) => {
    const result = setDropdownSiteContractorCheckIn(opt.id, checked)
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '更新失敗' })
      return
    }
    setSiteTick((t) => t + 1)
    setMessage({
      type: 'success',
      text: checked
        ? `「${opt.value}」已加入啟用案場（訂餐、出工登記等選單）`
        : `「${opt.value}」已從啟用案場移除`
    })
  }

  const handleDelete = (row) => {
    const isAdmin = userRole === 'admin'
    const isOwner = String(row?.submittedBy || '') === String(currentUser || '')
    if (!isAdmin && !isOwner) {
      setMessage({ type: 'error', text: '僅能刪除自己送出的紀錄' })
      return
    }
    if (!window.confirm(`確定刪除此筆？\n${row.date} ${m(row.siteName)} ${m(row.personName)}`)) return
    const result = deleteWorkReport(row.id)
    if (!result.success) {
      setMessage({ type: 'error', text: result.message || '刪除失敗' })
      return
    }
    refreshMonthForDate(row.date || date)
  }

  const recordsByDate = useMemo(() => groupWorkReportsByDate(monthRecords), [monthRecords])

  const sortedDateKeys = useMemo(
    () => [...recordsByDate.keys()].sort((a, b) => b.localeCompare(a)),
    [recordsByDate]
  )

  useEffect(() => {
    const pending = pendingJumpRef.current
    if (!pending?.date) return
    if (!sortedDateKeys.includes(pending.date)) return
    const el = document.getElementById(`work-report-day-${pending.date}`)
    if (!el) return

    pendingJumpRef.current = null
    const scrollTimer = window.setTimeout(() => {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      if (pending.siteName) {
        const siteEl = el.querySelector(`[data-site-key="${pending.siteName}"]`)
        siteEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      }
      if (pending.rowId) {
        const rowEl = el.querySelector(`[data-row-id="${pending.rowId}"]`)
        rowEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      }
    }, 100)
    const flashTimer = window.setTimeout(() => setFlashDateKey(null), 3500)
    return () => {
      window.clearTimeout(scrollTimer)
      window.clearTimeout(flashTimer)
    }
  }, [sortedDateKeys, monthRecords, filterYear, filterMonth, flashDateKey])

  const personMonthTotals = useMemo(() => {
    const map = new Map()
    monthRecords.forEach((row) => {
      const person = getWorkReportStatsPersonKey(row?.personName)
      if (!person) return
      const shift = getWorkReportRowShiftSummary(row)
      if (!shift) return
      const prev = map.get(person) || {
        fullDays: 0,
        overtimeHours: 0,
        underHours: 0
      }
      prev.fullDays += shift.fullDayHeadcount || 0
      prev.overtimeHours += shift.totalOvertimeHours || 0
      prev.underHours += shift.underActualHours || 0
      map.set(person, prev)
    })
    const round = (x) => Math.round(x * 10) / 10
    return [...map.entries()]
      .map(([personName, agg]) => {
        const baseDays = agg.fullDays
        const totalUnder = agg.underHours
        const carryDays = Math.floor((totalUnder + 1e-9) / 8)
        const remainUnder = round(Math.max(0, totalUnder - carryDays * 8))
        return {
          personName,
          fullDays: baseDays + carryDays,
          baseDays,
          carryDays,
          overtimeHours: round(agg.overtimeHours),
          underHours: remainUnder
        }
      })
      .sort(
        (a, b) =>
          b.fullDays - a.fullDays ||
          b.overtimeHours - a.overtimeHours ||
          a.personName.localeCompare(b.personName, 'zh-Hant')
      )
  }, [monthRecords])

  const financeYearMonth = `${filterYear}-${String(filterMonth).padStart(2, '0')}`

  if (showFinance && userRole === 'admin') {
    return (
      <div className="max-w-3xl mx-auto text-white">
        <div className="flex items-start justify-between gap-2 mb-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-yellow-400">出工收支</h1>
            <p className="text-gray-400 text-sm">僅管理員 · 依入廠出工計算，單價與點工、隱藏點工分開。規則與點工收支相同。</p>
          </div>
          <button
            type="button"
            onClick={() => setShowFinance(false)}
            className="shrink-0 text-sm text-yellow-400 hover:text-amber-200"
          >
            回入廠申請
          </button>
        </div>
        <SpotWorkFinancePanel
          className="mb-4"
          store={workReportFinanceStore}
          ratesKey={WORK_REPORT_RATES_KEY}
          year={filterYear}
          month={filterMonth}
          yearMonthValue={financeYearMonth}
          onYearMonthChange={(v) => {
            const s = String(v || '').slice(0, 7)
            const y = Number(s.slice(0, 4))
            const mo = Number(s.slice(5, 7))
            if (y > 0) setFilterYear(y)
            if (mo >= 1 && mo <= 12) setFilterMonth(mo)
          }}
          defaultOpen
          title="出工收支（僅管理員）"
          peopleMode="groups"
        />
      </div>
    )
  }

  return (
    <div className="max-w-5xl mx-auto text-white">
      <div className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-yellow-400">入廠申請</h1>
            <p className="text-gray-400 text-sm mt-1">
              先選擇案場（預設空白），再勾選當日人員。同一人可跨案場。早上在 A 出工、下午到 B 加班時，B 請勾「接續加班」（不算第二工，時數全部送緊急入場）。超過 8 小時或接續加班會自動送出緊急入場申請，由管理員審核。承攬商出工請使用承攬商簽到頁。非下午抵達扣 1 小時午休。
            </p>
          </div>
          {userRole === 'admin' && (
            <button
              type="button"
              onClick={() => setShowFinance(true)}
              className="shrink-0 px-3 py-2 rounded-lg border border-emerald-700/60 bg-emerald-950/30 text-emerald-200 text-sm hover:bg-emerald-950/50"
            >
              出工收支
            </button>
          )}
        </div>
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

      <div className="rounded-xl border border-gray-700 bg-gray-800/60 p-4 sm:p-6 space-y-5 mb-8">
        <div>
          <label className="block text-blue-300 text-sm mb-1">日期</label>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full sm:w-auto bg-gray-700 border border-gray-600 rounded px-3 py-2 text-white"
          />
        </div>

        <div className="rounded-lg border border-gray-600/80 overflow-hidden">
          <button
            type="button"
            onClick={() => setListsOpen((v) => !v)}
            className="w-full flex items-center justify-between gap-2 px-4 py-2.5 text-left hover:bg-gray-900/40"
          >
            <span className="text-gray-300 text-sm">常用清單（案場）</span>
            <span className="text-gray-500 text-xs">{listsOpen ? '收合 ▲' : '展開 ▼'}</span>
          </button>
          {listsOpen && (
            <div className="px-4 pb-4 pt-2 space-y-4 border-t border-gray-700/60">
              <div>
                <label className="block text-gray-400 text-xs mb-1">新增案場</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newSiteName}
                    onChange={(e) => setNewSiteName(e.target.value)}
                    placeholder="案場名稱"
                    className="flex-1 bg-gray-700 border border-gray-600 rounded px-3 py-2 text-white text-sm"
                  />
                  <button type="button" onClick={addSiteToList} className="shrink-0 px-3 py-2 rounded-lg border border-yellow-600/50 text-yellow-200 text-sm hover:bg-yellow-950/30">
                    加入
                  </button>
                </div>
                {siteDropdownRecords.length > 0 && (
                  <div className="mt-2 space-y-1 max-h-48 overflow-y-auto">
                    <p className="text-gray-500 text-xs">已勾選的案場會出現在入廠申請、訂餐、承攬商出工等選單</p>
                    {siteDropdownRecords.map((opt) => (
                      <div
                        key={opt.id}
                        className="flex items-center justify-between gap-2 py-1.5 px-2 rounded bg-gray-800/70 border border-gray-700/60"
                      >
                        <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={opt.contractorCheckIn}
                            onChange={(e) => toggleSiteContractorCheckIn(opt, e.target.checked)}
                            className="shrink-0 rounded border-gray-500 bg-gray-700 text-teal-500 focus:ring-teal-500/40"
                          />
                          <span className="text-gray-200 text-sm truncate">{opt.value}</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => removeSiteFromList(opt)}
                          className="shrink-0 text-xs px-2 py-0.5 rounded bg-red-900/50 text-red-300 border border-red-700/50 hover:bg-red-800/60"
                        >
                          刪除
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div>
          <label className="block text-blue-300 text-sm mb-1">案場</label>
          <select
            value={siteSelect}
            onChange={(e) => setSiteSelect(e.target.value)}
            className="w-full bg-gray-700 border border-gray-600 rounded px-3 py-2 text-white"
          >
            <option value="">— 請選擇案場 —</option>
            {siteOptions.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>

        <div className="rounded-lg border border-yellow-700/40 overflow-hidden">
          <button
            type="button"
            onClick={() => setLaborOpen((v) => !v)}
            className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left hover:bg-yellow-950/20 transition-colors"
          >
            <span className="text-yellow-300/90 text-sm font-medium">勞務承攬者（登記即存當日）</span>
            <span className="text-gray-500 text-xs shrink-0">
              {laborOpen ? '收合 ▲' : '展開 ▼'}
              {dayLaborRecords.length > 0 ? ` · 本日 ${dayLaborRecords.length} 筆` : ''}
            </span>
          </button>
          {laborOpen && (
            <div className="px-4 pb-4 pt-2 space-y-4 border-t border-yellow-700/30">
              {dayLaborRecords.length > 0 && (
                <div>
                  <p className="text-xs text-gray-400 mb-2">{date} 已登記承攬者 {dayLaborRecords.length} 筆</p>
                  <DayRegisterTable
                    rows={dayLaborRecords}
                    labelName="姓名"
                    userRole={userRole}
                    onDelete={handleDelete}
                    onSaveTimes={handleSaveTimes}
                  />
                </div>
              )}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-gray-400 text-xs">承攬者（可多選）</label>
                  {participantNames.length > 0 && (
                    <div className="flex gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setLaborNames(selectableLaborNames.slice())}
                        className="text-yellow-300/80 hover:text-yellow-200"
                      >
                        全選
                      </button>
                      <span className="text-gray-600">|</span>
                      <button
                        type="button"
                        onClick={() => setLaborNames([])}
                        className="text-gray-400 hover:text-gray-200"
                      >
                        清除
                      </button>
                    </div>
                  )}
                </div>
                {participantNames.length === 0 ? (
                  <p className="text-gray-500 text-xs mt-1">尚無人員，請至下拉選單管理新增「參與人員」。</p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 bg-gray-900/30 border border-gray-700 rounded p-2">
                    {participantNames.map((n) => {
                      const checked = laborNames.includes(n)
                      const sites = occupiedSitesByPerson.get(n) || []
                      const otherSites = sites.filter(
                        (s) =>
                          !!resolvedSite &&
                          normalizeWorkReportSiteKey(s) !== normalizeWorkReportSiteKey(resolvedSite)
                      )
                      const atCurrent =
                        !!resolvedSite &&
                        sites.some(
                          (s) => normalizeWorkReportSiteKey(s) === normalizeWorkReportSiteKey(resolvedSite)
                        )
                      const hint = atCurrent
                        ? '本案場已登記'
                        : otherSites.length > 0
                          ? `另有${otherSites.map((s) => m(s)).join('、')}`
                          : ''
                      return (
                        <label
                          key={n}
                          className={`flex items-start gap-2 px-2 py-1.5 rounded text-sm select-none h-[2.75rem] overflow-hidden cursor-pointer ${
                            checked
                              ? 'bg-yellow-600/20 border border-yellow-500/50 text-yellow-100'
                              : 'border border-gray-700 text-gray-200 hover:bg-gray-800'
                          }`}
                          title={hint || undefined}
                        >
                          <input
                            type="checkbox"
                            className="accent-yellow-500 mt-0.5 shrink-0"
                            checked={checked}
                            onChange={(e) => {
                              setLaborNames((prev) =>
                                e.target.checked
                                  ? prev.includes(n) ? prev : [...prev, n]
                                  : prev.filter((x) => x !== n)
                              )
                            }}
                          />
                          <span className="min-w-0 leading-snug">
                            <span className="block truncate">{m(n)}</span>
                            <span className={`block text-[10px] truncate h-[14px] ${hint ? 'text-cyan-400/80' : 'text-transparent'}`}>
                              {hint || '占位'}
                            </span>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                )}
                {laborNames.length > 0 && (
                  <p className="text-yellow-300/80 text-xs mt-2">已選 {laborNames.length} 人：{laborNames.map((x) => m(x)).join('、')}</p>
                )}
              </div>
              <label className="flex items-start gap-2 cursor-pointer rounded border border-cyan-800/50 bg-cyan-950/20 px-3 py-2">
                <input
                  type="checkbox"
                  className="accent-cyan-400 mt-0.5"
                  checked={laborContinuationOt}
                  onChange={(e) => setLaborContinuationOt(e.target.checked)}
                />
                <span className="text-sm text-cyan-100">
                  接續加班（不算工）
                  <span className="block text-[11px] text-cyan-200/70">早上已在別的案場出工，這段只算緊急入場時數</span>
                </span>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <TimeInput24 label="進廠時間" value={laborArrival} onChange={setLaborArrival} />
                <TimeInput24 label="離廠時間" value={laborDeparture} onChange={setLaborDeparture} />
              </div>
              {laborPreviewSummary && <WorkReportShiftSummary summary={laborPreviewSummary} />}
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  onClick={registerLaborEntry}
                  disabled={!laborCanEntry}
                  className="flex-1 min-h-[44px] px-6 py-2.5 rounded-lg bg-yellow-600 hover:bg-yellow-500 text-gray-900 font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  進廠登記
                </button>
                <button
                  type="button"
                  onClick={registerLaborExit}
                  disabled={!laborCanExit}
                  className="flex-1 min-h-[44px] px-6 py-2.5 rounded-lg bg-amber-800 hover:bg-amber-700 text-white font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  離廠登記
                </button>
              </div>
            </div>
          )}
        </div>

      </div>


      <div className="rounded-xl border border-gray-700 bg-gray-800/40 p-4 sm:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-yellow-400">當月回報統計</h2>
            {userRole === 'admin' && (
              <p className="text-gray-500 text-xs mt-1">
                出工天 = 當日滿 8 小時計 1 天；未滿 8 小時的時數累計每滿 8 小時補 1 天，剩餘以「出工 X 小時」列出；緊急入場時數 = 超過 8 小時的時數。
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="block text-gray-400 text-xs mb-1">年</label>
              <input
                type="number"
                min={2020}
                max={2035}
                value={filterYear}
                onChange={(e) => setFilterYear(Number(e.target.value) || filterYear)}
                className="w-24 bg-gray-700 border border-gray-600 rounded px-2 py-2 text-white text-sm"
              />
            </div>
            <div>
              <label className="block text-gray-400 text-xs mb-1">月</label>
              <select
                value={filterMonth}
                onChange={(e) => setFilterMonth(Number(e.target.value))}
                className="bg-gray-700 border border-gray-600 rounded px-2 py-2 text-white text-sm"
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((mo) => (
                  <option key={mo} value={mo}>{mo} 月</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {userRole === 'admin' && personMonthTotals.length > 0 && (
          <div className="rounded-lg border border-cyan-800/40 bg-cyan-950/20 px-3 py-3">
            <h3 className="text-sm font-medium text-cyan-300 mb-2">當月個人總工時</h3>
            <div className="flex flex-wrap gap-2 text-sm">
              {personMonthTotals.map(
                ({ personName, fullDays, baseDays, carryDays, overtimeHours, underHours }) => (
                  <div
                    key={personName}
                    className="rounded border border-cyan-700/50 bg-gray-900/50 px-3 py-2 text-gray-200 min-w-[8rem]"
                  >
                    <div className="text-white font-semibold mb-1">{m(personName)}</div>
                    <div className="space-y-0.5 tabular-nums">
                      <div className="text-amber-200/90">
                        出工 <span className="font-semibold">{fullDays}</span> 天
                        {carryDays > 0 && (
                          <span className="text-cyan-300/80 text-xs ml-1">
                            （含未滿補 {carryDays} 天）
                          </span>
                        )}
                      </div>
                      {overtimeHours > 0 && (
                        <div className="text-red-400/90">
                          緊急入場時數 <span className="font-semibold">{formatWorkReportHours(overtimeHours)}</span> 小時
                        </div>
                      )}
                      {underHours > 0 && (
                        <div className="text-orange-300/90">
                          出工 <span className="font-semibold">{formatWorkReportHours(underHours)}</span> 小時
                        </div>
                      )}
                      {overtimeHours === 0 && underHours === 0 && fullDays === 0 && (
                        <div className="text-gray-500 text-xs">—</div>
                      )}
                    </div>
                  </div>
                )
              )}
            </div>
          </div>
        )}

        <div
          id="work-report-month-detail"
          className={userRole === 'admin' && personMonthTotals.length > 0 ? 'border-t border-gray-700 pt-4' : ''}
        >
          <h3 className="text-base font-semibold text-yellow-400/90 mb-3">當月明細</h3>
          {sortedDateKeys.length === 0 ? (
            <p className="text-gray-500 text-sm">尚無紀錄。</p>
          ) : (
            <div className="space-y-4">
              {sortedDateKeys.map((dateKey) => {
                const dayGroups = groupWorkReportRowsForDisplay(recordsByDate.get(dateKey) || [])
                const isFlashing = flashDateKey === dateKey
                return (
                  <div
                    key={dateKey}
                    id={`work-report-day-${dateKey}`}
                    className={`scroll-mt-24 rounded-xl border p-4 transition-colors duration-300 ${
                      isFlashing
                        ? 'border-amber-500/80 bg-amber-950/25 ring-2 ring-amber-500/50'
                        : 'border-gray-700/80 bg-gray-900/30'
                    }`}
                  >
                    <h4 className="text-sm font-semibold text-gray-100 mb-3 tabular-nums">{dateKey}</h4>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm border-collapse min-w-[560px]">
                        <thead>
                          <tr className="border-b border-gray-600 text-left text-gray-400">
                            <th className="py-2 pr-3 font-medium">案場</th>
                            <th className="py-2 pr-3 font-medium">姓名</th>
                            <th className="py-2 pr-3 font-medium" colSpan={2}>時間</th>
                            <th className="py-2 pr-3 font-medium text-right">工時</th>
                            <th className="py-2 pr-3 font-medium">填寫人</th>
                            <th className="py-2 font-medium text-right min-w-[5.5rem]">操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {dayGroups.map((group) => {
                            const isContractor = group.kind === 'contractor'
                            const primaryRowId = group.rows[0]?.id
                            return (
                              <tr
                                key={group.id}
                                data-site-key={group.siteName}
                                data-row-id={primaryRowId || undefined}
                                className="border-b border-gray-700/60"
                              >
                                <td className="py-2.5 pr-3 text-gray-200">{m(group.siteName)}</td>
                                <td className="py-2.5 pr-3 text-white">
                                  {m(group.personName)}
                                  {group.rows.some((r) => r.continuationOt) && (
                                    <span className="block text-cyan-300/90 text-xs mt-0.5">接續加班</span>
                                  )}
                                  {isContractor && group.batchCount > 1 && (
                                    <span className="block text-teal-300/80 text-xs mt-0.5">
                                      {group.batchCount} 批
                                    </span>
                                  )}
                                </td>
                                <td colSpan={2} className="py-2.5 pr-3 text-cyan-200 tabular-nums text-xs">
                                  {group.timeLabel}
                                </td>
                                <td className="py-2.5 pr-3 text-right font-medium">
                                  <WorkReportShiftSummary summary={group.shiftSummary} />
                                </td>
                                <td className="py-2.5 pr-3 text-gray-400 text-xs">
                                  {m(group.rows[0]?.submittedByName || group.rows[0]?.submittedBy || '—')}
                                </td>
                                <td className="py-2.5">
                                  <div className="flex flex-col gap-1 items-end">
                                    {group.rows.map((row) => {
                                      const ot = getWorkReportRowShiftSummary(row)?.totalOvertimeHours ?? 0
                                      const otApp = ot > 0
                                        ? (() => {
                                            const apps = getOvertimeApplicationsByWorkReportRowId(row.id).filter((a) => {
                                              const s = String(a?.status || 'pending')
                                              return s === 'pending' || s === 'approved'
                                            })
                                            return (
                                              apps.find((a) => String(a?.status || '') === 'approved') ||
                                              apps.find((a) => String(a?.status || 'pending') === 'pending') ||
                                              null
                                            )
                                          })()
                                        : null
                                      return (
                                        <div key={row.id} className="flex flex-wrap gap-2 justify-end items-center">
                                          {otApp ? (
                                            <span
                                              className={`text-xs px-1.5 py-0.5 rounded border ${
                                                otApp.status === 'approved'
                                                  ? 'border-emerald-600/50 bg-emerald-950/40 text-emerald-300'
                                                  : otApp.status === 'rejected'
                                                    ? 'border-red-600/50 bg-red-950/40 text-red-300'
                                                    : 'border-amber-600/50 bg-amber-950/40 text-amber-300'
                                              }`}
                                            >
                                              {otApp.status === 'approved' ? '已核准' : otApp.status === 'rejected' ? '已駁回' : '待審核'}
                                            </span>
                                          ) : null}
                                          {userRole === 'admin' && (
                                            <>
                                              <button
                                                type="button"
                                                onClick={() => openAdminEditRow(row)}
                                                className="text-cyan-400 hover:text-cyan-300 text-xs whitespace-nowrap"
                                              >
                                                編輯
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleDelete(row)}
                                                className="text-red-400 hover:text-red-300 text-xs whitespace-nowrap"
                                              >
                                                {group.rows.length > 1 ? '刪此批' : '刪除'}
                                              </button>
                                            </>
                                          )}
                                        </div>
                                      )
                                    })}
                                  </div>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {adminEditRow && userRole === 'admin' && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-gray-900 border border-gray-600 rounded-xl p-5 w-full max-w-sm space-y-4">
            <h3 className="text-lg font-semibold text-yellow-400">編輯登記時間</h3>
            <p className="text-gray-400 text-sm">
              {adminEditRow.date} · {m(adminEditRow.siteName)} · {m(adminEditRow.personName)}
            </p>
            <TimeInput24 label="進廠時間" value={adminEditArrival} onChange={setAdminEditArrival} />
            <TimeInput24 label="離廠時間" value={adminEditDeparture} onChange={setAdminEditDeparture} />
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                className="accent-cyan-400 mt-0.5"
                checked={adminEditContinuation}
                onChange={(e) => setAdminEditContinuation(e.target.checked)}
              />
              <span className="text-sm text-cyan-100">
                接續加班（不算工）
                <span className="block text-[11px] text-gray-400">整段時數改計緊急入場，不計出工</span>
              </span>
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={saveAdminEditRow}
                disabled={
                  !isWorkReportTimeFilled(adminEditArrival) &&
                  !isWorkReportTimeFilled(adminEditDeparture)
                }
                className="flex-1 min-h-[44px] rounded-lg bg-yellow-500 hover:bg-yellow-400 text-gray-900 font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
              >
                儲存
              </button>
              <button
                type="button"
                onClick={closeAdminEditRow}
                className="flex-1 min-h-[44px] rounded-lg bg-gray-600 hover:bg-gray-500 text-white font-semibold"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default WorkReport
