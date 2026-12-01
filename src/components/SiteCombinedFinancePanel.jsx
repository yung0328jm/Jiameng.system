import { useEffect, useMemo, useState } from 'react'
import { useRecordingMode } from '../contexts/RecordingModeContext'
import { useRealtimeKeys } from '../contexts/SyncContext'
import { maskForRecording as m } from '../utils/recordingModeMask'
import {
  SITE_BILLING_KEY,
  listSiteBillingParties,
  setSiteBillingParty
} from '../utils/siteBillingStorage'
import { buildSiteCombinedFinance } from '../utils/siteCombinedFinance'
import {
  DIAN_WORK_RATES_KEY,
  DIAN_WORK_STORAGE_KEY,
  SPOT_WORK_RATES_KEY,
  SPOT_WORK_STORAGE_KEY,
  WORK_REPORT_RATES_KEY
} from '../utils/spotWorkStorage'

function money(n) {
  return Math.round(Number(n) || 0).toLocaleString('zh-TW')
}

function qty(n) {
  const x = Number(n) || 0
  if (!Number.isFinite(x)) return '0'
  const r = Math.round(x * 1000) / 1000
  if (Math.abs(r - Math.round(r)) < 1e-9) return String(Math.round(r))
  return String(Math.round(r * 100) / 100).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
}

function hoursText(ch) {
  const h = Math.round(((Number(ch?.underHours) || 0) + (Number(ch?.overtimeHours) || 0)) * 10) / 10
  if (h <= 0) return '0 小時'
  const r = Math.abs(h - Math.round(h)) < 1e-6 ? String(Math.round(h)) : String(h)
  return `${r} 小時`
}

function ChannelRow({ label, ch }) {
  const empty =
    !(Number(ch?.workDays) || 0) &&
    !(Number(ch?.underHours) || 0) &&
    !(Number(ch?.overtimeHours) || 0) &&
    !(Number(ch?.income) || 0) &&
    !(Number(ch?.expense) || 0)
  return (
    <div className={`grid grid-cols-2 sm:grid-cols-5 gap-x-2 gap-y-0.5 text-[11px] sm:text-xs ${empty ? 'text-gray-600' : 'text-gray-200'}`}>
      <span className="text-gray-400">{label}</span>
      <span className="font-mono tabular-nums">{qty(ch.workDays)} 工</span>
      <span className="font-mono tabular-nums">{hoursText(ch)}</span>
      <span className="font-mono tabular-nums text-emerald-300/90">收 {money(ch.income)}</span>
      <span className="font-mono tabular-nums text-rose-300/90">支 {money(ch.expense)}</span>
    </div>
  )
}

const COMBINED_FINANCE_KEYS = [
  SITE_BILLING_KEY,
  DIAN_WORK_STORAGE_KEY,
  SPOT_WORK_STORAGE_KEY,
  DIAN_WORK_RATES_KEY,
  SPOT_WORK_RATES_KEY,
  WORK_REPORT_RATES_KEY,
  'jiameng_pay_rates',
  'jiameng_pay_bonuses',
  'jiameng_work_reports',
  'jiameng_work_bonus_rules',
  'jiameng_overtime_applications'
]

export default function SiteCombinedFinancePanel({ year, month, systemSiteRows = [], className = '' }) {
  useRecordingMode()
  const [open, setOpen] = useState(false)
  const [tick, setTick] = useState(0)
  const [partyFilter, setPartyFilter] = useState('')
  const [data, setData] = useState({ sites: [], parties: [] })
  const [busy, setBusy] = useState(false)

  useRealtimeKeys(COMBINED_FINANCE_KEYS, () => {
    if (open) setTick((t) => t + 1)
  })

  useEffect(() => {
    if (!open) {
      setData({ sites: [], parties: [] })
      setBusy(false)
      return
    }
    let cancelled = false
    setBusy(true)
    const t = window.setTimeout(() => {
      const next = buildSiteCombinedFinance(year, month, systemSiteRows)
      if (!cancelled) {
        setData(next)
        setBusy(false)
      }
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [open, year, month, systemSiteRows, tick])

  const partyOptions = useMemo(() => {
    void tick
    const fromStore = listSiteBillingParties()
    const extra = data.parties.map((p) => p.party).filter((p) => p && p !== '未設定')
    return [...new Set([...fromStore, ...extra])].sort((a, b) => a.localeCompare(b, 'zh-Hant'))
  }, [data.parties, tick])

  const sites = partyFilter
    ? data.sites.filter((s) => (s.party || '未設定') === partyFilter)
    : data.sites

  return (
    <div className={`rounded-lg border border-emerald-800/40 bg-emerald-950/15 p-3 sm:p-4 ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 min-w-0 text-left w-full"
        aria-expanded={open}
      >
        <span className="text-emerald-400/90 text-xs tabular-nums w-3 shrink-0" aria-hidden>
          {open ? '▾' : '▸'}
        </span>
        <h2 className="text-sm sm:text-base font-semibold text-emerald-300">總案場合計收支（僅管理員）</h2>
      </button>
      {!open ? null : busy ? (
        <p className="text-gray-500 text-sm mt-2">計算中…</p>
      ) : !data.sites.length ? (
        <p className="text-gray-500 text-sm mt-2">此月份尚無系統／點工／隱藏案場資料。</p>
      ) : (
      <>
      <p className="text-gray-400 text-[11px] sm:text-xs mt-1 mb-3">
        系統收支＝每月出工表工時＋案場一工收入＋勞務報酬單支出（依出工案場分攤）。點工／隱藏沿用各自收支單價，不另改設定。請款對象按案場記住。
      </p>

      {data.parties.length > 0 && (
        <div className="mb-3 space-y-1.5">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setPartyFilter('')}
              className={`px-2 py-1 rounded text-[11px] border ${
                !partyFilter ? 'border-emerald-500/60 bg-emerald-900/40 text-emerald-100' : 'border-gray-700 text-gray-400'
              }`}
            >
              全部
            </button>
            {data.parties.map((p) => (
              <button
                key={p.party}
                type="button"
                onClick={() => setPartyFilter(p.party)}
                className={`px-2 py-1 rounded text-[11px] border ${
                  partyFilter === p.party ? 'border-emerald-500/60 bg-emerald-900/40 text-emerald-100' : 'border-gray-700 text-gray-300'
                }`}
              >
                {m(p.party)}
              </button>
            ))}
          </div>
          <div className="grid gap-1.5">
            {(partyFilter ? data.parties.filter((p) => p.party === partyFilter) : data.parties).map((p) => (
              <div
                key={p.party}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-emerald-900/50 bg-gray-900/40 px-3 py-1.5 text-[11px] sm:text-sm"
              >
                <span className="text-emerald-100 font-medium">{m(p.party)}</span>
                <span className="font-mono tabular-nums text-gray-300">
                  {qty(p.workDays)} 工 · {hoursText(p)} · 收 {money(p.income)} · 支 {money(p.expense)} · 餘 {money(p.profit)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2">
        {sites.map((row) => (
          <div key={row.siteName} className="rounded border border-gray-700 bg-gray-900/50 p-2.5 sm:p-3">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="text-yellow-400 font-semibold text-sm min-w-0 truncate">{m(row.siteName)}</span>
              <span className="text-[10px] text-gray-500 shrink-0">對</span>
              <input
                list="site-billing-parties"
                value={row.party}
                onChange={(e) => {
                  setSiteBillingParty(row.siteName, e.target.value)
                  setTick((t) => t + 1)
                }}
                placeholder="請款對象"
                className="min-w-0 flex-1 max-w-[12rem] bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white text-[11px] sm:text-sm"
                title="此案場跟誰請款"
              />
              <span className="text-[10px] text-gray-500 shrink-0">請款</span>
            </div>
            <div className="space-y-1">
              <ChannelRow label="系統" ch={row.system} />
              <ChannelRow label="點工" ch={row.dian} />
              <ChannelRow label="隱藏" ch={row.hidden} />
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-x-2 gap-y-0.5 text-[11px] sm:text-xs border-t border-gray-800 pt-1 mt-1">
                <span className="text-emerald-200/90 font-medium">合計</span>
                <span className="font-mono tabular-nums text-yellow-300">{qty(row.total.workDays)} 工</span>
                <span className="font-mono tabular-nums text-orange-300">{hoursText(row.total)}</span>
                <span className="font-mono tabular-nums text-emerald-300">收 {money(row.total.income)}</span>
                <span className="font-mono tabular-nums text-rose-300">支 {money(row.total.expense)}</span>
              </div>
            </div>
          </div>
        ))}
      </div>
      <datalist id="site-billing-parties">
        {partyOptions.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      </>
      )}
    </div>
  )
}
