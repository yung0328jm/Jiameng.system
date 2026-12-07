/** Inventory map merge (per-user rows by itemId + qtyAt). No fish/pets dependency. */

function asObjectMap(raw) {
  let data = raw
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data || '{}')
    } catch (_) {
      return {}
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
  return data
}

function tsOf(v) {
  return Date.parse(String(v || '')) || 0
}

function remapInvItemId(id) {
  const s = String(id || '')
  if (s === 'fish_slot_expand') return 'fish_potion_worm'
  return s
}

function rowForId(list, id) {
  const want = remapInvItemId(id)
  let best = null
  ;(list || []).forEach((r) => {
    if (remapInvItemId(r?.itemId) !== want) return
    if (!best) {
      best = r
      return
    }
    const tr = tsOf(r.qtyAt)
    const tb = tsOf(best.qtyAt)
    const q = Math.max(0, Number(r.quantity) || 0)
    const bq = Math.max(0, Number(best.quantity) || 0)
    if (tr > tb || (tr === tb && q <= bq)) best = r
  })
  return best
}

function qtyOf(list, id) {
  return Math.max(0, Number(rowForId(list, id)?.quantity) || 0)
}

function pickInvQty(aList, bList, id) {
  const ra = rowForId(aList, id)
  const rb = rowForId(bList, id)
  const ta = tsOf(ra?.qtyAt)
  const tb = tsOf(rb?.qtyAt)
  const qa = qtyOf(aList, id)
  const qb = qtyOf(bList, id)
  if (ta && tb) {
    if (ta === tb) return Math.min(qa, qb)
    return ta > tb ? qa : qb
  }
  if (ta) return qa
  if (tb) return qb
  if (id.startsWith('fish_') || id.startsWith('tank_') || id.startsWith('soul_')) return Math.min(qa, qb)
  return Math.max(qa, qb)
}

function mergeInvRows(aList, bList) {
  if (!Array.isArray(aList)) return Array.isArray(bList) ? bList : []
  if (!Array.isArray(bList)) return aList
  const map = new Map()
  ;[...aList, ...bList].forEach((row) => {
    const id = remapInvItemId(row?.itemId)
    if (!id) return
    const prev = map.get(id)
    const qty = pickInvQty(aList, bList, id)
    const obtainedAt = tsOf(row.obtainedAt) >= tsOf(prev?.obtainedAt) ? row.obtainedAt : prev?.obtainedAt
    const qtyAt = tsOf(row.qtyAt) >= tsOf(prev?.qtyAt) ? (row.qtyAt || prev?.qtyAt) : prev?.qtyAt
    map.set(id, { ...(prev || {}), ...row, itemId: id, quantity: qty, obtainedAt, qtyAt })
  })
  return Array.from(map.values()).filter((row) => {
    const q = Number(row.quantity) || 0
    if (q > 0) return true
    return tsOf(row.qtyAt) > 0
  })
}

function normalizeInvMap(raw) {
  const src = asObjectMap(raw)
  const out = {}
  Object.keys(src).forEach((k) => {
    const nk = String(k || '').trim()
    if (!nk) return
    const rows = Array.isArray(src[k]) ? src[k] : []
    out[nk] = out[nk] ? mergeInvRows(out[nk], rows) : rows
  })
  return out
}

export function mergeInventoriesStore(cloud, incoming) {
  const a = normalizeInvMap(cloud)
  const b = normalizeInvMap(incoming)
  const out = {}
  new Set([...Object.keys(a), ...Object.keys(b)]).forEach((user) => {
    out[user] = mergeInvRows(a[user], b[user])
  })
  return out
}
