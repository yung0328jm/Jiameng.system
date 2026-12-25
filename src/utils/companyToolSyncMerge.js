/** 公司工具清單／轉移申請：依 id 合併，較新寫入勝出；刪除保留 tombstone */

export const COMPANY_TOOLS_KEY = 'jiameng_company_tools'
export const COMPANY_TOOL_TRANSFERS_KEY = 'jiameng_company_tool_transfers'
export const COMPANY_TOOL_LOGS_KEY = 'jiameng_company_tool_logs'

const memoryLists = new Map()
const IDB_NAME = 'jiameng_company_tools_cache'
const IDB_STORE = 'lists'

function canUseIdb() {
  return typeof indexedDB !== 'undefined'
}

function openToolDb() {
  return new Promise((resolve, reject) => {
    if (!canUseIdb()) {
      resolve(null)
      return
    }
    const req = indexedDB.open(IDB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function idbPut(key, list) {
  if (!canUseIdb()) return Promise.resolve()
  return openToolDb().then((db) => {
    if (!db) return
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite')
        tx.objectStore(IDB_STORE).put(list, key)
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
      } catch (_) {
        resolve()
      }
    })
  }).catch(() => {})
}

function idbGet(key) {
  if (!canUseIdb()) return Promise.resolve(null)
  return openToolDb().then((db) => {
    if (!db) return null
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly')
        const req = tx.objectStore(IDB_STORE).get(key)
        req.onsuccess = () => resolve(req.result == null ? null : parseCompanyToolArray(req.result))
        req.onerror = () => resolve(null)
      } catch (_) {
        resolve(null)
      }
    })
  }).catch(() => null)
}

export function getCompanyToolLocalList(key) {
  const k = String(key || '')
  if (memoryLists.has(k)) return memoryLists.get(k) || []
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(k) : null
    if (raw != null) {
      const parsed = parseCompanyToolArray(raw)
      memoryLists.set(k, parsed)
      return parsed
    }
  } catch (_) {}
  return []
}

export function setCompanyToolLocalList(key, list) {
  const k = String(key || '')
  const next = parseCompanyToolArray(list)
  memoryLists.set(k, next)
  idbPut(k, next)
  const val = JSON.stringify(next)
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(k, val)
    return { ok: true }
  } catch (_) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('jiameng_last_sync_error')
        localStorage.setItem(k, val)
        return { ok: true }
      }
    } catch (_) {}
    return { ok: false }
  }
}

export async function hydrateCompanyToolLocalCache() {
  const keys = [COMPANY_TOOLS_KEY, COMPANY_TOOL_TRANSFERS_KEY, COMPANY_TOOL_LOGS_KEY]
  await Promise.all(keys.map(async (key) => {
    const current = getCompanyToolLocalList(key)
    if (current.length) return
    let raw = null
    try { raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null } catch (_) {}
    if (raw != null) return
    const fromIdb = await idbGet(key)
    if (Array.isArray(fromIdb) && fromIdb.length) memoryLists.set(key, fromIdb)
  }))
}

export function parseCompanyToolArray(raw) {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw || '[]')
      return Array.isArray(parsed) ? parsed : []
    } catch (_) {
      return []
    }
  }
  return []
}

function rowTime(row) {
  return Math.max(
    Date.parse(row?.updatedAt || '') || 0,
    Date.parse(row?.reviewedAt || '') || 0,
    Date.parse(row?.deletedAt || '') || 0,
    Date.parse(row?.createdAt || '') || 0
  )
}

function checkTime(row) {
  return Date.parse(row?.lastCheckedAt || '') || 0
}

function withNewerCheck(winner, a, b) {
  const source = checkTime(a) >= checkTime(b) ? a : b
  if (!source?.lastCheckedAt) return winner
  return {
    ...winner,
    lastCheckedAt: source.lastCheckedAt,
    lastCheckedBy: source.lastCheckedBy || '',
    lastCheckedByName: source.lastCheckedByName || ''
  }
}

export function mergeCompanyToolLists(localList, cloudList) {
  const byId = new Map()
  ;[...parseCompanyToolArray(cloudList), ...parseCompanyToolArray(localList)].forEach((row) => {
    const id = String(row?.id || '').trim()
    if (!id) return
    const prev = byId.get(id)
    if (!prev) {
      byId.set(id, row)
      return
    }
    const winner = rowTime(row) >= rowTime(prev) ? row : prev
    byId.set(id, withNewerCheck(winner, prev, row))
  })
  return Array.from(byId.values())
}

function applyKeyFromCloud(key, cloudRaw) {
  const incoming = parseCompanyToolArray(cloudRaw)
  const existing = getCompanyToolLocalList(key)
  const merged = mergeCompanyToolLists(existing, incoming)
  setCompanyToolLocalList(key, merged)
  return { merged, incoming }
}

export function applyCompanyToolsFromCloud(cloudRaw) {
  return applyKeyFromCloud(COMPANY_TOOLS_KEY, cloudRaw)
}

export function applyCompanyToolTransfersFromCloud(cloudRaw) {
  return applyKeyFromCloud(COMPANY_TOOL_TRANSFERS_KEY, cloudRaw)
}

export function applyCompanyToolLogsFromCloud(cloudRaw) {
  return applyKeyFromCloud(COMPANY_TOOL_LOGS_KEY, cloudRaw)
}

export function isCompanyToolSyncKey(key) {
  return key === COMPANY_TOOLS_KEY || key === COMPANY_TOOL_TRANSFERS_KEY || key === COMPANY_TOOL_LOGS_KEY
}

export function applyCompanyToolKeyFromCloud(key, cloudRaw) {
  if (key === COMPANY_TOOL_TRANSFERS_KEY) return applyCompanyToolTransfersFromCloud(cloudRaw)
  if (key === COMPANY_TOOL_LOGS_KEY) return applyCompanyToolLogsFromCloud(cloudRaw)
  return applyCompanyToolsFromCloud(cloudRaw)
}
