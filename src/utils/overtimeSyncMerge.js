/** 加班申請列表合併：較新 updatedAt／reviewedAt 勝出，避免審核後被舊 pending 蓋回 */

export function overtimeRecordTs(r) {
  return Math.max(
    Date.parse(r?.updatedAt || '') || 0,
    Date.parse(r?.reviewedAt || '') || 0,
    Date.parse(r?.createdAt || '') || 0
  )
}

export function mergeOvertimeApplicationLists(localArr, cloudArr) {
  const a = Array.isArray(localArr) ? localArr : []
  const b = Array.isArray(cloudArr) ? cloudArr : []
  const byId = new Map()
  ;[...b, ...a].forEach((r) => {
    const id = String(r?.id || '').trim()
    if (!id) return
    const prev = byId.get(id)
    if (!prev) {
      byId.set(id, r)
      return
    }
    byId.set(id, overtimeRecordTs(r) >= overtimeRecordTs(prev) ? r : prev)
  })
  return Array.from(byId.values()).sort((x, y) => overtimeRecordTs(y) - overtimeRecordTs(x))
}

export function parseOvertimeArray(raw) {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string') {
    try {
      const p = JSON.parse(raw || '[]')
      return Array.isArray(p) ? p : []
    } catch (_) {
      return []
    }
  }
  return []
}
