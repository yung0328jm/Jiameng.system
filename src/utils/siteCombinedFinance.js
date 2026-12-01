import {
  computeSpotWorkFinance,
  dianWorkStore,
  getSpotWorkRates,
  hiddenSpotWorkStore,
  normalizeSite,
  DIAN_WORK_RATES_KEY,
  SPOT_WORK_RATES_KEY,
  WORK_REPORT_RATES_KEY
} from './spotWorkStorage'
import { workReportFinanceStore } from './workReportFinanceStore'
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

/**
 * 點工／隱藏：收支頁「本月案場合計」。
 * 系統：工／時／收入用整月報表案場卡；支出用出工收支同一套案場合計。
 */
export function buildSiteCombinedFinance(year, month, systemSiteRows = []) {
  const y = Number(year)
  const mo = Number(month)
  const ym = `${y}-${String(mo).padStart(2, '0')}`
  const billing = getSiteBillingMap()

  const dian = fromFinanceSites(
    computeSpotWorkFinance(dianWorkStore.getMonthReport(y, mo), getSpotWorkRates(DIAN_WORK_RATES_KEY), ym).sites
  )
  const hidden = fromFinanceSites(
    computeSpotWorkFinance(
      hiddenSpotWorkStore.getMonthReport(y, mo),
      getSpotWorkRates(SPOT_WORK_RATES_KEY),
      ym
    ).sites
  )
  const systemExpense = fromFinanceSites(
    computeSpotWorkFinance(
      workReportFinanceStore.getMonthReport(y, mo),
      getSpotWorkRates(WORK_REPORT_RATES_KEY),
      ym
    ).sites
  )

  const system = new Map()
  ;(Array.isArray(systemSiteRows) ? systemSiteRows : []).forEach((row) => {
    const siteName = normalizeSite(row?.siteName)
    if (!siteName) return
    system.set(siteName, {
      workDays: roundQty(row.workDays),
      underHours: roundHours(row.underHours),
      overtimeHours: roundHours(row.overtimeHours),
      income: roundMoney(row.income),
      expense: roundMoney(systemExpense.get(siteName)?.expense)
    })
  })
  systemExpense.forEach((ch, siteName) => {
    if (system.has(siteName)) return
    system.set(siteName, { ...emptyChannel(), expense: ch.expense })
  })

  const names = new Set([...system.keys(), ...dian.keys(), ...hidden.keys()])
  const sites = [...names]
    .map((siteName) => {
      const sys = system.get(siteName) || emptyChannel()
      const d = dian.get(siteName) || emptyChannel()
      const h = hidden.get(siteName) || emptyChannel()
      const total = addChannel(addChannel(sys, d), h)
      return {
        siteName,
        party: String(billing[siteName] || '').trim(),
        system: sys,
        dian: d,
        hidden: h,
        total,
        hours: roundHours((total.underHours || 0) + (total.overtimeHours || 0)),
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
    const prev = partyMap.get(key) || { party: key, ...emptyChannel(), hours: 0, profit: 0 }
    const next = addChannel(prev, row.total)
    partyMap.set(key, {
      party: key,
      ...next,
      hours: roundHours((next.underHours || 0) + (next.overtimeHours || 0)),
      profit: roundMoney((next.income || 0) - (next.expense || 0))
    })
  })
  const parties = [...partyMap.values()].sort((a, b) => {
    if (a.party === '未設定') return 1
    if (b.party === '未設定') return -1
    return a.party.localeCompare(b.party, 'zh-Hant')
  })

  return { sites, parties }
}
