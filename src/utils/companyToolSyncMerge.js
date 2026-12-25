/** 公司工具清單：依 id 合併，較新 updatedAt 勝出；刪除保留 tombstone */

export const COMPANY_TOOLS_KEY = 'jiameng_company_tools'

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
    Date.parse(row?.deletedAt || '') || 0,
    Date.parse(row?.createdAt || '') || 0
  )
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
    byId.set(id, rowTime(row) >= rowTime(prev) ? row : prev)
  })
  return Array.from(byId.values()).sort((a, b) => {
    const ca = String(a?.code || '').localeCompare(String(b?.code || ''), 'zh-Hant')
    if (ca !== 0) return ca
    return String(a?.name || '').localeCompare(String(b?.name || ''), 'zh-Hant')
  })
}

export function applyCompanyToolsFromCloud(cloudRaw) {
  const incoming = parseCompanyToolArray(cloudRaw)
  let existing = []
  try {
    existing = parseCompanyToolArray(localStorage.getItem(COMPANY_TOOLS_KEY))
  } catch (_) {
    existing = []
  }
  const merged = mergeCompanyToolLists(existing, incoming)
  try {
    localStorage.setItem(COMPANY_TOOLS_KEY, JSON.stringify(merged))
  } catch (_) {}
  return { merged, incoming }
}
