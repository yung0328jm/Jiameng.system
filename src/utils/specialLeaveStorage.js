// 特休天數：管理者設定可休天數，事由為「特休」之核准請假自動計入已休
import { getLeaveApplications } from './leaveApplicationStorage'
import { getSupabaseClient } from './supabaseClient'
import { isGuestCloudWriteBlocked } from './guestAuth'

const SPECIAL_LEAVE_QUOTA_KEY = 'jiameng_special_leave_quota'

// iPhone Safari 切背景／關頁會殺掉進行中的上傳：先落地佇列，下次開頁再補送
const QUOTA_OUTBOX_KEY = 'jiameng_special_leave_quota_outbox_v1'

function loadQuotaOutbox() {
  try {
    const raw = localStorage.getItem(QUOTA_OUTBOX_KEY)
    const obj = raw ? JSON.parse(raw) : {}
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {}
  } catch (_) {
    return {}
  }
}

function queueQuotaUpsert(account, days) {
  const out = loadQuotaOutbox()
  out[String(account)] = { account: String(account), days: Number(days) || 0, queuedAt: Date.now() }
  try { localStorage.setItem(QUOTA_OUTBOX_KEY, JSON.stringify(out)) } catch (_) {}
}

function clearQuotaOutbox(account) {
  const out = loadQuotaOutbox()
  if (!Object.prototype.hasOwnProperty.call(out, String(account))) return
  delete out[String(account)]
  try { localStorage.setItem(QUOTA_OUTBOX_KEY, JSON.stringify(out)) } catch (_) {}
}

async function uploadQuotaOnce(account, days) {
  const sb = getSupabaseClient()
  if (!sb || account == null) return false
  try {
    const { error } = await sb.from('special_leave_quota').upsert({ account: String(account), days: Number(days) || 0 }, { onConflict: 'account' })
    if (error) throw error
    return true
  } catch (e) {
    console.warn('syncQuotaToSupabase:', e)
    return false
  }
}

const syncQuotaToSupabase = async (account, days) => {
  if (isGuestCloudWriteBlocked()) return
  const sb = getSupabaseClient()
  if (!sb || account == null) return
  queueQuotaUpsert(account, days)
  if (await uploadQuotaOnce(account, days)) clearQuotaOutbox(account)
}

/** 補送佇列中的特休天數設定（開頁、回到前景、輪詢時呼叫） */
export async function flushSpecialLeaveQuotaOutbox() {
  if (isGuestCloudWriteBlocked()) return { ok: 0, fail: 0 }
  const sb = getSupabaseClient()
  if (!sb) return { ok: 0, fail: 0 }
  const map = getQuotaMap()
  const entries = Object.values(loadQuotaOutbox()).slice(0, 30)
  let ok = 0
  let fail = 0
  for (const entry of entries) {
    const days = map[entry.account] != null ? map[entry.account] : entry.days
    if (await uploadQuotaOnce(entry.account, days)) {
      clearQuotaOutbox(entry.account)
      ok += 1
    } else {
      fail += 1
    }
  }
  return { ok, fail }
}

/** 取得各使用者特休可休天數 { account: number } */
const getQuotaMap = () => {
  try {
    const raw = localStorage.getItem(SPECIAL_LEAVE_QUOTA_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch (e) {
    console.error('getQuotaMap:', e)
    return {}
  }
}

/** 取得指定帳號的特休可休天數（管理者設定） */
export const getSpecialLeaveQuota = (account) => {
  const map = getQuotaMap()
  const v = map[account]
  return typeof v === 'number' && v >= 0 ? v : 0
}

/** 設定指定帳號的特休可休天數（僅管理者） */
export const setSpecialLeaveQuota = (account, days) => {
  try {
    const map = getQuotaMap()
    const d = Math.max(0, Math.floor(Number(days) || 0))
    map[account] = d
    localStorage.setItem(SPECIAL_LEAVE_QUOTA_KEY, JSON.stringify(map))
    syncQuotaToSupabase(account, d)
    return { success: true }
  } catch (e) {
    console.error('setSpecialLeaveQuota:', e)
    return { success: false, message: '儲存失敗' }
  }
}

/** 從請假申請計算：事由含「特休」且已核准的天數總和（供單一帳號） */
export const getSpecialLeaveUsed = (account) => {
  const list = getLeaveApplications()
  const is特休 = (reason) => (reason || '').toString().trim().includes('特休')
  let days = 0
  list.forEach((r) => {
    if (r.userId !== account) return
    if ((r.status || '') !== 'approved') return
    if (!is特休(r.reason)) return
    const start = new Date(r.startDate)
    const end = new Date(r.endDate)
    if (isNaN(start.getTime()) || isNaN(end.getTime())) return
    const cur = new Date(start)
    while (cur <= end) {
      days += 1
      cur.setDate(cur.getDate() + 1)
    }
  })
  return days
}

/** 剩餘特休天數 = 可休 - 已休（不小於 0） */
export const getSpecialLeaveRemaining = (account) => {
  const quota = getSpecialLeaveQuota(account)
  const used = getSpecialLeaveUsed(account)
  return Math.max(0, quota - used)
}
