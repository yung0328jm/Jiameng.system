import { syncKeyToSupabase } from './supabaseSync'
import { isGuestCloudWriteBlocked } from './guestAuth'

export const SPOT_WORK_STORAGE_KEY = 'jiameng_spot_work_logs'
export const SPOT_WORK_PEOPLE_KEY = 'jiameng_spot_work_people'
export const SPOT_WORK_GROUPS_KEY = 'jiameng_spot_work_groups'
export const DIAN_WORK_STORAGE_KEY = 'jiameng_dian_work_logs'
export const DIAN_WORK_GROUPS_KEY = 'jiameng_dian_work_groups'
export const DIAN_WORK_SETTLE_KEY = 'jiameng_dian_work_settle'
export const SPOT_WORK_SETTLE_KEY = 'jiameng_spot_work_settle'
/** 系統關閉後，唯讀連結不再顯示的月份（雲端同步） */
export const SPOT_WORK_READONLY_CLOSED_MONTHS_KEY = 'jiameng_spot_work_readonly_closed_months'
export const DIAN_WORK_RATES_KEY = 'jiameng_dian_work_rates'
export const SPOT_WORK_RATES_KEY = 'jiameng_spot_work_rates'
export const WORK_REPORT_RATES_KEY = 'jiameng_work_report_rates'

function todayDateStr() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function newId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

function normalizeNames(names) {
  const seen = new Set()
  const out = []
  ;(Array.isArray(names) ? names : []).forEach((n) => {
    const t = String(n || '').trim()
    if (!t || seen.has(t)) return
    seen.add(t)
    out.push(t)
  })
  return out
}

function roundHours(n) {
  const x = Number(n) || 0
  if (!Number.isFinite(x) || x <= 0) return 0
  return Math.round(x * 10) / 10
}

/**
 * 依上班時間折算「工」：
 * - 有填上班且 ≥13:00 → 0.5 工
 * - 有填上班且 <13:00 → 1 工
 * - 沒填上班但有加班時數 → 0 工（純加班／支援，不算再出一工）
 * - 沒填上班也沒加班 → 1 工（舊行為：只勾人仍算一工）
 */
export function spotWorkDaysForStartTime(startTime, overtimeHours = 0) {
  const s = String(startTime || '').trim().slice(0, 5)
  const m = s.match(/^(\d{1,2}):(\d{2})$/)
  if (!m) {
    return (Number(overtimeHours) || 0) > 0 ? 0 : 1
  }
  const mins = Number(m[1]) * 60 + Number(m[2])
  if (!Number.isFinite(mins)) {
    return (Number(overtimeHours) || 0) > 0 ? 0 : 1
  }
  return mins >= 13 * 60 ? 0.5 : 1
}

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : fallback
    return parsed
  } catch (e) {
    return fallback
  }
}

function writeJson(key, data) {
  const val = JSON.stringify(data)
  localStorage.setItem(key, val)
  try {
    localStorage.setItem(`${key}_last_write`, String(Date.now()))
  } catch (_) {}
  if (!isGuestCloudWriteBlocked()) syncKeyToSupabase(key, val)
}

export function normalizeSite(siteName) {
  return String(siteName || '').trim() || '（未填案場）'
}

function normalizeEntries(rec) {
  if (Array.isArray(rec?.entries) && rec.entries.length > 0) {
    return rec.entries
      .map((e) => ({
        name: String(e?.name || '').trim(),
        startTime: String(e?.startTime || '').trim().slice(0, 5),
        overtimeHours: roundHours(e?.overtimeHours)
      }))
      .filter((e) => e.name)
  }
  return (rec?.names || []).map((n) => ({
    name: String(n || '').trim(),
    startTime: String(rec?.startTime || '').trim().slice(0, 5),
    overtimeHours: 0
  })).filter((e) => e.name)
}

export function createSpotWorkStore({ logsKey, groupsKey, peopleLegacyKey = '' }) {
  function migrateLegacyIfNeeded() {
    const existing = readJson(groupsKey, null)
    if (Array.isArray(existing)) return
    const oldPeople = peopleLegacyKey ? normalizeNames(readJson(peopleLegacyKey, [])) : []
    const logs = Array.isArray(readJson(logsKey, [])) ? readJson(logsKey, []) : []
    const unnamed = logs.some((r) => !String(r?.groupId || '').trim())
    if (oldPeople.length === 0 && !unnamed) {
      if (!Array.isArray(existing)) writeJson(groupsKey, [])
      return
    }
    const group = {
      id: newId('sg'),
      name: '未分群',
      people: oldPeople,
      createdAt: new Date().toISOString()
    }
    writeJson(groupsKey, [group])
    const nextLogs = logs.map((r) => {
      if (String(r?.groupId || '').trim()) return r
      return { ...r, groupId: group.id, entries: normalizeEntries(r) }
    })
    writeJson(logsKey, nextLogs)
  }

  function getGroups() {
    migrateLegacyIfNeeded()
    const list = readJson(groupsKey, [])
    return Array.isArray(list) ? list : []
  }

  function saveGroups(list) {
    writeJson(groupsKey, Array.isArray(list) ? list : [])
  }

  function getLogsRaw() {
    migrateLegacyIfNeeded()
    const list = readJson(logsKey, [])
    return Array.isArray(list) ? list : []
  }

  function getLogs() {
    return getLogsRaw()
      .filter((r) => !r?.deleted)
      .map((r) => ({
        ...r,
        entries: normalizeEntries(r)
      }))
  }

  return {
    logsKey,
    groupsKey,
    syncKeys: [logsKey, groupsKey],
    getGroups,
    getLogs,
    addGroup(name) {
      const t = String(name || '').trim()
      if (!t) return { success: false, message: '請輸入群組名稱' }
      const list = getGroups()
      if (list.some((g) => g.name === t)) return { success: false, message: '已有同名群組' }
      const rec = { id: newId('sg'), name: t, people: [], createdAt: new Date().toISOString() }
      try {
        saveGroups([...list, rec])
        return { success: true, group: rec }
      } catch (e) {
        return { success: false, message: '新增失敗' }
      }
    },
    deleteGroup(id) {
      const gid = String(id || '').trim()
      if (!gid) return { success: false, message: '群組無效' }
      try {
        saveGroups(getGroups().filter((g) => g.id !== gid))
        writeJson(logsKey, getLogs().filter((r) => String(r?.groupId || '') !== gid))
        return { success: true }
      } catch (e) {
        return { success: false, message: '刪除失敗' }
      }
    },
    getPeople(groupId) {
      const gid = String(groupId || '').trim()
      const g = getGroups().find((x) => x.id === gid)
      const names = normalizeNames(g?.people)
      names.sort((a, b) => a.localeCompare(b, 'zh-Hant'))
      return names
    },
    addPerson(groupId, name) {
      const gid = String(groupId || '').trim()
      const t = String(name || '').trim()
      if (!gid) return { success: false, message: '請先選擇群組' }
      if (!t) return { success: false, message: '請輸入姓名' }
      const list = getGroups()
      const idx = list.findIndex((g) => g.id === gid)
      if (idx < 0) return { success: false, message: '找不到群組' }
      const people = normalizeNames(list[idx].people)
      if (people.includes(t)) return { success: false, message: '這個人已經在名單裡' }
      people.push(t)
      people.sort((a, b) => a.localeCompare(b, 'zh-Hant'))
      list[idx] = { ...list[idx], people }
      try {
        saveGroups(list)
        return { success: true, names: people }
      } catch (e) {
        return { success: false, message: '新增失敗' }
      }
    },
    deletePerson(groupId, name) {
      const gid = String(groupId || '').trim()
      const t = String(name || '').trim()
      if (!gid || !t) return { success: false, message: '參數無效' }
      const list = getGroups()
      const idx = list.findIndex((g) => g.id === gid)
      if (idx < 0) return { success: false, message: '找不到群組' }
      const people = normalizeNames(list[idx].people).filter((n) => n !== t)
      list[idx] = { ...list[idx], people }
      try {
        saveGroups(list)
        return { success: true, names: people }
      } catch (e) {
        return { success: false, message: '刪除失敗' }
      }
    },
    getLogById(id) {
      const tid = String(id || '').trim()
      if (!tid) return null
      return getLogs().find((r) => String(r?.id || '') === tid) || null
    },
    getLogByDate(groupId, dateStr, siteName) {
      const gid = String(groupId || '').trim()
      const d = String(dateStr || '').trim().slice(0, 10)
      const site = normalizeSite(siteName)
      if (!gid || !d) return null
      return (
        getLogs().find(
          (r) =>
            String(r?.groupId || '') === gid &&
            String(r?.date || '').slice(0, 10) === d &&
            normalizeSite(r?.siteName) === site
        ) || null
      )
    },
    getLogsForDateSite(dateStr, siteName) {
      const d = String(dateStr || '').trim().slice(0, 10)
      const site = normalizeSite(siteName)
      if (!d) return []
      const nameById = new Map(getGroups().map((g) => [g.id, g.name]))
      return getLogs()
        .filter(
          (r) =>
            String(r?.date || '').slice(0, 10) === d && normalizeSite(r?.siteName) === site
        )
        .map((r) => ({
          ...r,
          groupName: nameById.get(String(r?.groupId || '').trim()) || '點工'
        }))
        .sort((a, b) => String(a.groupName).localeCompare(String(b.groupName), 'zh-Hant'))
    },
    getMonthChips(year, month) {
      const y = Number(year)
      const mo = Number(month)
      if (!Number.isFinite(y) || !Number.isFinite(mo)) return new Map()
      const prefix = `${y}-${String(mo).padStart(2, '0')}`
      const nameById = new Map(getGroups().map((g) => [g.id, g.name]))
      const byDateSite = new Map()
      getLogs().forEach((r) => {
        const d = String(r?.date || '').slice(0, 10)
        if (!d.startsWith(prefix)) return
        const gid = String(r?.groupId || '').trim()
        if (!gid) return
        const siteName = normalizeSite(r.siteName)
        const k = `${d}\0${siteName}`
        if (!byDateSite.has(k)) {
          byDateSite.set(k, {
            date: d,
            siteName,
            count: 0,
            groups: []
          })
        }
        const chip = byDateSite.get(k)
        const n = Number(r.count) || 0
        chip.count += n
        chip.groups.push({
          groupId: gid,
          groupName: nameById.get(gid) || '點工',
          count: n
        })
      })
      const map = new Map()
      byDateSite.forEach((chip) => {
        chip.groups.sort((a, b) => String(a.groupName).localeCompare(String(b.groupName), 'zh-Hant'))
        if (!map.has(chip.date)) map.set(chip.date, [])
        map.get(chip.date).push(chip)
      })
      map.forEach((list, d) => {
        list.sort((a, b) => String(a.siteName).localeCompare(String(b.siteName), 'zh-Hant'))
        map.set(d, list)
      })
      return map
    },
    upsertLog({ id, groupId, date, siteName, entries, count, note, createdBy, settled }) {
      const gid = String(groupId || '').trim()
      const d = String(date || todayDateStr()).trim().slice(0, 10)
      const site = String(siteName || '').trim()
      const editId = String(id || '').trim()
      if (!gid) return { success: false, message: '請先選擇群組' }
      if (!site) return { success: false, message: '請選擇案場' }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return { success: false, message: '日期無效' }
      const listEntries = normalizeEntries({ entries })
      const n = Math.max(0, Math.floor(Number(count) || 0))
      const people = Math.max(n, listEntries.length)
      if (people <= 0 && listEntries.length === 0) {
        return { success: false, message: '請填人數或至少選一位出工者' }
      }
      const now = new Date().toISOString()
      const logs = getLogsRaw()
      const sameTriple = (r) =>
        !r?.deleted &&
        String(r?.groupId || '') === gid &&
        String(r?.date || '').slice(0, 10) === d &&
        normalizeSite(r?.siteName) === normalizeSite(site)
      let idx = -1
      if (editId) {
        const byId = logs.findIndex((r) => String(r?.id || '') === editId && !r?.deleted)
        // 只允許更新「同一天＋同群組＋同案場」；改日期時強制當新筆，避免把舊天搬掉
        if (byId >= 0 && sameTriple(logs[byId])) idx = byId
      }
      if (idx < 0) {
        idx = logs.findIndex(sameTriple)
      }
      const prev = idx >= 0 ? logs[idx] : {}
      const rec = {
        ...prev,
        id: idx >= 0 ? logs[idx].id : newId('sw'),
        groupId: gid,
        date: d,
        siteName: site,
        names: listEntries.map((e) => e.name),
        entries: listEntries,
        count: people,
        note: String(note || '').trim(),
        createdAt: idx >= 0 ? logs[idx].createdAt || now : now,
        createdBy: String(createdBy || (idx >= 0 ? logs[idx].createdBy : '') || '').trim(),
        updatedAt: now,
        settled: settled == null ? !!prev.settled : !!settled,
        deleted: false
      }
      delete rec.deletedAt
      if (idx >= 0) logs[idx] = rec
      else logs.push(rec)
      // 同日同案場只留這一筆有效；其餘同鍵活筆改 tombstone（不可硬刪，否則雲端合併會救回）
      const next = logs.map((r) => {
        if (String(r?.id || '') === rec.id) return rec
        if (
          !r?.deleted &&
          String(r?.groupId || '') === gid &&
          String(r?.date || '').slice(0, 10) === d &&
          normalizeSite(r?.siteName) === normalizeSite(site)
        ) {
          return { ...r, deleted: true, deletedAt: now, updatedAt: now }
        }
        return r
      })
      next.sort(
        (a, b) => String(b.date).localeCompare(String(a.date)) || String(a.groupId).localeCompare(String(b.groupId))
      )
      try {
        writeJson(logsKey, next)
        return { success: true, record: rec }
      } catch (e) {
        console.error('Error saving spot work log:', e)
        return { success: false, message: '儲存失敗' }
      }
    },
    setLogSettled(id, settled) {
      const tid = String(id || '').trim()
      if (!tid) return { success: false, message: '紀錄無效' }
      const logs = getLogsRaw()
      const idx = logs.findIndex((r) => String(r?.id || '') === tid && !r?.deleted)
      if (idx < 0) return { success: false, message: '找不到這筆紀錄' }
      const next = logs.slice()
      next[idx] = {
        ...logs[idx],
        settled: !!settled,
        updatedAt: new Date().toISOString()
      }
      try {
        writeJson(logsKey, next)
        return { success: true, record: next[idx] }
      } catch (e) {
        console.error('Error saving spot work settle:', e)
        return { success: false, message: '儲存失敗' }
      }
    },
    deleteLog(groupId, dateStr, siteName, id) {
      const tid = String(id || '').trim()
      const gid = String(groupId || '').trim()
      const d = String(dateStr || '').trim().slice(0, 10)
      const site = normalizeSite(siteName)
      const now = new Date().toISOString()
      const markDeleted = (r) => ({ ...r, deleted: true, deletedAt: now, updatedAt: now })
      try {
        const logs = getLogsRaw()
        let next
        if (tid) {
          next = logs.map((r) => (String(r?.id || '') === tid ? markDeleted(r) : r))
        } else {
          if (!gid || !d) return { success: false, message: '參數無效' }
          next = logs.map((r) =>
            String(r?.groupId || '') === gid &&
            String(r?.date || '').slice(0, 10) === d &&
            normalizeSite(r?.siteName) === site
              ? markDeleted(r)
              : r
          )
        }
        writeJson(logsKey, next)
        return { success: true }
      } catch (e) {
        return { success: false, message: '刪除失敗' }
      }
    },
    getMonthStats(groupId, yearMonth) {
      const gid = String(groupId || '').trim()
      const ym = String(yearMonth || '').trim()
      const logs = getLogs().filter(
        (r) => String(r?.groupId || '') === gid && String(r?.date || '').startsWith(ym)
      )
      const byPerson = new Map()
      let unnamedDays = 0
      let overtimeHours = 0
      logs.forEach((r) => {
        const entries = normalizeEntries(r)
        const named = new Set()
        entries.forEach((e) => {
          named.add(e.name)
          const prev = byPerson.get(e.name) || { name: e.name, days: 0, overtimeHours: 0 }
          prev.days += spotWorkDaysForStartTime(e.startTime, e.overtimeHours)
          prev.overtimeHours += roundHours(e.overtimeHours)
          byPerson.set(e.name, prev)
          overtimeHours += roundHours(e.overtimeHours)
        })
        const extra = Math.max(0, (Number(r.count) || 0) - named.size)
        unnamedDays += extra
      })
      const people = [...byPerson.values()]
        .map((p) => ({ ...p, overtimeHours: roundHours(p.overtimeHours) }))
        .sort((a, b) => b.days - a.days || a.name.localeCompare(b.name, 'zh-Hant'))
      const totalWork = people.reduce((s, p) => s + p.days, 0) + unnamedDays
      return {
        yearMonth: ym,
        dayCount: logs.length,
        totalWork,
        overtimeHours: roundHours(overtimeHours),
        unnamedDays,
        people
      }
    },
    getMonthReport(year, month) {
      const y = Number(year)
      const mo = Number(month)
      const empty = {
        year: y,
        month: mo,
        logCount: 0,
        totalWork: 0,
        overtimeHours: 0,
        unnamedDays: 0,
        sites: [],
        groups: []
      }
      if (!Number.isFinite(y) || !Number.isFinite(mo)) return empty
      const prefix = `${y}-${String(mo).padStart(2, '0')}`
      const nameById = new Map(getGroups().map((g) => [g.id, g.name]))
      const logs = getLogs().filter((r) => String(r?.date || '').slice(0, 10).startsWith(prefix))
      if (logs.length === 0) return empty

      const siteMap = new Map()
      const groupMap = new Map()

      const bumpSite = (siteName, { work = 0, ot = 0, unnamed = 0, groupId, groupName, personName, days = 0, personOt = 0 } = {}) => {
        if (!siteMap.has(siteName)) {
          siteMap.set(siteName, { siteName, workDays: 0, overtimeHours: 0, unnamedDays: 0, people: new Map() })
        }
        const s = siteMap.get(siteName)
        s.workDays += work
        s.overtimeHours += ot
        s.unnamedDays += unnamed
        if (personName) {
          const pk = `${groupId || groupName}\0${personName}`
          const prev = s.people.get(pk) || { groupKey: groupId || '', groupName, name: personName, days: 0, overtimeHours: 0 }
          prev.days += days
          prev.overtimeHours += personOt
          s.people.set(pk, prev)
        }
      }

      const bumpGroupPerson = (gid, groupName, personName, siteName, dateStr, days, ot) => {
        if (!groupMap.has(gid)) {
          groupMap.set(gid, {
            groupId: gid,
            groupName,
            workDays: 0,
            overtimeHours: 0,
            unnamedDays: 0,
            people: new Map()
          })
        }
        const g = groupMap.get(gid)
        g.workDays += days
        g.overtimeHours += ot
        if (personName === '未具名') g.unnamedDays += days
        if (!g.people.has(personName)) {
          g.people.set(personName, { name: personName, days: 0, overtimeHours: 0, sites: new Map() })
        }
        const p = g.people.get(personName)
        p.days += days
        p.overtimeHours += ot
        const date = String(dateStr || '').slice(0, 10)
        const rowKey = `${siteName}\0${date}`
        const prevSite = p.sites.get(rowKey) || { siteName, date, days: 0, overtimeHours: 0 }
        prevSite.days += days
        prevSite.overtimeHours += ot
        p.sites.set(rowKey, prevSite)
      }

      logs.forEach((r) => {
        const gid = String(r?.groupId || '').trim() || '_'
        const groupName = nameById.get(gid) || '未分群'
        const site = normalizeSite(r.siteName)
        const dateStr = String(r?.date || '').slice(0, 10)
        const entries = normalizeEntries(r)
        const named = new Set()
        entries.forEach((e) => {
          named.add(e.name)
          const ot = roundHours(e.overtimeHours)
          const days = spotWorkDaysForStartTime(e.startTime, e.overtimeHours)
          bumpSite(site, {
            work: days,
            ot,
            groupId: gid,
            groupName,
            personName: e.name,
            days,
            personOt: ot
          })
          bumpGroupPerson(gid, groupName, e.name, site, dateStr, days, ot)
        })
        const extra = Math.max(0, (Number(r.count) || 0) - named.size)
        if (extra > 0) {
          bumpSite(site, { work: extra, unnamed: extra, groupId: gid, groupName, personName: '未具名', days: extra })
          bumpGroupPerson(gid, groupName, '未具名', site, dateStr, extra, 0)
        }
      })

      const roundObjOt = (o) => ({ ...o, overtimeHours: roundHours(o.overtimeHours) })
      const sites = [...siteMap.values()]
        .map((s) =>
          roundObjOt({
            ...s,
            workDays: s.workDays,
            people: [...s.people.values()]
              .map(roundObjOt)
              .sort(
                (a, b) =>
                  b.days - a.days ||
                  String(a.groupName).localeCompare(String(b.groupName), 'zh-Hant') ||
                  String(a.name).localeCompare(String(b.name), 'zh-Hant')
              )
          })
        )
        .sort((a, b) => b.workDays - a.workDays || a.siteName.localeCompare(b.siteName, 'zh-Hant'))

      const groups = [...groupMap.values()]
        .map((g) =>
          roundObjOt({
            ...g,
            groupKey: g.groupId,
            people: [...g.people.values()]
              .map((p) =>
                roundObjOt({
                  ...p,
                  groupKey: g.groupId,
                  groupName: g.groupName,
                  sites: [...p.sites.values()]
                    .map(roundObjOt)
                    .sort(
                      (a, b) =>
                        String(a.date || '').localeCompare(String(b.date || '')) ||
                        a.siteName.localeCompare(b.siteName, 'zh-Hant')
                    )
                })
              )
              .sort((a, b) => b.days - a.days || a.name.localeCompare(b.name, 'zh-Hant'))
          })
        )
        .sort((a, b) => String(a.groupName).localeCompare(String(b.groupName), 'zh-Hant'))

      return {
        year: y,
        month: mo,
        logCount: logs.length,
        totalWork: sites.reduce((s, x) => s + x.workDays, 0),
        overtimeHours: roundHours(sites.reduce((s, x) => s + x.overtimeHours, 0)),
        unnamedDays: sites.reduce((s, x) => s + x.unnamedDays, 0),
        sites,
        groups
      }
    }
  }
}

/** 窗花連點 6 下：隱藏點工（獨立資料） */
export const hiddenSpotWorkStore = createSpotWorkStore({
  logsKey: SPOT_WORK_STORAGE_KEY,
  groupsKey: SPOT_WORK_GROUPS_KEY,
  peopleLegacyKey: SPOT_WORK_PEOPLE_KEY
})

/** 行事曆「點工登記」：同一套操作，另一份資料 */
export const dianWorkStore = createSpotWorkStore({
  logsKey: DIAN_WORK_STORAGE_KEY,
  groupsKey: DIAN_WORK_GROUPS_KEY
})

export function getSpotWorkGroups() {
  return hiddenSpotWorkStore.getGroups()
}
export function addSpotWorkGroup(name) {
  return hiddenSpotWorkStore.addGroup(name)
}
export function deleteSpotWorkGroup(id) {
  return hiddenSpotWorkStore.deleteGroup(id)
}
export function getSpotWorkPeople(groupId) {
  return hiddenSpotWorkStore.getPeople(groupId)
}
export function addSpotWorkPerson(groupId, name) {
  return hiddenSpotWorkStore.addPerson(groupId, name)
}
export function deleteSpotWorkPerson(groupId, name) {
  return hiddenSpotWorkStore.deletePerson(groupId, name)
}
export function getSpotWorkLogs() {
  return hiddenSpotWorkStore.getLogs()
}
export function getSpotWorkLogByDate(groupId, dateStr, siteName) {
  return hiddenSpotWorkStore.getLogByDate(groupId, dateStr, siteName)
}
export function upsertSpotWorkLog(payload) {
  return hiddenSpotWorkStore.upsertLog(payload)
}
export function deleteSpotWorkLog(groupId, dateStr, siteName) {
  return hiddenSpotWorkStore.deleteLog(groupId, dateStr, siteName)
}
export function getSpotWorkMonthStats(groupId, yearMonth) {
  return hiddenSpotWorkStore.getMonthStats(groupId, yearMonth)
}

export function getDianWorkMonthReport(year, month) {
  return dianWorkStore.getMonthReport(year, month)
}

function settleMonthKey(year, month) {
  return `${Number(year)}-${String(Number(month)).padStart(2, '0')}`
}

export function settleCellKey(groupId, personName, siteName, dateStr = '') {
  const base = `${String(groupId || '').trim()}|${String(personName || '').trim()}|${normalizeSite(siteName)}`
  const d = String(dateStr || '').slice(0, 10)
  return d ? `${base}|${d}` : base
}

export function isSpotWorkCellSettled(map, groupId, personName, siteName, dateStr = '') {
  const src = map && typeof map === 'object' ? map : {}
  const gid = String(groupId || '').trim()
  const name = String(personName || '').trim()
  const site = normalizeSite(siteName)
  const d = String(dateStr || '').slice(0, 10)
  const dated = settleCellKey(gid, name, site, d)
  if (src[dated] === 'settled') return true
  const rawSite = String(siteName || '').trim()
  if (rawSite && rawSite !== site && src[`${gid}|${name}|${rawSite}|${d}`] === 'settled') return true
  if (d) {
    const prefix = `${gid}|${name}|`
    const suffix = `|${d}`
    for (const k of Object.keys(src)) {
      if (src[k] === 'settled' && k.startsWith(prefix) && k.endsWith(suffix)) return true
    }
  }
  return false
}

export function getSpotWorkSettleMap(year, month, settleKey = DIAN_WORK_SETTLE_KEY) {
  const all = readJson(settleKey, {})
  const data = all && typeof all === 'object' ? all[settleMonthKey(year, month)] : null
  return data && typeof data === 'object' ? { ...data } : {}
}

export function getDianWorkSettleMap(year, month) {
  return getSpotWorkSettleMap(year, month, DIAN_WORK_SETTLE_KEY)
}

export function isDianWorkSiteSettled(year, month, groupId, personName, siteName, dateStr = '') {
  const map = getDianWorkSettleMap(year, month)
  return isSpotWorkCellSettled(map, groupId, personName, siteName, dateStr)
}

export function setSpotWorkSiteSettled(
  year,
  month,
  groupId,
  personName,
  siteName,
  settled,
  settleKey = DIAN_WORK_SETTLE_KEY,
  dateStr = ''
) {
  const allRaw = readJson(settleKey, {})
  const all = allRaw && typeof allRaw === 'object' && !Array.isArray(allRaw) ? allRaw : {}
  const mk = settleMonthKey(year, month)
  if (!all[mk] || typeof all[mk] !== 'object') all[mk] = {}
  const gid = String(groupId || '').trim()
  const name = String(personName || '').trim()
  const d = String(dateStr || '').slice(0, 10)
  const ck = settleCellKey(groupId, personName, siteName, dateStr)
  const undated = settleCellKey(groupId, personName, siteName, '')
  const rawSite = String(siteName || '').trim()
  const rawDated = rawSite ? `${gid}|${name}|${rawSite}|${d}` : ''
  if (settled) all[mk][ck] = 'settled'
  else {
    const prefix = `${gid}|${name}|`
    Object.keys(all[mk]).forEach((k) => {
      if (k === ck || k === undated || (rawDated && k === rawDated)) {
        delete all[mk][k]
        return
      }
      if (d && k.startsWith(prefix) && k.endsWith(`|${d}`)) delete all[mk][k]
    })
  }
  if (Object.keys(all[mk]).length === 0) delete all[mk]
  try {
    writeJson(settleKey, all)
    return { success: true }
  } catch (e) {
    console.error('Error saving spot work settle status:', e)
    return { success: false, message: '儲存失敗' }
  }
}

export function setDianWorkSiteSettled(year, month, groupId, personName, siteName, settled, dateStr = '') {
  return setSpotWorkSiteSettled(year, month, groupId, personName, siteName, settled, DIAN_WORK_SETTLE_KEY, dateStr)
}

function normalizeYm(ym) {
  const s = String(ym || '').trim().slice(0, 7)
  return /^\d{4}-\d{2}$/.test(s) ? s : ''
}

/** 唯讀連結已關閉的月份集合 */
export function getSpotWorkReadonlyClosedMonths() {
  const all = readJson(SPOT_WORK_READONLY_CLOSED_MONTHS_KEY, {})
  const out = new Set()
  if (!all || typeof all !== 'object' || Array.isArray(all)) return out
  Object.keys(all).forEach((ym) => {
    const key = normalizeYm(ym)
    if (!key) return
    if (all[ym]?.closed === true) out.add(key)
  })
  return out
}

export function isSpotWorkReadonlyMonthClosed(ym) {
  return getSpotWorkReadonlyClosedMonths().has(normalizeYm(ym))
}

/** 系統端關閉／恢復：關閉後唯讀網址不再顯示該月 */
export function setSpotWorkReadonlyMonthClosed(ym, closed) {
  const key = normalizeYm(ym)
  if (!key) return { success: false, message: '月份無效' }
  const allRaw = readJson(SPOT_WORK_READONLY_CLOSED_MONTHS_KEY, {})
  const all = allRaw && typeof allRaw === 'object' && !Array.isArray(allRaw) ? { ...allRaw } : {}
  const now = new Date().toISOString()
  all[key] = { closed: !!closed, updatedAt: now }
  try {
    writeJson(SPOT_WORK_READONLY_CLOSED_MONTHS_KEY, all)
    return { success: true }
  } catch (e) {
    console.error('Error saving readonly closed months:', e)
    return { success: false, message: '儲存失敗' }
  }
}

function emptyRates() {
  return { defaultDayCost: 0, defaultOtHour: 0, people: {}, groups: {}, sites: {}, extras: {}, groupDeducts: {} }
}

function extrasMonthKey(yearMonth) {
  const s = String(yearMonth || '').slice(0, 7)
  return /^\d{4}-\d{2}$/.test(s) ? s : ''
}

function normalizeExtrasList(list) {
  return (Array.isArray(list) ? list : [])
    .map((row) => ({
      id: String(row?.id || '').trim(),
      type: row?.type === 'income' ? 'income' : 'expense',
      note: String(row?.note || '').trim(),
      amount: moneyNum(row?.amount)
    }))
    .filter((row) => row.id)
}

function moneyNum(n) {
  const x = Number(n)
  if (!Number.isFinite(x) || x < 0) return 0
  return Math.round(x * 100) / 100
}

export function getSpotWorkRates(ratesKey = DIAN_WORK_RATES_KEY) {
  const raw = readJson(ratesKey, null)
  const base = emptyRates()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base
  const people = raw.people && typeof raw.people === 'object' && !Array.isArray(raw.people) ? raw.people : {}
  const groups = raw.groups && typeof raw.groups === 'object' && !Array.isArray(raw.groups) ? raw.groups : {}
  const sites = raw.sites && typeof raw.sites === 'object' && !Array.isArray(raw.sites) ? raw.sites : {}
  const extras = raw.extras && typeof raw.extras === 'object' && !Array.isArray(raw.extras) ? raw.extras : {}
  const extrasNorm = {}
  Object.keys(extras).forEach((ym) => {
    extrasNorm[ym] = normalizeExtrasList(extras[ym])
  })
  const groupDeductsRaw = raw.groupDeducts && typeof raw.groupDeducts === 'object' && !Array.isArray(raw.groupDeducts) ? raw.groupDeducts : {}
  const groupDeducts = {}
  Object.keys(groupDeductsRaw).forEach((ym) => {
    const month = groupDeductsRaw[ym]
    if (!month || typeof month !== 'object' || Array.isArray(month)) return
    const byGroup = {}
    Object.keys(month).forEach((gk) => {
      byGroup[gk] = normalizeExtrasList(month[gk]).map((row) => ({
        id: row.id,
        note: row.note,
        amount: row.amount
      }))
    })
    groupDeducts[ym] = byGroup
  })
  return {
    defaultDayCost: moneyNum(raw.defaultDayCost),
    defaultOtHour: moneyNum(raw.defaultOtHour),
    people: { ...people },
    groups: { ...groups },
    sites: { ...sites },
    extras: extrasNorm,
    groupDeducts
  }
}

export function saveSpotWorkRates(next, ratesKey = DIAN_WORK_RATES_KEY) {
  try {
    writeJson(ratesKey, next && typeof next === 'object' ? next : emptyRates())
    return { success: true }
  } catch (e) {
    console.error('Error saving spot work rates:', e)
    return { success: false, message: '儲存失敗' }
  }
}

export function patchSpotWorkRates(patch, ratesKey = DIAN_WORK_RATES_KEY) {
  const cur = getSpotWorkRates(ratesKey)
  const next = {
    ...cur,
    ...(patch || {}),
    people: { ...cur.people, ...((patch && patch.people) || {}) },
    groups: { ...cur.groups, ...((patch && patch.groups) || {}) },
    sites: { ...cur.sites, ...((patch && patch.sites) || {}) }
  }
  if (patch && patch.people) next.people = { ...cur.people, ...patch.people }
  if (patch && patch.groups) next.groups = { ...cur.groups, ...patch.groups }
  if (patch && patch.sites) next.sites = { ...cur.sites, ...patch.sites }
  if (patch && patch.extras) next.extras = { ...cur.extras, ...patch.extras }
  if (patch && patch.groupDeducts) next.groupDeducts = { ...cur.groupDeducts, ...patch.groupDeducts }
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'defaultDayCost')) {
    next.defaultDayCost = moneyNum(patch.defaultDayCost)
  }
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'defaultOtHour')) {
    next.defaultOtHour = moneyNum(patch.defaultOtHour)
  }
  return saveSpotWorkRates(next, ratesKey)
}

export function setSpotWorkPersonRate(name, { dayCost, otHour }, ratesKey = DIAN_WORK_RATES_KEY) {
  const t = String(name || '').trim()
  if (!t) return { success: false, message: '姓名無效' }
  const cur = getSpotWorkRates(ratesKey)
  const prev = cur.people[t] && typeof cur.people[t] === 'object' ? cur.people[t] : {}
  const row = { ...prev }
  if (dayCost !== undefined) row.dayCost = dayCost === '' || dayCost == null ? '' : moneyNum(dayCost)
  if (otHour !== undefined) row.otHour = otHour === '' || otHour == null ? '' : moneyNum(otHour)
  cur.people[t] = row
  return saveSpotWorkRates(cur, ratesKey)
}

export function setSpotWorkGroupRate(groupKey, { dayCost, otHour }, ratesKey = DIAN_WORK_RATES_KEY) {
  const t = String(groupKey || '').trim()
  if (!t) return { success: false, message: '群組無效' }
  const cur = getSpotWorkRates(ratesKey)
  const prev = cur.groups[t] && typeof cur.groups[t] === 'object' ? cur.groups[t] : {}
  const row = { ...prev }
  if (dayCost !== undefined) row.dayCost = dayCost === '' || dayCost == null ? '' : moneyNum(dayCost)
  if (otHour !== undefined) row.otHour = otHour === '' || otHour == null ? '' : moneyNum(otHour)
  cur.groups[t] = row
  return saveSpotWorkRates(cur, ratesKey)
}

export function setSpotWorkGroupSiteRate(groupKey, siteName, { dayCost, otHour }, ratesKey = DIAN_WORK_RATES_KEY) {
  const t = String(groupKey || '').trim()
  const site = normalizeSite(siteName)
  if (!t) return { success: false, message: '群組無效' }
  if (!site) return { success: false, message: '案場無效' }
  const cur = getSpotWorkRates(ratesKey)
  const prev = cur.groups[t] && typeof cur.groups[t] === 'object' ? cur.groups[t] : {}
  const sites = prev.sites && typeof prev.sites === 'object' && !Array.isArray(prev.sites) ? { ...prev.sites } : {}
  const srow = sites[site] && typeof sites[site] === 'object' ? { ...sites[site] } : {}
  if (dayCost !== undefined) srow.dayCost = dayCost === '' || dayCost == null ? '' : moneyNum(dayCost)
  if (otHour !== undefined) srow.otHour = otHour === '' || otHour == null ? '' : moneyNum(otHour)
  sites[site] = srow
  cur.groups[t] = { ...prev, sites }
  return saveSpotWorkRates(cur, ratesKey)
}

export function setSpotWorkSiteIncome(siteName, workIncome, ratesKey = DIAN_WORK_RATES_KEY) {
  const t = normalizeSite(siteName)
  const cur = getSpotWorkRates(ratesKey)
  const prev = cur.sites[t] && typeof cur.sites[t] === 'object' ? cur.sites[t] : {}
  cur.sites[t] = {
    ...prev,
    workIncome: workIncome === '' || workIncome == null ? '' : moneyNum(workIncome)
  }
  return saveSpotWorkRates(cur, ratesKey)
}

function rateField(row, field) {
  if (row && row[field] !== '' && row[field] != null && Number.isFinite(Number(row[field]))) {
    return moneyNum(row[field])
  }
  return null
}

function personDayCost(rates, name, groupKey = '', siteName = '') {
  const person = rateField(rates?.people?.[String(name || '').trim()], 'dayCost')
  if (person != null) return person
  const g = rates?.groups?.[String(groupKey || '').trim()]
  const site = rateField(g?.sites?.[normalizeSite(siteName)], 'dayCost')
  if (site != null) return site
  const group = rateField(g, 'dayCost')
  if (group != null) return group
  return 0
}

function personOtHour(rates, name, groupKey = '', siteName = '') {
  const person = rateField(rates?.people?.[String(name || '').trim()], 'otHour')
  if (person != null) return person
  const g = rates?.groups?.[String(groupKey || '').trim()]
  const site = rateField(g?.sites?.[normalizeSite(siteName)], 'otHour')
  if (site != null) return site
  const group = rateField(g, 'otHour')
  if (group != null) return group
  return 0
}

function siteWorkIncome(rates, siteName) {
  const row = rates?.sites?.[normalizeSite(siteName)]
  if (row && row.workIncome !== '' && row.workIncome != null && Number.isFinite(Number(row.workIncome))) {
    return moneyNum(row.workIncome)
  }
  return 0
}

export function getFinanceDayCost(rates, name, groupKey, siteName) {
  return personDayCost(rates, name, groupKey, siteName)
}

export function getFinanceOtHour(rates, name, groupKey, siteName) {
  return personOtHour(rates, name, groupKey, siteName)
}

export function getFinanceSiteIncome(rates, siteName) {
  return siteWorkIncome(rates, siteName)
}

export function siteOtIncomeRate(workIncome) {
  const day = moneyNum(workIncome)
  if (day <= 0) return 0
  return Math.ceil((day / 8) * 1.33)
}

/** 未滿工時數：一工 ÷ 8（不加成） */
export function siteHourIncomeRate(workIncome) {
  const day = moneyNum(workIncome)
  if (day <= 0) return 0
  return day / 8
}

export function listSpotWorkGroupDeducts(rates, yearMonth, groupKey) {
  const ym = extrasMonthKey(yearMonth)
  const gk = String(groupKey || '').trim()
  if (!ym || !gk) return []
  return normalizeExtrasList(rates?.groupDeducts?.[ym]?.[gk]).map((row) => ({
    id: row.id,
    note: row.note,
    amount: row.amount
  }))
}

export function addSpotWorkGroupDeduct(yearMonth, groupKey, { note, amount }, ratesKey = DIAN_WORK_RATES_KEY) {
  const ym = extrasMonthKey(yearMonth)
  const gk = String(groupKey || '').trim()
  if (!ym) return { success: false, message: '月份無效' }
  if (!gk) return { success: false, message: '群組無效' }
  const n = moneyNum(amount)
  if (n <= 0) return { success: false, message: '請填金額' }
  const cur = getSpotWorkRates(ratesKey)
  const month = cur.groupDeducts[ym] && typeof cur.groupDeducts[ym] === 'object' ? { ...cur.groupDeducts[ym] } : {}
  const list = normalizeExtrasList(month[gk])
  list.push({
    id: `gd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type: 'expense',
    note: String(note || '').trim() || '扣支',
    amount: n
  })
  month[gk] = list
  cur.groupDeducts[ym] = month
  return saveSpotWorkRates(cur, ratesKey)
}

export function removeSpotWorkGroupDeduct(yearMonth, groupKey, id, ratesKey = DIAN_WORK_RATES_KEY) {
  const ym = extrasMonthKey(yearMonth)
  const gk = String(groupKey || '').trim()
  const tid = String(id || '').trim()
  if (!ym || !gk || !tid) return { success: false, message: '參數無效' }
  const cur = getSpotWorkRates(ratesKey)
  const month = cur.groupDeducts[ym] && typeof cur.groupDeducts[ym] === 'object' ? { ...cur.groupDeducts[ym] } : {}
  month[gk] = normalizeExtrasList(month[gk]).filter((row) => row.id !== tid)
  if (month[gk].length === 0) delete month[gk]
  cur.groupDeducts[ym] = month
  if (Object.keys(month).length === 0) delete cur.groupDeducts[ym]
  return saveSpotWorkRates(cur, ratesKey)
}

export function addSpotWorkExtra(yearMonth, { type, note, amount }, ratesKey = DIAN_WORK_RATES_KEY) {
  const ym = extrasMonthKey(yearMonth)
  if (!ym) return { success: false, message: '月份無效' }
  const n = moneyNum(amount)
  if (n <= 0) return { success: false, message: '請填金額' }
  const cur = getSpotWorkRates(ratesKey)
  const list = normalizeExtrasList(cur.extras[ym])
  list.push({
    id: `ex-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type: type === 'income' ? 'income' : 'expense',
    note: String(note || '').trim(),
    amount: n
  })
  cur.extras[ym] = list
  return saveSpotWorkRates(cur, ratesKey)
}

export function removeSpotWorkExtra(yearMonth, id, ratesKey = DIAN_WORK_RATES_KEY) {
  const ym = extrasMonthKey(yearMonth)
  const tid = String(id || '').trim()
  if (!ym || !tid) return { success: false, message: '參數無效' }
  const cur = getSpotWorkRates(ratesKey)
  cur.extras[ym] = normalizeExtrasList(cur.extras[ym]).filter((row) => row.id !== tid)
  if (cur.extras[ym].length === 0) delete cur.extras[ym]
  return saveSpotWorkRates(cur, ratesKey)
}

export function computeSpotWorkFinance(report, rates, yearMonth = '') {
  const r = rates || emptyRates()
  const sites = []
  let totalIncome = 0
  let totalExpense = 0
  let totalWork = 0
  let totalOt = 0
  ;(Array.isArray(report?.sites) ? report.sites : []).forEach((s) => {
    const siteName = normalizeSite(s?.siteName)
    const workDays = Number(s?.workDays) || 0
    const underHours = Number(s?.underHours) || 0
    const overtimeHours = Number(s?.overtimeHours) || 0
    const incomeRate = siteWorkIncome(r, siteName)
    const otIncomeRate = siteOtIncomeRate(incomeRate)
    const hourIncomeRate = siteHourIncomeRate(incomeRate)
    const income = workDays * incomeRate + underHours * hourIncomeRate + overtimeHours * otIncomeRate
    let expense = 0
    ;(Array.isArray(s?.people) ? s.people : []).forEach((p) => {
      const days = Number(p?.days) || 0
      const uh = Number(p?.underHours) || 0
      const ot = Number(p?.overtimeHours) || 0
      const gKey = p.groupKey || p.groupName
      const dayCost = personDayCost(r, p.name, gKey, siteName)
      expense += days * dayCost + uh * (dayCost / 8) + ot * personOtHour(r, p.name, gKey, siteName)
    })
    totalIncome += income
    totalExpense += expense
    totalWork += workDays
    totalOt += overtimeHours
    sites.push({
      siteName,
      workDays,
      underHours,
      overtimeHours,
      incomeRate,
      otIncomeRate,
      hourIncomeRate,
      income,
      expense,
      profit: income - expense
    })
  })
  const people = []
  ;(Array.isArray(report?.groups) ? report.groups : []).forEach((g) => {
    ;(Array.isArray(g?.people) ? g.people : []).forEach((p) => {
      const days = Number(p?.days) || 0
      const uh = Number(p?.underHours) || 0
      const ot = Number(p?.overtimeHours) || 0
      const gKey = p.groupKey || g.groupKey || p.groupName || g.groupName
      const siteRows = Array.isArray(p?.sites) && p.sites.length
        ? p.sites
        : [{ siteName: '', days, underHours: uh, overtimeHours: ot }]
      let expense = 0
      siteRows.forEach((sr) => {
        const d = Number(sr?.days) || 0
        const u = Number(sr?.underHours) || 0
        const o = Number(sr?.overtimeHours) || 0
        const dayCost = personDayCost(r, p.name, gKey, sr.siteName)
        expense += d * dayCost + u * (dayCost / 8) + o * personOtHour(r, p.name, gKey, sr.siteName)
      })
      const dayRate = personDayCost(r, p.name, gKey, siteRows[0]?.siteName)
      const otRate = personOtHour(r, p.name, gKey, siteRows[0]?.siteName)
      people.push({
        groupName: g.groupName,
        groupKey: gKey,
        name: p.name,
        days,
        underHours: uh,
        overtimeHours: ot,
        dayRate,
        otRate,
        expense
      })
    })
  })
  people.sort((a, b) => b.expense - a.expense || String(a.name).localeCompare(String(b.name), 'zh-Hant'))
  sites.sort((a, b) => b.income - a.income || String(a.siteName).localeCompare(String(b.siteName), 'zh-Hant'))
  const ym = extrasMonthKey(yearMonth) || extrasMonthKey(`${report?.year}-${String(report?.month || '').padStart(2, '0')}`)
  const extras = ym ? normalizeExtrasList(r.extras?.[ym]) : []
  const extraIncome = extras.filter((row) => row.type === 'income').reduce((s, row) => s + row.amount, 0)
  const extraExpense = extras.filter((row) => row.type === 'expense').reduce((s, row) => s + row.amount, 0)
  totalIncome += extraIncome
  totalExpense += extraExpense
  return {
    totalIncome,
    totalExpense,
    extraIncome,
    extraExpense,
    extras,
    profit: totalIncome - totalExpense,
    totalWork,
    totalOt,
    sites,
    people
  }
}
