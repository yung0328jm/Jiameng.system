// 出工回報表單：獨立於行事曆，僅記錄案場／姓名／抵達／離場時間
import { syncKeyToSupabase } from './supabaseSync'
import { setLocalStorageItem } from './localStorageSafe'

const STORAGE_KEY = 'jiameng_work_reports'
let lastSaveErrorMessage = ''

/** 案場顯示／去重用：NFC＋空白統一，避免同案場因空白／字元差異拆成兩顆 chip */
export function normalizeWorkReportSiteKey(siteName) {
  return String(siteName || '')
    .normalize('NFC')
    .replace(/[\u3000\u00a0]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function loadAll() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const list = raw ? JSON.parse(raw) : []
    return (Array.isArray(list) ? list : []).filter((r) => !r?.deleted)
  } catch (e) {
    console.error('workReportStorage loadAll', e)
    return []
  }
}

function loadAllIncludingDeleted() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list : []
  } catch (e) {
    console.error('workReportStorage loadAllIncludingDeleted', e)
    return []
  }
}

function saveAll(list) {
  lastSaveErrorMessage = ''
  try {
    const val = JSON.stringify(Array.isArray(list) ? list : [])
    const wrote = setLocalStorageItem(STORAGE_KEY, val)
    if (!wrote.ok) {
      lastSaveErrorMessage = wrote.message || '寫入失敗'
      return false
    }
    syncKeyToSupabase(STORAGE_KEY, val)
    return true
  } catch (e) {
    console.error('workReportStorage saveAll', e)
    lastSaveErrorMessage = e?.message ? `寫入失敗：${e.message}` : '寫入失敗'
    return false
  }
}

function saveFailMessage(fallback) {
  return lastSaveErrorMessage || fallback
}

function timeToMinutes(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!m) return null
  const h = parseInt(m[1], 10)
  const min = parseInt(m[2], 10)
  if (h < 0 || h > 23 || min < 0 || min > 59) return null
  return h * 60 + min
}

/** 中午休息：工時跨越 12:00–13:00 才扣除（重疊區段，單位分鐘） */
const LUNCH_START_MIN = 12 * 60
const LUNCH_END_MIN = 13 * 60
/** 當日累積超過 8 小時視為加班 */
export const HOURS_PER_DAY = 8
/** @deprecated 請改用 HOURS_PER_DAY */
export const HOURS_PER_WORK_UNIT = HOURS_PER_DAY

/** 工作時段與 12:00–13:00 的重疊分鐘數 */
function calcLunchOverlapMin(arrivalMin, departureMin) {
  let dep = departureMin
  if (dep < arrivalMin) dep += 24 * 60
  const overlap = Math.min(dep, LUNCH_END_MIN) - Math.max(arrivalMin, LUNCH_START_MIN)
  return Math.max(0, overlap)
}

const roundHours = (hours) => Math.round(Number(hours) * 10) / 10

/**
 * 工時細項：抵達～離場扣午休；當日超過 8 小時起算加班
 * @returns {{ totalHours: number, dayHours: number, overtimeHours: number, lunchDeductHours: number, hasLunchDeduct: boolean, hasOvertime: boolean }|null}
 */
export function calcWorkReportHoursBreakdown(arrivalTime, departureTime) {
  const a = timeToMinutes(arrivalTime)
  const d = timeToMinutes(departureTime)
  if (a == null || d == null) return null

  let spanMin = d - a
  if (spanMin < 0) spanMin += 24 * 60

  const lunchMin = calcLunchOverlapMin(a, d)
  let workMin = spanMin - lunchMin
  if (workMin < 0) workMin = 0

  const totalHours = roundHours(workMin / 60)
  const dayHours = roundHours(Math.min(HOURS_PER_DAY, totalHours))
  const overtimeHours = roundHours(Math.max(0, totalHours - HOURS_PER_DAY))
  const lunchDeductHours = roundHours(lunchMin / 60)

  return {
    totalHours,
    dayHours,
    overtimeHours,
    lunchDeductHours,
    hasLunchDeduct: lunchMin > 0,
    hasOvertime: overtimeHours > 0
  }
}

/** 抵達～離場工時（小時）；離場早於抵達視為跨日；非下午抵達扣 1 小時午休 */
export function calcWorkReportHours(arrivalTime, departureTime) {
  const bd = calcWorkReportHoursBreakdown(arrivalTime, departureTime)
  return bd?.totalHours ?? null
}

export function formatWorkReportHours(hours) {
  const x = Number(hours)
  if (!Number.isFinite(x) || x < 0) return '—'
  if (Math.abs(x - Math.round(x)) < 1e-6) return `${Math.round(x)}`
  return String(x)
}

export function hoursToDayUnits(hours) {
  const x = Number(hours)
  if (!Number.isFinite(x) || x < 0) return null
  let days = Math.floor(x / HOURS_PER_DAY)
  let rem = Math.round((x - days * HOURS_PER_DAY) * 10) / 10
  if (rem >= HOURS_PER_DAY - 1e-6) {
    days += 1
    rem = 0
  }
  return { days, hours: rem }
}

/** @deprecated 請改用 hoursToDayUnits */
export function hoursToWorkUnits(hours) {
  const u = hoursToDayUnits(hours)
  if (!u) return null
  return { gong: u.days, hours: u.hours }
}

/** 格式：1 天 4 小時；僅小時則 4 小時；整天則 1 天 */
export function formatWorkReportDuration(hours) {
  const u = hoursToDayUnits(hours)
  if (!u) return '—'
  const { days, hours: h } = u
  const parts = []
  if (days > 0) parts.push(`${days} 天`)
  if (h > 0 || days === 0) {
    const hStr = formatWorkReportHours(h)
    if (hStr !== '—') parts.push(`${hStr} 小時`)
  }
  return parts.join(' ') || '0 小時'
}

/** 當日超過 8 小時視為加班（紅字） */
export function isWorkReportOvertime(hours) {
  const x = Number(hours)
  return Number.isFinite(x) && x > HOURS_PER_DAY
}

/** 接續加班：早上已在別的案場出工，這筆不算工，整段時數都是緊急入場 */
export function isWorkReportContinuationOt(row) {
  const v = row?.continuationOt
  return v === true || v === 1 || v === 'true' || v === '1'
}

/**
 * 單筆出工摘要：出工人數 ＋ 超過 8 小時的加班時數（不換算成天）
 * @param {{ arrivalTime?: string, departureTime?: string, personName?: string, headcount?: number }} row
 */
export function getWorkReportRowShiftSummary(row) {
  const bd = calcWorkReportHoursBreakdown(row?.arrivalTime, row?.departureTime)
  if (!bd) return null
  const headcount = parseWorkReportHeadcount(row?.personName, row?.headcount)
  if (isWorkReportContinuationOt(row)) {
    const totalOvertimeHours = roundHours(bd.totalHours * headcount)
    return {
      headcount: 0,
      continuationOt: true,
      perPersonHours: bd.totalHours,
      perPersonOvertimeHours: bd.totalHours,
      totalOvertimeHours,
      hasOvertime: totalOvertimeHours > 0,
      underHeadcount: 0,
      underActualHours: 0,
      underPerPersonHours: 0,
      hasUnderHours: false,
      fullDayHeadcount: 0
    }
  }
  const totalOvertimeHours = roundHours(bd.overtimeHours * headcount)
  const isUnderFull = bd.totalHours < HOURS_PER_DAY
  const underHeadcount = isUnderFull ? headcount : 0
  const underActualHours = isUnderFull ? roundHours(bd.totalHours * headcount) : 0
  const fullDayHeadcount = isUnderFull ? 0 : headcount
  return {
    headcount,
    continuationOt: false,
    perPersonHours: bd.totalHours,
    perPersonOvertimeHours: bd.overtimeHours,
    totalOvertimeHours,
    hasOvertime: totalOvertimeHours > 0,
    underHeadcount,
    underActualHours,
    underPerPersonHours: isUnderFull ? bd.totalHours : 0,
    hasUnderHours: isUnderFull,
    fullDayHeadcount
  }
}

/** 多筆合併（包商同日多批） */
export function aggregateWorkReportShiftSummary(rows) {
  const list = Array.isArray(rows) ? rows : []
  let totalHeadcount = 0
  let totalOvertimeHours = 0
  let underHeadcount = 0
  let underActualHours = 0
  let fullDayHeadcount = 0
  let summarized = 0
  let continuationRows = 0
  list.forEach((row) => {
    const s = getWorkReportRowShiftSummary(row)
    if (!s) return
    summarized += 1
    if (s.continuationOt) continuationRows += 1
    totalHeadcount += s.headcount
    totalOvertimeHours += s.totalOvertimeHours
    underHeadcount += s.underHeadcount
    underActualHours += s.underActualHours
    fullDayHeadcount += s.fullDayHeadcount
  })
  totalOvertimeHours = roundHours(totalOvertimeHours)
  underActualHours = roundHours(underActualHours)
  const underPerPersonHours = underHeadcount > 0 ? roundHours(underActualHours / underHeadcount) : 0
  return {
    totalHeadcount,
    totalOvertimeHours,
    hasOvertime: totalOvertimeHours > 0,
    underHeadcount,
    underActualHours,
    underPerPersonHours,
    hasUnderHours: underHeadcount > 0,
    fullDayHeadcount,
    continuationOt: summarized > 0 && continuationRows === summarized
  }
}

/**
 * 供 JSX 顯示：{ text, className }
 * @param {number|null|undefined} hours
 * @param {{ className?: string, overtimeClassName?: string }} [opts]
 */
/** 從 personName（如 小豪*2）或 headcount 欄位取得人數 */
export function parseWorkReportHeadcount(personName, headcountField) {
  const fromField = Number(headcountField)
  if (Number.isFinite(fromField) && fromField >= 1) return Math.floor(fromField)
  const m = /^(.+)\*(\d+)$/.exec(String(personName || '').trim())
  if (m) return Math.max(1, parseInt(m[2], 10) || 1)
  return 1
}

/** 包商顯示名去掉 *人數，例：小豪*2 → 小豪 */
export function parseWorkReportBaseName(personName) {
  const t = String(personName || '').trim()
  const m = /^(.+)\*(\d+)$/.exec(t)
  return m ? m[1].trim() : t
}

/** 是否為包商出工（名稱含 *人數） */
export function isWorkReportContractorName(personName) {
  return /\*\d+$/.test(String(personName || '').trim())
}

/** 統計用 key：包商依名稱合併，勞務承攬者用全名 */
export function getWorkReportStatsPersonKey(personName) {
  const t = String(personName || '').trim()
  if (!t) return ''
  return isWorkReportContractorName(t) ? parseWorkReportBaseName(t) : t
}

function workReportTimeScore(row) {
  return (isWorkReportTimeFilled(row?.arrivalTime) ? 1 : 0) + (isWorkReportTimeFilled(row?.departureTime) ? 1 : 0)
}

/** 多筆同人同案場合併進離廠時間：有值優先，較完整的那筆優先 */
export function mergeWorkReportRowTimes(rows) {
  const list = (Array.isArray(rows) ? rows : []).filter(Boolean)
  if (list.length === 0) return { arrivalTime: '', departureTime: '', primary: null }
  let primary = list[0]
  let best = workReportTimeScore(primary)
  list.forEach((r) => {
    const score = workReportTimeScore(r)
    const ta = Date.parse(r?.updatedAt || r?.createdAt || '') || 0
    const tb = Date.parse(primary?.updatedAt || primary?.createdAt || '') || 0
    if (score > best || (score === best && ta >= tb)) {
      primary = r
      best = score
    }
  })
  let arrivalTime = ''
  let departureTime = ''
  list.forEach((r) => {
    if (!arrivalTime && isWorkReportTimeFilled(r?.arrivalTime)) arrivalTime = String(r.arrivalTime).trim()
    if (!departureTime && isWorkReportTimeFilled(r?.departureTime)) departureTime = String(r.departureTime).trim()
  })
  if (!arrivalTime) arrivalTime = String(primary?.arrivalTime || '').trim()
  if (!departureTime) departureTime = String(primary?.departureTime || '').trim()
  return { arrivalTime, departureTime, primary }
}

function staffDedupeKey(row) {
  const d = String(row?.date || '').slice(0, 10)
  const site = normalizeWorkReportSiteKey(row?.siteName)
  const person = parseWorkReportBaseName(row?.personName) || String(row?.personName || '').trim()
  return `${d}\0${site}\0${person}`
}

/**
 * 同日同案場同姓名重複筆（A、B 各自登記造成 AABB）合併進較完整那筆，其餘 soft-delete
 * @param {Array} list 含已刪除
 */
export function collapseDuplicateWorkReports(list) {
  const arr = Array.isArray(list) ? list.slice() : []
  const groups = new Map()
  arr.forEach((r, i) => {
    if (r?.deleted) return
    // 包商 *人數 可同日多批，不強制併筆
    if (isWorkReportContractorName(r?.personName)) return
    const key = staffDedupeKey(r)
    if (!key.endsWith('\0') && key.split('\0').every(Boolean)) {
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(i)
    }
  })
  let changed = false
  const now = new Date().toISOString()
  groups.forEach((indices) => {
    if (indices.length < 2) return
    indices.sort((ia, ib) => {
      const sa = workReportTimeScore(arr[ia])
      const sb = workReportTimeScore(arr[ib])
      if (sb !== sa) return sb - sa
      return (Date.parse(arr[ib]?.updatedAt || arr[ib]?.createdAt || '') || 0) -
        (Date.parse(arr[ia]?.updatedAt || arr[ia]?.createdAt || '') || 0)
    })
    const keepI = indices[0]
    const mergedTimes = mergeWorkReportRowTimes(indices.map((i) => arr[i]))
    const keep = {
      ...arr[keepI],
      arrivalTime: mergedTimes.arrivalTime,
      departureTime: mergedTimes.departureTime,
      updatedAt: now
    }
    if (indices.some((i) => isWorkReportContinuationOt(arr[i]))) keep.continuationOt = true
    const before = JSON.stringify({
      a: arr[keepI]?.arrivalTime,
      d: arr[keepI]?.departureTime
    })
    const after = JSON.stringify({ a: keep.arrivalTime, d: keep.departureTime })
    if (before !== after) changed = true
    arr[keepI] = keep
    for (let j = 1; j < indices.length; j++) {
      const i = indices[j]
      if (arr[i]?.deleted) continue
      arr[i] = {
        ...arr[i],
        deleted: true,
        deletedAt: now,
        updatedAt: now,
        mergeInto: keep.id
      }
      changed = true
    }
  })
  return { list: arr, changed }
}

/** 讀取並治癒重複入廠列，寫回雲端 */
export function healDuplicateWorkReports() {
  try {
    const { list, changed } = collapseDuplicateWorkReports(loadAllIncludingDeleted())
    if (!changed) return false
    return saveAll(list)
  } catch (e) {
    console.error('healDuplicateWorkReports', e)
    return false
  }
}

/**
 * 當日明細：包商依「案場＋名稱」合併；一般人員同案場同名只顯示一列（避免 AABB）
 * @param {Array} rows
 */
export function groupWorkReportRowsForDisplay(rows) {
  const list = Array.isArray(rows) ? rows : []
  const contractorMap = new Map()
  const staffMap = new Map()

  for (const row of list) {
    const person = String(row?.personName || '').trim()
    if (!person) continue
    if (isWorkReportContractorName(person)) {
      const base = parseWorkReportBaseName(person)
      const site = normalizeWorkReportSiteKey(row?.siteName) || String(row?.siteName || '').trim()
      const key = `${site}\0${base}`
      if (!contractorMap.has(key)) {
        contractorMap.set(key, { kind: 'contractor', baseName: base, siteName: String(row?.siteName || '').trim() || site, rows: [] })
      }
      contractorMap.get(key).rows.push(row)
    } else {
      const base = parseWorkReportBaseName(person) || person
      const site = normalizeWorkReportSiteKey(row?.siteName) || String(row?.siteName || '').trim()
      const key = `${site}\0${base}`
      if (!staffMap.has(key)) {
        staffMap.set(key, {
          kind: 'single',
          baseName: person,
          siteName: String(row?.siteName || '').trim() || site,
          rows: []
        })
      }
      staffMap.get(key).rows.push(row)
    }
  }

  const contractorGroups = [...contractorMap.values()].map((g) => {
    const shiftSummary = aggregateWorkReportShiftSummary(g.rows)
    let totalHours = 0
    g.rows.forEach((r) => {
      const h = getWorkReportRowTotalHours(r)
      if (h != null) totalHours += h
    })
    const totalHeadcount = shiftSummary.totalHeadcount
    const times = g.rows.map((r) => ({
      arrivalTime: r.arrivalTime,
      departureTime: r.departureTime,
      headcount: parseWorkReportHeadcount(r.personName, r.headcount)
    }))
    const sameTime =
      times.length === 1 ||
      times.every(
        (t) =>
          t.arrivalTime === times[0].arrivalTime && t.departureTime === times[0].departureTime
      )
    return {
      kind: 'contractor',
      id: `cg_${g.siteName}_${g.baseName}_${g.rows.map((r) => r.id).join('_')}`,
      personName: g.baseName,
      siteName: g.siteName,
      rows: g.rows,
      totalHours: Math.round(totalHours * 10) / 10,
      totalHeadcount,
      shiftSummary,
      batchCount: g.rows.length,
      arrivalTime: sameTime ? times[0]?.arrivalTime : '',
      departureTime: sameTime ? times[0]?.departureTime : '',
      timeLabel: sameTime
        ? formatWorkReportTimeLabel(times[0]?.arrivalTime, times[0]?.departureTime)
        : `共 ${g.rows.length} 批`
    }
  })

  const singleGroups = [...staffMap.values()].map((g) => {
    const merged = mergeWorkReportRowTimes(g.rows)
    const primary = merged.primary || g.rows[0]
    const synthetic = {
      ...primary,
      arrivalTime: merged.arrivalTime,
      departureTime: merged.departureTime,
      continuationOt: g.rows.some((r) => isWorkReportContinuationOt(r))
    }
    // 同人重複列只算 1 人，用合併後時間算工時
    const shiftSummary = aggregateWorkReportShiftSummary([synthetic])
    return {
      kind: 'single',
      id: primary?.id || `sg_${g.siteName}_${g.baseName}`,
      personName: g.baseName,
      siteName: g.siteName,
      rows: [synthetic],
      sourceRows: g.rows,
      totalHours: getWorkReportRowTotalHours(synthetic),
      totalHeadcount: shiftSummary.totalHeadcount,
      shiftSummary,
      batchCount: 1,
      arrivalTime: merged.arrivalTime,
      departureTime: merged.departureTime,
      timeLabel: formatWorkReportTimeLabel(merged.arrivalTime, merged.departureTime)
    }
  })

  return [...contractorGroups, ...singleGroups].sort((a, b) =>
    String(a.personName || '').localeCompare(String(b.personName || ''), 'zh-Hant')
  )
}

/** 進廠／離廠時間顯示（可僅填一側） */
export function formatWorkReportTimeLabel(arrivalTime, departureTime) {
  const a = String(arrivalTime || '').trim()
  const d = String(departureTime || '').trim()
  if (a && d) return `${a}–${d}`
  if (a) return `${a}–（待離廠）`
  if (d) return `（待進廠）–${d}`
  return '—'
}

export function isWorkReportTimeFilled(hhmm) {
  return timeToMinutes(hhmm) != null
}

/**
 * 當日每人已登記的案場列表（可跨多案場；同案場仍合併為一筆）
 * @returns {Map<string, string[]>} person → site display names
 */
export function getPersonSitesMapForDate(date) {
  const d = String(date || '').trim().slice(0, 10)
  const map = new Map()
  if (!d) return map
  loadAll().forEach((r) => {
    if (String(r?.date || '').slice(0, 10) !== d) return
    const person = parseWorkReportBaseName(r?.personName)
    const raw = String(r?.siteName || '').trim()
    const siteKey = normalizeWorkReportSiteKey(raw)
    if (!person || !siteKey) return
    const prev = map.get(person) || []
    if (prev.some((s) => normalizeWorkReportSiteKey(s) === siteKey)) return
    map.set(person, [...prev, raw || siteKey])
  })
  return map
}

/** @deprecated 改用 getPersonSitesMapForDate；仍回傳每人「第一個案場」以相容舊呼叫 */
export function getPersonSiteMapForDate(date) {
  const map = new Map()
  getPersonSitesMapForDate(date).forEach((sites, person) => {
    if (sites?.[0]) map.set(person, sites[0])
  })
  return map
}

function normalizeIntervalMinutes(startMin, endMin) {
  let a = startMin
  let b = endMin
  if (b < a) b += 24 * 60
  return [a, b]
}

function workReportIntervalsOverlap(aStart, aEnd, bStart, bEnd) {
  const [a0, a1] = normalizeIntervalMinutes(aStart, aEnd)
  const [b0, b1] = normalizeIntervalMinutes(bStart, bEnd)
  return a0 < b1 && b0 < a1
}

function workReportPointInInterval(pointMin, startMin, endMin) {
  const [a0, a1] = normalizeIntervalMinutes(startMin, endMin)
  let p = pointMin
  if (p < a0) p += 24 * 60
  return p >= a0 && p < a1
}

/**
 * 同日不同案場時段重疊檢查（同案場視為更新同一筆，不檢查）
 * @returns {{ siteName: string, arrivalTime: string, departureTime: string }|null}
 */
export function findWorkReportTimeOverlap(date, personName, siteName, arrivalTime, departureTime) {
  const d = String(date || '').trim().slice(0, 10)
  const person = parseWorkReportBaseName(personName)
  const siteKey = normalizeWorkReportSiteKey(siteName)
  const a = timeToMinutes(arrivalTime)
  const dep = timeToMinutes(departureTime)
  if (!d || !person || (a == null && dep == null)) return null

  for (const r of loadAll()) {
    if (String(r?.date || '').slice(0, 10) !== d) continue
    const otherPerson = parseWorkReportBaseName(r?.personName)
    if (otherPerson !== person) continue
    const otherSiteKey = normalizeWorkReportSiteKey(r?.siteName)
    if (!otherSiteKey || (siteKey && otherSiteKey === siteKey)) continue
    const ra = timeToMinutes(r?.arrivalTime)
    const rd = timeToMinutes(r?.departureTime)
    if (ra == null || rd == null) continue

    let hit = false
    if (a != null && dep != null) {
      hit = workReportIntervalsOverlap(a, dep, ra, rd)
    } else if (a != null) {
      hit = workReportPointInInterval(a, ra, rd)
    } else if (dep != null) {
      hit = workReportPointInInterval(dep, ra, rd)
    }
    if (hit) {
      return {
        siteName: String(r?.siteName || '').trim() || otherSiteKey,
        arrivalTime: String(r?.arrivalTime || '').trim(),
        departureTime: String(r?.departureTime || '').trim()
      }
    }
  }
  return null
}

/**
 * 已廢止「同日僅一案場」鎖；保留函式名稱以免舊呼叫炸掉，永遠回傳 null。
 * 時段衝突請改用 findWorkReportTimeOverlap。
 */
export function findWorkReportConflictSite() {
  return null
}

/** 同日、同案場、同姓名找既有紀錄（若有重複取較完整／較新） */
export function findWorkReportByKey(date, siteName, personName) {
  const d = String(date || '').trim().slice(0, 10)
  const siteKey = normalizeWorkReportSiteKey(siteName)
  const personKey = parseWorkReportBaseName(personName) || String(personName || '').trim()
  if (!d || !siteKey || !personKey) return null
  const matches = loadAll().filter(
    (r) =>
      String(r?.date || '').slice(0, 10) === d &&
      normalizeWorkReportSiteKey(r?.siteName) === siteKey &&
      (parseWorkReportBaseName(r?.personName) || String(r?.personName || '').trim()) === personKey
  )
  if (matches.length === 0) return null
  if (matches.length === 1) return matches[0]
  return mergeWorkReportRowTimes(matches).primary || matches[0]
}

/** 包商顯示名：人數 > 1 時為「名稱*人數」 */
export function formatContractorPersonName(baseName, headcount) {
  const base = String(baseName || '').trim()
  const n = Math.max(1, Math.floor(Number(headcount) || 1))
  if (!base) return ''
  return n > 1 ? `${base}*${n}` : base
}

/** 單筆加總工時（每人時數 × 人數） */
export function getWorkReportRowTotalHours(row) {
  const per = calcWorkReportHours(row?.arrivalTime, row?.departureTime)
  if (per == null) return null
  const n = parseWorkReportHeadcount(row?.personName, row?.headcount)
  return Math.round(per * n * 10) / 10
}

export function getWorkReportDurationDisplay(hours, opts = {}) {
  const normalClass = opts.className || 'text-cyan-300'
  const overtimeClass = opts.overtimeClassName || 'text-red-400 font-semibold'
  const x = Number(hours)
  if (hours == null || !Number.isFinite(x) || x < 0) {
    return { text: '—', className: 'text-gray-500' }
  }
  const overtime = isWorkReportOvertime(x)
  return {
    text: formatWorkReportDuration(x),
    className: `tabular-nums ${overtime ? overtimeClass : normalClass}`
  }
}

/**
 * @param {{ date?: string, year?: number, month?: number, siteName?: string, personName?: string, limit?: number }} [opts]
 */
export function getWorkReports(opts = {}) {
  const date = String(opts.date || '').trim().slice(0, 10)
  const siteName = String(opts.siteName || '').trim()
  const personName = String(opts.personName || '').trim()
  const year = Number(opts.year)
  const month = Number(opts.month)
  let list = loadAll()
  if (date) list = list.filter((r) => String(r?.date || '').slice(0, 10) === date)
  if (Number.isFinite(year) && year > 0 && Number.isFinite(month) && month >= 1 && month <= 12) {
    const prefix = `${year}-${String(month).padStart(2, '0')}`
    list = list.filter((r) => String(r?.date || '').slice(0, 7) === prefix)
  }
  if (siteName) {
    const want = normalizeWorkReportSiteKey(siteName)
    list = list.filter((r) => normalizeWorkReportSiteKey(r?.siteName) === want)
  }
  if (personName) list = list.filter((r) => String(r?.personName || '').trim() === personName)
  list.sort((a, b) => {
    const da = String(a?.date || '').localeCompare(String(b?.date || ''))
    if (da !== 0) return da
    return (Date.parse(b?.createdAt || '') || 0) - (Date.parse(a?.createdAt || '') || 0)
  })
  const limit = Number(opts.limit)
  if (Number.isFinite(limit) && limit > 0) return list.slice(0, limit)
  return list
}

export function getWorkReportsForMonth(year, month) {
  return getWorkReports({ year: Number(year), month: Number(month) })
}

/** 依日期彙整：dateStr → 紀錄陣列 */
export function groupWorkReportsByDate(records) {
  const map = new Map()
  ;(Array.isArray(records) ? records : []).forEach((r) => {
    const d = String(r?.date || '').slice(0, 10)
    if (!d) return
    if (!map.has(d)) map.set(d, [])
    map.get(d).push(r)
  })
  return map
}

/** 某日不重複案場名稱（正規化後合併） */
export function getWorkReportSitesForDate(records, dateStr) {
  const d = String(dateStr || '').slice(0, 10)
  const byKey = new Map()
  ;(Array.isArray(records) ? records : [])
    .filter((r) => String(r?.date || '').slice(0, 10) === d)
    .forEach((r) => {
      const raw = String(r?.siteName || '').trim()
      const key = normalizeWorkReportSiteKey(raw)
      if (!key) return
      if (!byKey.has(key)) byKey.set(key, raw || key)
    })
  return [...byKey.values()].sort((a, b) => a.localeCompare(b, 'zh-Hant'))
}

/**
 * 批次新增（勾選多人時每人一筆）
 * @param {Array<{ date: string, siteName: string, personName: string, arrivalTime: string, departureTime: string, submittedBy?: string, submittedByName?: string }>} entries
 */
export function addWorkReports(entries) {
  const rows = Array.isArray(entries) ? entries : []
  if (rows.length === 0) return { success: false, message: '請至少填寫一筆' }

  const list = loadAllIncludingDeleted()
  const created = []
  const now = new Date().toISOString()

  for (const row of rows) {
    const date = String(row?.date || '').trim().slice(0, 10)
    const siteName = String(row?.siteName || '').trim()
    const personName = String(row?.personName || '').trim()
    const arrivalTime = String(row?.arrivalTime || '').trim()
    const departureTime = String(row?.departureTime || '').trim()
    const headcountRaw = Number(row?.headcount)
    const headcount =
      Number.isFinite(headcountRaw) && headcountRaw >= 1 ? Math.floor(headcountRaw) : undefined
    if (!date || !siteName || !personName) {
      return { success: false, message: '請填寫日期、案場與姓名' }
    }
    const overlap = findWorkReportTimeOverlap(date, personName, siteName, arrivalTime, departureTime)
    if (overlap) {
      return {
        success: false,
        message: `「${parseWorkReportBaseName(personName)}」時段與「${overlap.siteName}」（${overlap.arrivalTime}–${overlap.departureTime}）重疊`
      }
    }
    if (!arrivalTime && !departureTime) {
      return { success: false, message: '請至少填寫進廠或離廠時間' }
    }
    const rec = {
      id: `wr_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      date,
      siteName,
      personName,
      ...(headcount != null && headcount > 1 ? { headcount } : {}),
      arrivalTime: arrivalTime || '',
      departureTime: departureTime || '',
      submittedBy: String(row?.submittedBy || '').trim(),
      submittedByName: String(row?.submittedByName || '').trim(),
      createdAt: now,
      updatedAt: now,
      ...(row?.continuationOt ? { continuationOt: true } : {})
    }
    list.push(rec)
    created.push(rec)
  }

  if (!saveAll(list)) return { success: false, message: saveFailMessage('寫入失敗') }
  return { success: true, records: created }
}

export function updateWorkReport(id, patch) {
  const rid = String(id || '').trim()
  if (!rid) return { success: false, message: '無效的紀錄' }
  const list = loadAllIncludingDeleted()
  const idx = list.findIndex((r) => String(r?.id || '') === rid)
  if (idx === -1) return { success: false, message: '找不到該紀錄' }
  const prev = list[idx]
  const next = { ...prev, ...patch, updatedAt: new Date().toISOString() }
  if (patch.arrivalTime !== undefined) {
    next.arrivalTime = String(patch.arrivalTime || '').trim()
  }
  if (patch.departureTime !== undefined) {
    next.departureTime = String(patch.departureTime || '').trim()
  }
  if (!next.arrivalTime && !next.departureTime) {
    return { success: false, message: '進廠與離廠時間不可皆為空' }
  }
  list[idx] = next
  if (!saveAll(list)) return { success: false, message: saveFailMessage('儲存失敗') }
  return { success: true, record: next }
}

/**
 * 進廠或離廠登記（合併同日同案場同姓名）
 * @param {'entry'|'exit'} mode
 */
export function registerWorkReportTime(mode, row) {
  const date = String(row?.date || '').trim().slice(0, 10)
  const siteName = String(row?.siteName || '').trim()
  const personName = String(row?.personName || '').trim()
  const arrivalTime = String(row?.arrivalTime || '').trim()
  const departureTime = String(row?.departureTime || '').trim()
  const headcountRaw = Number(row?.headcount)
  const headcount =
    Number.isFinite(headcountRaw) && headcountRaw >= 1 ? Math.floor(headcountRaw) : undefined

  if (!date || !siteName || !personName) {
    return { success: false, message: '請填寫日期、案場與姓名' }
  }

  const existing = findWorkReportByKey(date, siteName, personName)

  if (mode === 'entry') {
    if (!isWorkReportTimeFilled(arrivalTime)) {
      return { success: false, message: '請填寫進廠時間' }
    }
    const nextArrival = arrivalTime
    const nextDeparture = existing?.departureTime || departureTime || ''
    const overlap = findWorkReportTimeOverlap(date, personName, siteName, nextArrival, nextDeparture)
    if (overlap) {
      return {
        success: false,
        message: `「${parseWorkReportBaseName(personName)}」時段與「${overlap.siteName}」（${overlap.arrivalTime}–${overlap.departureTime}）重疊`
      }
    }
    const contPatch = Object.prototype.hasOwnProperty.call(row || {}, 'continuationOt')
      ? { continuationOt: !!row.continuationOt }
      : {}
    if (existing) {
      return updateWorkReport(existing.id, {
        arrivalTime: nextArrival,
        departureTime: nextDeparture,
        ...contPatch
      })
    }
    return addWorkReports([
      {
        date,
        siteName,
        personName,
        headcount,
        arrivalTime,
        departureTime: '',
        submittedBy: row?.submittedBy,
        submittedByName: row?.submittedByName,
        ...contPatch
      }
    ])
  }

  if (mode === 'exit') {
    if (!isWorkReportTimeFilled(departureTime)) {
      return { success: false, message: '請填寫離廠時間' }
    }
    const nextArrival = existing?.arrivalTime || arrivalTime || ''
    const nextDeparture = departureTime
    const overlap = findWorkReportTimeOverlap(date, personName, siteName, nextArrival, nextDeparture)
    if (overlap) {
      return {
        success: false,
        message: `「${parseWorkReportBaseName(personName)}」時段與「${overlap.siteName}」（${overlap.arrivalTime}–${overlap.departureTime}）重疊`
      }
    }
    const contPatch = Object.prototype.hasOwnProperty.call(row || {}, 'continuationOt')
      ? { continuationOt: !!row.continuationOt }
      : {}
    if (existing) {
      return updateWorkReport(existing.id, {
        departureTime: nextDeparture,
        arrivalTime: nextArrival,
        ...contPatch
      })
    }
    return addWorkReports([
      {
        date,
        siteName,
        personName,
        headcount,
        arrivalTime: '',
        departureTime,
        submittedBy: row?.submittedBy,
        submittedByName: row?.submittedByName,
        ...contPatch
      }
    ])
  }

  return { success: false, message: '無效的登記類型' }
}

export function deleteWorkReport(id) {
  const rid = String(id || '').trim()
  if (!rid) return { success: false, message: '無效的紀錄' }
  const list = loadAllIncludingDeleted()
  const idx = list.findIndex((r) => String(r?.id || '') === rid)
  if (idx === -1) return { success: false, message: '找不到該紀錄' }
  list[idx] = { ...list[idx], deleted: true, updatedAt: new Date().toISOString() }
  if (!saveAll(list)) return { success: false, message: saveFailMessage('刪除失敗') }
  return { success: true }
}

export { STORAGE_KEY as WORK_REPORT_STORAGE_KEY }
