import {
  computeSpotWorkFinance,
  dianWorkStore,
  getFinanceDayCost,
  getFinanceOtHour,
  getFinanceSiteIncome,
  getSpotWorkRates,
  getSpotWorkSettleMap,
  hiddenSpotWorkStore,
  isSpotWorkCellSettled,
  normalizeSite,
  siteHourIncomeRate,
  siteOtIncomeRate,
  DIAN_WORK_RATES_KEY,
  DIAN_WORK_SETTLE_KEY,
  SPOT_WORK_RATES_KEY,
  SPOT_WORK_SETTLE_KEY,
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
      underHours: roundHours(s.underHours),
      overtimeHours: roundHours(s.overtimeHours),
      income: roundMoney(s.income),
      expense: roundMoney(s.expense)
    })
  })
  return m
}

/**
 * 點工／隱藏：收支頁「本月案場合計」。
 * 系統：出工收支同一套案場合計（工／加班／收入／支出）。
 */
export function buildSiteCombinedFinance(year, month) {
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
  const system = fromFinanceSites(
    computeSpotWorkFinance(
      workReportFinanceStore.getMonthReport(y, mo),
      getSpotWorkRates(WORK_REPORT_RATES_KEY),
      ym
    ).sites
  )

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

function splitChannelSettle(report, rates, siteName, settleMap, useSettle, channel) {
  const target = normalizeSite(siteName)
  const incDay = getFinanceSiteIncome(rates, target)
  const incOt = siteOtIncomeRate(incDay)
  const incHour = siteHourIncomeRate(incDay)
  let settled = emptyChannel()
  let open = emptyChannel()
  const rows = []
  ;(Array.isArray(report?.groups) ? report.groups : []).forEach((g) => {
    const gKey = g.groupKey || g.groupId
    ;(Array.isArray(g?.people) ? g.people : []).forEach((p) => {
      ;(Array.isArray(p?.sites) ? p.sites : []).forEach((sr) => {
        if (normalizeSite(sr?.siteName) !== target) return
        const days = Number(sr.days) || 0
        const uh = Number(sr.underHours) || 0
        const ot = Number(sr.overtimeHours) || 0
        if (days <= 0 && uh <= 0 && ot <= 0) return
        const date = String(sr.date || '').slice(0, 10)
        const dayCost = getFinanceDayCost(rates, p.name, gKey, target)
        const piece = {
          workDays: roundQty(days),
          underHours: roundHours(uh),
          overtimeHours: roundHours(ot),
          income: roundMoney(days * incDay + uh * incHour + ot * incOt),
          expense: roundMoney(days * dayCost + uh * (dayCost / 8) + ot * getFinanceOtHour(rates, p.name, gKey, target))
        }
        const isSettled = useSettle ? isSpotWorkCellSettled(settleMap, gKey, p.name, target, date) : false
        if (isSettled) settled = addChannel(settled, piece)
        else open = addChannel(open, piece)
        rows.push({
          channel,
          groupName: String(g.groupName || '').trim(),
          name: String(p.name || '').trim(),
          date,
          settled: isSettled,
          ...piece
        })
      })
    })
  })
  rows.sort(
    (a, b) =>
      String(a.date).localeCompare(String(b.date)) ||
      String(a.name).localeCompare(String(b.name), 'zh-Hant')
  )
  return { settled, open, rows }
}

/** 請款單點開案場：點工／隱藏沿用月報已結，系統出工沒有已結標記一律算未結 */
export function getSiteBillingSettleView(year, month, siteName) {
  const y = Number(year)
  const mo = Number(month)
  const ym = `${y}-${String(mo).padStart(2, '0')}`
  const site = normalizeSite(siteName)
  if (!site) {
    return {
      system: { settled: emptyChannel(), open: emptyChannel(), rows: [] },
      dian: { settled: emptyChannel(), open: emptyChannel(), rows: [] },
      hidden: { settled: emptyChannel(), open: emptyChannel(), rows: [] },
      total: { settled: emptyChannel(), open: emptyChannel(), rows: [] }
    }
  }
  const system = splitChannelSettle(
    workReportFinanceStore.getMonthReport(y, mo),
    getSpotWorkRates(WORK_REPORT_RATES_KEY),
    site,
    {},
    false,
    '系統'
  )
  const dian = splitChannelSettle(
    dianWorkStore.getMonthReport(y, mo),
    getSpotWorkRates(DIAN_WORK_RATES_KEY),
    site,
    getSpotWorkSettleMap(y, mo, DIAN_WORK_SETTLE_KEY),
    true,
    '點工'
  )
  const hidden = splitChannelSettle(
    hiddenSpotWorkStore.getMonthReport(y, mo),
    getSpotWorkRates(SPOT_WORK_RATES_KEY),
    site,
    getSpotWorkSettleMap(y, mo, SPOT_WORK_SETTLE_KEY),
    true,
    '隱藏'
  )
  const rows = [...system.rows, ...dian.rows, ...hidden.rows].sort(
    (a, b) =>
      String(a.date).localeCompare(String(b.date)) ||
      String(a.channel).localeCompare(String(b.channel), 'zh-Hant') ||
      String(a.name).localeCompare(String(b.name), 'zh-Hant')
  )
  return {
    system,
    dian,
    hidden,
    total: {
      settled: addChannel(addChannel(system.settled, dian.settled), hidden.settled),
      open: addChannel(addChannel(system.open, dian.open), hidden.open),
      rows
    }
  }
}
