import { syncKeyToSupabase } from './supabaseSync'
import { isGuestCloudWriteBlocked } from './guestAuth'
import { normalizeSite } from './spotWorkStorage'

export const SITE_BILLING_KEY = 'jiameng_site_billing'

function readMap() {
  try {
    const raw = localStorage.getItem(SITE_BILLING_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out = {}
    Object.entries(parsed).forEach(([k, v]) => {
      const site = normalizeSite(k)
      const party = String(v || '').trim()
      if (site && party) out[site] = party
    })
    return out
  } catch (_) {
    return {}
  }
}

function writeMap(map) {
  const val = JSON.stringify(map && typeof map === 'object' ? map : {})
  localStorage.setItem(SITE_BILLING_KEY, val)
  try {
    localStorage.setItem(`${SITE_BILLING_KEY}_last_write`, String(Date.now()))
  } catch (_) {}
  if (!isGuestCloudWriteBlocked()) syncKeyToSupabase(SITE_BILLING_KEY, val)
}

export function getSiteBillingMap() {
  return readMap()
}

export function setSiteBillingParty(siteName, party) {
  const site = normalizeSite(siteName)
  if (!site) return { success: false, message: '案場無效' }
  const cur = readMap()
  const next = String(party || '').trim()
  if (!next) delete cur[site]
  else cur[site] = next
  try {
    writeMap(cur)
    return { success: true }
  } catch (e) {
    console.error('Error saving site billing party:', e)
    return { success: false, message: '儲存失敗' }
  }
}

export function listSiteBillingParties() {
  const names = new Set()
  Object.values(readMap()).forEach((p) => {
    const t = String(p || '').trim()
    if (t) names.add(t)
  })
  return [...names].sort((a, b) => a.localeCompare(b, 'zh-Hant'))
}

/** 刪除一個請款對象名稱，所有案場若對到此對象一併清空 */
export function removeBillingPartyName(party) {
  const name = String(party || '').trim()
  if (!name || name === '未設定') return { success: false, message: '對象無效' }
  const cur = readMap()
  let changed = false
  Object.keys(cur).forEach((site) => {
    if (String(cur[site] || '').trim() === name) {
      delete cur[site]
      changed = true
    }
  })
  if (!changed) return { success: true, changed: false }
  try {
    writeMap(cur)
    return { success: true, changed: true }
  } catch (e) {
    console.error('Error removing billing party:', e)
    return { success: false, message: '刪除失敗' }
  }
}
