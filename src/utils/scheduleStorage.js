// 工程排程存储工具
import { getSupabaseClient } from './supabaseClient'
import { isGuestCloudWriteBlocked } from './guestAuth'
import { normalizeWorkItem, getWorkItemCollaborators } from './workItemCollaboration'
import { REALTIME_UPDATE_EVENT } from './supabaseRealtime'

const SCHEDULE_STORAGE_KEY = 'jiameng_engineering_schedules'
export { SCHEDULE_STORAGE_KEY }

const nowIso = () => new Date().toISOString()

// 「預計」欄位：第一次新增（寫入）後鎖定不可編輯
const PLANNED_KEYS = [
  'workContent',
  'responsiblePerson',
  'targetQuantity',
  'isCollaborative',
  'collabMode'
]

const isApprovedChange = (patch, prev) => {
  const nextStatus = patch?.changeRequest?.status
  const hasProposed = !!patch?.changeRequest?.proposed
  // 僅允許「由待審 -> 已核准」的路徑套用 proposed（降低誤觸/濫用）
  return nextStatus === 'approved' && hasProposed && (prev?.changeRequest?.status === 'pending')
}

const mergeLockedCollaboratorsActual = (prevItem, patchItem) => {
  const prev = normalizeWorkItem(prevItem)
  const patch = normalizeWorkItem(patchItem)
  const prevCollabs = getWorkItemCollaborators(prev)
  const patchCollabs = getWorkItemCollaborators(patch)

  const patchByName = new Map(patchCollabs.map((c) => [String(c?.name || '').trim(), c]))
  const next = prevCollabs.map((c) => {
    const name = String(c?.name || '').trim()
    const p = patchByName.get(name)
    // 鎖定目標/人員，只允許更新「實際」
    return {
      ...c,
      actualQuantity: (p && p.actualQuantity != null) ? p.actualQuantity : c.actualQuantity
    }
  })
  return next
}

const applyApprovedProposedToPlanned = (baseItem, proposed) => {
  const base = normalizeWorkItem(baseItem)
  const p = (proposed && typeof proposed === 'object') ? proposed : {}

  const next = { ...base }
  // 多列工作內容：優先套用 contentRows，再以第一列同步單欄位
  if (Array.isArray(p.contentRows) && p.contentRows.length > 0) {
    next.contentRows = p.contentRows.map((r) => ({
      id: r.id,
      workContent: r?.workContent ?? '',
      targetQuantity: r?.targetQuantity ?? '',
      actualQuantity: r?.actualQuantity ?? ''
    }))
    const first = next.contentRows[0]
    next.workContent = first?.workContent ?? p.workContent
    next.targetQuantity = first?.targetQuantity ?? p.targetQuantity
    next.actualQuantity = first?.actualQuantity ?? next.actualQuantity
    if (next.isCollaborative && next.collabMode === 'shared') {
      next.sharedActualQuantity = first?.actualQuantity ?? next.sharedActualQuantity
    }
  }
  // 基本欄位（無 contentRows 時或補齊）
  if (p.workContent != null) next.workContent = p.workContent
  if (p.isCollaborative != null) next.isCollaborative = !!p.isCollaborative
  if (p.collabMode === 'shared' || p.collabMode === 'separate') next.collabMode = p.collabMode

  // 單人：目標用 item.targetQuantity
  if (!next.isCollaborative) {
    if (p.responsiblePerson != null) next.responsiblePerson = p.responsiblePerson
    if (p.targetQuantity != null) next.targetQuantity = p.targetQuantity
    // 單人也同步 collaborators（向下相容/統一格式）
    if (String(next.responsiblePerson || '').trim()) {
      next.collaborators = [{
        name: String(next.responsiblePerson || '').trim(),
        targetQuantity: next.targetQuantity ?? '',
        actualQuantity: next.actualQuantity ?? ''
      }]
    }
    return next
  }

  // 協作：人員與每人目標由 proposed.collaborators 決定
  if (Array.isArray(p.collaborators)) {
    const baseActualByName = new Map(getWorkItemCollaborators(base).map((c) => [String(c?.name || '').trim(), c?.actualQuantity]))
    next.collaborators = p.collaborators
      .map((c) => ({
        name: String(c?.name || '').trim(),
        targetQuantity: c?.targetQuantity ?? '',
        // 不讓核准動作把「實際」洗掉：若 proposed 未帶 actualQuantity，沿用原本實際
        actualQuantity: (c?.actualQuantity != null)
          ? c.actualQuantity
          : (baseActualByName.get(String(c?.name || '').trim()) ?? '')
      }))
      .filter((c) => !!c.name)
  }

  // shared 模式的總目標用 item.targetQuantity（績效用）；有 contentRows 時已在上方設過
  if (next.collabMode === 'shared' && p.targetQuantity != null && !(Array.isArray(p.contentRows) && p.contentRows.length > 0)) {
    next.targetQuantity = p.targetQuantity
  }

  return next
}

const mergeWorkItemWithLock = (prevItem, patchItem, lockAt) => {
  const prev = normalizeWorkItem(prevItem)
  const patch = (patchItem && typeof patchItem === 'object') ? { ...patchItem } : {}

  const lockedAt = prev.plannedLockedAt || lockAt
  const next = { ...prev, plannedLockedAt: lockedAt }

  // 永遠允許更新：變更申請、實際數量、累積資訊
  if (patch.changeRequest != null) next.changeRequest = patch.changeRequest
  if (patch.lastAccumulatedBy != null) next.lastAccumulatedBy = patch.lastAccumulatedBy
  if (patch.lastAccumulatedAt != null) next.lastAccumulatedAt = patch.lastAccumulatedAt
  if (patch.sharedActualQuantity != null) next.sharedActualQuantity = patch.sharedActualQuantity

  // 單人實際
  if (!next.isCollaborative && patch.actualQuantity != null) {
    next.actualQuantity = patch.actualQuantity
  }

  // 協作實際：只允許更新每人的 actualQuantity（不允許改人員/目標）
  if (next.isCollaborative && patch.collaborators != null) {
    next.collaborators = mergeLockedCollaboratorsActual(prev, patch)
  }

  // 協作/單人多列（contentRows）：只允許更新各列的 actualQuantity，工作內容/目標沿用 prev
  if (Array.isArray(patch.contentRows) && patch.contentRows.length > 0) {
    const prevRows = Array.isArray(prev.contentRows) ? prev.contentRows : []
    next.contentRows = patch.contentRows.map((pRow, i) => {
      const prevRow = prevRows[i]
      return {
        id: pRow.id ?? prevRow?.id ?? `row-${Date.now()}-${i}`,
        workContent: prevRow?.workContent ?? pRow.workContent ?? '',
        targetQuantity: prevRow?.targetQuantity ?? pRow.targetQuantity ?? '',
        actualQuantity: (pRow.actualQuantity != null && pRow.actualQuantity !== '') ? String(pRow.actualQuantity) : (prevRow?.actualQuantity ?? '')
      }
    })
  }

  // 若是「核准」的異動：允許套用 proposed 到預計欄位（並維持鎖定）
  if (isApprovedChange(patch, prev)) {
    const proposed = patch?.changeRequest?.proposed
    const applied = applyApprovedProposedToPlanned(next, proposed)
    // 保留鎖定時間/變更申請資訊
    return {
      ...applied,
      plannedLockedAt: lockedAt,
      plannedUpdatedAt: nowIso(),
      changeRequest: patch.changeRequest
    }
  }

  // 其餘情況：預計欄位一律沿用 prev（忽略 patch 對預計欄位的修改）
  PLANNED_KEYS.forEach((k) => { next[k] = prev[k] })
  // 協作人員/目標也鎖定（但保留實際更新）
  if (prev.isCollaborative) {
    const prevCollabs = getWorkItemCollaborators(prev)
    const curCollabs = getWorkItemCollaborators(next)
    // 若 prev 有 collabs，強制使用 prev 的人員/目標結構
    if (prevCollabs.length > 0) {
      const actualByName = new Map(curCollabs.map((c) => [String(c?.name || '').trim(), c?.actualQuantity]))
      next.collaborators = prevCollabs.map((c) => ({
        ...c,
        actualQuantity: actualByName.get(String(c?.name || '').trim()) ?? c.actualQuantity
      }))
    }
  }

  return next
}

const mergeWorkItemsWithLock = (prevWorkItems, nextWorkItems, lockAt) => {
  const prevArr = Array.isArray(prevWorkItems) ? prevWorkItems : []
  const nextArr = Array.isArray(nextWorkItems) ? nextWorkItems : []

  const prevMap = new Map(prevArr.map((x) => [String(x?.id || ''), x]).filter(([id]) => !!id))
  const nextMap = new Map(nextArr.map((x) => [String(x?.id || ''), x]).filter(([id]) => !!id))

  const merged = []

  // 既有 workItem：不可被刪除（避免鑽漏洞「刪掉重加」改預計）
  prevArr.forEach((prevItem) => {
    const id = String(prevItem?.id || '')
    const patch = nextMap.get(id) || {}
    merged.push(mergeWorkItemWithLock(prevItem, patch, lockAt))
  })

  // 新增 workItem：第一次寫入即鎖定
  nextArr.forEach((item) => {
    const id = String(item?.id || '')
    if (!id || prevMap.has(id)) return
    merged.push({
      ...item,
      plannedLockedAt: item.plannedLockedAt || lockAt,
      createdAt: item?.createdAt || lockAt,
      createdBy: item?.createdBy || ''
    })
  })

  return merged
}

const scheduleBodyTs = (row) => Math.max(
  Date.parse(row?.updatedAt || '') || 0,
  Date.parse(row?.createdAt || '') || 0
)

// iPhone Safari 切背景／關頁會殺掉進行中的上傳：先把待上傳排程持久化存進 outbox，
// 下次開頁／回到前景／輪詢時再補送，不再只靠記憶體裡的 setTimeout 重試。
const SCHEDULE_OUTBOX_KEY = 'jiameng_engineering_schedule_outbox_v1'

function loadScheduleOutbox() {
  try {
    const raw = localStorage.getItem(SCHEDULE_OUTBOX_KEY)
    const obj = raw ? JSON.parse(raw) : {}
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {}
  } catch (_) {
    return {}
  }
}

function saveScheduleOutbox(out) {
  try { localStorage.setItem(SCHEDULE_OUTBOX_KEY, JSON.stringify(out || {})) } catch (_) {}
}

function queueScheduleOutboxUpsert(schedule) {
  if (!schedule?.id) return
  const out = loadScheduleOutbox()
  out[String(schedule.id)] = { type: 'upsert', schedule, queuedAt: Date.now() }
  saveScheduleOutbox(out)
}

function queueScheduleOutboxDelete(scheduleId) {
  if (!scheduleId) return
  const out = loadScheduleOutbox()
  out[String(scheduleId)] = { type: 'delete', id: scheduleId, queuedAt: Date.now() }
  saveScheduleOutbox(out)
}

function clearScheduleOutbox(scheduleId, type) {
  const out = loadScheduleOutbox()
  const entry = out[String(scheduleId)]
  if (!entry) return
  // 同一 id 若已排了較新的另一種操作（例如剛改完又刪除），不可被先完成的舊操作清掉
  if (type && entry.type !== type) return
  delete out[String(scheduleId)]
  saveScheduleOutbox(out)
}

async function uploadScheduleOnce(schedule) {
  const sb = getSupabaseClient()
  if (!sb || !schedule?.id) return false
  try {
    const localTs = scheduleBodyTs(schedule)
    const { data: cloudRow } = await sb
      .from('engineering_schedules')
      .select('id, data, created_at')
      .eq('id', schedule.id)
      .maybeSingle()
    if (cloudRow?.id) {
      const cloudBody = (cloudRow.data && typeof cloudRow.data === 'object' && !Array.isArray(cloudRow.data))
        ? cloudRow.data
        : (typeof cloudRow.data === 'string'
          ? (() => { try { return JSON.parse(cloudRow.data || '{}') } catch (_) { return {} } })()
          : {})
      const cloudTs = Math.max(scheduleBodyTs(cloudBody), Date.parse(cloudRow.created_at || '') || 0)
      // 雲端較新：舊裝置不可覆寫；改把雲端套回本機
      if (cloudTs > localTs + 500) {
        try {
          const list = getSchedules()
          const next = {
            ...cloudBody,
            id: cloudRow.id,
            createdAt: cloudBody.createdAt || cloudRow.created_at,
            updatedAt: cloudBody.updatedAt || cloudBody.createdAt || cloudRow.created_at
          }
          const idx = list.findIndex((s) => String(s?.id) === String(cloudRow.id))
          if (idx >= 0) list[idx] = { ...list[idx], ...next }
          else list.push(next)
          localStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify(list))
          notifySchedulesChanged()
        } catch (_) {}
        return true
      }
    }
    const { error } = await sb.from('engineering_schedules').upsert({
      id: schedule.id,
      data: schedule,
      created_at: schedule.createdAt || new Date().toISOString()
    }, { onConflict: 'id' })
    if (error) {
      console.warn('syncScheduleToSupabase:', error)
      return false
    }
    return true
  } catch (e) {
    console.warn('syncScheduleToSupabase:', e)
    return false
  }
}

const syncScheduleToSupabase = async (schedule, attempt = 0) => {
  if (isGuestCloudWriteBlocked()) return
  const sb = getSupabaseClient()
  if (!sb || !schedule?.id) return
  // 先落地佇列再送：就算 Safari 立刻把頁面殺掉，下次開頁也會補送
  queueScheduleOutboxUpsert(schedule)
  const ok = await uploadScheduleOnce(schedule)
  if (ok) {
    clearScheduleOutbox(schedule.id, 'upsert')
    return
  }
  if (attempt < 2) {
    setTimeout(() => { syncScheduleToSupabase(schedule, attempt + 1) }, 800 * (attempt + 1))
  }
}

/** 供其他模組（工作明細刪除）共用同一條佇列＋上傳路徑 */
export function syncScheduleToCloud(schedule) {
  return syncScheduleToSupabase(schedule)
}

/** 補送佇列中的排程上傳／刪除（開頁、回到前景、輪詢時呼叫） */
export async function flushScheduleOutbox() {
  if (isGuestCloudWriteBlocked()) return { ok: 0, fail: 0 }
  const sb = getSupabaseClient()
  if (!sb) return { ok: 0, fail: 0 }
  const entries = Object.values(loadScheduleOutbox())
    .filter((it) => it && (it.type === 'delete' ? it.id : it.schedule?.id))
    .sort((a, b) => (Number(a.queuedAt) || 0) - (Number(b.queuedAt) || 0))
    .slice(0, 30)
  let ok = 0
  let fail = 0
  for (const entry of entries) {
    if (entry.type === 'delete') {
      try {
        const { error } = await sb.from('engineering_schedules').delete().eq('id', entry.id)
        if (error) throw error
        clearScheduleOutbox(entry.id, 'delete')
        ok += 1
      } catch (e) {
        console.warn('flushScheduleOutbox delete:', e)
        fail += 1
      }
    } else {
      const done = await uploadScheduleOnce(entry.schedule)
      if (done) {
        clearScheduleOutbox(entry.schedule.id, 'upsert')
        ok += 1
      } else {
        fail += 1
      }
    }
  }
  return { ok, fail }
}

const deleteScheduleFromSupabase = async (scheduleId) => {
  if (isGuestCloudWriteBlocked()) return
  const sb = getSupabaseClient()
  if (!sb) return
  queueScheduleOutboxDelete(scheduleId)
  try {
    const { error } = await sb.from('engineering_schedules').delete().eq('id', scheduleId)
    if (error) throw error
    clearScheduleOutbox(scheduleId, 'delete')
  } catch (e) {
    console.warn('deleteScheduleFromSupabase:', e)
  }
}

/** 是否為入廠異動（請假）排程 */
export function isLeaveScheduleRecord(schedule) {
  const tag = String(schedule?.tag || '').trim()
  const siteName = String(schedule?.siteName || '').trim()
  return (
    tag === 'leave' ||
    /^請假(\s|[-—])/u.test(siteName) ||
    siteName === '請假' ||
    siteName.endsWith('不需申請入廠證')
  )
}

/** 從 siteName 解析人員名稱（新舊格式） */
export function parseLeavePersonFromSiteName(siteName) {
  const s = String(siteName || '').trim()
  const oldM = s.match(/^請假\s*(?:-|—)\s*(.+?)(?:\s*(?:-|—)\s*.+)?$/u)
  if (oldM) return String(oldM[1] || '').trim()
  const newM = s.match(/^(.+?)\s*(?:-|—)\s*.+$/u)
  if (newM) return String(newM[1] || '').trim()
  return ''
}

/**
 * 刪除指定日期、指定人員的入廠異動排程（避免核准重複寫入或舊格式殘留）
 */
export function deleteLeaveSchedulesForPersonOnDate(dateStr, personIdentifiers) {
  try {
    const d = String(dateStr || '').slice(0, 10)
    const raw = Array.isArray(personIdentifiers) ? personIdentifiers : [personIdentifiers]
    const ids = new Set(
      raw.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
    )
    if (!d || ids.size === 0) return { success: true, count: 0 }

    const schedules = getSchedules()
    const toDelete = []
    const keep = schedules.filter((s) => {
      if (String(s?.date || '').slice(0, 10) !== d) return true
      if (!isLeaveScheduleRecord(s)) return true
      const person = parseLeavePersonFromSiteName(s.siteName).toLowerCase()
      const siteLower = String(s.siteName || '').trim().toLowerCase()
      const match = [...ids].some((id) => person === id || (id && siteLower.includes(id)))
      if (match) {
        toDelete.push(s)
        return false
      }
      return true
    })
    localStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify(keep))
    toDelete.forEach((s) => {
      try {
        deleteScheduleFromSupabase(s.id)
      } catch (_) {}
    })
    return { success: true, count: toDelete.length }
  } catch (e) {
    console.error('deleteLeaveSchedulesForPersonOnDate:', e)
    return { success: false, message: '刪除失敗' }
  }
}

/** 刪除同一筆請假申請寫入的所有請假排程（多天） */
export const deleteSchedulesByLeaveApplicationId = (leaveApplicationId) => {
  try {
    const leaveId = String(leaveApplicationId || '').trim()
    if (!leaveId) return { success: false, message: '缺少 leaveApplicationId' }
    const schedules = getSchedules()
    const toDelete = (Array.isArray(schedules) ? schedules : []).filter((s) => String(s?.leaveApplicationId || '').trim() === leaveId)
    const keep = (Array.isArray(schedules) ? schedules : []).filter((s) => String(s?.leaveApplicationId || '').trim() !== leaveId)
    localStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify(keep))
    toDelete.forEach((s) => {
      try { deleteScheduleFromSupabase(s.id) } catch (_) {}
    })
    return { success: true, count: toDelete.length }
  } catch (e) {
    console.error('deleteSchedulesByLeaveApplicationId:', e)
    return { success: false, message: '刪除失敗' }
  }
}

export const getSchedules = () => {
  try {
    const schedules = localStorage.getItem(SCHEDULE_STORAGE_KEY)
    return schedules ? JSON.parse(schedules) : []
  } catch (error) {
    console.error('Error getting schedules:', error)
    return []
  }
}

function notifySchedulesChanged() {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(REALTIME_UPDATE_EVENT, { detail: { key: SCHEDULE_STORAGE_KEY } }))
    }
  } catch (_) {}
}

/** 本機合併排程（不覆蓋既有 id），避免同步失敗把行事曆寫成空陣列後補資料 */
export function mergeSchedulesLocal(rows) {
  const incoming = Array.isArray(rows) ? rows : []
  if (incoming.length === 0) return 0
  const schedules = getSchedules()
  const byId = new Map()
  ;(Array.isArray(schedules) ? schedules : []).forEach((s) => {
    const id = String(s?.id || '').trim()
    if (id) byId.set(id, s)
  })
  let added = 0
  incoming.forEach((row) => {
    const id = String(row?.id || '').trim()
    if (!id || byId.has(id)) return
    byId.set(id, row)
    added += 1
  })
  if (added > 0) {
    localStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify([...byId.values()]))
    notifySchedulesChanged()
  }
  return added
}

/** 依排程計算每台車「最後一次回程里程」，供行事曆填寫出發里程參考。回傳 { 車牌: 公里數 }
 * options: { excludeScheduleId, excludeSegmentIndexMax } 編輯同一排程第二個活動時排除前面案場，讓第二活動可手動輸入里程 */
export const getLastReturnMileageByVehicle = (options = {}) => {
  const schedules = getSchedules()
  const byVehicle = {} // vehicleKey -> { date, returnMileage }
  const excludeId = options?.excludeScheduleId
  const excludeSegmentMax = options?.excludeSegmentIndexMax ?? -1

  const addEntry = (vehicleKey, ymd, ret) => {
    if (!vehicleKey) return
    const cur = byVehicle[vehicleKey]
    if (!cur || ymd >= cur.date) {
      byVehicle[vehicleKey] = { date: ymd, returnMileage: ret }
    }
  }

  schedules.forEach((schedule) => {
    const ymd = String(schedule.date || '').slice(0, 10)
    if (!ymd) return
    const segs = Array.isArray(schedule.segments) && schedule.segments.length > 0 ? schedule.segments : null
    if (segs) {
      segs.forEach((seg, segIdx) => {
        if (excludeId === schedule.id && segIdx <= excludeSegmentMax) return
        const entries = Array.isArray(seg?.vehicleEntries) ? seg.vehicleEntries : []
        if (entries.length > 0) {
          entries.forEach((entry) => {
            const vehicleKey = String(entry?.vehicle || '').trim()
            const ret = parseFloat(entry.returnMileage) || 0
            addEntry(vehicleKey, ymd, ret)
          })
        }
      })
    } else if (excludeId !== schedule.id || excludeSegmentMax < 0) {
      if (Array.isArray(schedule.vehicleEntries) && schedule.vehicleEntries.length > 0) {
        schedule.vehicleEntries.forEach((entry) => {
          const vehicleKey = String(entry?.vehicle || '').trim()
          const ret = parseFloat(entry.returnMileage) || 0
          addEntry(vehicleKey, ymd, ret)
        })
      } else {
        const vehicleStr = String(schedule.vehicle || '').trim()
        if (!vehicleStr) return
        const ret = parseFloat(schedule.returnMileage) || 0
        vehicleStr.split(',').map((v) => String(v).trim()).filter(Boolean).forEach((vehicleKey) => {
          addEntry(vehicleKey, ymd, ret)
        })
      }
    }
  })
  const result = {}
  Object.keys(byVehicle).forEach((k) => {
    const v = byVehicle[k].returnMileage
    if (v != null && !Number.isNaN(v)) result[k] = v
  })
  return result
}

export const saveSchedule = (schedule) => {
  try {
    const schedules = getSchedules()
    const lockAt = nowIso()
    const newSchedule = {
      ...schedule,
      createdBy: schedule?.createdBy || schedule?.created_by || schedule?.creator || '',
      id: schedule.id || Date.now().toString(),
      createdAt: schedule.createdAt || lockAt,
      updatedAt: lockAt
    }
    // 第一次新增：鎖定所有 workItem 的「預計」欄位
    if (Array.isArray(newSchedule.workItems)) {
      newSchedule.workItems = newSchedule.workItems.map((wi) => ({
        ...normalizeWorkItem(wi),
        plannedLockedAt: wi?.plannedLockedAt || lockAt
      }))
    }
    // 盡量補齊 workItem 建立資訊（若前端未帶）
    if (Array.isArray(newSchedule.workItems)) {
      newSchedule.workItems = newSchedule.workItems.map((wi) => ({
        ...wi,
        createdAt: wi?.createdAt || lockAt,
        createdBy: wi?.createdBy || newSchedule.createdBy || ''
      }))
    }
    schedules.push(newSchedule)
    localStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify(schedules))
    notifySchedulesChanged()
    syncScheduleToSupabase(newSchedule)
    return { success: true }
  } catch (error) {
    console.error('Error saving schedule:', error)
    return { success: false, message: '保存失敗' }
  }
}

export const updateSchedule = (scheduleId, updates) => {
  try {
    const schedules = getSchedules()
    const index = schedules.findIndex(s => s.id === scheduleId)
    if (index !== -1) {
      const lockAt = nowIso()
      const prev = schedules[index]
      const deleteIds = (updates && Array.isArray(updates.__deleteWorkItemIds))
        ? updates.__deleteWorkItemIds.map((x) => String(x || '').trim()).filter(Boolean)
        : []
      const next = {
        ...prev,
        ...updates,
        // 保護建立者資訊：除非明確提供，否則沿用舊值
        createdBy: (updates && Object.prototype.hasOwnProperty.call(updates, 'createdBy')) ? updates.createdBy : prev?.createdBy,
        createdAt: (updates && Object.prototype.hasOwnProperty.call(updates, 'createdAt')) ? updates.createdAt : prev?.createdAt,
        updatedAt: lockAt
      }

      // workItems：鎖定「預計」欄位且不可刪除既有項目
      if ('workItems' in (updates || {})) {
        next.workItems = mergeWorkItemsWithLock(prev?.workItems, updates?.workItems, lockAt)
      }
      // segments：支援多案場排程之異動核准/退回（直接採用傳入的 segments）
      if ('segments' in (updates || {}) && Array.isArray(updates.segments)) {
        next.segments = updates.segments
      }
      // 特例：僅允許「取消申請已核准」的工作項目被刪除
      const filterDeletedWorkItems = (workItems) => {
        if (!Array.isArray(workItems) || deleteIds.length === 0) return workItems
        return workItems.filter((wi) => {
          const id = String(wi?.id || '').trim()
          if (!deleteIds.includes(id)) return true
          const kind = String(wi?.changeRequest?.kind || wi?.changeRequest?.type || '').trim()
          const status = String(wi?.changeRequest?.status || '').trim()
          return !(kind === 'cancel' && status === 'approved')
        })
      }
      if (deleteIds.length > 0 && Array.isArray(next.workItems)) {
        next.workItems = filterDeletedWorkItems(next.workItems)
      }
      if (deleteIds.length > 0 && Array.isArray(next.segments)) {
        next.segments = next.segments.map((seg) => ({
          ...seg,
          workItems: filterDeletedWorkItems(seg?.workItems)
        }))
      }

      schedules[index] = next
      localStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify(schedules))
      notifySchedulesChanged()
      syncScheduleToSupabase(schedules[index])
      return { success: true }
    }
    return { success: false, message: '排程不存在' }
  } catch (error) {
    console.error('Error updating schedule:', error)
    return { success: false, message: '更新失敗' }
  }
}

export const deleteSchedule = (scheduleId) => {
  try {
    const schedules = getSchedules()
    const filtered = schedules.filter(s => s.id !== scheduleId)
    localStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify(filtered))
    notifySchedulesChanged()
    deleteScheduleFromSupabase(scheduleId)
    return { success: true }
  } catch (error) {
    console.error('Error deleting schedule:', error)
    return { success: false, message: '刪除失敗' }
  }
}
