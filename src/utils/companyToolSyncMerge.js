/** 公司工具清單／轉移申請：依 id 合併，較新寫入勝出；刪除保留 tombstone */

export const COMPANY_TOOLS_KEY = 'jiameng_company_tools'
export const COMPANY_TOOL_TRANSFERS_KEY = 'jiameng_company_tool_transfers'
export const COMPANY_TOOL_LOGS_KEY = 'jiameng_company_tool_logs'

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
  let existing = []
  try {
    existing = parseCompanyToolArray(localStorage.getItem(key))
  } catch (_) {
    existing = []
  }
  const merged = mergeCompanyToolLists(existing, incoming)
  try {
    localStorage.setItem(key, JSON.stringify(merged))
  } catch (_) {}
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
