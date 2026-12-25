// 從 Supabase 拉一輪資料寫入 localStorage；全站同步（排程／請假／特休＋其餘經 app_data）
import { getSupabaseClient, isSupabaseEnabled } from './supabaseClient'
import { isGuestCloudWriteBlocked } from './guestAuth'
import { ensureFreshAuthSession, isAuthFailureError } from './authSupabase'
import { REALTIME_UPDATE_EVENT } from './supabaseRealtime'
import { applyLeaveApplicationsFromCloud, rowToLeaveRecord } from './leaveApplicationMerge'
import { mergeInventoriesStore } from './inventorySyncMerge'
import {
  applySpotWorkArrayFromCloud,
  isSpotWorkArrayKey,
  mergeSpotWorkGroups,
  mergeSpotWorkLogs,
  parseSpotWorkArray,
  SPOT_WORK_ARRAY_KEYS
} from './spotWorkSyncMerge'
import { mergeOvertimeApplicationLists, parseOvertimeArray } from './overtimeSyncMerge'
import {
  applyCompanyToolKeyFromCloud,
  isCompanyToolSyncKey,
  mergeCompanyToolLists,
  parseCompanyToolArray
} from './companyToolSyncMerge'

const MEMOS_KEY = 'jiameng_memos'

const SCHEDULE_KEY = 'jiameng_engineering_schedules'

function queryWithTimeout(thenable, ms = 8000) {
  let timer
  return Promise.race([
    Promise.resolve(thenable),
    new Promise((resolve) => {
      timer = setTimeout(
        () => resolve({ data: null, error: { message: 'timeout', timeout: true } }),
        ms
      )
    })
  ]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

function readLocalSchedules() {
  try {
    const raw = localStorage.getItem(SCHEDULE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch (_) {
    return []
  }
}

function parseScheduleBody(data) {
  if (data == null) return {}
  if (typeof data === 'string') {
    try {
      const parsed = JSON.parse(data)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch (_) {
      return {}
    }
  }
  if (typeof data === 'object' && !Array.isArray(data)) return data
  return {}
}

function rowToSchedule(row) {
  if (!row) return null
  const body = parseScheduleBody(row.data)
  const id = row.id || body.id
  if (!id) return null
  return {
    ...body,
    id,
    createdAt: body.createdAt || row.created_at || row.createdAt,
    updatedAt: body.updatedAt || row.updated_at || row.updatedAt
  }
}

function notifyScheduleUi() {
  try {
    window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key: SCHEDULE_KEY } }))
  } catch (_) {}
}

/** 追上雲端：同 id 以雲端為準；本機尚未上雲的 id 先留著，不反推回雲端 */
function applyCloudCatchUp(localArr, cloudArr) {
  const byId = new Map()
  ;(Array.isArray(localArr) ? localArr : []).forEach((s) => {
    const id = String(s?.id || '').trim()
    if (id) byId.set(id, s)
  })
  ;(Array.isArray(cloudArr) ? cloudArr : []).forEach((s) => {
    const id = String(s?.id || '').trim()
    if (id) byId.set(id, s)
  })
  return Array.from(byId.values())
}

function mergeIncomingScheduleRows(rows) {
  const incoming = (Array.isArray(rows) ? rows : []).map((r) => (
    r && r.data != null ? rowToSchedule(r) : (r?.id ? r : null)
  )).filter(Boolean)
  if (incoming.length === 0) return false
  localStorage.setItem(SCHEDULE_KEY, JSON.stringify(applyCloudCatchUp(readLocalSchedules(), incoming)))
  notifyScheduleUi()
  return true
}

/** 雲端排程寫入本機；有抓到的就套上，失敗才保留本機，不把行事曆寫成 [] */
export function applySchedulesFromCloud(schedules, error) {
  const incoming = (Array.isArray(schedules) ? schedules : []).filter((s) => s?.id)
  if (incoming.length > 0) {
    localStorage.setItem(SCHEDULE_KEY, JSON.stringify(applyCloudCatchUp(readLocalSchedules(), incoming)))
    return true
  }
  if (error) {
    console.warn('[Sync] 排程拉取失敗，保留本機', error)
    return false
  }
  const local = readLocalSchedules()
  if (local.length > 0) {
    console.warn('[Sync] 雲端排程為空，保留本機', local.length)
  }
  return false
}

export function applyEngineeringScheduleChange(payload) {
  const type = String(payload?.eventType || payload?.event || payload?.type || '').toUpperCase()
  const row = payload?.new || payload?.old || {}
  const id = row?.id
  if (!id) return false
  let list = []
  try {
    const parsed = JSON.parse(localStorage.getItem(SCHEDULE_KEY) || '[]')
    list = Array.isArray(parsed) ? parsed : []
  } catch (_) {
    list = []
  }
  if (type === 'DELETE' || (payload?.old && !payload?.new && type !== 'INSERT' && type !== 'UPDATE')) {
    localStorage.setItem(SCHEDULE_KEY, JSON.stringify(list.filter((s) => String(s?.id) !== String(id))))
    return true
  }
  fetchAndApplyScheduleRow(id)
  const rec = rowToSchedule(row)
  if (!rec) return false
  if (!rec.date && rec.data) {
    const nested = parseScheduleBody(rec.data)
    Object.assign(rec, nested, { id: rec.id })
  }
  if (!rec.date) return false
  const idx = list.findIndex((s) => String(s?.id) === String(id))
  if (idx >= 0) list[idx] = { ...list[idx], ...rec }
  else list.push(rec)
  localStorage.setItem(SCHEDULE_KEY, JSON.stringify(list))
  return true
}

export function fetchAndApplyScheduleRow(id) {
  const sb = getSupabaseClient()
  if (!sb || !id) return
  sb.from('engineering_schedules')
    .select('id, data, created_at')
    .eq('id', id)
    .maybeSingle()
    .then(({ data }) => {
      if (!data?.id) return
      mergeIncomingScheduleRows([data])
    })
    .catch(() => {})
}

function followThroughScheduleQuery(builder, ms) {
  const req = Promise.resolve(builder)
  req.then((res) => {
    if (Array.isArray(res?.data) && res.data.length) mergeIncomingScheduleRows(res.data)
  }).catch(() => {})
  return Promise.race([
    req,
    new Promise((resolve) => {
      setTimeout(() => resolve({ data: null, error: { timeout: true } }), ms)
    })
  ])
}

/** 即時備援：把雲端較新／本機沒有的排程補進來，不把本機灌回雲端 */
export async function pullRecentScheduleUpdates() {
  const sb = getSupabaseClient()
  if (!sb) return { ok: false }
  try {
    await followThroughScheduleQuery(
      sb.from('engineering_schedules').select('id, data, created_at').order('created_at', { ascending: false }).limit(120),
      6000
    )
    return { ok: true }
  } catch (e) {
    console.warn('[Sync] pullRecentScheduleUpdates', e)
    return { ok: false, error: e }
  }
}

const CALENDAR_EVENTS_KEY = 'jiameng_calendar_events'

function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed : []
    } catch (_) {
      return []
    }
  }
  return []
}

/** 行事曆標記事件：只從雲端補進本機，不把本機灌回雲端 */
export async function pullCalendarEventsFromCloud() {
  const sb = getSupabaseClient()
  if (!sb) return { ok: false }
  try {
    const { data, error } = await queryWithTimeout(
      sb.from('app_data').select('data').eq('key', CALENDAR_EVENTS_KEY).maybeSingle(),
      5000
    )
    if (error || data == null) return { ok: !error }
    const cloud = parseJsonArray(data.data)
    if (cloud.length === 0) return { ok: true }
    const local = parseJsonArray(typeof localStorage !== 'undefined' ? localStorage.getItem(CALENDAR_EVENTS_KEY) : '[]')
    localStorage.setItem(CALENDAR_EVENTS_KEY, JSON.stringify(applyCloudCatchUp(local, cloud)))
    try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key: CALENDAR_EVENTS_KEY } })) } catch (_) {}
    return { ok: true }
  } catch (e) {
    console.warn('[Sync] pullCalendarEventsFromCloud', e)
    return { ok: false, error: e }
  }
}

const LEAVE_KEY = 'jiameng_leave_applications'
const QUOTA_KEY = 'jiameng_special_leave_quota'
// 專案缺失表：雲端 key 使用安全命名（避免 ':'）
const PROJECT_RECORD_PREFIX = 'jiameng_project_records__'
// 兼容舊雲端資料（曾使用 ':'）
const PROJECT_RECORD_PREFIX_LEGACY = 'jiameng_project_records:'
// legacy（整包）曾使用：jiameng_project_records
// 目前已改為 per-project keys；不再讀/寫整包，避免記憶體爆炸與 OOM

function rememberSyncError(key, err) {
  try {
    const msg = err?.message || err?.details || String(err || '')
    localStorage.setItem('jiameng_last_sync_error', JSON.stringify({ key: String(key || ''), message: msg, at: new Date().toISOString() }))
  } catch (_) {}
}

const OUTBOX_KEY = 'jiameng_sync_outbox_v1'
// 重要：避免瀏覽器連線/資源耗盡（net::ERR_INSUFFICIENT_RESOURCES）
// 全站所有 app_data 寫入採「單線序列化」，避免同時大量 fetch 打爆瀏覽器與 Supabase
let _globalWriteChain = Promise.resolve()
const runWriteExclusive = (fn) => {
  const prev = _globalWriteChain
  let release
  _globalWriteChain = new Promise((r) => { release = r })
  return prev
    .catch(() => {})
    .then(async () => {
      try { return await fn() } finally { try { release?.() } catch (_) {} }
    })
}

function loadOutbox() {
  try {
    const raw = localStorage.getItem(OUTBOX_KEY)
    const obj = raw ? JSON.parse(raw) : {}
    return obj && typeof obj === 'object' ? obj : {}
  } catch (_) {
    return {}
  }
}
function saveOutbox(obj) {
  try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(obj || {})) } catch (_) {}
}
function queueOutbox(key, value, err, writeAt) {
  try {
    const out = loadOutbox()
    const prev = out[String(key)]
    const attempts = Math.max(0, Number(prev?.attempts) || 0) + 1
    const backoffMs = Math.min(60000, Math.max(2000, 1000 * (2 ** Math.min(attempts, 6)))) // 2s..60s
    const nextVal = typeof value === 'string' ? value : JSON.stringify(value ?? {})
    const prevWriteAt = Number(prev?.writeAt) || 0
    const nextWriteAt = Number(writeAt) || Date.now()
    // 同 key 佇列：保留「較新那次本機寫入」的時間與內容，舊裝置舊檔不能蓋過新寫入
    const keepPrev = prev && prev.value === nextVal
      ? Math.max(prevWriteAt, nextWriteAt)
      : (nextWriteAt >= prevWriteAt ? nextWriteAt : prevWriteAt)
    const keepValue = (!prev || nextWriteAt >= prevWriteAt) ? nextVal : (prev.value || nextVal)
    out[String(key)] = {
      key: String(key),
      value: keepValue,
      writeAt: keepPrev || nextWriteAt,
      lastError: err?.message || err?.details || String(err || ''),
      attempts,
      nextAttemptAt: new Date(Date.now() + backoffMs).toISOString(),
      updatedAt: new Date().toISOString()
    }
    saveOutbox(out)
  } catch (_) {}
}

// 先落地再上傳：iPhone Safari 切背景／關頁殺掉進行中的請求時，寫入不跟著消失，下次開頁由 flush 補送
function rememberPendingWrite(key, value, writeAt) {
  try {
    const out = loadOutbox()
    out[String(key)] = {
      key: String(key),
      value: typeof value === 'string' ? value : JSON.stringify(value ?? {}),
      writeAt: Number(writeAt) || Date.now(),
      attempts: 0,
      // 給進行中的上傳留時間；逾時未清掉才由 flush 接手，避免同值重複送
      nextAttemptAt: new Date(Date.now() + 45000).toISOString(),
      updatedAt: new Date().toISOString(),
      pending: true
    }
    saveOutbox(out)
  } catch (_) {}
}

function clearPendingWrite(key, value) {
  try {
    const out = loadOutbox()
    const entry = out[String(key)]
    if (!entry) return
    const doneVal = typeof value === 'string' ? value : JSON.stringify(value ?? {})
    // 只清「就是這次完成的那份」；同 key 已有較新寫入排隊時不可誤清
    if (entry.value !== doneVal) return
    delete out[String(key)]
    saveOutbox(out)
  } catch (_) {}
}

export async function flushSyncOutbox() {
  if (isGuestCloudWriteBlocked()) return { ok: 0, fail: 0 }
  const sb = getSupabaseClient()
  if (!sb) return { ok: 0, fail: 0 }
  try {
    const auth = await ensureFreshAuthSession()
    if (auth?.needLogin) return { ok: 0, fail: 0 }
  } catch (_) {}
  const out = loadOutbox()
  const keys = Object.keys(out || {})
  if (keys.length === 0) return { ok: 0, fail: 0 }

  let ok = 0
  let fail = 0
  const now = Date.now()
  // 每次 flush 最多送 2 個，且只送「到期」的，避免造成 request storm
  const priorityOf = (k) => {
    const key = String(k || '')
    if (key.startsWith('jiameng_spot_work') || key.startsWith('jiameng_dian_work')) return 0
    // 缺失表：最高優先（避免被其他 noisy key 擋住）
    if (key.startsWith('jiameng_project_records__') || key.startsWith('jiameng_project_records:')) return 1
    // 專案清單：很容易因為 payload 較大/網路被中斷而失敗，放最後
    if (key === 'jiameng_projects') return 9
    return 5
  }
  const due = keys
    .map((k) => out[k])
    .filter((it) => it?.key)
    .filter((it) => {
      const t = Date.parse(it?.nextAttemptAt || '') || 0
      return !t || t <= now
    })
    .sort((a, b) => {
      const pa = priorityOf(a?.key)
      const pb = priorityOf(b?.key)
      if (pa !== pb) return pa - pb
      return (Date.parse(a?.nextAttemptAt || '') || 0) - (Date.parse(b?.nextAttemptAt || '') || 0)
    })
    .slice(0, 2)

  for (const item of due) {
    const k = String(item.key)
    const writeAt = Number(item.writeAt) || Date.parse(item.updatedAt || '') || Date.now()
    try {
      const result = await runWriteExclusive(() => _doUpsert(sb, item.key, item.value, { writeAt }))
      if (result?.skipped) {
        // 合併／讀雲失敗：延後重試，不可當作成功清掉
        queueOutbox(item.key, item.value, new Error(String(result.reason || 'skipped')), writeAt)
        fail += 1
        continue
      }
      delete out[k]
      ok += 1
    } catch (e) {
      rememberSyncError(item.key, e)
      queueOutbox(item.key, item.value, e, writeAt)
      fail += 1
    }
  }
  saveOutbox(out)
  return { ok, fail }
}

/** 需從 app_data 同步的 localStorage key（不含排程／請假／特休，不含登入狀態） */
export const APP_DATA_KEYS = [
  'jiameng_todos', 'jiameng_users', 'jiameng_wallets', 'jiameng_transactions',
  'jiameng_inventories', 'jiameng_items', 'jiameng_trip_reports', 'jiameng_work_reports', 'jiameng_checkin_rewards',
  'jiameng_checkin_records', 'jiameng_effect_display_config', 'jiameng_danmus',
  'jiameng_leaderboard_types', 'jiameng_equipped_effects', 'jiameng_title_config',
  'jiameng_exchange_requests', 'jiameng_coin_packages', 'jiameng_coin_purchases', 'jiameng_leaderboard_items', 'jiameng_leaderboard_ui',
  'jiameng_manual_rankings', 'jiameng_memos', 'jiameng_announcements',
  'jiameng_messages',
  'jiameng_late_performance_config', 'jiameng_attendance_device_config', 'jiameng_dropdown_options',
  'jiameng_completion_rate_config', 'jiameng_personal_performance', 'jiameng_activity_filter_tags',
  'jiameng_company_activities', 'jiameng_leaderboard_test_records', 'jiameng_project_deficiencies',
  // 專案缺失表：改為每專案一份 key（jiameng_project_records:<projectId>），避免整包太大導致不同步
  // legacy 'jiameng_project_records' 不再納入初始同步清單（仍可能存在於雲端，避免拉回超大 payload）
    'jiameng_projects', 'jiameng_calendar_events', 'jiameng_engineering_records', 'jiameng_pay_rates', 'jiameng_pay_bonuses', 'jiameng_early_salary',
  'jiameng_spot_work_logs',
  'jiameng_spot_work_people',
  'jiameng_spot_work_groups',
  'jiameng_spot_work_settle',
  'jiameng_spot_work_readonly_closed_months',
  'jiameng_dian_work_logs',
  'jiameng_dian_work_groups',
  'jiameng_dian_work_settle',
  'jiameng_dian_work_rates',
  'jiameng_spot_work_rates',
  'jiameng_work_report_rates',
  'jiameng_site_billing',
  'jiameng_company_tools',
  'jiameng_company_tool_transfers',
  'jiameng_company_tool_logs',
  'jiameng_work_bonus_config', 'jiameng_work_bonus_rules',
  'jiameng_registration_password',
  // 排行榜：刪除黑名單 + 獎勵去重記錄（避免多裝置同步造成復活/重複發放）
  'jiameng_deleted_leaderboards',
  'jiameng_leaderboard_award_claims_v1',
  // 道具保護：避免「本機只有預設彈幕」時覆蓋雲端，可用備份救援
  'jiameng_items_backup',
  // 交流區關鍵字獎勵（規則 + 冷卻/領取記錄）
  'jiameng_keyword_reward_rules',
  'jiameng_keyword_reward_claims',
  // 未讀/通知（每帳號最後查看時間）
  'jiameng_last_seen_v1',
  // 請假代填人（管理員指派一人可代他人填寫請假）
  'jiameng_leave_filler_account',
  // 禁休日（管理員設定，當日不可申請異動）
  'jiameng_no_leave_dates',
  // 承攬商資料登記（管理員）
  'jiameng_contractor_registrations',
  // 點餐系統商家與菜單（管理員）
  'jiameng_food_order_merchants',
  // 點餐紀錄（承攬商當日訂餐）
  'jiameng_food_order_records',
  // 承攬商出工登記紀錄（免登入頁面）
  'jiameng_contractor_work_logs',
  // 個人績效：指定「一人」可檢視全員（唯讀）
  'jiameng_performance_viewer_account',
  'jiameng_compensatory_leave_manager_account',
  // 每日代辦：指定一位代理管理者（可處理所有代辦事項）
  'jiameng_daily_todo_manager_account',
  // 加班申請（待審核/已核准狀態對所有用戶可見）
  'jiameng_overtime_applications',
  // 加班費／補休選擇（與已核准加班單對應）
  'jiameng_overtime_compensation_choices',
  // 預支申請（借支金額、事由、審核／已匯款）＋ 管理者登記的還款／結轉（須一併同步，否則用戶端與管理端數字不一致）
  'jiameng_advances',
  'jiameng_advance_repayments',
  'jiameng_up_rooms',
  'jiameng_undercover_rooms',
  'jiameng_rps_rooms',
  'jiameng_niuniu_rooms',
  // 搶紅包（設定 + 每人已領數量）
  'jiameng_red_envelope_config',
  'jiameng_red_envelope_claims',
  // 佳盟分餘額 + 毓承幣↔佳盟分兌換比例
  'jiameng_points',
  'jiameng_coin_points_exchange',
  // 卡牌對戰：卡牌定義、牌庫、牌組、商城
  'jiameng_card_definitions',
  'jiameng_skill_definitions',
  'jiameng_card_collection',
  'jiameng_card_decks',
  'jiameng_card_shop',
  'jiameng_card_back_url',
  'jiameng_card_back_definitions',
  'jiameng_card_back_owned',
  'jiameng_card_back_equipped',
  'jiameng_vehicle_settings',
  'jiameng_vehicle_settings_editors',
  'jiameng_vehicle_info_hidden',
  // 每月份工時報表：日期欄平日／假日覆寫（週一至週五假日出工 +8，週六日不加）
  'jiameng_monthly_day_nature'
]

function parseRepaymentMap(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw || '{}')
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch (_) { return {} }
  }
  return {}
}

/** 預支還款逐「帳號＋月份」合併：同月比 entry.updatedAt 較新者勝，任一邊獨有的月份保留 */
export function mergeAdvanceRepaymentMaps(localRaw, cloudRaw) {
  const cloudMap = parseRepaymentMap(cloudRaw)
  const localMap = parseRepaymentMap(localRaw)
  const entryTs = (e) => Date.parse(e?.updatedAt || '') || 0
  const normEntry = (e) => (typeof e === 'number' ? { actual: e } : (e && typeof e === 'object' ? e : { actual: 0 }))
  const merged = {}
  ;[...new Set([...Object.keys(cloudMap), ...Object.keys(localMap)])].forEach((acc) => {
    const cm = (cloudMap[acc] && typeof cloudMap[acc] === 'object' && !Array.isArray(cloudMap[acc])) ? cloudMap[acc] : {}
    const lm = (localMap[acc] && typeof localMap[acc] === 'object' && !Array.isArray(localMap[acc])) ? localMap[acc] : {}
    const out = {}
    ;[...new Set([...Object.keys(cm), ...Object.keys(lm)])].forEach((ym) => {
      const c = Object.prototype.hasOwnProperty.call(cm, ym) ? normEntry(cm[ym]) : null
      const l = Object.prototype.hasOwnProperty.call(lm, ym) ? normEntry(lm[ym]) : null
      if (c && l) out[ym] = entryTs(l) > entryTs(c) ? l : c
      else out[ym] = l || c
    })
    merged[acc] = out
  })
  return merged
}

/**
 * 修復新版存檔 entry 的 balanceEnd：某月事後被更正時，之後月份在更正前存下的結算尚欠會過時，
 * 隔月頁讀 stored 就會和本月頁重算對不上。依流水鏈重算（舊存檔值作錨點保留），
 * 只修「已結束月份」的新版 entry（有 updatedAt），避免本月借支尚未同步齊全時誤改。
 */
export function healAdvanceRepaymentBalances(map) {
  try {
    const src = (map && typeof map === 'object' && !Array.isArray(map)) ? map : {}
    const borrowed = {}
    try {
      const rawAdv = localStorage.getItem('jiameng_advances')
      const advs = rawAdv ? JSON.parse(rawAdv) : []
      ;(Array.isArray(advs) ? advs : []).forEach((r) => {
        if (!r || r.status !== 'transferred') return
        const acc = String(r.account || '')
        const m = String(r.transferredAt || '').slice(0, 7)
        if (!acc || m.length !== 7) return
        if (!borrowed[acc]) borrowed[acc] = {}
        borrowed[acc][m] = (borrowed[acc][m] || 0) + (Number(r.amount) || 0)
      })
    } catch (_) {}
    if (Object.keys(borrowed).length === 0) return { map, changed: false }
    const nowD = new Date()
    const curYm = `${nowD.getFullYear()}-${String(nowD.getMonth() + 1).padStart(2, '0')}`
    const stamp = new Date().toISOString()
    let changed = false
    const out = {}
    Object.keys(src).forEach((acc) => {
      const mm = (src[acc] && typeof src[acc] === 'object' && !Array.isArray(src[acc])) ? src[acc] : {}
      const next = { ...mm }
      const months = [...new Set([...Object.keys(mm), ...Object.keys(borrowed[acc] || {})])].filter((m) => m.length === 7).sort()
      let running = 0
      months.forEach((m) => {
        const e = mm[m]
        const actual = e == null ? 0 : (typeof e === 'number' ? e : (Number(e.actual) || 0))
        const added = Number(borrowed[acc]?.[m] || 0)
        const computed = Math.max(0, running + added - actual)
        const stored = e && typeof e === 'object'
          ? (e.balanceEnd != null && e.balanceEnd !== '' ? Number(e.balanceEnd) : (e.unpaid != null && e.unpaid !== '' ? Number(e.unpaid) : null))
          : null
        if (e && typeof e === 'object' && e.updatedAt && m < curYm) {
          if (stored !== computed) {
            next[m] = { ...e, balanceEnd: computed, updatedAt: stamp }
            changed = true
          }
          running = computed
        } else if (stored != null && Number.isFinite(stored)) {
          running = stored === 0 && computed > 0 ? computed : Math.max(0, stored)
        } else {
          running = computed
        }
      })
      out[acc] = next
    })
    return { map: out, changed }
  } catch (_) {
    return { map, changed: false }
  }
}

/** 寫入某 key 的資料到 Supabase app_data（供各 storage 在 setItem 後呼叫） */
export async function syncKeyToSupabase(key, value, opts = {}) {
  if (isGuestCloudWriteBlocked()) return
  const sb = getSupabaseClient()
  if (!sb || !key) return
  const writeAt = Number(opts?.writeAt) || Date.now()

  // 先落地 outbox：即使 token 暫時失效，資料也不丟；刷新後 flush 會補送
  rememberPendingWrite(key, value, writeAt)

  try {
    const auth = await ensureFreshAuthSession()
    if (auth?.needLogin) return
  } catch (_) {}

  // 頻繁寫入（例如缺失表狀態下拉）容易造成並發覆蓋/掉包，改成「同 key 排隊 + 去抖」只送最後一次
  const isProjectRecordKey = String(key).startsWith(PROJECT_RECORD_PREFIX) || String(key).startsWith(PROJECT_RECORD_PREFIX_LEGACY)
  // 彙整輸入/大量新增：盡量立即送出，避免使用者馬上重新整理造成雲端尚未寫入而「消失」
  let preferImmediate = false
  if (isProjectRecordKey) {
    try {
      const raw = typeof value === 'string' ? value : JSON.stringify(value ?? [])
      const arr = Array.isArray(value)
        ? value
        : (typeof value === 'string' ? (() => { try { return JSON.parse(value || '[]') } catch (_) { return [] } })() : [])
      if ((arr?.length || 0) >= 5) preferImmediate = true
      if (raw && raw.length >= 8000) preferImmediate = true
    } catch (_) {}
  }
  const debounceMs = isProjectRecordKey && !preferImmediate ? 150 : 0

  // eslint-disable-next-line no-use-before-define
  return scheduleUpsert(sb, key, value, debounceMs, writeAt)
}

// -----------------------------
// internal: per-key upsert queue
// -----------------------------
const _pending = new Map() // key -> { data, queuedAt }
const _timer = new Map() // key -> timeoutId
const _inFlight = new Set() // key
const _waiters = new Map() // key -> Array<{resolve,reject}>

async function _doUpsert(sb, key, value, opts = {}) {
  if (isGuestCloudWriteBlocked()) return
  let data = typeof value === 'string' ? (value ? JSON.parse(value) : {}) : (value ?? {})
  const writeAt = Number(opts?.writeAt) || Date.now()
  // 已先拉雲端再合併的 key：合併結果可寫回；其餘整包 key 必須比雲端 updated_at，舊裝置不可蓋新檔
  let didCloudMerge = false
  const CLOCK_SKEW_MS = 2000

  const updatedAtOf = (r) => {
    const t0 = Date.parse(r?.updatedAt || '') || 0
    const t1 = Date.parse(r?.createdAt || '') || 0
    return Math.max(t0, t1)
  }
  const mergeArr = (a0, b0) => {
    const a = Array.isArray(a0) ? a0 : []
    const b = Array.isArray(b0) ? b0 : []
    const byId = new Map()
    ;[...a, ...b].forEach((r) => {
      const id = String(r?.id || '').trim()
      if (!id) return
      const prev = byId.get(id)
      if (!prev) { byId.set(id, r); return }
      const ta = updatedAtOf(prev)
      const tb = updatedAtOf(r)
      const base = tb >= ta ? r : prev
      const other = tb >= ta ? prev : r
      byId.set(id, { ...other, ...base })
    })
    const merged = Array.from(byId.values())
    merged.sort((x, y) => {
      const ax = Number(x?.rowNumber) || 0
      const ay = Number(y?.rowNumber) || 0
      if (ax !== ay) return ax - ay
      return updatedAtOf(y) - updatedAtOf(x)
    })
    return merged
  }

  // 專案缺失表（per-project）：多裝置同時更新狀態/進度時，若直接整包覆蓋會互相打架。
  // 這裡改成「先抓雲端現況 → 逐筆以 updatedAt 合併 → 再寫回」來避免覆蓋丟失。
  if (key && (String(key).startsWith(PROJECT_RECORD_PREFIX) || String(key).startsWith(PROJECT_RECORD_PREFIX_LEGACY))) {
    try {
      const incoming = Array.isArray(data) ? data : []
      const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', key).maybeSingle()
      if (cloudErr) throw cloudErr
      const cloudRaw = cloudRow?.data
      const cloud = Array.isArray(cloudRaw)
        ? cloudRaw
        : (typeof cloudRaw === 'string' ? (() => { try { return JSON.parse(cloudRaw || '[]') } catch (_) { return [] } })() : [])
      data = mergeArr(cloud, incoming)
      didCloudMerge = true
    } catch (e) {
      console.warn('[Sync] project_records merge failed; skip upsert', e?.message || e)
      return { skipped: true, reason: 'merge_failed' }
    }
  }

  // 道具防呆：避免任何裝置把 jiameng_items 覆蓋成只剩彈幕
  if (key === 'jiameng_items') {
    const incoming = Array.isArray(data) ? data : []
    // 如果本次要寫入的道具清單過少，先讀雲端現況比對；雲端較多則拒絕覆蓋
    if (incoming.length <= 1) {
      try {
        const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', 'jiameng_items').maybeSingle()
        if (cloudErr) throw cloudErr
        const cloud = Array.isArray(cloudRow?.data) ? cloudRow.data : []
        if (cloud.length > incoming.length) {
          console.warn('[Sync] Blocked overwrite jiameng_items (incoming too small)', { incoming: incoming.length, cloud: cloud.length })
          return { skipped: true, reason: 'shrink' }
        }
      } catch (_) {}
    }
    // 寫入前：先備份雲端舊資料（若有）
    try {
      const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', 'jiameng_items').maybeSingle()
      if (cloudErr) throw cloudErr
      const cloud = cloudRow?.data
      if (cloud) {
        const { error: bErr } = await sb.from('app_data').upsert({ key: 'jiameng_items_backup', data: cloud, updated_at: new Date().toISOString() }, { onConflict: 'key' })
        if (bErr) throw bErr
      }
    } catch (_) {}
  }

  // 行程回報：多裝置各自點擊，若直接整包覆蓋會讓「C 上傳時把 A/B 的紀錄蓋掉」。改為先拉雲端再合併（同一案場+同日+同動作保留最早時間）再寫回。
  if (key === 'jiameng_trip_reports') {
    try {
      const incoming = Array.isArray(data) ? data : []
      const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', key).maybeSingle()
      if (cloudErr) throw cloudErr
      const cloudRaw = cloudRow?.data
      const cloud = Array.isArray(cloudRaw)
        ? cloudRaw
        : (typeof cloudRaw === 'string' ? (() => { try { return JSON.parse(cloudRaw || '[]') } catch (_) { return [] } })() : [])
      const ymdOf = (r) => {
        const y = String(r?.ymd || '').trim()
        if (y) return y
        try {
          const d = new Date(r?.createdAt || '')
          const pad = (n) => String(n).padStart(2, '0')
          return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
        } catch (_) { return '' }
      }
      const byKey = new Map()
      const keyOf = (r) => {
        const sid = String(r?.scheduleId ?? '').trim()
        const seg = Number(r?.segmentIndex)
        const segIdx = Number.isInteger(seg) && seg >= 0 ? seg : 0
        const pid = String(r?.projectId || '').trim()
        const ymd = ymdOf(r)
        const action = String(r?.actionType || '').trim()
        if (sid) return `${sid}\n${segIdx}\n${ymd}\n${action}`
        return `${pid}\n0\n${ymd}\n${action}`
      }
      ;[...cloud, ...incoming].forEach((r) => {
        const k = keyOf(r)
        if (!k.replace(/\n/g, '')) return
        const prev = byKey.get(k)
        const t = Date.parse(r?.createdAt || '') || 0
        if (!prev) { byKey.set(k, r); return }
        const tPrev = Date.parse(prev?.createdAt || '') || 0
        if (t < tPrev) byKey.set(k, r)
      })
      data = Array.from(byKey.values()).sort((x, y) => (Date.parse(x?.createdAt || '') || 0) - (Date.parse(y?.createdAt || '') || 0)).slice(-5000)
      didCloudMerge = true
    } catch (e) {
      console.warn('[Sync] trip_reports merge failed; skip upsert', e?.message || e)
      return { skipped: true, reason: 'merge_failed' }
    }
  }

  // 兌換請求：先拉雲端現況再合併，避免用戶端 localStorage 只有自己的請求而覆蓋掉其他人的請求（管理員看不到部分兌換）
  if (key === 'jiameng_exchange_requests') {
    try {
      const incoming = Array.isArray(data) ? data : []
      const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', key).maybeSingle()
      if (cloudErr) throw cloudErr
      const cloudRaw = cloudRow?.data
      const cloud = Array.isArray(cloudRaw)
        ? cloudRaw
        : (typeof cloudRaw === 'string' ? (() => { try { return JSON.parse(cloudRaw || '[]') } catch (_) { return [] } })() : [])
      const byId = new Map()
      ;[...cloud, ...incoming].forEach((r) => {
        const id = String(r?.id || '').trim()
        if (!id) return
        const prev = byId.get(id)
        if (!prev) { byId.set(id, r); return }
        const ta = Date.parse(prev?.updatedAt || prev?.createdAt || '') || 0
        const tb = Date.parse(r?.updatedAt || r?.createdAt || '') || 0
        byId.set(id, tb >= ta ? r : prev)
      })
      data = Array.from(byId.values()).sort((a, b) => (Date.parse(a?.createdAt || '') || 0) - (Date.parse(b?.createdAt || '') || 0))
      didCloudMerge = true
    } catch (e) {
      console.warn('[Sync] exchange_requests merge failed; skip upsert', e?.message || e)
      return { skipped: true, reason: 'merge_failed' }
    }
  }

  // 公司工具清單／轉移申請：先合併雲端再寫回，失敗則不上傳
  if (isCompanyToolSyncKey(key)) {
    try {
      const incoming = parseCompanyToolArray(data)
      const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', key).maybeSingle()
      if (cloudErr) throw cloudErr
      const cloud = parseCompanyToolArray(cloudRow?.data)
      data = mergeCompanyToolLists(incoming, cloud)
      try { localStorage.setItem(key, JSON.stringify(data)) } catch (_) {}
      didCloudMerge = true
    } catch (e) {
      console.warn('[Sync] company_tools merge failed; skip upsert', e?.message || e)
      return { skipped: true, reason: 'merge_failed' }
    }
  }

  // 出工回報：多裝置合併，以 id 為準（刪除後不會被舊本地覆蓋回來）
  // 讀雲端失敗時不可改寫入本機：否則本機只有少數筆時會把整包入廠登記刷掉（曾發生雲端只剩 3 筆）
  if (key === 'jiameng_work_reports') {
    try {
      const incoming = Array.isArray(data) ? data : []
      const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', key).maybeSingle()
      if (cloudErr) throw cloudErr
      const cloudRaw = cloudRow?.data
      const cloud = Array.isArray(cloudRaw)
        ? cloudRaw
        : (typeof cloudRaw === 'string' ? (() => { try { return JSON.parse(cloudRaw || '[]') } catch (_) { return [] } })() : [])
      const byId = new Map()
      ;[...cloud, ...incoming].forEach((r) => {
        const id = String(r?.id || '').trim()
        if (!id) return
        const prev = byId.get(id)
        if (!prev) { byId.set(id, r); return }
        const ta = Date.parse(prev?.updatedAt || prev?.createdAt || '') || 0
        const tb = Date.parse(r?.updatedAt || r?.createdAt || '') || 0
        // soft-delete：同 id 較新的 deleted 狀態勝出
        byId.set(id, tb >= ta ? r : prev)
      })
      data = Array.from(byId.values()).sort((a, b) => (Date.parse(b?.createdAt || '') || 0) - (Date.parse(a?.createdAt || '') || 0)).slice(-5000)
      try { localStorage.setItem(key, JSON.stringify(data)) } catch (_) {}
      didCloudMerge = true
    } catch (e) {
      console.warn('[Sync] work_reports merge failed; skip upsert to avoid wipe', e?.message || e)
      return { skipped: true, reason: 'merge_failed' }
    }
  }

  // 承攬商出工登記：多裝置合併，避免離廠登記後被舊雲端資料蓋回
  if (key === 'jiameng_contractor_work_logs') {
    try {
      const incoming = Array.isArray(data) ? data : []
      const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', key).maybeSingle()
      if (cloudErr) throw cloudErr
      const cloudRaw = cloudRow?.data
      const cloud = Array.isArray(cloudRaw)
        ? cloudRaw
        : (typeof cloudRaw === 'string' ? (() => { try { return JSON.parse(cloudRaw || '[]') } catch (_) { return [] } })() : [])
      const logKeyOf = (r) =>
        `${String(r?.date || '').slice(0, 10)}|${String(r?.siteName || '').trim()}|${String(r?.companyId || '').trim()}|${String(r?.personId || '').trim()}`
      const updatedAtOf = (r) => Math.max(Date.parse(r?.updatedAt || '') || 0, Date.parse(r?.createdAt || '') || 0)
      const byId = new Map()
      ;[...cloud, ...incoming].forEach((r) => {
        const id = String(r?.id || '').trim() || logKeyOf(r)
        if (!id) return
        const prev = byId.get(id)
        if (!prev) { byId.set(id, r); return }
        const keep = updatedAtOf(r) >= updatedAtOf(prev) ? r : prev
        const other = keep === r ? prev : r
        byId.set(id, {
          ...other,
          ...keep,
          arrivalTime: String(keep.arrivalTime || other.arrivalTime || '').trim(),
          departureTime: String(keep.departureTime || other.departureTime || '').trim()
        })
      })
      data = Array.from(byId.values()).sort((a, b) => updatedAtOf(b) - updatedAtOf(a)).slice(-5000)
      try { localStorage.setItem(key, JSON.stringify(data)) } catch (_) {}
      didCloudMerge = true
    } catch (e) {
      console.warn('[Sync] contractor_work_logs merge failed; skip upsert', e?.message || e)
      return { skipped: true, reason: 'merge_failed' }
    }
  }

  // 專案清單：先拉雲端再合併（以 id + updatedAt），避免其他裝置的舊本地覆蓋雲端、導致某裝置新增的專案被刷不見
  if (key === 'jiameng_projects') {
    try {
      const incoming = Array.isArray(data) ? data : []
      const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', key).maybeSingle()
      if (cloudErr) throw cloudErr
      const cloudRaw = cloudRow?.data
      const cloud = Array.isArray(cloudRaw)
        ? cloudRaw
        : (typeof cloudRaw === 'string' ? (() => { try { return JSON.parse(cloudRaw || '[]') } catch (_) { return [] } })() : [])
      const byId = new Map()
      const projectUpdatedAt = (p) => Math.max(Date.parse(p?.updatedAt || '') || 0, Date.parse(p?.createdAt || '') || 0)
      ;[...cloud, ...incoming].forEach((p) => {
        const id = String(p?.id || '').trim()
        if (!id) return
        const prev = byId.get(id)
        if (!prev) { byId.set(id, p); return }
        const keep = projectUpdatedAt(p) >= projectUpdatedAt(prev) ? p : prev
        byId.set(id, keep)
      })
      data = Array.from(byId.values()).sort((a, b) => (Date.parse(b?.createdAt || '') || 0) - (Date.parse(a?.createdAt || '') || 0))
      didCloudMerge = true
    } catch (e) {
      console.warn('[Sync] projects merge failed; skip upsert', e?.message || e)
      return { skipped: true, reason: 'merge_failed' }
    }
  }

  // 加班申請：逐筆合併（含 reviewedAt／updatedAt），避免審核後被舊 pending 整包蓋回造成畫面閃爍
  if (key === 'jiameng_overtime_applications') {
    try {
      const incoming = parseOvertimeArray(data)
      const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', key).maybeSingle()
      if (cloudErr) throw cloudErr
      data = mergeOvertimeApplicationLists(incoming, parseOvertimeArray(cloudRow?.data))
      try { localStorage.setItem(key, JSON.stringify(data)) } catch (_) {}
      didCloudMerge = true
    } catch (e) {
      console.warn('[Sync] overtime_applications merge failed; skip upsert', e?.message || e)
      return { skipped: true, reason: 'merge_failed' }
    }
  }

  // 預支申請流水：逐筆合併，禁止半包本機蓋掉其他人的借支
  if (key === 'jiameng_advances') {
    try {
      const incoming = Array.isArray(data) ? data : []
      const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', key).maybeSingle()
      if (cloudErr) throw cloudErr
      const cloudRaw = cloudRow?.data
      const cloud = Array.isArray(cloudRaw)
        ? cloudRaw
        : (typeof cloudRaw === 'string' ? (() => { try { return JSON.parse(cloudRaw || '[]') } catch (_) { return [] } })() : [])
      const byId = new Map()
      ;[...cloud, ...incoming].forEach((r) => {
        const id = String(r?.id || '').trim()
        if (!id) return
        const prev = byId.get(id)
        if (!prev) { byId.set(id, r); return }
        const ta = Date.parse(prev?.updatedAt || prev?.reviewedAt || prev?.transferredAt || prev?.createdAt || '') || 0
        const tb = Date.parse(r?.updatedAt || r?.reviewedAt || r?.transferredAt || r?.createdAt || '') || 0
        byId.set(id, tb >= ta ? r : prev)
      })
      data = Array.from(byId.values()).sort((a, b) => (Date.parse(b?.createdAt || '') || 0) - (Date.parse(a?.createdAt || '') || 0))
      try { localStorage.setItem(key, JSON.stringify(data)) } catch (_) {}
      didCloudMerge = true
    } catch (e) {
      console.warn('[Sync] advances merge failed; skip upsert', e?.message || e)
      return { skipped: true, reason: 'merge_failed' }
    }
  }

  // 車輛資訊隱藏清單：隱藏＝聯集；恢復顯示＝本機清單為雲端子集且較短時以本機為準（否則無法從雲端移除車牌）
  if (key === 'jiameng_vehicle_info_hidden') {
    try {
      const incomingObj =
        typeof data === 'object' && data !== null && !Array.isArray(data) ? data : {}
      const incPlates = Array.isArray(incomingObj.hiddenPlates)
        ? incomingObj.hiddenPlates.map((s) => String(s).trim()).filter(Boolean)
        : []
      const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', key).maybeSingle()
      if (cloudErr) throw cloudErr
      const cloudRaw = cloudRow?.data
      const cloudObj =
        typeof cloudRaw === 'object' && cloudRaw !== null && !Array.isArray(cloudRaw) ? cloudRaw : {}
      const cloudPlates = Array.isArray(cloudObj.hiddenPlates)
        ? cloudObj.hiddenPlates.map((s) => String(s).trim()).filter(Boolean)
        : []
      const cloudSet = new Set(cloudPlates)
      const incSubsetOfCloud = incPlates.every((p) => cloudSet.has(p))
      const isUnhideWave =
        incPlates.length < cloudPlates.length && incSubsetOfCloud
      let mergedPlates
      if (isUnhideWave) {
        mergedPlates = [...incPlates]
      } else {
        mergedPlates = [
          ...new Set([...cloudPlates, ...incPlates])
        ]
      }
      mergedPlates.sort((a, b) => a.localeCompare(b, 'zh-Hant'))
      data = { hiddenPlates: mergedPlates }
      didCloudMerge = true
    } catch (e) {
      console.warn('[Sync] vehicle_info_hidden merge failed; skip upsert', e?.message || e)
      return { skipped: true, reason: 'merge_failed' }
    }
  }

  // 魚類功能已下架：不再上傳／合併 jiameng_pets
  if (key === 'jiameng_pets') {
    return { skipped: true, reason: 'fish_feature_removed' }
  }

  if (key === 'jiameng_inventories') {
    try {
      const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', key).maybeSingle()
      if (cloudErr) throw cloudErr
      data = mergeInventoriesStore(cloudRow?.data, data)
      try { localStorage.setItem(key, JSON.stringify(data)) } catch (_) {}
      didCloudMerge = true
    } catch (e) {
      console.warn('[Sync] Blocked jiameng_inventories overwrite; cloud read failed', e)
      return { skipped: true, reason: 'merge_failed' }
    }
  }

  if (isSpotWorkArrayKey(key)) {
    try {
      const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', key).maybeSingle()
      if (cloudErr) throw cloudErr
      const cloud = parseSpotWorkArray(cloudRow?.data)
      const incoming = parseSpotWorkArray(data)
      const isLogs = String(key).endsWith('_logs')
      data = isLogs ? mergeSpotWorkLogs(incoming, cloud) : mergeSpotWorkGroups(incoming, cloud)
      try { localStorage.setItem(key, JSON.stringify(data)) } catch (_) {}
      didCloudMerge = true
    } catch (e) {
      console.warn('[Sync] spot/dian work merge failed; skip upsert', key, e?.message || e)
      return { skipped: true, reason: 'merge_failed' }
    }
  }

  // 預支還款：不可整包覆寫。先拉雲端，逐「帳號＋月份」比 entry.updatedAt 合併，
  // 舊裝置就算剛存了一筆，也只能更新它那一筆，不能把別人／別月的還款整包刷掉。
  if (key === 'jiameng_advance_repayments') {
    try {
      const { data: cloudRow, error: cloudErr } = await sb.from('app_data').select('data').eq('key', key).maybeSingle()
      if (cloudErr) throw cloudErr
      data = mergeAdvanceRepaymentMaps(data, cloudRow?.data)
      data = healAdvanceRepaymentBalances(data).map
      try { localStorage.setItem(key, JSON.stringify(data)) } catch (_) {}
      didCloudMerge = true
    } catch (e) {
      console.warn('[Sync] advance_repayments merge failed; skip upsert', e?.message || e)
      return { skipped: true, reason: 'merge_failed' }
    }
  }

  // 整包 key：雲端 updated_at 較新 → 拒絕舊裝置覆寫，並把雲端套回本機
  // 讀不到雲端現況時也不准盲寫（避免半包本機在超時後蓋掉完整雲端）
  if (!didCloudMerge) {
    try {
      const { data: cloudMeta, error: cloudErr } = await sb
        .from('app_data')
        .select('data, updated_at')
        .eq('key', key)
        .maybeSingle()
      if (cloudErr) throw cloudErr
      const cloudTs = Date.parse(cloudMeta?.updated_at || '') || 0
      if (cloudTs > writeAt + CLOCK_SKEW_MS) {
        console.warn('[Sync] skip stale write (cloud newer)', key, { cloudTs, writeAt })
        if (cloudMeta && typeof localStorage !== 'undefined') {
          const val = typeof cloudMeta.data === 'string'
            ? cloudMeta.data
            : JSON.stringify(cloudMeta.data ?? {})
          localStorage.setItem(key, val)
          try {
            window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } }))
          } catch (_) {}
        }
        return { skipped: true, reason: 'stale' }
      }
      // 陣列整包：雲端明顯較多時拒絕半包覆寫（合併型 key 應走上面分支）
      const cloudArr = Array.isArray(cloudMeta?.data)
        ? cloudMeta.data
        : (typeof cloudMeta?.data === 'string'
          ? (() => { try { const p = JSON.parse(cloudMeta.data || '[]'); return Array.isArray(p) ? p : null } catch (_) { return null } })()
          : null)
      const localArr = Array.isArray(data) ? data : null
      if (cloudArr && localArr && cloudArr.length > Math.max(localArr.length * 2, localArr.length + 5)) {
        console.warn('[Sync] skip shrink write', key, { cloud: cloudArr.length, local: localArr.length })
        try { localStorage.setItem(key, JSON.stringify(cloudArr)) } catch (_) {}
        try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
        return { skipped: true, reason: 'shrink' }
      }
    } catch (e) {
      console.warn('[Sync] cloud meta read failed; skip upsert to avoid wipe', key, e?.message || e)
      return { skipped: true, reason: 'cloud_meta_failed' }
    }
  }

  const doUpsertRow = async () => sb.from('app_data').upsert({
    key,
    data,
    updated_at: new Date(Math.max(writeAt, Date.now())).toISOString()
  }, { onConflict: 'key' })

  let { error } = await doUpsertRow()
  // 閒置後偶發 JWT 失效：刷一次再重試，避免整筆進失敗佇列
  if (error && isAuthFailureError(error)) {
    const auth = await ensureFreshAuthSession()
    if (auth?.ok) {
      ;({ error } = await doUpsertRow())
    }
  }
  if (error) throw error
}

async function scheduleUpsert(sb, key, value, debounceMs, writeAt = Date.now()) {
  try {
    if (!debounceMs) {
      try {
        const result = await runWriteExclusive(() => _doUpsert(sb, key, value, { writeAt }))
        if (result?.skipped) {
          queueOutbox(key, value, new Error(String(result.reason || 'skipped')), writeAt)
          return result
        }
        clearPendingWrite(key, value)
      } catch (e) {
        rememberSyncError(key, e)
        queueOutbox(key, value, e, writeAt)
        throw e
      }
      return
    }

    // 讓呼叫方可 await：同 key 的多次呼叫會一起等到「最後一次」實際送出結果
    const waitPromise = new Promise((resolve, reject) => {
      const list = _waiters.get(key) || []
      list.push({ resolve, reject })
      _waiters.set(key, list)
    })

    // coalesce latest（保留較新 writeAt）
    const prevPending = _pending.get(key)
    const nextWriteAt = Math.max(Number(writeAt) || Date.now(), Number(prevPending?.writeAt) || 0)
    _pending.set(key, { value, queuedAt: Date.now(), writeAt: nextWriteAt })
    const prev = _timer.get(key)
    if (prev) {
      try { clearTimeout(prev) } catch (_) {}
    }
    const id = setTimeout(async () => {
      _timer.delete(key)
      // 若同 key 正在寫入，等下一輪
      if (_inFlight.has(key)) {
        // 再排一次（保持最新）
        const p = _pending.get(key)
        scheduleUpsert(sb, key, p?.value, debounceMs, p?.writeAt)
        return
      }
      const payload = _pending.get(key)
      if (!payload) return
      _pending.delete(key)
      _inFlight.add(key)
      const done = (err) => {
        const list = _waiters.get(key) || []
        _waiters.delete(key)
        list.forEach((w) => {
          try {
            if (err) w.reject(err)
            else w.resolve(true)
          } catch (_) {}
        })
      }
      try {
        const result = await runWriteExclusive(() => _doUpsert(sb, key, payload.value, { writeAt: payload.writeAt }))
        if (result?.skipped) {
          queueOutbox(key, payload.value, new Error(String(result.reason || 'skipped')), payload.writeAt)
          done(null)
        } else {
          clearPendingWrite(key, payload.value)
          done(null)
        }
      } catch (e) {
        rememberSyncError(key, e)
        queueOutbox(key, payload.value, e, payload.writeAt)
        console.warn('syncKeyToSupabase failed:', key, e)
        done(e)
      } finally {
        _inFlight.delete(key)
        // 若寫入期間又有新值，立即補送一次
        if (_pending.has(key)) {
          const p = _pending.get(key)
          scheduleUpsert(sb, key, p?.value, debounceMs, p?.writeAt)
        }
      }
    }, debounceMs)
    _timer.set(key, id)
    return await waitPromise
  } catch (e) {
    rememberSyncError(key, e)
    queueOutbox(key, value, e, writeAt)
    console.warn('syncKeyToSupabase failed:', key, e)
    throw e
  }
}

/** 從雲端同步到本地（覆寫 localStorage），登入後呼叫一次 */
export async function syncFromSupabase() {
  const sb = getSupabaseClient()
  if (!sb) {
    if (typeof console !== 'undefined' && console.info) console.info('[Sync] 未設定 Supabase，僅使用本機資料')
    return
  }

  try {
    try {
      const { hydrateCompanyToolLocalCache } = await import('./companyToolSyncMerge')
      await hydrateCompanyToolLocalCache()
    } catch (_) {}
    await syncSchedulesFromCloud()
    const restP = Promise.all([
      queryWithTimeout(sb.from('leave_applications').select('*').order('created_at', { ascending: true })),
      queryWithTimeout(sb.from('special_leave_quota').select('account, days')),
      queryWithTimeout(sb.from('app_data').select('key, data').in('key', APP_DATA_KEYS), 12000),
      queryWithTimeout(sb.from('app_data').select('key, data').like('key', `${PROJECT_RECORD_PREFIX}%`)),
      queryWithTimeout(sb.from('app_data').select('key, data').like('key', `${PROJECT_RECORD_PREFIX_LEGACY}%`))
    ])

    const [leaveRes, quotaRes, appRes, prResNew, prResLegacy] = await restP
    const leaveList = (leaveRes.data || []).map(rowToLeaveRecord)
    const quotaMap = {}
    ;(quotaRes.data || []).forEach((r) => { quotaMap[r.account] = Number(r.days) || 0 })

    applyLeaveApplicationsFromCloud(leaveList)
    if (!quotaRes.error) localStorage.setItem(QUOTA_KEY, JSON.stringify(quotaMap))
    ;[LEAVE_KEY, QUOTA_KEY].forEach((key) => {
      try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
    })

    ;(appRes.data || []).forEach((r) => {
      try {
        const key = r.key
        // 交流區：本機有寫過就不覆寫，訊息僅能由管理員手動清除
        if (key === 'jiameng_memos') {
          const existing = localStorage.getItem(key)
          if (existing != null) return
        }
        // 加班申請：逐筆合併；本機剛審核時不准被雲端舊 pending 蓋回
        if (key === 'jiameng_overtime_applications') {
          const lastWrite = parseInt(localStorage.getItem('jiameng_overtime_applications_last_write') || '', 10)
          const existing = (() => {
            try {
              const raw = localStorage.getItem(key)
              return raw ? JSON.parse(raw) : []
            } catch (_) {
              return []
            }
          })()
          const incoming = Array.isArray(r.data)
            ? r.data
            : (typeof r.data === 'string' ? (() => { try { return JSON.parse(r.data || '[]') } catch (_) { return [] } })() : [])
          if (lastWrite && (Date.now() - lastWrite < 8000) && Array.isArray(existing) && existing.length > 0) {
            const mergedKeepLocal = mergeOvertimeApplicationLists(existing, incoming)
            localStorage.setItem(key, JSON.stringify(mergedKeepLocal))
            try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
            if (!isGuestCloudWriteBlocked()) {
              try { syncKeyToSupabase(key, JSON.stringify(mergedKeepLocal)) } catch (_) {}
            }
            return
          }
          const merged = mergeOvertimeApplicationLists(existing, incoming)
          localStorage.setItem(key, JSON.stringify(merged))
          try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
          if (JSON.stringify(merged) !== JSON.stringify(incoming) && !isGuestCloudWriteBlocked()) {
            try { syncKeyToSupabase(key, JSON.stringify(merged)) } catch (_) {}
          }
          return
        }
        // 預支申請：逐筆合併，本機獨有筆回傳救援
        if (key === 'jiameng_advances') {
          const existing = (() => {
            try {
              const raw = localStorage.getItem(key)
              return raw ? JSON.parse(raw) : []
            } catch (_) {
              return []
            }
          })()
          const incoming = Array.isArray(r.data)
            ? r.data
            : (typeof r.data === 'string' ? (() => { try { return JSON.parse(r.data || '[]') } catch (_) { return [] } })() : [])
          const byId = new Map()
          ;[...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])].forEach((x) => {
            const id = String(x?.id || '').trim()
            if (!id) return
            const prev = byId.get(id)
            if (!prev) { byId.set(id, x); return }
            const ta = Date.parse(prev?.updatedAt || prev?.reviewedAt || prev?.transferredAt || prev?.createdAt || '') || 0
            const tb = Date.parse(x?.updatedAt || x?.reviewedAt || x?.transferredAt || x?.createdAt || '') || 0
            byId.set(id, tb >= ta ? x : prev)
          })
          const merged = Array.from(byId.values()).sort((a, b) => (Date.parse(b?.createdAt || '') || 0) - (Date.parse(a?.createdAt || '') || 0))
          localStorage.setItem(key, JSON.stringify(merged))
          try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
          if (merged.length > (Array.isArray(incoming) ? incoming.length : 0) && !isGuestCloudWriteBlocked()) {
            try { syncKeyToSupabase(key, JSON.stringify(merged)) } catch (_) {}
          }
          return
        }
        if (isCompanyToolSyncKey(key)) {
          applyCompanyToolKeyFromCloud(key, r.data)
          try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
          return
        }
        // 入廠登記（出工回報）：逐筆合併，本機較多時回傳救援，避免被較短的雲端包整包蓋掉
        if (key === 'jiameng_work_reports') {
          const existing = (() => {
            try {
              const raw = localStorage.getItem(key)
              return raw ? JSON.parse(raw) : []
            } catch (_) {
              return []
            }
          })()
          const incoming = Array.isArray(r.data)
            ? r.data
            : (typeof r.data === 'string' ? (() => { try { return JSON.parse(r.data || '[]') } catch (_) { return [] } })() : [])
          const byId = new Map()
          ;[...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])].forEach((x) => {
            const id = String(x?.id || '').trim()
            if (!id) return
            const prev = byId.get(id)
            if (!prev) { byId.set(id, x); return }
            const ta = Date.parse(prev?.updatedAt || prev?.createdAt || '') || 0
            const tb = Date.parse(x?.updatedAt || x?.createdAt || '') || 0
            byId.set(id, tb >= ta ? x : prev)
          })
          const merged = Array.from(byId.values()).sort((a, b) => (Date.parse(b?.createdAt || '') || 0) - (Date.parse(a?.createdAt || '') || 0)).slice(-5000)
          localStorage.setItem(key, JSON.stringify(merged))
          try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
          if (merged.length > (Array.isArray(incoming) ? incoming.length : 0) && !isGuestCloudWriteBlocked()) {
            try { syncKeyToSupabase(key, JSON.stringify(merged)) } catch (_) {}
          }
          return
        }
        // 預支還款：逐月合併不可整包覆寫；本機還留著雲端沒有的月份時，合併後回傳雲端救援
        if (key === 'jiameng_advance_repayments') {
          const existing = (() => {
            try {
              const raw = localStorage.getItem(key)
              return raw ? JSON.parse(raw) : {}
            } catch (_) {
              return {}
            }
          })()
          const merged = healAdvanceRepaymentBalances(mergeAdvanceRepaymentMaps(existing, r.data)).map
          localStorage.setItem(key, JSON.stringify(merged))
          try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
          if (JSON.stringify(merged) !== JSON.stringify(parseRepaymentMap(r.data)) && !isGuestCloudWriteBlocked()) {
            try { syncKeyToSupabase(key, JSON.stringify(merged)) } catch (_) {}
          }
          return
        }
        // 待辦：改為合併而非跳過，避免「未在頁面時收不到更新」
        if (key === 'jiameng_todos') {
          const incoming = Array.isArray(r.data)
            ? r.data
            : (typeof r.data === 'string' ? (() => { try { return JSON.parse(r.data || '[]') } catch (_) { return [] } })() : [])
          const existing = (() => {
            try {
              const raw = localStorage.getItem(key)
              return raw ? JSON.parse(raw) : []
            } catch (_) {
              return []
            }
          })()
          const byId = new Map()
          ;[...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])].forEach((x) => {
            const id = String(x?.id || '').trim()
            if (!id) return
            const prev = byId.get(id)
            if (!prev) { byId.set(id, x); return }
            const ta = Date.parse(prev?.updatedAt || prev?.createdAt || '') || 0
            const tb = Date.parse(x?.updatedAt || x?.createdAt || '') || 0
            byId.set(id, tb >= ta ? x : prev)
          })
          const merged = Array.from(byId.values())
          const deletedMap = new Map()
          merged.forEach((x) => {
            if (String(x?.kind || '') !== 'daily_board_deleted') return
            const bid = String(x?.boardId || '').trim()
            if (!bid) return
            const t = Date.parse(x?.deletedAt || x?.createdAt || '') || 0
            const prev = deletedMap.get(bid) || 0
            if (t >= prev) deletedMap.set(bid, t)
          })
          const filtered = merged.filter((x) => {
            if (String(x?.kind || '') !== 'daily_board') return true
            const bid = String(x?.id || '').trim()
            const del = deletedMap.get(bid) || 0
            if (!del) return true
            const ts = Date.parse(x?.updatedAt || x?.createdAt || '') || 0
            return ts > del
          })
          const val = JSON.stringify(filtered)
          localStorage.setItem(key, val)
          try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
          return
        }
        // 承攬商出工：合併本機與雲端，避免離廠後被舊資料蓋回
        if (key === 'jiameng_contractor_work_logs') {
          const incoming = Array.isArray(r.data)
            ? r.data
            : (typeof r.data === 'string' ? (() => { try { return JSON.parse(r.data || '[]') } catch (_) { return [] } })() : [])
          const existing = (() => {
            try {
              const raw = localStorage.getItem(key)
              return raw ? JSON.parse(raw) : []
            } catch (_) {
              return []
            }
          })()
          const logKeyOf = (row) =>
            `${String(row?.date || '').slice(0, 10)}|${String(row?.siteName || '').trim()}|${String(row?.companyId || '').trim()}|${String(row?.personId || '').trim()}`
          const updatedAtOf = (row) => Math.max(Date.parse(row?.updatedAt || '') || 0, Date.parse(row?.createdAt || '') || 0)
          const byId = new Map()
          ;[...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])].forEach((row) => {
            const id = String(row?.id || '').trim() || logKeyOf(row)
            if (!id) return
            const prev = byId.get(id)
            if (!prev) { byId.set(id, row); return }
            const keep = updatedAtOf(row) >= updatedAtOf(prev) ? row : prev
            const other = keep === row ? prev : row
            byId.set(id, {
              ...other,
              ...keep,
              arrivalTime: String(keep.arrivalTime || other.arrivalTime || '').trim(),
              departureTime: String(keep.departureTime || other.departureTime || '').trim()
            })
          })
          const merged = Array.from(byId.values())
          localStorage.setItem(key, JSON.stringify(merged))
          try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
          return
        }
        // 牌庫：剛寫入 8 秒內不覆寫，避免購買卡包後被雲端舊資料蓋回、牌庫看不到新卡
        if (key === 'jiameng_card_collection') {
          const lastWrite = parseInt(localStorage.getItem('jiameng_card_collection_last_write') || '', 10)
          if (lastWrite && (Date.now() - lastWrite < 8000)) return
        }
        if (isSpotWorkArrayKey(key)) {
          const { merged, push } = applySpotWorkArrayFromCloud(key, r.data)
          if (push) {
            try { syncKeyToSupabase(key, JSON.stringify(merged)) } catch (_) {}
          }
          try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
          return
        }
        if (key === 'jiameng_site_billing') {
          const lastWrite = parseInt(localStorage.getItem('jiameng_site_billing_last_write') || '', 10)
          const parseMap = (raw) => {
            let parsed = raw
            if (typeof raw === 'string') {
              try { parsed = JSON.parse(raw || '{}') } catch (_) { parsed = {} }
            }
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
            const out = {}
            Object.entries(parsed).forEach(([k, v]) => {
              const site = String(k || '').trim()
              const party = String(v || '').trim()
              if (site && party) out[site] = party
            })
            return out
          }
          let existing = {}
          try {
            existing = parseMap(localStorage.getItem(key))
          } catch (_) {
            existing = {}
          }
          const cloud = parseMap(r.data)
          if (lastWrite && Date.now() - lastWrite < 60000) {
            if (Object.keys(existing).length > 0) {
              try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
              return
            }
          }
          if (Object.keys(cloud).length === 0 && Object.keys(existing).length > 0) {
            try { syncKeyToSupabase(key, JSON.stringify(existing)) } catch (_) {}
            try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
            return
          }
          const merged = { ...cloud, ...existing }
          localStorage.setItem(key, JSON.stringify(merged))
          if (Object.keys(merged).length > Object.keys(cloud).length) {
            try { syncKeyToSupabase(key, JSON.stringify(merged)) } catch (_) {}
          }
          try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
          return
        }
        if (key === 'jiameng_pets') {
          // 魚類已下架：不寫入本機寵物包，保留雲端資料不動
          return
        }
        if (key === 'jiameng_inventories') {
          const lastWrite = parseInt(localStorage.getItem('jiameng_inventories_last_write') || '', 10)
          if (lastWrite && (Date.now() - lastWrite < 8000)) return
          const existing = (() => {
            try {
              const raw = localStorage.getItem(key)
              return raw ? JSON.parse(raw) : {}
            } catch (_) {
              return {}
            }
          })()
          const merged = mergeInventoriesStore(existing, r.data)
          localStorage.setItem(key, JSON.stringify(merged))
          try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
          return
        }
        localStorage.setItem(key, typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? {}))
        try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
      } catch (_) {}
    })

    // 專案缺失表：寫入每專案 key（不再寫整包 map，避免 OOM）
    try {
      const rowsNew = Array.isArray(prResNew?.data) ? prResNew.data : []
      const rowsLegacy = Array.isArray(prResLegacy?.data) ? prResLegacy.data : []
      const rows = [...rowsNew, ...rowsLegacy]
      rows.forEach((r) => {
        const key = String(r?.key || '')
        let pid = ''
        if (key.startsWith(PROJECT_RECORD_PREFIX)) {
          pid = decodeURIComponent(String(key).slice(PROJECT_RECORD_PREFIX.length).trim())
        } else if (key.startsWith(PROJECT_RECORD_PREFIX_LEGACY)) {
          pid = String(key).slice(PROJECT_RECORD_PREFIX_LEGACY.length).trim()
        } else {
          return
        }
        const data = r?.data
        const arr = Array.isArray(data) ? data : (typeof data === 'string' ? (() => { try { return JSON.parse(data || '[]') } catch (_) { return [] } })() : [])

        // 重要：刷新/登入時不要用雲端覆蓋掉本機較新的資料（會造成「重新整理就消失」）
        let localArr = []
        try {
          const rawLocal = localStorage.getItem(`${PROJECT_RECORD_PREFIX_LEGACY}${pid}`)
          localArr = rawLocal ? JSON.parse(rawLocal) : []
        } catch (_) {
          localArr = []
        }
        const merged = mergeArr(localArr, arr)
        // 一律寫入本機 ':' key（全 app 讀取都走這個）
        const mergedStr = JSON.stringify(merged)
        localStorage.setItem(`${PROJECT_RECORD_PREFIX_LEGACY}${pid}`, mergedStr)

        // healing：若本機有較新/較多資料，補回雲端（避免雲端漏寫造成下一次刷新消失）
        try {
          if ((merged?.length || 0) > (arr?.length || 0)) {
            // 補寫回「新 key」（安全命名）
            syncKeyToSupabase(`${PROJECT_RECORD_PREFIX}${encodeURIComponent(pid)}`, JSON.stringify(merged))
          }
        } catch (_) {}
      })
    } catch (_) {}
    if (typeof console !== 'undefined' && console.info) {
      console.info('[Sync] 已從雲端載入', { 排程: (schedRes.data || []).length, 請假: (leaveRes.data || []).length, app_data: (appRes.data || []).length })
    }
    // 入廠 AABB：同日同案場同人多筆合併（動態 import 避免與 workReportStorage 循環依賴）
    try {
      const wr = await import('./workReportStorage.js')
      if (wr.healDuplicateWorkReports?.()) {
        try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key: 'jiameng_work_reports' } })) } catch (_) {}
      }
    } catch (_) {}
  } catch (e) {
    if (typeof console !== 'undefined' && console.warn) console.warn('[Sync] 從雲端載入失敗', e)
  }
}

const RED_ENVELOPE_CONFIG_KEY = 'jiameng_red_envelope_config'

/** 僅拉取搶紅包設定並寫入 localStorage（供一般用戶在交流區使用，避免初始 sync 因 RLS 未回傳此 key 而看不到） */
export async function fetchRedEnvelopeConfigFromSupabase() {
  const sb = getSupabaseClient()
  if (!sb) return
  try {
    const { data: row, error } = await sb.from('app_data').select('data').eq('key', RED_ENVELOPE_CONFIG_KEY).maybeSingle()
    if (error || row == null) return
    const val = typeof row.data === 'string' ? row.data : JSON.stringify(row.data ?? {})
    localStorage.setItem(RED_ENVELOPE_CONFIG_KEY, val)
    try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key: RED_ENVELOPE_CONFIG_KEY } })) } catch (_) {}
  } catch (_) {}
}

/** 從雲端拉取單一 app_data key 並寫入 localStorage（供管理員開啟兌換請求等畫面時強制取得最新列表） */
export async function refreshAppDataKeyFromSupabase(key) {
  const sb = getSupabaseClient()
  if (!sb || !key) return
  try {
    const { data: row, error } = await sb.from('app_data').select('data').eq('key', key).maybeSingle()
    if (error || row == null) return
    if (isCompanyToolSyncKey(key)) {
      const { hydrateCompanyToolLocalCache } = await import('./companyToolSyncMerge')
      await hydrateCompanyToolLocalCache()
      applyCompanyToolKeyFromCloud(key, row.data)
    } else if (key === 'jiameng_todos') {
      const incoming = Array.isArray(row.data)
        ? row.data
        : (typeof row.data === 'string' ? (() => { try { return JSON.parse(row.data || '[]') } catch (_) { return [] } })() : [])
      const existing = (() => {
        try {
          const raw = localStorage.getItem(key)
          return raw ? JSON.parse(raw) : []
        } catch (_) {
          return []
        }
      })()
      const byId = new Map()
      ;[...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])].forEach((x) => {
        const id = String(x?.id || '').trim()
        if (!id) return
        const prev = byId.get(id)
        if (!prev) { byId.set(id, x); return }
        const ta = Date.parse(prev?.updatedAt || prev?.createdAt || '') || 0
        const tb = Date.parse(x?.updatedAt || x?.createdAt || '') || 0
        byId.set(id, tb >= ta ? x : prev)
      })
      const merged = JSON.stringify(Array.from(byId.values()))
      localStorage.setItem(key, merged)
    } else if (key === 'jiameng_projects') {
      const cloudRaw = row.data
      const fromCloud = Array.isArray(cloudRaw)
        ? cloudRaw
        : (typeof cloudRaw === 'string' ? (() => { try { return JSON.parse(cloudRaw || '[]') } catch (_) { return [] } })() : [])
      let existing = []
      try {
        const raw = localStorage.getItem(key)
        const parsed = raw ? JSON.parse(raw) : []
        existing = Array.isArray(parsed) ? parsed : []
      } catch (_) {
        existing = []
      }
      const projectUpdatedAt = (p) => Math.max(Date.parse(p?.updatedAt || '') || 0, Date.parse(p?.createdAt || '') || 0)
      const byId = new Map()
      ;[...fromCloud, ...existing].forEach((p) => {
        const id = String(p?.id || '').trim()
        if (!id) return
        const prev = byId.get(id)
        if (!prev) { byId.set(id, p); return }
        const keep = projectUpdatedAt(p) >= projectUpdatedAt(prev) ? p : prev
        byId.set(id, keep)
      })
      const merged = Array.from(byId.values()).sort(
        (a, b) => (Date.parse(b?.createdAt || '') || 0) - (Date.parse(a?.createdAt || '') || 0)
      )
      localStorage.setItem(key, JSON.stringify(merged))
    } else if (isSpotWorkArrayKey(key)) {
      const { merged, push } = applySpotWorkArrayFromCloud(key, row.data)
      if (push) {
        try { syncKeyToSupabase(key, JSON.stringify(merged)) } catch (_) {}
      }
    } else if (key === 'jiameng_pets') {
      return
    } else if (key === 'jiameng_inventories') {
      const lastWrite = parseInt(localStorage.getItem('jiameng_inventories_last_write') || '', 10)
      if (lastWrite && (Date.now() - lastWrite < 8000)) return
      const existing = (() => {
        try {
          const raw = localStorage.getItem(key)
          return raw ? JSON.parse(raw) : {}
        } catch (_) {
          return {}
        }
      })()
      const merged = mergeInventoriesStore(existing, row.data)
      localStorage.setItem(key, JSON.stringify(merged))
    } else {
      const val = typeof row.data === 'string' ? row.data : JSON.stringify(row.data ?? (Array.isArray(row.data) ? [] : {}))
      localStorage.setItem(key, val)
    }
    try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
  } catch (_) {}
}

const CARD_DEFINITIONS_KEY = 'jiameng_card_definitions'
const CARD_SHOP_KEY = 'jiameng_card_shop'
const CARD_BACK_DEFINITIONS_KEY = 'jiameng_card_back_definitions'

/** 僅拉取卡牌定義與商城並寫入 localStorage（供一般用戶在商城看到單卡與卡包；若初始 sync 因 RLS 或時序未回傳這些 key 可補拉） */
export async function fetchCardShopDataFromSupabase() {
  const sb = getSupabaseClient()
  if (!sb) return
  try {
    const { data: rows, error } = await sb.from('app_data').select('key, data').in('key', [CARD_DEFINITIONS_KEY, CARD_SHOP_KEY, CARD_BACK_DEFINITIONS_KEY])
    if (error || !Array.isArray(rows)) return
    for (const r of rows) {
      const key = r?.key
      if (!key) continue
      const val = typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? (key === CARD_DEFINITIONS_KEY || key === CARD_BACK_DEFINITIONS_KEY ? [] : {}))
      localStorage.setItem(key, val)
      try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
    }
  } catch (_) {}
}

const ANNOUNCEMENTS_KEY = 'jiameng_announcements'

/** 僅從雲端讀取公布欄陣列（不寫入 localStorage），供合併用 */
async function fetchAnnouncementsFromSupabase() {
  const sb = getSupabaseClient()
  if (!sb) return []
  try {
    const { data: row, error } = await sb.from('app_data').select('data').eq('key', ANNOUNCEMENTS_KEY).maybeSingle()
    if (error) return []
    const data = row?.data
    if (Array.isArray(data)) return data
    if (typeof data === 'string') {
      try { return JSON.parse(data || '[]') } catch (_) { return [] }
    }
    return []
  } catch (_) {
    return []
  }
}

/** 從雲端拉取公布欄並寫入 localStorage，觸發 UI 更新（確保首頁公布欄及時同步） */
export async function refreshAnnouncementsFromSupabase() {
  const sb = getSupabaseClient()
  if (!sb) return
  try {
    const lastWrite = parseInt(localStorage.getItem('jiameng_announcements_last_write') || '', 10)
    if (lastWrite && (Date.now() - lastWrite < 8000)) return
    const incoming = await fetchAnnouncementsFromSupabase()
    const val = JSON.stringify(incoming)
    localStorage.setItem(ANNOUNCEMENTS_KEY, val)
    try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key: ANNOUNCEMENTS_KEY } })) } catch (_) {}
  } catch (_) {}
}

/** 交流區輪詢備援：從雲端拉取 jiameng_memos 並與本機合併後寫回，再觸發 UI 更新（Realtime 未送達時仍能及時同步） */
export async function refreshMemosFromSupabase() {
  const sb = getSupabaseClient()
  if (!sb) return
  try {
    const { data: row, error } = await sb.from('app_data').select('data').eq('key', MEMOS_KEY).maybeSingle()
    if (error) return
    const incoming = Array.isArray(row?.data) ? row.data : (typeof row?.data === 'string' ? (() => { try { return JSON.parse(row.data || '[]') } catch (_) { return [] } })() : [])
    const existing = (() => { try { return JSON.parse(localStorage.getItem(MEMOS_KEY) || '[]') } catch (_) { return [] } })()
    const byTopicId = new Map()
    function mergeTopicMessages(a, b) {
      const arrA = Array.isArray(a) ? a : []
      const arrB = Array.isArray(b) ? b : []
      const byId = new Map()
      ;[...arrA, ...arrB].forEach((m) => {
        const id = String(m?.id || '').trim()
        if (!id) return
        const prev = byId.get(id)
        if (!prev) { byId.set(id, m); return }
        const ta = Date.parse(prev?.createdAt || '') || 0
        const tb = Date.parse(m?.createdAt || '') || 0
        byId.set(id, tb >= ta ? m : prev)
      })
      return Array.from(byId.values()).sort((x, y) => (Date.parse(x?.createdAt || '') || 0) - (Date.parse(y?.createdAt || '') || 0))
    }
    // 交流區：合併時絕不縮減訊息，僅管理員手動清除可清空
    ;[...existing, ...incoming].forEach((t) => {
      const tid = String(t?.id ?? '').trim()
      if (!tid) return
      const prev = byTopicId.get(tid)
      const prevMsgs = Array.isArray(prev?.messages) ? prev.messages : []
      const incMsgs = Array.isArray(t?.messages) ? t.messages : []
      const mergedMsgs = mergeTopicMessages(prevMsgs, incMsgs)
      if (!prev) {
        byTopicId.set(tid, { ...t, messages: mergedMsgs })
        return
      }
      byTopicId.set(tid, { ...prev, ...t, messages: mergedMsgs })
    })
    const merged = Array.from(byTopicId.values())
    localStorage.setItem(MEMOS_KEY, JSON.stringify(merged))
    try {
      window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key: MEMOS_KEY } }))
    } catch (_) {}
  } catch (_) {}
}

/**
 * 手動從雲端拉一輪：先送出本機佇列，再全量 sync，並合併交流區 memos（登入時若本機已有 memos 會跳過覆寫，此處補齊）。
 * 完成後觸發 __ALL__，讓各頁 useRealtimeKeys / 頂欄徽章重新讀 localStorage。
 */
/** 點工／隱藏：只拉這幾個 key 合併進本機；要補雲端就丟佇列，不在這裡卡住畫面 */
export async function syncSpotWorkKeysFromCloud() {
  const sb = getSupabaseClient()
  if (!sb) return { ok: false }
  try {
    const { data, error } = await queryWithTimeout(
      sb.from('app_data').select('key, data').in('key', SPOT_WORK_ARRAY_KEYS),
      6000
    )
    if (error && !error.timeout) console.warn('[Sync] spot work keys', error)
    const byKey = new Map()
    ;(Array.isArray(data) ? data : []).forEach((r) => {
      if (r?.key) byKey.set(r.key, r.data)
    })
    for (const key of SPOT_WORK_ARRAY_KEYS) {
      applySpotWorkArrayFromCloud(key, byKey.has(key) ? byKey.get(key) : [])
      try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key } })) } catch (_) {}
      // 追上雲端只拉不推：不可在 catch-up 用本機舊檔回寫雲端
    }
    return { ok: true }
  } catch (e) {
    console.warn('[Sync] syncSpotWorkKeysFromCloud', e)
    return { ok: false, error: e }
  }
}

/** 行事曆單獨先拉、與本機合併，不等魚缸／點工大包 */
export async function syncSchedulesFromCloud() {
  const sb = getSupabaseClient()
  if (!sb) return { ok: false }
  try {
    await pullRecentScheduleUpdates()
    await pullCalendarEventsFromCloud()
    const localIds = new Set(readLocalSchedules().map((s) => String(s?.id || '')))
    const missing = []
    const pageSize = 400
    for (let from = 0; from < 4000; from += pageSize) {
      const { data, error } = await queryWithTimeout(
        sb.from('engineering_schedules').select('id').order('created_at', { ascending: false }).range(from, from + pageSize - 1),
        7000
      )
      if (!Array.isArray(data) || error) break
      data.forEach((r) => {
        const id = String(r?.id || '')
        if (id && !localIds.has(id)) missing.push(id)
      })
      if (data.length < pageSize) break
    }
    for (let i = 0; i < missing.length; i += 40) {
      const batch = missing.slice(i, i + 40)
      await followThroughScheduleQuery(
        sb.from('engineering_schedules').select('id, data, created_at').in('id', batch),
        7000
      )
    }
    try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key: SCHEDULE_KEY } })) } catch (_) {}
    return { ok: true }
  } catch (e) {
    console.warn('[Sync] syncSchedulesFromCloud', e)
    return { ok: false, error: e }
  }
}

export async function pullLatestFromCloud() {
  if (!isSupabaseEnabled()) {
    try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key: '__ALL__' } })) } catch (_) {}
    return { ok: true, localOnly: true }
  }
  try {
    await syncSchedulesFromCloud()
    // 先拉雲端再補送佇列：避免慢速 iPhone 在 8 秒假成功後重整，把未完成的拉取砍掉
    const rest = (async () => {
      await Promise.race([
        syncSpotWorkKeysFromCloud(),
        new Promise((resolve) => setTimeout(resolve, 8000))
      ])
      await syncFromSupabase()
      await flushSyncOutbox()
      try { await refreshMemosFromSupabase() } catch (_) {}
      return { ok: true }
    })()
    const finished = await Promise.race([
      rest.then(() => ({ ok: true })),
      new Promise((resolve) => setTimeout(() => resolve({ ok: false, timeout: true }), 25000))
    ])
    try { window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key: '__ALL__' } })) } catch (_) {}
    // 逾時仍讓背景 rest 繼續跑；呼叫端不應當成成功去 reload 打斷
    return finished
  } catch (e) {
    if (typeof console !== 'undefined' && console.warn) console.warn('[Sync] pullLatestFromCloud 失敗', e)
    return { ok: false, error: e }
  }
}

export { isSupabaseEnabled, fetchAnnouncementsFromSupabase }
