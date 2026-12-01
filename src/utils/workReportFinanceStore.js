import { getWorkReportsForMonth, getWorkReportRowShiftSummary, getWorkReportStatsPersonKey } from './workReportStorage'
import { buildApprovedWorkReportOvertimeMap } from './workReportStats'
import { dianWorkStore, normalizeSite, DIAN_WORK_GROUPS_KEY } from './spotWorkStorage'

export const UNGROUPED_KEY = '__ungrouped__'
export const UNGROUPED_NAME = '未分群'

function roundQty(n) {
  return Math.round((Number(n) || 0) * 1000) / 1000
}

function roundHours(n) {
  return Math.round((Number(n) || 0) * 10) / 10
}

function rosterGroups() {
  return (dianWorkStore.getGroups() || []).map((g) => ({
    id: String(g?.id || '').trim(),
    name: String(g?.name || '').trim() || '群組',
    people: (Array.isArray(g?.people) ? g.people : []).map((n) => String(n || '').trim()).filter(Boolean)
  })).filter((g) => g.id)
}

function findGroupForPerson(name) {
  const t = String(name || '').trim()
  if (!t) return { id: UNGROUPED_KEY, name: UNGROUPED_NAME }
  const hit = rosterGroups().find((g) => g.people.includes(t))
  return hit || { id: UNGROUPED_KEY, name: UNGROUPED_NAME }
}

/** 入廠／出工月報 → 與點工收支同一套 compute 結構（工＝滿 8 小時 1 工，未滿另計時數、一工÷8 計價） */
export function getWorkReportFinanceMonthReport(year, month) {
  const y = Number(year)
  const mo = Number(month)
  const rows = getWorkReportsForMonth(y, mo)
  const otMap = buildApprovedWorkReportOvertimeMap()
  const siteMap = new Map()
  const groupMap = new Map()

  const bump = (map, key, extra) => {
    const prev = map.get(key) || {
      days: 0,
      underHours: 0,
      overtimeHours: 0,
      name: extra.name,
      groupKey: extra.groupKey,
      groupName: extra.groupName,
      sites: new Map()
    }
    prev.days += extra.days || 0
    prev.underHours += extra.underHours || 0
    prev.overtimeHours += extra.overtimeHours || 0
    if (extra.siteName) {
      if (!prev.sites) prev.sites = new Map()
      const date = String(extra.date || '').slice(0, 10)
      const sk = `${extra.siteName}\0${date}`
      const sp = prev.sites.get(sk) || { siteName: extra.siteName, date, days: 0, underHours: 0, overtimeHours: 0 }
      sp.days += extra.days || 0
      sp.underHours += extra.underHours || 0
      sp.overtimeHours += extra.overtimeHours || 0
      prev.sites.set(sk, sp)
    }
    map.set(key, prev)
  }

  rows.forEach((row) => {
    const siteName = normalizeSite(row?.siteName)
    const name = getWorkReportStatsPersonKey(row?.personName)
    const shift = getWorkReportRowShiftSummary(row)
    if (!siteName || !name || !shift) return
    const days = Number(shift.fullDayHeadcount) || 0
    const underHours = Number(shift.underActualHours) || 0
    const storedOt = Number(otMap.get(String(row?.id || '').trim()) || 0)
    const actualOt = Number(shift.totalOvertimeHours) || 0
    const overtimeHours = Math.min(storedOt, actualOt)
    if (days <= 0 && underHours <= 0 && overtimeHours <= 0) return
    const grp = findGroupForPerson(name)
    const extra = {
      name,
      days,
      underHours,
      overtimeHours,
      groupKey: grp.id,
      groupName: grp.name,
      siteName,
      date: String(row?.date || '').slice(0, 10)
    }

    if (!siteMap.has(siteName)) {
      siteMap.set(siteName, { siteName, workDays: 0, underHours: 0, overtimeHours: 0, people: new Map() })
    }
    const site = siteMap.get(siteName)
    site.workDays += days
    site.underHours += underHours
    site.overtimeHours += overtimeHours
    bump(site.people, `${grp.id}\0${name}`, extra)

    if (!groupMap.has(grp.id)) {
      groupMap.set(grp.id, { groupKey: grp.id, groupName: grp.name, people: new Map() })
    }
    bump(groupMap.get(grp.id).people, name, extra)
  })

  const sites = [...siteMap.values()]
    .map((s) => ({
      siteName: s.siteName,
      workDays: roundQty(s.workDays),
      underHours: roundHours(s.underHours),
      overtimeHours: roundHours(s.overtimeHours),
      people: [...s.people.values()].map((p) => ({
        name: p.name,
        groupKey: p.groupKey,
        groupName: p.groupName,
        days: roundQty(p.days),
        underHours: roundHours(p.underHours),
        overtimeHours: roundHours(p.overtimeHours)
      }))
    }))
    .filter((s) => s.workDays > 0 || s.underHours > 0 || s.overtimeHours > 0)

  const groups = [...groupMap.values()]
    .map((g) => ({
      groupKey: g.groupKey,
      groupName: g.groupName,
      people: [...g.people.values()].map((p) => ({
        name: p.name,
        groupKey: p.groupKey,
        groupName: p.groupName,
        days: roundQty(p.days),
        underHours: roundHours(p.underHours),
        overtimeHours: roundHours(p.overtimeHours),
        sites: [...(p.sites || new Map()).values()].map((sr) => ({
          siteName: sr.siteName,
          date: sr.date || '',
          days: roundQty(sr.days),
          underHours: roundHours(sr.underHours),
          overtimeHours: roundHours(sr.overtimeHours)
        }))
      }))
    }))
    .sort((a, b) => String(a.groupName).localeCompare(String(b.groupName), 'zh-Hant'))

  return {
    year: y,
    month: mo,
    sites,
    groups
  }
}

export const workReportFinanceStore = {
  syncKeys: ['jiameng_work_reports', 'jiameng_overtime_applications', DIAN_WORK_GROUPS_KEY],
  getGroups() {
    const list = rosterGroups().map((g) => ({
      id: g.id,
      name: g.name,
      people: g.people
    }))
    return list.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'))
  },
  getMonthReport(year, month) {
    return getWorkReportFinanceMonthReport(year, month)
  }
}
