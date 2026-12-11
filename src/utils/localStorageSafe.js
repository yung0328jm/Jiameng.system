/** iPhone Safari 本機儲存寫入：空間不足時清可丟資料再重試一次 */

const DISPOSABLE_KEYS = [
  'jiameng_last_sync_error',
  'jiameng_announcements_last_write',
  'jiameng_inventories_last_write',
  'jiameng_pets_last_write'
]

function isQuotaError(err) {
  const name = String(err?.name || '')
  const msg = String(err?.message || err || '')
  return name === 'QuotaExceededError'
    || name === 'NS_ERROR_DOM_QUOTA_REACHED'
    || /quota|exceeded|儲存空間|空間不足/i.test(msg)
}

/** 清掉可重建／可丟的暫存，騰出空間給真正的業務寫入 */
export function freeLocalStoragePressure() {
  if (typeof localStorage === 'undefined') return
  try {
    DISPOSABLE_KEYS.forEach((k) => {
      try { localStorage.removeItem(k) } catch (_) {}
    })
  } catch (_) {}

  // 同步佇列：只留較新、嘗試次數較少的，避免 outbox 把空間吃滿
  try {
    const OUTBOX_KEYS = [
      'jiameng_sync_outbox_v1',
      'jiameng_engineering_schedule_outbox_v1',
      'jiameng_leave_outbox_v1',
      'jiameng_special_leave_quota_outbox_v1'
    ]
    OUTBOX_KEYS.forEach((ok) => {
      const raw = localStorage.getItem(ok)
      if (!raw || raw.length < 2000) return
      let obj
      try { obj = JSON.parse(raw) } catch (_) { return }
      if (!obj || typeof obj !== 'object') return
      const entries = Object.entries(obj)
      if (entries.length <= 2) return
      entries.sort((a, b) => {
        const wa = Number(a[1]?.writeAt) || Date.parse(a[1]?.updatedAt || '') || 0
        const wb = Number(b[1]?.writeAt) || Date.parse(b[1]?.updatedAt || '') || 0
        return wb - wa
      })
      const keep = Object.fromEntries(entries.slice(0, 6))
      try { localStorage.setItem(ok, JSON.stringify(keep)) } catch (_) {}
    })
  } catch (_) {}
}

export function formatLocalWriteError(err) {
  if (isQuotaError(err)) {
    return '本機儲存空間不足，無法寫入。請關閉其他分頁後重試，或按「同步並重整」後再儲存。'
  }
  return err?.message ? `寫入失敗：${err.message}` : '寫入失敗'
}

/**
 * @returns {{ ok: true } | { ok: false, message: string, quota?: boolean }}
 */
export function setLocalStorageItem(key, value) {
  const k = String(key || '')
  if (!k || typeof localStorage === 'undefined') {
    return { ok: false, message: '無法寫入本機儲存' }
  }
  const val = typeof value === 'string' ? value : String(value ?? '')
  try {
    localStorage.setItem(k, val)
    return { ok: true }
  } catch (e) {
    if (!isQuotaError(e)) {
      return { ok: false, message: formatLocalWriteError(e) }
    }
    freeLocalStoragePressure()
    try {
      localStorage.setItem(k, val)
      return { ok: true }
    } catch (e2) {
      return { ok: false, message: formatLocalWriteError(e2), quota: true }
    }
  }
}
