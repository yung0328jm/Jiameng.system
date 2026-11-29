import { getWorkReportsForMonth, getWorkReportRowShiftSummary, getWorkReportStatsPersonKey } from './workReportStorage'
import { buildApprovedWorkReportOvertimeMap } from './workReportStats'
import { normalizeSite } from './spotWorkStorage'

function roundQty(n) {
  return Math.round((Number(n) || 0) * 1000) / 1000
}

function roundHours(n) {
  return Math.round((Number(n) || 0) * 10) / 10
}

/** 入廠／出工月報 → 與點工收支同一套 compute 結構（工＝滿 8 小時 1 工，未滿時數÷8） */
export function getWorkReportFinanceMonthReport(year, month) {
  const y = Number(year)
  const mo = Number(month)
  const rows = getWorkReportsForMonth(y, mo)
  const otMap = buildApprovedWorkReportOvertimeMap()
  const siteMap = new Map()
  const personMap = new Map()

  const bump = (map, key, extra) => {
    const prev = map.get(key) || { days: 0, overtimeHours: 0, name: extra.name, siteName: extra.siteName }
    prev.days += extra.days || 0
    prev.overtimeHours += extra.overtimeHours || 0
    map.set(key, prev)
  }

  rows.forEach((row) => {
    const siteName = normalizeSite(row?.siteName)
    const name = getWorkReportStatsPersonKey(row?.personName)
    const shift = getWorkReportRowShiftSummary(row)
    if (!siteName || !name || !shift) return
    const days = (Number(shift.fullDayHeadcount) || 0) + (Number(shift.underActualHours) || 0) / 8
    const storedOt = Number(otMap.get(String(row?.id || '').trim()) || 0)
    const actualOt = Number(shift.totalOvertimeHours) || 0
    const overtimeHours = Math.min(storedOt, actualOt)
    if (days <= 0 && overtimeHours <= 0) return

    if (!siteMap.has(siteName)) {
      siteMap.set(siteName, { siteName, workDays: 0, overtimeHours: 0, people: new Map() })
    }
    const site = siteMap.get(siteName)
    site.workDays += days
    site.overtimeHours += overtimeHours
    bump(site.people, name, { name, days, overtimeHours })
    bump(personMap, name, { name, days, overtimeHours })
  })

  const sites = [...siteMap.values()]
    .map((s) => ({
      siteName: s.siteName,
      workDays: roundQty(s.workDays),
      overtimeHours: roundHours(s.overtimeHours),
      people: [...s.people.values()].map((p) => ({
        name: p.name,
        days: roundQty(p.days),
        overtimeHours: roundHours(p.overtimeHours)
      }))
    }))
    .filter((s) => s.workDays > 0 || s.overtimeHours > 0)

  const people = [...personMap.values()].map((p) => ({
    name: p.name,
    days: roundQty(p.days),
    overtimeHours: roundHours(p.overtimeHours)
  }))

  return {
    year: y,
    month: mo,
    sites,
    groups: [{ groupName: '出工', people }]
  }
}

export const workReportFinanceStore = {
  syncKeys: ['jiameng_work_reports', 'jiameng_overtime_applications'],
  getGroups() {
    return []
  },
  getMonthReport(year, month) {
    return getWorkReportFinanceMonthReport(year, month)
  }
}
