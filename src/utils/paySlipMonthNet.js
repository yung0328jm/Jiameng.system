import { getWorkReportsForMonth } from './workReportStorage'
import { buildPersonStatsMap } from './workReportStats'
import {
  getPayRate,
  getBonus,
  calcPayAmount,
  calcTotalPayBonus,
  getEarlySalaryTotal
} from './paySlipStorage'
import { calcPersonTotalBonus, getWorkBonusRules } from './workBonusStorage'
import {
  getDropdownOptionsByCategory,
  getDisplayNamesForAccount,
  findBoundAccountForDisplayName
} from './dropdownStorage'
import { getUsers, getAdvanceRepayment } from './storage'

function nextYearMonth(ymKey) {
  if (!ymKey || ymKey.length < 7) return ''
  const y = Number(ymKey.slice(0, 4))
  const m = parseInt(ymKey.slice(5), 10)
  if (!Number.isFinite(y) || !Number.isFinite(m)) return ''
  if (m >= 12) return `${y + 1}-01`
  return `${y}-${String(m + 1).padStart(2, '0')}`
}

function getAdvanceDeductionForPerson(personName, paySlipYearMonth) {
  const name = String(personName || '').trim()
  const repayYm = nextYearMonth(paySlipYearMonth)
  if (!name || !repayYm) return 0
  const bound = findBoundAccountForDisplayName(name)
  const candidates = []
  if (bound) candidates.push(bound)
  candidates.push('name:' + name)
  candidates.push(name)
  for (const acc of candidates) {
    const v = Math.max(0, Number(getAdvanceRepayment(acc, repayYm)) || 0)
    if (v > 0) return Math.round(v)
  }
  return 0
}

function getActiveMemberNames() {
  const users = getUsers() || []
  const resignedAccounts = new Set(
    users.filter((u) => u?.role === 'resigned').map((u) => String(u?.account || '').trim()).filter(Boolean)
  )
  const resignedNames = new Set(
    users.filter((u) => u?.role === 'resigned').map((u) => String(u?.name || '').trim()).filter(Boolean)
  )
  resignedAccounts.forEach((acc) => {
    ;(getDisplayNamesForAccount(acc) || []).forEach((n) => {
      const t = String(n || '').trim()
      if (t) resignedNames.add(t)
    })
  })
  const isResigned = (name) => {
    const t = String(name || '').trim()
    if (!t) return true
    if (resignedNames.has(t) || resignedAccounts.has(t)) return true
    const bound = findBoundAccountForDisplayName(t)
    if (bound && resignedAccounts.has(bound)) return true
    return false
  }
  const seen = new Set()
  const out = []
  const add = (n) => {
    const t = String(n || '').trim()
    if (!t || seen.has(t) || isResigned(t)) return
    seen.add(t)
    out.push(t)
  }
  ;(getDropdownOptionsByCategory('participants') || []).forEach((opt) => add(opt?.value))
  ;(getDropdownOptionsByCategory('responsible_persons') || []).forEach((opt) => add(opt?.value))
  return out
}

/** 與勞務報酬單「全部人員合計 → 實際發放」同一套數字 */
export function getPaySlipMonthNetTotal(year, month) {
  const y = Number(year)
  const mo = Number(month)
  if (!Number.isFinite(y) || !Number.isFinite(mo)) return 0
  const yearMonth = `${y}-${String(mo).padStart(2, '0')}`
  const monthRecords = getWorkReportsForMonth(y, mo)
  const statsMap = buildPersonStatsMap(monthRecords)
  const names = new Set(getActiveMemberNames())
  statsMap.forEach((v) => names.add(v.personName))
  const rules = getWorkBonusRules()
  let net = 0
  names.forEach((name) => {
    const s = statsMap.get(name)
    const stats = s
      ? {
          fullDays: s.fullDays,
          overtimeHours: s.overtimeHours,
          underHours: s.underHours,
          nightMealQualifyingDays: s.nightMealQualifyingDays || 0
        }
      : { fullDays: 0, overtimeHours: 0, underHours: 0, nightMealQualifyingDays: 0 }
    const rate = getPayRate(name, yearMonth)
    const totalBonus = calcTotalPayBonus(calcPersonTotalBonus(stats, rules), getBonus(name, yearMonth))
    const amounts = calcPayAmount(stats, rate, totalBonus)
    const advanceDeduction = getAdvanceDeductionForPerson(name, yearMonth)
    const earlySalary = getEarlySalaryTotal(name, yearMonth)
    net += Math.max(0, Math.round(Number(amounts.total) || 0) - advanceDeduction - earlySalary)
  })
  return Math.round(net)
}
