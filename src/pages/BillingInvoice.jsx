import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { getCurrentUserRole } from '../utils/authStorage'
import { useRecordingMode } from '../contexts/RecordingModeContext'
import { maskForRecording as m } from '../utils/recordingModeMask'
import { listSiteBillingParties, removeBillingPartyName, setSiteBillingParty } from '../utils/siteBillingStorage'
import { buildSiteCombinedFinance, getSiteBillingSettleView } from '../utils/siteCombinedFinance'
import { getPaySlipMonthNetTotal } from '../utils/paySlipMonthNet'

function money(n) {
  return Math.round(Number(n) || 0).toLocaleString('zh-TW')
}

/** 新台幣金額大寫（含角分） */
function moneyChineseUpper(n) {
  const CN = ['零', '壹', '貳', '參', '肆', '伍', '陸', '柒', '捌', '玖']
  const totalCents = Math.round((Number(n) || 0) * 100)
  if (!Number.isFinite(totalCents) || totalCents === 0) return '零元整'
  const neg = totalCents < 0
  let cents = Math.abs(totalCents)
  const fen = cents % 10
  cents = Math.floor(cents / 10)
  const jiao = cents % 10
  let yuan = Math.floor(cents / 10)

  const section = (num) => {
    if (num === 0) return ''
    const units = ['', '拾', '佰', '仟']
    let s = ''
    let zero = false
    for (let i = 0; i < 4; i++) {
      const d = num % 10
      num = Math.floor(num / 10)
      if (d === 0) {
        zero = s.length > 0
      } else {
        s = CN[d] + units[i] + (zero ? '零' : '') + s
        zero = false
      }
      if (num === 0) break
    }
    return s
  }

  let yuanStr = ''
  if (yuan === 0) {
    yuanStr = '零'
  } else {
    const yi = Math.floor(yuan / 100000000)
    yuan %= 100000000
    const wan = Math.floor(yuan / 10000)
    const rest = yuan % 10000
    if (yi) yuanStr += section(yi) + '億'
    if (wan) {
      if (yi && wan < 1000) yuanStr += '零'
      yuanStr += section(wan) + '萬'
    }
    if (rest) {
      if ((yi || wan) && rest < 1000) yuanStr += '零'
      yuanStr += section(rest)
    }
  }

  let out = `${yuanStr}元`
  if (jiao === 0 && fen === 0) out += '整'
  else {
    if (jiao) out += `${CN[jiao]}角`
    else if (fen) out += '零'
    if (fen) out += `${CN[fen]}分`
  }
  return neg ? `負${out}` : out
}

function taxBreakdown(income) {
  const amount = Math.round(Number(income) || 0)
  const tax = Math.round(amount * 0.05)
  return { amount, tax, total: amount + tax }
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

function dateShort(d) {
  const s = String(d || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s || '—'
  return `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`
}

function PartyInput({ siteName, value, suggestions, onSaved }) {
  const [draft, setDraft] = useState(value || '')
  const [open, setOpen] = useState(false)
  const composing = useRef(false)
  const draftRef = useRef(draft)
  draftRef.current = draft

  useEffect(() => {
    setDraft(value || '')
  }, [value, siteName])

  const commit = (raw) => {
    const next = String(raw ?? draftRef.current).trim()
    if (next === String(value || '').trim()) {
      setDraft(next)
      setOpen(false)
      return
    }
    setSiteBillingParty(siteName, next)
    setDraft(next)
    setOpen(false)
    onSaved?.()
  }

  const filtered = (suggestions || []).filter((p) => {
    const q = String(draft || '').trim()
    if (!q) return true
    return p.includes(q) || p.toLowerCase().includes(q.toLowerCase())
  })

  return (
    <div className="relative min-w-0 flex-1 max-w-[14rem]">
      <div className="flex items-center gap-1">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={(e) => {
            composing.current = false
            setDraft(e.target.value)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            window.setTimeout(() => {
              if (composing.current) return
              const next = String(draftRef.current || '').trim()
              const prev = String(value || '').trim()
              if (!next && prev) return
              commit(draftRef.current)
            }, 160)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !composing.current) {
              e.preventDefault()
              commit(draft)
            }
          }}
          placeholder="請款對象"
          className="min-w-0 flex-1 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white text-[11px] sm:text-sm"
          title="此案場跟誰請款，打完按 Enter 或點外面儲存"
        />
        {String(value || '').trim() ? (
          <button
            type="button"
            className="shrink-0 px-1.5 py-1 rounded text-[10px] text-gray-400 hover:text-rose-300 hover:bg-rose-950/40"
            title="清除此案場請款對象"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => commit('')}
          >
            清除
          </button>
        ) : null}
      </div>
      {open && filtered.length > 0 && (
        <div className="absolute z-20 left-0 right-0 mt-1 max-h-40 overflow-y-auto rounded border border-gray-600 bg-gray-800 shadow-lg">
          {filtered.map((p) => (
            <button
              key={p}
              type="button"
              className="w-full text-left px-2 py-1.5 text-[11px] sm:text-sm text-gray-100 hover:bg-gray-700"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commit(p)}
            >
              {m(p)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function ChannelRow({ label, ch, labelClass = 'text-gray-400' }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-5 gap-x-2 gap-y-0.5 text-[11px] sm:text-xs text-gray-200">
      <span className={labelClass}>{label}</span>
      <span className="font-mono tabular-nums">{qty(ch.workDays)} 工</span>
      <span className="font-mono tabular-nums">{hoursText(ch)}</span>
      <span className="font-mono tabular-nums text-emerald-300/90">收 {money(ch.income)}</span>
      <span className="font-mono tabular-nums text-rose-300/90">支 {money(ch.expense)}</span>
    </div>
  )
}

function SettleRows({ rows }) {
  if (!rows.length) {
    return <p className="text-[10px] text-gray-600 pl-1">沒有紀錄</p>
  }
  return (
    <ul className="space-y-0.5">
      {rows.map((r, i) => (
        <li
          key={`${r.channel}-${r.name}-${r.date}-${i}`}
          className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] sm:text-[11px] text-gray-300 pl-1"
        >
          <span className="min-w-0 truncate">
            <span className="text-gray-500">{dateShort(r.date)}</span>
            <span className="mx-1">{m(r.name)}</span>
          </span>
          <span className="font-mono tabular-nums shrink-0">
            {qty(r.workDays)} 工 · {hoursText(r)} · 收 {money(r.income)} · 支 {money(r.expense)}
          </span>
        </li>
      ))}
    </ul>
  )
}

function ChannelSettle({ label, ch, open, onToggle, settle, note }) {
  return (
    <div>
      <button
        type="button"
        className={`w-full text-left rounded px-0.5 -mx-0.5 ${open ? 'bg-gray-800/70' : 'hover:bg-gray-800/40'}`}
        onClick={onToggle}
        title={`看${label}已結／未結`}
      >
        <ChannelRow label={open ? `▾ ${label}` : `▸ ${label}`} ch={ch} />
      </button>
      {open && settle ? (
        <div className="pl-2 py-1 mb-1 space-y-1 border-l border-gray-800 ml-1">
          <ChannelRow label="已結" ch={settle.settled} labelClass="text-emerald-300 font-medium" />
          <SettleRows rows={(settle.rows || []).filter((r) => r.settled)} />
          <ChannelRow label="未結" ch={settle.open} labelClass="text-amber-200 font-medium" />
          <SettleRows rows={(settle.rows || []).filter((r) => !r.settled)} />
          {note ? <p className="text-[10px] text-gray-600">{note}</p> : null}
        </div>
      ) : null}
    </div>
  )
}

export default function BillingInvoice() {
  useRecordingMode()
  const role = getCurrentUserRole()
  const today = new Date()
  const [year, setYear] = useState(today.getFullYear())
  const [month, setMonth] = useState(today.getMonth() + 1)
  const [tick, setTick] = useState(0)
  const [partyFilter, setPartyFilter] = useState('')
  const [data, setData] = useState({ sites: [], parties: [] })
  const [paySlipNet, setPaySlipNet] = useState(0)
  const [busy, setBusy] = useState(true)
  const [openPanel, setOpenPanel] = useState(null)

  useEffect(() => {
    if (role != null && role !== 'admin') return undefined
    let cancelled = false
    setBusy(true)
    const t = window.setTimeout(() => {
      const next = buildSiteCombinedFinance(year, month)
      const net = getPaySlipMonthNetTotal(year, month)
      if (!cancelled) {
        setData(next)
        setPaySlipNet(net)
        setBusy(false)
      }
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [role, year, month, tick])

  useEffect(() => {
    setOpenPanel(null)
  }, [year, month])

  const partyOptions = useMemo(() => {
    const fromStore = listSiteBillingParties()
    const extra = data.parties.map((p) => p.party).filter((p) => p && p !== '未設定')
    return [...new Set([...fromStore, ...extra])].sort((a, b) => a.localeCompare(b, 'zh-Hant'))
  }, [data.parties])

  if (role != null && role !== 'admin') return <Navigate to="/home" replace />

  const sites = partyFilter
    ? data.sites.filter((s) => (s.party || '未設定') === partyFilter)
    : data.sites

  const monthTotals = useMemo(() => {
    let income = 0
    let expense = 0
    ;(data.parties || []).forEach((p) => {
      income += Number(p.income) || 0
      expense += Number(p.expense) || 0
    })
    const profit = Math.round(income) - Math.round(expense)
    const slip = Math.round(Number(paySlipNet) || 0)
    return {
      income: Math.round(income),
      expense: Math.round(expense),
      profit,
      slip,
      remain: profit - slip
    }
  }, [data.parties, paySlipNet])

  const settleView = useMemo(() => {
    if (!openPanel?.site) return null
    return getSiteBillingSettleView(year, month, openPanel.site)
  }, [openPanel, year, month, tick])

  const toggleChannel = (siteName, channel) => {
    setOpenPanel((cur) => (
      cur?.site === siteName && cur?.channel === channel ? null : { site: siteName, channel }
    ))
  }

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-yellow-400">請款單</h1>
          <p className="text-gray-400 text-[11px] sm:text-xs mt-1">
            點工、隱藏用收支頁「本月案場合計」。系統用出工收支同一套案場合計。點系統／點工／隱藏看已結未結。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="bg-gray-700 border border-gray-600 rounded px-2 py-1 text-white text-sm"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
          >
            {Array.from({ length: 6 }, (_, i) => today.getFullYear() - 2 + i).map((y) => (
              <option key={y} value={y}>{y} 年</option>
            ))}
          </select>
          <select
            className="bg-gray-700 border border-gray-600 rounded px-2 py-1 text-white text-sm"
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
          >
            {Array.from({ length: 12 }, (_, i) => i + 1).map((mo) => (
              <option key={mo} value={mo}>{mo} 月</option>
            ))}
          </select>
        </div>
      </div>

      {busy ? (
        <p className="text-gray-500 text-sm">加總中…</p>
      ) : !data.sites.length ? (
        <p className="text-gray-500 text-sm">此月份尚無系統／點工／隱藏案場資料。</p>
      ) : (
        <>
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
                  <span
                    key={p.party}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border ${
                      partyFilter === p.party ? 'border-emerald-500/60 bg-emerald-900/40 text-emerald-100' : 'border-gray-700 text-gray-300'
                    }`}
                  >
                    <button type="button" onClick={() => setPartyFilter(p.party)}>
                      {m(p.party)}
                    </button>
                    {p.party !== '未設定' && (
                      <button
                        type="button"
                        className="text-rose-300/80 hover:text-rose-200"
                        title={`刪除「${p.party}」`}
                        onClick={(e) => {
                          e.stopPropagation()
                          if (!window.confirm(`刪除請款對象「${p.party}」？所有案場若對到此對象會一併清空。`)) return
                          removeBillingPartyName(p.party)
                          if (partyFilter === p.party) setPartyFilter('')
                          setTick((t) => t + 1)
                        }}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
              <div className="grid gap-1.5">
                {(partyFilter ? data.parties.filter((p) => p.party === partyFilter) : data.parties).map((p) => {
                  const { amount, tax, total } = taxBreakdown(p.income)
                  return (
                  <div
                    key={p.party}
                    className="rounded border border-emerald-900/50 bg-gray-900/40 px-3 py-1.5 text-[11px] sm:text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-emerald-100 font-medium">{m(p.party)}</span>
                      <span className="flex items-center gap-2">
                        <span className="font-mono tabular-nums text-gray-300">
                          {qty(p.workDays)} 工 · {hoursText(p)} · 收 {money(p.income)} · 支 {money(p.expense)} · 餘 {money(p.profit)}
                        </span>
                        {p.party !== '未設定' && (
                          <button
                            type="button"
                            className="shrink-0 px-2 py-0.5 rounded text-[10px] text-rose-300/90 border border-rose-800/60 hover:bg-rose-950/50"
                            onClick={() => {
                              if (!window.confirm(`刪除請款對象「${p.party}」？所有案場若對到此對象會一併清空。`)) return
                              removeBillingPartyName(p.party)
                              if (partyFilter === p.party) setPartyFilter('')
                              setTick((t) => t + 1)
                            }}
                          >
                            刪除
                          </button>
                        )}
                      </span>
                    </div>
                    <div className="mt-1.5 text-[11px] sm:text-sm text-amber-200/90 space-y-0.5 max-w-xs">
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-gray-400">金額</span>
                        <span className="font-mono tabular-nums">{money(amount)}</span>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-gray-400">+5%</span>
                        <span className="font-mono tabular-nums">{money(tax)}</span>
                      </div>
                      <div className="flex items-center justify-between gap-4 border-t border-amber-900/40 pt-0.5">
                        <span className="text-amber-100 font-medium">總計</span>
                        <span className="font-mono tabular-nums text-amber-100 font-semibold">{money(total)}</span>
                      </div>
                      <div className="text-amber-100/80 tracking-wide text-[10px] sm:text-[11px] pt-0.5">{moneyChineseUpper(total)}</div>
                    </div>
                  </div>
                  )
                })}
              </div>
            </div>
          )}
          <div className="space-y-2">
            {sites.map((row) => {
              const here = openPanel?.site === row.siteName ? openPanel.channel : ''
              const view = here && settleView ? settleView : null
              return (
              <div key={row.siteName} className="rounded border border-gray-700 bg-gray-900/50 p-2.5 sm:p-3">
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <span className="text-yellow-400 font-semibold text-sm min-w-0 truncate">{m(row.siteName)}</span>
                  <span className="text-[10px] text-gray-500 shrink-0">對</span>
                  <PartyInput
                    siteName={row.siteName}
                    value={row.party}
                    suggestions={partyOptions}
                    onSaved={() => setTick((t) => t + 1)}
                  />
                  <span className="text-[10px] text-gray-500 shrink-0">請款</span>
                </div>
                <div className="space-y-0.5">
                  <ChannelSettle
                    label="系統"
                    ch={row.system}
                    open={here === 'system'}
                    onToggle={() => toggleChannel(row.siteName, 'system')}
                    settle={view?.system}
                    note="系統出工沒有已結標記，算在未結。"
                  />
                  <ChannelSettle
                    label="點工"
                    ch={row.dian}
                    open={here === 'dian'}
                    onToggle={() => toggleChannel(row.siteName, 'dian')}
                    settle={view?.dian}
                  />
                  <ChannelSettle
                    label="隱藏"
                    ch={row.hidden}
                    open={here === 'hidden'}
                    onToggle={() => toggleChannel(row.siteName, 'hidden')}
                    settle={view?.hidden}
                  />
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-x-2 gap-y-0.5 text-[11px] sm:text-xs border-t border-gray-800 pt-1 mt-1">
                    <span className="text-emerald-200/90 font-medium">合計</span>
                    <span className="font-mono tabular-nums text-yellow-300">{qty(row.total.workDays)} 工</span>
                    <span className="font-mono tabular-nums text-orange-300">{hoursText(row.total)}</span>
                    <span className="font-mono tabular-nums text-emerald-300">收 {money(row.total.income)}</span>
                    <span className="font-mono tabular-nums text-rose-300">支 {money(row.total.expense)}</span>
                  </div>
                </div>
              </div>
              )
            })}
          </div>
          <div className="mt-4 rounded-lg border border-yellow-800/50 bg-gray-900/60 px-3 py-3 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-gray-400">總收</span>
              <span className="font-mono tabular-nums text-emerald-300">{money(monthTotals.income)}</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-gray-400">總支</span>
              <span className="font-mono tabular-nums text-rose-300">{money(monthTotals.expense)}</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm border-t border-gray-800 pt-1.5">
              <span className="text-yellow-200 font-medium">合計</span>
              <span className="font-mono tabular-nums text-yellow-200 font-semibold">{money(monthTotals.profit)}</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-gray-400">勞務報酬單實際發放</span>
              <span className="font-mono tabular-nums text-cyan-200">− {money(monthTotals.slip)}</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm border-t border-yellow-900/40 pt-1.5">
              <span className="text-emerald-100 font-semibold">剩餘</span>
              <span className="font-mono tabular-nums text-emerald-200 text-lg font-bold">{money(monthTotals.remain)}</span>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
