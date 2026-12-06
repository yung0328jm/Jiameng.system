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
  const merged = Array.from(byId.values())
  // 同出工列／同排程若已有核准：把較舊待審標成 voided，避免審核後又被舊 pending 拉回清單
  const approvedWr = new Map()
  const approvedSch = new Map()
  merged.forEach((r) => {
    if (String(r?.status || '') !== 'approved') return
    const wr = String(r?.workReportRowId || '').trim()
    const sid = String(r?.scheduleId || '').trim()
    if (wr) {
      const prev = approvedWr.get(wr)
      if (!prev || overtimeRecordTs(r) >= overtimeRecordTs(prev)) approvedWr.set(wr, r)
    } else if (sid) {
      const prev = approvedSch.get(sid)
      if (!prev || overtimeRecordTs(r) >= overtimeRecordTs(prev)) approvedSch.set(sid, r)
    }
  })
  const nowIso = new Date().toISOString()
  const collapsed = merged.map((r) => {
    if (String(r?.status || 'pending') !== 'pending') return r
    const wr = String(r?.workReportRowId || '').trim()
    const sid = String(r?.scheduleId || '').trim()
    const hit = (wr && approvedWr.get(wr)) || (!wr && sid && approvedSch.get(sid))
    if (!hit) return r
    if (overtimeRecordTs(r) > overtimeRecordTs(hit)) return r
    return {
      ...r,
      status: 'voided',
      voidReason: '同筆已核准（合併時作廢重複待審）',
      voidedAt: r.voidedAt || nowIso,
      updatedAt: Math.max(overtimeRecordTs(r), overtimeRecordTs(hit))
        ? new Date(Math.max(overtimeRecordTs(r), overtimeRecordTs(hit))).toISOString()
        : nowIso
    }
  })
  return collapsed.sort((x, y) => overtimeRecordTs(y) - overtimeRecordTs(x))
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
