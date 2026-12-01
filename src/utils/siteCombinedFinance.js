import { getWorkReportsForMonth } from './workReportStorage'
import { buildPersonStatsMap } from './workReportStats'
import { getPayRate, getBonus, calcPayAmount, calcTotalPayBonus } from './paySlipStorage'
import { calcPersonTotalBonus, getWorkBonusRules } from './workBonusStorage'
import {
  computeSpotWorkFinance,
  dianWorkStore,
  getSpotWorkRates,
  hiddenSpotWorkStore,
  normalizeSite,
  DIAN_WORK_RATES_KEY,
  SPOT_WORK_RATES_KEY
} from './spotWorkStorage'
import { getSiteBillingMap } from './siteBillingStorage'

function emptyChannel() {
  return { workDays: 0, underHours: 0, overtimeHours: 0, income: 0, expense: 0 }
}

function roundQty(n) {
  return Math.round((Number(n) || 0) * 1000) / 1000
}

function roundHours(n) {
  return Math.round((Number(n) || 0) * 10) / 10
}

function roundMoney(n) {
  return Math.round(Number(n) || 0)
}

function addChannel(a, b) {
  return {
    workDays: roundQty((a.workDays || 0) + (b.workDays || 0)),
    underHours: roundHours((a.underHours || 0) + (b.underHours || 0)),
    overtimeHours: roundHours((a.overtimeHours || 0) + (b.overtimeHours || 0)),
    income: roundMoney((a.income || 0) + (b.income || 0)),
    expense: roundMoney((a.expense || 0) + (b.expense || 0))
  }
}

function fromFinanceSites(sites) {
  const m = new Map()
  ;(Array.isArray(sites) ? sites : []).forEach((s) => {
    const siteName = normalizeSite(s?.siteName)
    if (!siteName) return
    m.set(siteName, {
      workDays: roundQty(s.workDays),
      underHours: 0,
      overtimeHours: roundHours(s.overtimeHours),
      income: roundMoney(s.income),
      expense: roundMoney(s.expense)
    })
  })
  return m
}

/** 勞務報酬單合計依出工列案場權重分攤（不改勞務單本身） */
export function allocatePaySlipExpenseBySite(year, month) {
  const y = Number(year)
  const mo = Number(month)
  const ym = `${y}-${String(mo).padStart(2, '0')}`
  const rows = getWorkReportsForMonth(y, mo)
  const statsMap = buildPersonStatsMap(rows)
  const workBonusRules = getWorkBonusRules()
  const siteExp = new Map()
  statsMap.forEach((stats, name) => {
    const rate = getPayRate(name, ym)
    const autoBonus = calcPersonTotalBonus(stats, workBonusRules)
    const totalBonus = calcTotalPayBonus(autoBonus, getBonus(name, ym))
    const total = Number(calcPayAmount(stats, rate, totalBonus).total) || 0
    if (total <= 0) return
    const weights = new Map()
    ;(Array.isArray(stats.rows) ? stats.rows : []).forEach((item) => {
      const site = normalizeSite(item?.row?.siteName)
      if (!site) return
      const shift = item.shift || {}
      const w =
        (Number(shift.fullDayHeadcount) || 0) +
        (Number(shift.underActualHours) || 0) / 8 +
        (Number(item.approvedOvertimeHours) || 0) / 8
      if (w <= 0) return
      weights.set(site, (weights.get(site) || 0) + w)
    })
    const sumW = [...weights.values()].reduce((s, x) => s + x, 0)
    if (sumW <= 0) return
    weights.forEach((w, site) => {
      siteExp.set(site, (siteExp.get(site) || 0) + total * (w / sumW))
    })
  })
  siteExp.forEach((v, k) => siteExp.set(k, roundMoney(v)))
  return siteExp
}

function channelFromSystemRow(row, expense) {
  return {
    workDays: roundQty(row?.workDays),
    underHours: roundHours(row?.underHours),
    overtimeHours: roundHours(row?.overtimeHours),
    income: roundMoney(row?.income),
    expense: roundMoney(expense)
  }
}

/**
 * @param {{ siteName: string, workDays: number, underHours: number, overtimeHours: number, income: number }[]} systemSiteRows
 */
export function buildSiteCombinedFinance(year, month, systemSiteRows = []) {
  const y = Number(year)
  const mo = Number(month)
  const ym = `${y}-${String(mo).padStart(2, '0')}`
  const billing = getSiteBillingMap()
  const payExp = allocatePaySlipExpenseBySite(y, mo)

  const systemBySite = new Map()
  ;(Array.isArray(systemSiteRows) ? systemSiteRows : []).forEach((row) => {
    const siteName = normalizeSite(row?.siteName)
    if (!siteName) return
    const prev = systemBySite.get(siteName) || emptyChannel()
    systemBySite.set(siteName, addChannel(prev, channelFromSystemRow(row, 0)))
  })
  payExp.forEach((exp, site) => {
    const prev = systemBySite.get(site) || emptyChannel()
    systemBySite.set(site, { ...prev, expense: roundMoney((prev.expense || 0) + exp) })
  })

  const dianFin = computeSpotWorkFinance(dianWorkStore.getMonthReport(y, mo), getSpotWorkRates(DIAN_WORK_RATES_KEY), ym)
  const hiddenFin = computeSpotWorkFinance(
    hiddenSpotWorkStore.getMonthReport(y, mo),
    getSpotWorkRates(SPOT_WORK_RATES_KEY),
    ym
  )
  const dianBySite = fromFinanceSites(dianFin.sites)
  const hiddenBySite = fromFinanceSites(hiddenFin.sites)

  const names = new Set([...systemBySite.keys(), ...dianBySite.keys(), ...hiddenBySite.keys()])
  const sites = [...names]
    .map((siteName) => {
      const system = systemBySite.get(siteName) || emptyChannel()
      const dian = dianBySite.get(siteName) || emptyChannel()
      const hidden = hiddenBySite.get(siteName) || emptyChannel()
      const total = addChannel(addChannel(system, dian), hidden)
      const hours = roundHours((total.underHours || 0) + (total.overtimeHours || 0))
      return {
        siteName,
        party: String(billing[siteName] || '').trim(),
        system,
        dian,
        hidden,
        total,
        hours,
        profit: roundMoney((total.income || 0) - (total.expense || 0))
      }
    })
    .filter(
      (row) =>
        row.total.workDays > 0 ||
        row.total.underHours > 0 ||
        row.total.overtimeHours > 0 ||
        row.total.income > 0 ||
        row.total.expense > 0
    )
    .sort((a, b) => {
      const pa = a.party || '＿未設定'
      const pb = b.party || '＿未設定'
      const pc = pa.localeCompare(pb, 'zh-Hant')
      if (pc !== 0) return pc
      return String(a.siteName).localeCompare(String(b.siteName), 'zh-Hant')
    })

  const partyMap = new Map()
  sites.forEach((row) => {
    const key = row.party || '未設定'
    const prev = partyMap.get(key) || { party: key, ...emptyChannel(), hours: 0, profit: 0, sites: 0 }
    const next = addChannel(prev, row.total)
    partyMap.set(key, {
      party: key,
      ...next,
      hours: roundHours((next.underHours || 0) + (next.overtimeHours || 0)),
      profit: roundMoney((next.income || 0) - (next.expense || 0)),
      sites: (prev.sites || 0) + 1
    })
  })
  const parties = [...partyMap.values()].sort((a, b) => {
    if (a.party === '未設定') return 1
    if (b.party === '未設定') return -1
    return a.party.localeCompare(b.party, 'zh-Hant')
  })

  return { sites, parties }
}
