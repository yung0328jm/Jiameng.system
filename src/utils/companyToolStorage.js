// 公司工具清單：名稱、編號、所在案場、價格
import { syncKeyToSupabase } from './supabaseSync'
import { setLocalStorageItem } from './localStorageSafe'
import { isGuestCloudWriteBlocked } from './guestAuth'
import {
  COMPANY_TOOLS_KEY,
  parseCompanyToolArray
} from './companyToolSyncMerge'

export { COMPANY_TOOLS_KEY }

let lastSaveErrorMessage = ''

function loadAllIncludingDeleted() {
  try {
    return parseCompanyToolArray(localStorage.getItem(COMPANY_TOOLS_KEY))
  } catch (e) {
    console.error('companyToolStorage loadAllIncludingDeleted', e)
    return []
  }
}

function saveAll(list) {
  lastSaveErrorMessage = ''
  if (isGuestCloudWriteBlocked()) {
    lastSaveErrorMessage = '訪客無法寫入工具清單'
    return false
  }
  try {
    const val = JSON.stringify(Array.isArray(list) ? list : [])
    const wrote = setLocalStorageItem(COMPANY_TOOLS_KEY, val)
    if (!wrote.ok) {
      lastSaveErrorMessage = wrote.message || '寫入失敗'
      return false
    }
    try { localStorage.setItem(`${COMPANY_TOOLS_KEY}_last_write`, String(Date.now())) } catch (_) {}
    syncKeyToSupabase(COMPANY_TOOLS_KEY, val)
    return true
  } catch (e) {
    lastSaveErrorMessage = e?.message ? `寫入失敗：${e.message}` : '寫入失敗'
    return false
  }
}

export function getCompanyTools() {
  return loadAllIncludingDeleted()
    .filter((r) => !r?.deleted)
    .sort((a, b) => {
      const ca = String(a?.code || '').localeCompare(String(b?.code || ''), 'zh-Hant')
      if (ca !== 0) return ca
      return String(a?.name || '').localeCompare(String(b?.name || ''), 'zh-Hant')
    })
}

export function parseToolPrice(raw) {
  const t = String(raw ?? '').trim().replace(/,/g, '')
  if (!t) return 0
  const n = Number(t)
  if (!Number.isFinite(n) || n < 0) return null
  return Math.round(n * 100) / 100
}

function normalizeCode(code) {
  return String(code || '').trim()
}

function findLiveByCode(list, code, exceptId) {
  const want = normalizeCode(code).toLowerCase()
  if (!want) return null
  return (list || []).find((r) => {
    if (r?.deleted) return false
    if (exceptId && String(r?.id || '') === String(exceptId)) return false
    return normalizeCode(r?.code).toLowerCase() === want
  }) || null
}

export function addCompanyTool({ name, code, siteName, price, note, updatedBy, updatedByName } = {}) {
  const n = String(name || '').trim()
  const c = normalizeCode(code)
  const site = String(siteName || '').trim()
  const p = parseToolPrice(price)
  if (!n) return { success: false, message: '請填寫工具名稱' }
  if (!c) return { success: false, message: '請填寫工具編號' }
  if (p == null) return { success: false, message: '價格格式不正確' }
  const list = loadAllIncludingDeleted()
  if (findLiveByCode(list, c)) {
    return { success: false, message: `編號「${c}」已存在` }
  }
  const now = new Date().toISOString()
  const rec = {
    id: `tool_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    name: n,
    code: c,
    siteName: site,
    price: p,
    note: String(note || '').trim(),
    updatedBy: String(updatedBy || '').trim(),
    updatedByName: String(updatedByName || '').trim(),
    createdAt: now,
    updatedAt: now
  }
  list.push(rec)
  if (!saveAll(list)) return { success: false, message: lastSaveErrorMessage || '新增失敗' }
  return { success: true, record: rec }
}

export function updateCompanyTool(id, patch = {}) {
  const rid = String(id || '').trim()
  if (!rid) return { success: false, message: '無效的工具' }
  const list = loadAllIncludingDeleted()
  const idx = list.findIndex((r) => String(r?.id || '') === rid && !r?.deleted)
  if (idx < 0) return { success: false, message: '找不到該工具' }
  const prev = list[idx]
  const nextName = patch.name !== undefined ? String(patch.name || '').trim() : String(prev.name || '').trim()
  const nextCode = patch.code !== undefined ? normalizeCode(patch.code) : normalizeCode(prev.code)
  const nextSite = patch.siteName !== undefined ? String(patch.siteName || '').trim() : String(prev.siteName || '').trim()
  const nextPrice = patch.price !== undefined ? parseToolPrice(patch.price) : Number(prev.price) || 0
  if (!nextName) return { success: false, message: '請填寫工具名稱' }
  if (!nextCode) return { success: false, message: '請填寫工具編號' }
  if (nextPrice == null) return { success: false, message: '價格格式不正確' }
  if (findLiveByCode(list, nextCode, rid)) {
    return { success: false, message: `編號「${nextCode}」已存在` }
  }
  list[idx] = {
    ...prev,
    name: nextName,
    code: nextCode,
    siteName: nextSite,
    price: nextPrice,
    note: patch.note !== undefined ? String(patch.note || '').trim() : String(prev.note || ''),
    updatedBy: String(patch.updatedBy || prev.updatedBy || '').trim(),
    updatedByName: String(patch.updatedByName || prev.updatedByName || '').trim(),
    updatedAt: new Date().toISOString()
  }
  if (!saveAll(list)) return { success: false, message: lastSaveErrorMessage || '儲存失敗' }
  return { success: true, record: list[idx] }
}

export function deleteCompanyTool(id) {
  const rid = String(id || '').trim()
  if (!rid) return { success: false, message: '無效的工具' }
  const list = loadAllIncludingDeleted()
  const idx = list.findIndex((r) => String(r?.id || '') === rid && !r?.deleted)
  if (idx < 0) return { success: false, message: '找不到該工具' }
  const now = new Date().toISOString()
  list[idx] = {
    ...list[idx],
    deleted: true,
    deletedAt: now,
    updatedAt: now
  }
  if (!saveAll(list)) return { success: false, message: lastSaveErrorMessage || '刪除失敗' }
  return { success: true }
}
