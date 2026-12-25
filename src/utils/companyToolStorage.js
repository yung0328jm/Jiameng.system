// 公司工具清單：管理員建檔；一般用戶申請轉移案場
import { syncKeyToSupabase } from './supabaseSync'
import { setLocalStorageItem } from './localStorageSafe'
import { isGuestCloudWriteBlocked } from './guestAuth'
import { getCurrentUserRole } from './authStorage'
import {
  COMPANY_TOOLS_KEY,
  COMPANY_TOOL_TRANSFERS_KEY,
  COMPANY_TOOL_LOGS_KEY,
  parseCompanyToolArray,
  getCompanyToolLocalList,
  setCompanyToolLocalList
} from './companyToolSyncMerge'

export { COMPANY_TOOLS_KEY, COMPANY_TOOL_TRANSFERS_KEY, COMPANY_TOOL_LOGS_KEY }

export const TOOL_CATEGORIES = ['電動工具', '鑽頭鑽尾', '電池', '其他']
export const TOOL_STOCK_STATUSES = [
  { value: 'in_stock', label: '在庫' },
  { value: 'in_use', label: '使用中' },
  { value: 'broken', label: '故障' },
  { value: 'lost', label: '遺失' }
]

let lastSaveErrorMessage = ''

function isAdminUser() {
  return String(getCurrentUserRole() || '').trim() === 'admin'
}

function loadKey(key) {
  try {
    return getCompanyToolLocalList(key)
  } catch (e) {
    console.error('companyToolStorage loadKey', key, e)
    return []
  }
}

function saveKey(key, list) {
  lastSaveErrorMessage = ''
  if (isGuestCloudWriteBlocked()) {
    lastSaveErrorMessage = '訪客無法寫入工具清單'
    return false
  }
  try {
    const next = Array.isArray(list) ? list : []
    const val = JSON.stringify(next)
    setCompanyToolLocalList(key, next)
    const wrote = setLocalStorageItem(key, val)
    if (!wrote.ok) {
      // iPhone 本機空間不足時仍保留記憶體／IndexedDB，並立刻上傳雲端
      console.warn('company tools localStorage full; kept cache and uploading', key)
    }
    try { localStorage.setItem(`${key}_last_write`, String(Date.now())) } catch (_) {}
    syncKeyToSupabase(key, val)
    return true
  } catch (e) {
    lastSaveErrorMessage = e?.message ? `寫入失敗：${e.message}` : '寫入失敗'
    return false
  }
}

export function normalizeToolCategory(raw) {
  const t = String(raw || '').trim()
  return TOOL_CATEGORIES.includes(t) ? t : '其他'
}

export function normalizeStockStatus(raw, siteName) {
  const t = String(raw || '').trim()
  if (t === 'lost' || t === '遺失') return 'lost'
  if (t === 'broken' || t === '故障') return 'broken'
  if (t === 'in_stock' || t === '在庫') return 'in_stock'
  if (t === 'in_use' || t === '使用中') return 'in_use'
  const site = String(siteName || '').trim()
  if (!site || site === '倉庫' || site === '公司') return 'in_stock'
  return 'in_use'
}

export function isLostStockStatus(raw, siteName) {
  return normalizeStockStatus(raw, siteName) === 'lost'
}

export function isBrokenStockStatus(raw, siteName) {
  return normalizeStockStatus(raw, siteName) === 'broken'
}

export const WAREHOUSE_SITE = '倉庫'

export function isWarehouseSite(siteName) {
  return String(siteName || '').trim() === WAREHOUSE_SITE
}

export function isToolFaultRequest(row) {
  return String(row?.kind || '') === 'fault'
}

export function isToolReturnRequest(row) {
  if (isToolFaultRequest(row)) return false
  return String(row?.kind || '') === 'return' || isWarehouseSite(row?.toSite)
}

export function stockStatusLabel(row, pendingTransfer) {
  if (pendingTransfer) {
    if (isToolFaultRequest(pendingTransfer)) return '故障待審'
    return isToolReturnRequest(pendingTransfer) ? '歸還待審' : '轉移待審'
  }
  const status = normalizeStockStatus(row?.stockStatus, row?.siteName)
  if (status === 'lost') return '遺失'
  if (status === 'broken') return '故障'
  if ((Number(row?.quantity) || 0) <= 0) return '無庫存'
  return status === 'in_stock' ? '在庫' : '使用中'
}

export function parseToolPrice(raw) {
  const t = String(raw ?? '').trim().replace(/,/g, '')
  if (!t) return 0
  const n = Number(t)
  if (!Number.isFinite(n) || n < 0) return null
  return Math.round(n * 100) / 100
}

export function parseToolQuantity(raw) {
  if (raw === '' || raw == null) return 1
  const n = Number(String(raw).trim())
  if (!Number.isFinite(n) || n < 0 || Math.floor(n) !== n) return null
  return n
}

function normalizeCode(code) {
  return String(code || '').trim()
}

function sameSite(a, b) {
  return String(a || '').trim() === String(b || '').trim()
}

function stockStatusText(raw, siteName) {
  const status = normalizeStockStatus(raw, siteName)
  if (status === 'lost') return '遺失'
  if (status === 'broken') return '故障'
  return status === 'in_stock' ? '在庫' : '使用中'
}

function stockStatusAfterMove(src, destSite) {
  if (isBrokenStockStatus(src?.stockStatus, src?.siteName)) return 'broken'
  return normalizeStockStatus('', destSite)
}

function appendToolLog(entry) {
  const now = new Date().toISOString()
  const list = loadKey(COMPANY_TOOL_LOGS_KEY)
  list.push({
    id: `tlog_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    createdAt: now,
    updatedAt: now,
    ...entry
  })
  return saveKey(COMPANY_TOOL_LOGS_KEY, list)
}

function fieldDiffs(prev, next) {
  const labels = {
    name: '名稱',
    code: '編號',
    category: '分類',
    quantity: '數量',
    siteName: '案場',
    stockStatus: '庫存狀況',
    price: '單價',
    note: '備註',
    photoUrl: '照片'
  }
  const keys = Object.keys(labels)
  const changes = []
  keys.forEach((key) => {
    const fromRaw = key === 'stockStatus' ? stockStatusText(prev?.[key], prev?.siteName) : prev?.[key]
    const toRaw = key === 'stockStatus' ? stockStatusText(next?.[key], next?.siteName) : next?.[key]
    const from = key === 'photoUrl' ? (fromRaw ? '有照片' : '無照片') : String(fromRaw ?? '')
    const to = key === 'photoUrl' ? (toRaw ? '有照片' : '無照片') : String(toRaw ?? '')
    if (from === to) return
    changes.push({ field: key, label: labels[key], from, to })
  })
  return changes
}

function summarizeChanges(changes) {
  if (!changes.length) return '更新工具'
  return changes.map((c) => `${c.label} ${c.from || '空白'} → ${c.to || '空白'}`).join('；')
}

export function compressToolPhotoFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !String(file.type || '').startsWith('image/')) {
      reject(new Error('請選擇圖片檔'))
      return
    }
    if (file.size > 8 * 1024 * 1024) {
      reject(new Error('照片請小於 8MB'))
      return
    }
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      try {
        const max = 640
        let w = img.width || 1
        let h = img.height || 1
        if (w > max || h > max) {
          const scale = Math.min(max / w, max / h)
          w = Math.max(1, Math.round(w * scale))
          h = Math.max(1, Math.round(h * scale))
        }
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0, w, h)
        URL.revokeObjectURL(url)
        let quality = 0.72
        let data = canvas.toDataURL('image/jpeg', quality)
        while (data.length > 160000 && quality > 0.42) {
          quality -= 0.08
          data = canvas.toDataURL('image/jpeg', quality)
        }
        if (data.length > 220000) {
          reject(new Error('照片壓縮後仍太大，請換一張'))
          return
        }
        resolve(data)
      } catch (e) {
        URL.revokeObjectURL(url)
        reject(e instanceof Error ? e : new Error('照片處理失敗'))
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('無法讀取照片'))
    }
    img.src = url
  })
}

function findLiveByCodeSite(list, code, siteName, exceptId) {
  const want = normalizeCode(code).toLowerCase()
  if (!want) return null
  return (list || []).find((r) => {
    if (r?.deleted) return false
    if (exceptId && String(r?.id || '') === String(exceptId)) return false
    return normalizeCode(r?.code).toLowerCase() === want && sameSite(r?.siteName, siteName)
  }) || null
}

export function getCompanyTools() {
  return loadKey(COMPANY_TOOLS_KEY)
    .filter((r) => !r?.deleted)
    .map((r) => ({
      ...r,
      category: normalizeToolCategory(r?.category),
      quantity: Number.isFinite(Number(r?.quantity)) ? Math.max(0, Math.floor(Number(r.quantity))) : 1,
      stockStatus: normalizeStockStatus(r?.stockStatus, r?.siteName),
      photoUrl: String(r?.photoUrl || '').trim(),
      brand: String(r?.brand || '').trim(),
      faultReason: String(r?.faultReason || '').trim(),
      lastCheckedAt: String(r?.lastCheckedAt || '').trim(),
      lastCheckedBy: String(r?.lastCheckedBy || '').trim(),
      lastCheckedByName: String(r?.lastCheckedByName || '').trim()
    }))
    .sort((a, b) => {
      const cat = String(a.category).localeCompare(String(b.category), 'zh-Hant')
      if (cat !== 0) return cat
      const ca = String(a?.code || '').localeCompare(String(b?.code || ''), 'zh-Hant')
      if (ca !== 0) return ca
      return String(a?.name || '').localeCompare(String(b?.name || ''), 'zh-Hant')
    })
}

export function getCompanyToolTransfers() {
  return loadKey(COMPANY_TOOL_TRANSFERS_KEY)
    .filter((r) => !r?.deleted)
    .sort((a, b) => (Date.parse(b?.createdAt || '') || 0) - (Date.parse(a?.createdAt || '') || 0))
}

export function getPendingCompanyToolTransfers() {
  return getCompanyToolTransfers().filter((r) => String(r?.status || 'pending') === 'pending')
}

export function getPendingTransferForTool(toolId) {
  const id = String(toolId || '').trim()
  if (!id) return null
  return getPendingCompanyToolTransfers().find((r) => String(r?.toolId || '') === id) || null
}

export function getCompanyToolLogs() {
  const logs = loadKey(COMPANY_TOOL_LOGS_KEY).filter((r) => !r?.deleted)
  const createdIds = new Set(
    logs.filter((l) => String(l?.action || '') === 'create').map((l) => String(l?.toolId || ''))
  )
  loadKey(COMPANY_TOOLS_KEY).forEach((tool) => {
    const id = String(tool?.id || '').trim()
    if (!id || createdIds.has(id)) return
    logs.push({
      id: `synth_create_${id}`,
      toolId: id,
      toolName: tool.name,
      toolCode: tool.code,
      action: 'create',
      summary: '建立工具',
      actor: tool.updatedBy || '',
      actorName: tool.updatedByName || '',
      createdAt: tool.createdAt || tool.updatedAt || '',
      updatedAt: tool.createdAt || tool.updatedAt || '',
      synthetic: true
    })
  })
  return logs.sort((a, b) => (Date.parse(b?.createdAt || '') || 0) - (Date.parse(a?.createdAt || '') || 0))
}

export function addCompanyTool({ name, code, brand, category, quantity, siteName, stockStatus, price, note, photoUrl, updatedBy, updatedByName } = {}) {
  if (!isAdminUser()) return { success: false, message: '僅管理員可建立工具清單' }
  const n = String(name || '').trim()
  const c = normalizeCode(code)
  const site = String(siteName || '').trim()
  const p = parseToolPrice(price)
  const q = parseToolQuantity(quantity)
  if (!n) return { success: false, message: '請填寫工具名稱' }
  if (!c) return { success: false, message: '請填寫工具編號' }
  if (p == null) return { success: false, message: '價格格式不正確' }
  if (q == null) return { success: false, message: '數量須為 0 以上的整數' }
  const list = loadKey(COMPANY_TOOLS_KEY)
  if (findLiveByCodeSite(list, c, site)) {
    return { success: false, message: `編號「${c}」在此案場已存在` }
  }
  const now = new Date().toISOString()
  const rec = {
    id: `tool_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    name: n,
    code: c,
    brand: String(brand || '').trim(),
    category: normalizeToolCategory(category),
    quantity: q,
    siteName: site,
    stockStatus: normalizeStockStatus(stockStatus, site),
    price: p,
    note: String(note || '').trim(),
    photoUrl: String(photoUrl || '').trim(),
    faultReason: '',
    updatedBy: String(updatedBy || '').trim(),
    updatedByName: String(updatedByName || '').trim(),
    createdAt: now,
    updatedAt: now
  }
  list.push(rec)
  if (!saveKey(COMPANY_TOOLS_KEY, list)) return { success: false, message: lastSaveErrorMessage || '新增失敗' }
  appendToolLog({
    toolId: rec.id,
    toolName: rec.name,
    toolCode: rec.code,
    action: 'create',
    summary: rec.photoUrl ? '建立工具並上傳照片' : '建立工具',
    actor: rec.updatedBy,
    actorName: rec.updatedByName
  })
  return { success: true, record: rec }
}

export function updateCompanyTool(id, patch = {}) {
  if (!isAdminUser()) return { success: false, message: '僅管理員可修改工具清單' }
  const rid = String(id || '').trim()
  if (!rid) return { success: false, message: '無效的工具' }
  const list = loadKey(COMPANY_TOOLS_KEY)
  const idx = list.findIndex((r) => String(r?.id || '') === rid && !r?.deleted)
  if (idx < 0) return { success: false, message: '找不到該工具' }
  const prev = list[idx]
  const nextName = patch.name !== undefined ? String(patch.name || '').trim() : String(prev.name || '').trim()
  const nextCode = patch.code !== undefined ? normalizeCode(patch.code) : normalizeCode(prev.code)
  const nextSite = patch.siteName !== undefined ? String(patch.siteName || '').trim() : String(prev.siteName || '').trim()
  const nextPrice = patch.price !== undefined ? parseToolPrice(patch.price) : Number(prev.price) || 0
  const nextQty = patch.quantity !== undefined ? parseToolQuantity(patch.quantity) : (Number.isFinite(Number(prev.quantity)) ? Math.floor(Number(prev.quantity)) : 1)
  if (!nextName) return { success: false, message: '請填寫工具名稱' }
  if (!nextCode) return { success: false, message: '請填寫工具編號' }
  if (nextPrice == null) return { success: false, message: '價格格式不正確' }
  if (nextQty == null) return { success: false, message: '數量須為 0 以上的整數' }
  if (findLiveByCodeSite(list, nextCode, nextSite, rid)) {
    return { success: false, message: `編號「${nextCode}」在此案場已存在` }
  }
  list[idx] = {
    ...prev,
    name: nextName,
    code: nextCode,
    brand: patch.brand !== undefined ? String(patch.brand || '').trim() : String(prev.brand || '').trim(),
    category: patch.category !== undefined ? normalizeToolCategory(patch.category) : normalizeToolCategory(prev.category),
    quantity: nextQty,
    siteName: nextSite,
    stockStatus: patch.stockStatus !== undefined || patch.siteName !== undefined
      ? normalizeStockStatus(patch.stockStatus !== undefined ? patch.stockStatus : prev.stockStatus, nextSite)
      : normalizeStockStatus(prev.stockStatus, nextSite),
    price: nextPrice,
    note: patch.note !== undefined ? String(patch.note || '').trim() : String(prev.note || ''),
    faultReason: (() => {
      const nextStatus = patch.stockStatus !== undefined || patch.siteName !== undefined
        ? normalizeStockStatus(patch.stockStatus !== undefined ? patch.stockStatus : prev.stockStatus, nextSite)
        : normalizeStockStatus(prev.stockStatus, nextSite)
      if (nextStatus !== 'broken') return ''
      if (patch.faultReason !== undefined) return String(patch.faultReason || '').trim()
      return String(prev.faultReason || '').trim()
    })(),
    photoUrl: patch.photoUrl !== undefined ? String(patch.photoUrl || '').trim() : String(prev.photoUrl || ''),
    updatedBy: String(patch.updatedBy || prev.updatedBy || '').trim(),
    updatedByName: String(patch.updatedByName || prev.updatedByName || '').trim(),
    updatedAt: new Date().toISOString()
  }
  if (!saveKey(COMPANY_TOOLS_KEY, list)) return { success: false, message: lastSaveErrorMessage || '儲存失敗' }
  const changes = fieldDiffs(prev, list[idx])
  if (changes.length) {
    appendToolLog({
      toolId: list[idx].id,
      toolName: list[idx].name,
      toolCode: list[idx].code,
      action: changes.length === 1 && changes[0].field === 'photoUrl' ? (list[idx].photoUrl ? 'photo' : 'photo_remove') : 'update',
      summary: summarizeChanges(changes),
      changes,
      actor: list[idx].updatedBy,
      actorName: list[idx].updatedByName
    })
  }
  return { success: true, record: list[idx] }
}

export function markCompanyToolChecked(toolId, { checkedBy, checkedByName } = {}) {
  if (isGuestCloudWriteBlocked()) return { success: false, message: '訪客無法盤點' }
  const actor = String(checkedBy || '').trim()
  if (!actor) return { success: false, message: '請先登入' }
  const rid = String(toolId || '').trim()
  if (!rid) return { success: false, message: '無效的工具' }
  const list = loadKey(COMPANY_TOOLS_KEY)
  const idx = list.findIndex((r) => String(r?.id || '') === rid && !r?.deleted)
  if (idx < 0) return { success: false, message: '找不到該工具' }
  const prev = list[idx]
  const now = new Date().toISOString()
  const actorName = String(checkedByName || '').trim() || actor
  list[idx] = {
    ...prev,
    lastCheckedAt: now,
    lastCheckedBy: actor,
    lastCheckedByName: actorName
  }
  if (!saveKey(COMPANY_TOOLS_KEY, list)) return { success: false, message: lastSaveErrorMessage || '盤點失敗' }
  appendToolLog({
    toolId: prev.id,
    toolName: prev.name,
    toolCode: prev.code,
    action: 'check',
    summary: `盤點（${actorName}）`,
    actor,
    actorName
  })
  return { success: true, record: list[idx] }
}

export function deleteCompanyTool(id, { updatedBy, updatedByName } = {}) {
  if (!isAdminUser()) return { success: false, message: '僅管理員可刪除工具' }
  const rid = String(id || '').trim()
  if (!rid) return { success: false, message: '無效的工具' }
  const list = loadKey(COMPANY_TOOLS_KEY)
  const idx = list.findIndex((r) => String(r?.id || '') === rid && !r?.deleted)
  if (idx < 0) return { success: false, message: '找不到該工具' }
  const now = new Date().toISOString()
  const prev = list[idx]
  list[idx] = { ...prev, deleted: true, deletedAt: now, updatedAt: now }
  if (!saveKey(COMPANY_TOOLS_KEY, list)) return { success: false, message: lastSaveErrorMessage || '刪除失敗' }
  appendToolLog({
    toolId: prev.id,
    toolName: prev.name,
    toolCode: prev.code,
    action: 'delete',
    summary: '刪除工具',
    actor: String(updatedBy || '').trim(),
    actorName: String(updatedByName || '').trim()
  })
  return { success: true }
}

export function requestCompanyToolTransfer({ toolId, toSite, quantity, requestedBy, requestedByName, kind } = {}) {
  const isReturn = String(kind || '') === 'return'
  if (isGuestCloudWriteBlocked()) return { success: false, message: isReturn ? '訪客無法申請歸還' : '訪客無法申請轉移' }
  const id = String(toolId || '').trim()
  const dest = isReturn ? WAREHOUSE_SITE : String(toSite || '').trim()
  if (!id) return { success: false, message: '請選擇工具' }
  if (!dest) return { success: false, message: '請選擇要轉移的案場' }
  const tool = getCompanyTools().find((t) => String(t.id) === id)
  if (!tool) return { success: false, message: '找不到該工具' }
  if (isLostStockStatus(tool.stockStatus, tool.siteName)) {
    return { success: false, message: '此工具已標為遺失' }
  }
  if (!isReturn && isBrokenStockStatus(tool.stockStatus, tool.siteName)) {
    return { success: false, message: '故障工具請先入庫歸還或由管理員處理' }
  }
  if (sameSite(tool.siteName, dest)) {
    return { success: false, message: isReturn ? '已在倉庫，無需歸還' : '已在此案場，無需轉移' }
  }
  if (getPendingTransferForTool(id)) return { success: false, message: '此工具已有待審核的申請' }
  const maxQty = Number(tool.quantity) || 0
  if (maxQty <= 0) return { success: false, message: isReturn ? '此工具目前無庫存可歸還' : '此工具目前無庫存可轉移' }
  const qty = quantity === '' || quantity == null ? maxQty : parseToolQuantity(quantity)
  if (qty == null || qty < 1) return { success: false, message: isReturn ? '歸還數量須為 1 以上的整數' : '轉移數量須為 1 以上的整數' }
  if (qty > maxQty) return { success: false, message: `${isReturn ? '歸還' : '轉移'}數量不可超過庫存 ${maxQty}` }
  const now = new Date().toISOString()
  const rec = {
    id: `ttr_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    toolId: id,
    toolName: tool.name,
    toolCode: tool.code,
    category: tool.category,
    fromSite: String(tool.siteName || '').trim(),
    toSite: dest,
    quantity: qty,
    kind: isReturn ? 'return' : 'transfer',
    status: 'pending',
    requestedBy: String(requestedBy || '').trim(),
    requestedByName: String(requestedByName || '').trim(),
    createdAt: now,
    updatedAt: now
  }
  const list = loadKey(COMPANY_TOOL_TRANSFERS_KEY)
  list.push(rec)
  if (!saveKey(COMPANY_TOOL_TRANSFERS_KEY, list)) return { success: false, message: lastSaveErrorMessage || '申請失敗' }
  appendToolLog({
    toolId: rec.toolId,
    toolName: rec.toolName,
    toolCode: rec.toolCode,
    action: isReturn ? 'return_request' : 'transfer_request',
    summary: isReturn
      ? `申請入庫歸還 ${rec.quantity} 件：${rec.fromSite || '未指定'} → ${WAREHOUSE_SITE}`
      : `申請轉移 ${rec.quantity} 件：${rec.fromSite || '未指定'} → ${rec.toSite}`,
    actor: rec.requestedBy,
    actorName: rec.requestedByName
  })
  return { success: true, record: rec }
}

export function requestCompanyToolReturn({ toolId, quantity, requestedBy, requestedByName } = {}) {
  return requestCompanyToolTransfer({
    toolId,
    toSite: WAREHOUSE_SITE,
    quantity,
    requestedBy,
    requestedByName,
    kind: 'return'
  })
}

export function requestCompanyToolFault({ toolId, reason, requestedBy, requestedByName } = {}) {
  if (isGuestCloudWriteBlocked()) return { success: false, message: '訪客無法申報故障' }
  const id = String(toolId || '').trim()
  const faultReason = String(reason || '').trim()
  if (!id) return { success: false, message: '請選擇工具' }
  if (!faultReason) return { success: false, message: '請填寫故障原因' }
  const tool = getCompanyTools().find((t) => String(t.id) === id)
  if (!tool) return { success: false, message: '找不到該工具' }
  if (isLostStockStatus(tool.stockStatus, tool.siteName)) {
    return { success: false, message: '此工具已標為遺失' }
  }
  if (isBrokenStockStatus(tool.stockStatus, tool.siteName)) {
    return { success: false, message: '此工具已標為故障' }
  }
  if (getPendingTransferForTool(id)) return { success: false, message: '此工具已有待審核的申請' }
  const qty = Number(tool.quantity) || 0
  if (qty <= 0) return { success: false, message: '此工具目前無庫存可申報' }
  const now = new Date().toISOString()
  const site = String(tool.siteName || '').trim()
  const rec = {
    id: `ttr_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    toolId: id,
    toolName: tool.name,
    toolCode: tool.code,
    category: tool.category,
    fromSite: site,
    toSite: site,
    quantity: qty,
    kind: 'fault',
    reason: faultReason,
    status: 'pending',
    requestedBy: String(requestedBy || '').trim(),
    requestedByName: String(requestedByName || '').trim(),
    createdAt: now,
    updatedAt: now
  }
  const list = loadKey(COMPANY_TOOL_TRANSFERS_KEY)
  list.push(rec)
  if (!saveKey(COMPANY_TOOL_TRANSFERS_KEY, list)) return { success: false, message: lastSaveErrorMessage || '申報失敗' }
  appendToolLog({
    toolId: rec.toolId,
    toolName: rec.toolName,
    toolCode: rec.toolCode,
    action: 'fault_request',
    summary: `申報故障 ${rec.quantity} 件：${faultReason}`,
    actor: rec.requestedBy,
    actorName: rec.requestedByName
  })
  return { success: true, record: rec }
}

function transferAlreadyApplied(list, transferId) {
  const tid = String(transferId || '').trim()
  if (!tid) return false
  return (list || []).some((r) => String(r?.lastTransferId || '') === tid)
}

function applyApprovedTransfer(tool, transfer) {
  const list = loadKey(COMPANY_TOOLS_KEY)
  if (transferAlreadyApplied(list, transfer?.id)) return { success: true }
  const idx = list.findIndex((r) => String(r?.id || '') === String(tool.id) && !r?.deleted)
  if (idx < 0) return { success: false, message: '找不到該工具' }
  const src = list[idx]
  const srcQty = Number.isFinite(Number(src.quantity)) ? Math.max(0, Math.floor(Number(src.quantity))) : 1
  const qty = Math.floor(Number(transfer.quantity) || 0)
  if (qty < 1 || qty > srcQty) return { success: false, message: '庫存數量已變更，無法核准此轉移' }
  const destSite = String(transfer.toSite || '').trim()
  const now = new Date().toISOString()
  const transferId = String(transfer.id || '').trim()
  const dest = findLiveByCodeSite(list, src.code, destSite)
  const actor = String(transfer.reviewedBy || transfer.requestedBy || '').trim()
  const actorName = String(transfer.reviewedByName || transfer.requestedByName || '').trim()
  if (qty === srcQty && !dest) {
    list[idx] = {
      ...src,
      siteName: destSite,
      stockStatus: stockStatusAfterMove(src, destSite),
      faultReason: isBrokenStockStatus(src.stockStatus, src.siteName) ? String(src.faultReason || '').trim() : '',
      lastTransferId: transferId,
      updatedAt: now
    }
    if (!saveKey(COMPANY_TOOLS_KEY, list)) return { success: false, message: lastSaveErrorMessage || '更新庫存失敗' }
    appendToolLog({
      toolId: src.id,
      toolName: src.name,
      toolCode: src.code,
      action: 'transfer_approved',
      summary: `核准轉移 ${qty} 件：${src.siteName || '未指定'} → ${destSite}`,
      actor,
      actorName
    })
    return { success: true }
  }
  list[idx] = {
    ...src,
    quantity: srcQty - qty,
    lastTransferId: transferId,
    updatedAt: now,
    ...(srcQty - qty <= 0 ? { deleted: true, deletedAt: now } : {})
  }
  let destId = dest?.id || ''
  if (dest) {
    const dIdx = list.findIndex((r) => String(r?.id || '') === String(dest.id))
    const destQty = Number.isFinite(Number(list[dIdx].quantity)) ? Math.floor(Number(list[dIdx].quantity)) : 1
    list[dIdx] = {
      ...list[dIdx],
      quantity: destQty + qty,
      stockStatus: isBrokenStockStatus(src.stockStatus, src.siteName) || isBrokenStockStatus(list[dIdx].stockStatus, destSite)
        ? 'broken'
        : stockStatusAfterMove(src, destSite),
      faultReason: isBrokenStockStatus(src.stockStatus, src.siteName)
        ? String(src.faultReason || list[dIdx].faultReason || '').trim()
        : String(list[dIdx].faultReason || '').trim(),
      lastTransferId: transferId,
      updatedAt: now
    }
  } else {
    destId = `tool_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
    list.push({
      ...src,
      id: destId,
      siteName: destSite,
      quantity: qty,
      stockStatus: stockStatusAfterMove(src, destSite),
      faultReason: isBrokenStockStatus(src.stockStatus, src.siteName) ? String(src.faultReason || '').trim() : '',
      lastTransferId: transferId,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      deletedAt: undefined
    })
  }
  if (!saveKey(COMPANY_TOOLS_KEY, list)) return { success: false, message: lastSaveErrorMessage || '更新庫存失敗' }
  appendToolLog({
    toolId: src.id,
    toolName: src.name,
    toolCode: src.code,
    action: 'transfer_approved',
    summary: `核准轉移 ${qty} 件：${src.siteName || '未指定'} → ${destSite}（來源剩餘 ${Math.max(0, srcQty - qty)}）`,
    actor,
    actorName
  })
  if (destId && destId !== src.id) {
    appendToolLog({
      toolId: destId,
      toolName: src.name,
      toolCode: src.code,
      action: dest ? 'update' : 'create',
      summary: dest ? `接收轉移 ${qty} 件` : `因轉移建立，數量 ${qty}，案場 ${destSite}`,
      actor,
      actorName
    })
  }
  return { success: true }
}

function applyApprovedFault(tool, transfer) {
  const list = loadKey(COMPANY_TOOLS_KEY)
  if (transferAlreadyApplied(list, transfer?.id)) return { success: true }
  const idx = list.findIndex((r) => String(r?.id || '') === String(tool.id) && !r?.deleted)
  if (idx < 0) return { success: false, message: '找不到該工具' }
  const src = list[idx]
  const qty = Number.isFinite(Number(src.quantity)) ? Math.max(0, Math.floor(Number(src.quantity))) : 1
  if (qty < 1) return { success: false, message: '庫存數量已變更，無法核准此故障申報' }
  const now = new Date().toISOString()
  const transferId = String(transfer.id || '').trim()
  const reason = String(transfer.reason || '').trim()
  if (!reason) return { success: false, message: '故障原因空白，無法核准' }
  const actor = String(transfer.reviewedBy || transfer.requestedBy || '').trim()
  const actorName = String(transfer.reviewedByName || transfer.requestedByName || '').trim()
  list[idx] = {
    ...src,
    stockStatus: 'broken',
    faultReason: reason,
    lastTransferId: transferId,
    updatedAt: now
  }
  if (!saveKey(COMPANY_TOOLS_KEY, list)) return { success: false, message: lastSaveErrorMessage || '更新庫存失敗' }
  appendToolLog({
    toolId: src.id,
    toolName: src.name,
    toolCode: src.code,
    action: 'fault_approved',
    summary: `核准故障 ${qty} 件：${reason}`,
    actor,
    actorName
  })
  return { success: true }
}

export function reviewCompanyToolTransfer(id, decision, { reviewedBy, reviewedByName, rejectReason } = {}) {
  if (!isAdminUser()) return { success: false, message: '僅管理員可審核申請' }
  const rid = String(id || '').trim()
  const list = loadKey(COMPANY_TOOL_TRANSFERS_KEY)
  const idx = list.findIndex((r) => String(r?.id || '') === rid && !r?.deleted)
  if (idx < 0) return { success: false, message: '找不到該申請' }
  const prev = list[idx]
  if (String(prev.status || 'pending') !== 'pending') return { success: false, message: '此申請已審核' }
  const now = new Date().toISOString()
  const reviewer = String(reviewedBy || '').trim()
  const reviewerName = String(reviewedByName || '').trim()
  if (decision === 'approved') {
    const already = transferAlreadyApplied(loadKey(COMPANY_TOOLS_KEY), prev.id)
    if (!already) {
      const tool = getCompanyTools().find((t) => String(t.id) === String(prev.toolId))
      if (!tool) return { success: false, message: '找不到該工具' }
      if (!sameSite(tool.siteName, prev.fromSite)) {
        return { success: false, message: '工具所在案場已變更，請駁回後重送' }
      }
      const applied = isToolFaultRequest(prev)
        ? applyApprovedFault(tool, { ...prev, reviewedBy: reviewer, reviewedByName: reviewerName })
        : applyApprovedTransfer(tool, { ...prev, reviewedBy: reviewer, reviewedByName: reviewerName })
      if (!applied.success) return applied
    }
  } else if (decision !== 'rejected') {
    return { success: false, message: '無效的審核結果' }
  }
  list[idx] = {
    ...prev,
    status: decision,
    reviewedBy: reviewer,
    reviewedByName: reviewerName,
    reviewedAt: now,
    updatedAt: now,
    rejectReason: decision === 'rejected' ? String(rejectReason || '').trim() : undefined
  }
  if (!saveKey(COMPANY_TOOL_TRANSFERS_KEY, list)) return { success: false, message: lastSaveErrorMessage || '審核失敗' }
  if (decision === 'rejected') {
    appendToolLog({
      toolId: prev.toolId,
      toolName: prev.toolName,
      toolCode: prev.toolCode,
      action: 'transfer_rejected',
      summary: `${isToolFaultRequest(prev) ? '駁回故障申報' : isToolReturnRequest(prev) ? '駁回入庫歸還' : '駁回轉移'} ${prev.quantity} 件：${prev.fromSite || '未指定'} → ${prev.toSite}${rejectReason ? `（${String(rejectReason).trim()}）` : ''}`,
      actor: reviewer,
      actorName: reviewerName
    })
  }
  return { success: true, record: list[idx] }
}
