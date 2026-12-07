export const SPOT_WORK_ARRAY_KEYS = [
  'jiameng_spot_work_logs',
  'jiameng_dian_work_logs',
  'jiameng_spot_work_groups',
  'jiameng_dian_work_groups'
]

export function isSpotWorkArrayKey(key) {
  return SPOT_WORK_ARRAY_KEYS.includes(String(key || ''))
}

export function parseSpotWorkArray(raw) {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw || '[]')
      return Array.isArray(parsed) ? parsed : []
    } catch (_) {
      return []
    }
  }
  if (raw && typeof raw === 'object') {
    try {
      const parsed = typeof raw.data !== 'undefined' ? raw.data : raw
      return Array.isArray(parsed) ? parsed : []
    } catch (_) {
      return []
    }
  }
  return []
}

function tsOf(row) {
  return Math.max(Date.parse(row?.updatedAt || '') || 0, Date.parse(row?.createdAt || '') || 0)
}

function logKey(row) {
  const id = String(row?.id || '').trim()
  if (id) return `id:${id}`
  const d = String(row?.date || '').slice(0, 10)
  const g = String(row?.groupId || '').trim()
  const s = String(row?.siteName || '').trim()
  if (!d || !g) return ''
  return `t:${d}|${g}|${s}`
}

function peopleCount(row) {
  const named = new Set()
  ;(Array.isArray(row?.entries) ? row.entries : []).forEach((e) => {
    const n = String(e?.name || '').trim()
    if (n) named.add(n)
  })
  ;(Array.isArray(row?.names) ? row.names : []).forEach((n) => {
    const t = String(n || '').trim()
    if (t) named.add(t)
  })
  return Math.max(named.size, Number(row?.count) || 0)
}

function mergeLogRow(a, b) {
  // 較新寫入勝出（含刪除 tombstone、加班改小／清零）；不可聯集救回已刪、不可 Math.max 蓋回舊加班
  const newer = tsOf(b) >= tsOf(a) ? b : a
  const older = newer === b ? a : b
  if (newer?.deleted) {
    return {
      ...older,
      ...newer,
      deleted: true,
      deletedAt: newer.deletedAt || newer.updatedAt || newer.createdAt,
      updatedAt: newer.updatedAt || newer.deletedAt || newer.createdAt
    }
  }
  const byName = new Map()
  const add = (e, asNewer) => {
    const n = String(e?.name || '').trim()
    if (!n) return
    const prev = byName.get(n)
    if (!prev) {
      byName.set(n, {
        ...e,
        name: n,
        startTime: String(e?.startTime || '').trim(),
        overtimeHours: Number(e?.overtimeHours) || 0
      })
      return
    }
    if (!asNewer) return
    // 不可用 || 回退舊上班時間：僅加班存的是空字串，否則會被蓋回 08:00 又多算工
    byName.set(n, {
      ...prev,
      ...e,
      name: n,
      startTime: String(e?.startTime ?? '').trim(),
      overtimeHours: Number(e?.overtimeHours) || 0
    })
  }
  ;(Array.isArray(older?.entries) ? older.entries : []).forEach((e) => add(e, false))
  ;(Array.isArray(newer?.entries) ? newer.entries : []).forEach((e) => add(e, true))
  if (byName.size === 0) {
    ;(Array.isArray(older?.names) ? older.names : []).forEach((n) => add({ name: n }, false))
    ;(Array.isArray(newer?.names) ? newer.names : []).forEach((n) => add({ name: n }, true))
  }
  const names = [...byName.keys()]
  const pa = peopleCount(a)
  const pb = peopleCount(b)
  if (pa > 0 && pb === 0) {
    return {
      ...b,
      ...a,
      deleted: false,
      entries: a.entries || [...byName.values()],
      names: a.names || names,
      count: Math.max(Number(a.count) || 0, names.length)
    }
  }
  if (pb > 0 && pa === 0) {
    return {
      ...a,
      ...b,
      deleted: false,
      entries: b.entries || [...byName.values()],
      names: b.names || names,
      count: Math.max(Number(b.count) || 0, names.length)
    }
  }
  const out = {
    ...older,
    ...newer,
    deleted: false,
    entries: [...byName.values()],
    names,
    count: Math.max(Number(a.count) || 0, Number(b.count) || 0, names.length),
    note: String(newer.note || older.note || '').trim(),
    updatedAt: newer.updatedAt || older.updatedAt || newer.createdAt || older.createdAt
  }
  delete out.deletedAt
  return out
}

export function mergeSpotWorkLogs(localArr, cloudArr) {
  const local = parseSpotWorkArray(localArr)
  const cloud = parseSpotWorkArray(cloudArr)
  const byKey = new Map()
  ;[...cloud, ...local].forEach((row) => {
    const k = logKey(row)
    if (!k) return
    const prev = byKey.get(k)
    if (!prev) byKey.set(k, row)
    else byKey.set(k, mergeLogRow(prev, row))
  })
  return Array.from(byKey.values())
}

function mergeGroupRow(a, b) {
  const newer = tsOf(b) >= tsOf(a) ? b : a
  const older = newer === b ? a : b
  const people = []
  const seen = new Set()
  ;[...(Array.isArray(older.people) ? older.people : []), ...(Array.isArray(newer.people) ? newer.people : [])].forEach((n) => {
    const t = String(n || '').trim()
    if (!t || seen.has(t)) return
    seen.add(t)
    people.push(t)
  })
  return { ...older, ...newer, people }
}

export function mergeSpotWorkGroups(localArr, cloudArr) {
  const local = parseSpotWorkArray(localArr)
  const cloud = parseSpotWorkArray(cloudArr)
  const byId = new Map()
  ;[...cloud, ...local].forEach((row) => {
    const id = String(row?.id || '').trim()
    if (!id) return
    const prev = byId.get(id)
    if (!prev) byId.set(id, row)
    else byId.set(id, mergeGroupRow(prev, row))
  })
  return Array.from(byId.values())
}

function readLocalArray(key) {
  try {
    const raw = localStorage.getItem(key)
    if (raw == null) return []
    return parseSpotWorkArray(raw)
  } catch (_) {
    return []
  }
}

/** 合併雲端與本機；空雲端不洗本機。回傳是否應把合併結果補回雲端 */
export function applySpotWorkArrayFromCloud(key, cloudRaw) {
  const existing = readLocalArray(key)
  const cloud = parseSpotWorkArray(cloudRaw)
  const isLogs = String(key).endsWith('_logs')
  if (cloud.length === 0 && existing.length > 0) {
    return { merged: existing, push: true }
  }
  const merged = isLogs ? mergeSpotWorkLogs(existing, cloud) : mergeSpotWorkGroups(existing, cloud)
  localStorage.setItem(key, JSON.stringify(merged))
  // 含 tombstone 時長度可能相近；本機有較新刪除／內容時仍回傳
  const push =
    cloud.length === 0
      ? existing.length > 0
      : merged.length !== cloud.length || JSON.stringify(merged) !== JSON.stringify(cloud)
  return { merged, push }
}
