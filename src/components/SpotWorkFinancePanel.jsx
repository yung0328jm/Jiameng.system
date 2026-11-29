import { useMemo, useState } from 'react'
import { useRecordingMode } from '../contexts/RecordingModeContext'
import { useRealtimeKeys } from '../contexts/SyncContext'
import { maskForRecording as m } from '../utils/recordingModeMask'
import {
  addSpotWorkExtra,
  computeSpotWorkFinance,
  getSpotWorkRates,
  removeSpotWorkExtra,
  setSpotWorkPersonRate,
  setSpotWorkGroupRate,
  setSpotWorkGroupSiteRate,
  setSpotWorkSiteIncome,
  siteOtIncomeRate
} from '../utils/spotWorkStorage'

function money(n) {
  const x = Number(n) || 0
  const rounded = Math.round(x)
  return rounded.toLocaleString('zh-TW')
}

function formatQty(n) {
  const x = Number(n) || 0
  if (!Number.isFinite(x)) return '0'
  const r = Math.round(x * 1000) / 1000
  if (Math.abs(r - Math.round(r)) < 1e-9) return String(Math.round(r))
  return String(Math.round(r * 100) / 100).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
}

export default function SpotWorkFinancePanel({
  store,
  ratesKey,
  year,
  month,
  yearMonthValue = '',
  onYearMonthChange,
  className = '',
  defaultOpen = false,
  title = '點工收支（僅管理員）',
  peopleMode = 'people'
}) {
  const { enabled: recording } = useRecordingMode()
  const [open, setOpen] = useState(() => !!defaultOpen)
  const [tick, setTick] = useState(0)
  const [msg, setMsg] = useState('')
  const [extraNote, setExtraNote] = useState('')
  const [extraAmount, setExtraAmount] = useState('')

  useRealtimeKeys([...(store?.syncKeys || []), ratesKey].filter(Boolean), () => setTick((t) => t + 1))

  const y = Number(year)
  const mo = Number(month)

  const report = useMemo(() => {
    void tick
    return store.getMonthReport(y, mo)
  }, [store, y, mo, tick])

  const rates = useMemo(() => {
    void tick
    return getSpotWorkRates(ratesKey)
  }, [ratesKey, tick])

  const finance = useMemo(
    () => computeSpotWorkFinance(report, rates, yearMonthValue),
    [report, rates, yearMonthValue]
  )

  const peopleNames = useMemo(() => {
    const set = new Set()
    ;(store.getGroups() || []).forEach((g) => {
      ;(g.people || []).forEach((n) => {
        const t = String(n || '').trim()
        if (t) set.add(t)
      })
    })
    finance.people.forEach((p) => {
      const t = String(p.name || '').trim()
      if (t) set.add(t)
    })
    Object.keys(rates.people || {}).forEach((n) => set.add(n))
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-Hant'))
  }, [store, finance.people, rates.people, tick])

  const groupRows = useMemo(() => {
    const list = []
    const seen = new Set()
    const add = (key, name, people) => {
      const k = String(key || '').trim()
      if (!k || seen.has(k)) return
      seen.add(k)
      list.push({
        key: k,
        name: String(name || '').trim() || '群組',
        people: [...new Set((people || []).map((n) => String(n || '').trim()).filter(Boolean))]
      })
    }
    ;(store.getGroups() || []).forEach((g) => add(g.id || g.name, g.name, g.people))
    ;(finance.groups || []).forEach((g) => {
      add(g.groupKey || g.groupName, g.groupName, (g.people || []).map((p) => p.name))
    })
    return list.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'))
  }, [store, finance.groups, tick])

  const siteNames = useMemo(() => {
    return (finance.sites || [])
      .filter((s) => (Number(s?.workDays) || 0) > 0)
      .map((s) => String(s.siteName || '').trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'zh-Hant'))
  }, [finance.sites])

  const saveRates = (res) => {
    if (!res?.success) {
      setMsg(res?.message || '儲存失敗')
      return
    }
    setMsg('已儲存')
    setTick((t) => t + 1)
  }

  return (
    <div className={`rounded-lg border border-emerald-700/45 bg-emerald-950/15 p-3 sm:p-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2 min-w-0 text-left"
          aria-expanded={open}
        >
          <span className="text-emerald-400/90 text-xs tabular-nums w-3 shrink-0" aria-hidden>
            {open ? '▾' : '▸'}
          </span>
          <h2 className="text-sm sm:text-base font-semibold text-emerald-300">{title}</h2>
          {!open && (
            <span className="text-[11px] text-emerald-200/80 font-mono tabular-nums truncate">
              收 {money(finance.totalIncome)} · 支 {money(finance.totalExpense)} · 餘 {money(finance.profit)}
            </span>
          )}
        </button>
        <input
          type="month"
          value={yearMonthValue}
          onChange={(e) => onYearMonthChange?.(e.target.value)}
          className="bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white text-sm"
        />
      </div>

      {open && (
        <>
          <p className="text-gray-400 text-[11px] sm:text-xs mt-1 mb-3">
            支出＝人員一天單價×工＋加班時薪×小時＋其他支出。收入＝案場一工×工＋加班小時×（一工÷8×1.33）＋其他收入。
          </p>
          {msg ? <p className="text-emerald-200/90 text-xs mb-2">{msg}</p> : null}

          <div className="mb-3 flex flex-wrap gap-2 text-[11px] sm:text-sm">
            <div className="rounded border border-emerald-800/50 bg-gray-900/50 px-3 py-2">
              <span className="text-gray-400">收入 </span>
              <span className="font-mono font-semibold text-emerald-200 tabular-nums">{money(finance.totalIncome)}</span>
            </div>
            <div className="rounded border border-rose-800/50 bg-gray-900/50 px-3 py-2">
              <span className="text-gray-400">支出 </span>
              <span className="font-mono font-semibold text-rose-300 tabular-nums">{money(finance.totalExpense)}</span>
            </div>
            <div className="rounded border border-amber-800/50 bg-gray-900/50 px-3 py-2">
              <span className="text-gray-400">餘額 </span>
              <span className={`font-mono font-semibold tabular-nums ${finance.profit >= 0 ? 'text-amber-200' : 'text-rose-300'}`}>
                {money(finance.profit)}
              </span>
            </div>
            <div className="rounded border border-gray-700 bg-gray-900/50 px-3 py-2">
              <span className="text-gray-400">工 </span>
              <span className="font-mono font-semibold text-gray-200 tabular-nums">{formatQty(finance.totalWork)}</span>
              {finance.totalOt > 0 && (
                <span className="text-red-400 ml-2">加班 {formatQty(finance.totalOt)}h</span>
              )}
            </div>
          </div>

          <h3 className="text-xs sm:text-sm font-medium text-emerald-200/90 mb-2">案場一工收入</h3>
          <div className="rounded border border-gray-700 bg-gray-900/40 overflow-hidden mb-4">
            {siteNames.length === 0 ? (
              <p className="text-gray-500 text-sm px-3 py-2">此月份沒有出工登記的案場</p>
            ) : (
              <ul className="divide-y divide-gray-800">
                {siteNames.map((site) => {
                  const dayRate = rates.sites?.[site]?.workIncome
                  const otRate = siteOtIncomeRate(dayRate)
                  return (
                  <li key={site} className="flex items-center gap-2 px-3 py-1.5 text-[11px] sm:text-sm">
                    <span className="min-w-0 flex-1 truncate text-yellow-400">{recording ? m(site) : site}</span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={dayRate ?? ''}
                      onChange={(e) => saveRates(setSpotWorkSiteIncome(site, e.target.value, ratesKey))}
                      className="w-24 sm:w-28 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white text-right font-mono"
                      placeholder="一工"
                    />
                    <span className="shrink-0 w-[4.5rem] sm:w-24 text-right text-[10px] sm:text-xs text-gray-400 font-mono tabular-nums">
                      {otRate > 0 ? `加班 ${money(otRate)}` : '加班自動'}
                    </span>
                  </li>
                  )
                })}
              </ul>
            )}
          </div>

          <h3 className="text-xs sm:text-sm font-medium text-emerald-200/90 mb-2">
            {peopleMode === 'groups' ? '群組支出（套用該組所有人）' : '人員支出'}
          </h3>
          <div className="rounded border border-gray-700 bg-gray-900/40 overflow-hidden mb-4">
            <div className="flex text-[10px] sm:text-xs text-gray-500 px-3 py-1.5 border-b border-gray-800">
              <span className="flex-1">{peopleMode === 'groups' ? '群組' : '姓名'}</span>
              <span className="w-24 sm:w-28 text-right">一天</span>
              <span className="w-24 sm:w-28 text-right ml-2">加班／時</span>
            </div>
            {peopleMode === 'groups' ? (
              groupRows.length === 0 ? (
                <p className="text-gray-500 text-sm px-3 py-2">尚無群組。請先在點工登記新增公司／群組與人員。</p>
              ) : (
                <ul className="divide-y divide-gray-800 max-h-[28rem] overflow-auto">
                  {groupRows.map((g) => {
                    const row = rates.groups?.[g.key] || {}
                    const groupSites = [...new Set(
                      (finance.sites || [])
                        .filter((s) => (s.people || []).some((p) => {
                          const k = String(p.groupKey || '').trim()
                          const n = String(p.groupName || '').trim()
                          return k === g.key || n === g.name
                        }))
                        .map((s) => String(s.siteName || '').trim())
                        .filter(Boolean)
                    )].sort((a, b) => a.localeCompare(b, 'zh-Hant'))
                    return (
                      <li key={g.key} className="px-3 py-1.5 text-[11px] sm:text-sm">
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-white">{recording ? m(g.name) : g.name}</span>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={row.dayCost ?? ''}
                            onChange={(e) => saveRates(setSpotWorkGroupRate(g.key, { dayCost: e.target.value }, ratesKey))}
                            className="w-24 sm:w-28 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white text-right font-mono"
                            placeholder="一天"
                          />
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={row.otHour ?? ''}
                            onChange={(e) => saveRates(setSpotWorkGroupRate(g.key, { otHour: e.target.value }, ratesKey))}
                            className="w-24 sm:w-28 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white text-right font-mono"
                            placeholder="加班"
                          />
                        </div>
                        <p className="text-[10px] text-gray-500 mt-0.5 truncate">
                          {g.people.length
                            ? (recording ? g.people.map((n) => m(n)).join('、') : g.people.join('、'))
                            : '此群組尚無人員'}
                          {groupSites.length ? ' · 沒填案場則用上面群組單價' : ''}
                        </p>
                        {groupSites.length > 0 && (
                          <ul className="mt-1.5 space-y-1">
                            {groupSites.map((site) => {
                              const srow = row.sites?.[site] || {}
                              return (
                                <li key={site} className="flex items-center gap-2 pl-2 border-l border-gray-700">
                                  <span className="min-w-0 flex-1 truncate text-yellow-400">{recording ? m(site) : site}</span>
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    value={srow.dayCost ?? ''}
                                    onChange={(e) => saveRates(setSpotWorkGroupSiteRate(g.key, site, { dayCost: e.target.value }, ratesKey))}
                                    className="w-24 sm:w-28 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white text-right font-mono"
                                    placeholder="用組別"
                                  />
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    value={srow.otHour ?? ''}
                                    onChange={(e) => saveRates(setSpotWorkGroupSiteRate(g.key, site, { otHour: e.target.value }, ratesKey))}
                                    className="w-24 sm:w-28 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white text-right font-mono"
                                    placeholder="用組別"
                                  />
                                </li>
                              )
                            })}
                          </ul>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )
            ) : peopleNames.length === 0 ? (
              <p className="text-gray-500 text-sm px-3 py-2">尚無人員</p>
            ) : (
              <ul className="divide-y divide-gray-800 max-h-64 overflow-auto">
                {peopleNames.map((name) => {
                  const row = rates.people?.[name] || {}
                  return (
                    <li key={name} className="flex items-center gap-2 px-3 py-1.5 text-[11px] sm:text-sm">
                      <span className="min-w-0 flex-1 truncate text-white">{recording ? m(name) : name}</span>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={row.dayCost ?? ''}
                        onChange={(e) => saveRates(setSpotWorkPersonRate(name, { dayCost: e.target.value }, ratesKey))}
                        className="w-24 sm:w-28 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white text-right font-mono"
                        placeholder="一天"
                      />
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={row.otHour ?? ''}
                        onChange={(e) => saveRates(setSpotWorkPersonRate(name, { otHour: e.target.value }, ratesKey))}
                        className="w-24 sm:w-28 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-white text-right font-mono"
                        placeholder="加班"
                      />
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          <h3 className="text-xs sm:text-sm font-medium text-emerald-200/90 mb-2">其他收入／其他支出</h3>
          <div className="rounded border border-gray-700 bg-gray-900/40 p-3 mb-4 space-y-2">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={extraNote}
                onChange={(e) => setExtraNote(e.target.value)}
                placeholder="項目說明，例如車資、雜支、補貼"
                className="flex-1 bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white text-sm"
              />
              <input
                type="number"
                min="0"
                step="1"
                value={extraAmount}
                onChange={(e) => setExtraAmount(e.target.value)}
                placeholder="金額"
                className="w-full sm:w-28 bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white text-sm font-mono text-right"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  const res = addSpotWorkExtra(yearMonthValue, { type: 'income', note: extraNote, amount: extraAmount }, ratesKey)
                  if (res.success) {
                    setExtraNote('')
                    setExtraAmount('')
                  }
                  saveRates(res)
                }}
                className="px-3 py-1.5 rounded border border-emerald-700/60 bg-emerald-950/40 text-emerald-200 text-xs sm:text-sm"
              >
                新增其他收入
              </button>
              <button
                type="button"
                onClick={() => {
                  const res = addSpotWorkExtra(yearMonthValue, { type: 'expense', note: extraNote, amount: extraAmount }, ratesKey)
                  if (res.success) {
                    setExtraNote('')
                    setExtraAmount('')
                  }
                  saveRates(res)
                }}
                className="px-3 py-1.5 rounded border border-rose-700/60 bg-rose-950/40 text-rose-200 text-xs sm:text-sm"
              >
                新增其他支出
              </button>
            </div>
            {(finance.extras || []).length === 0 ? (
              <p className="text-gray-500 text-[11px] sm:text-sm">本月尚無其他收支</p>
            ) : (
              <ul className="divide-y divide-gray-800">
                {(finance.extras || []).map((row) => (
                  <li key={row.id} className="flex items-center gap-2 py-1.5 text-[11px] sm:text-sm">
                    <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] ${
                      row.type === 'income'
                        ? 'border-emerald-700/60 text-emerald-300'
                        : 'border-rose-700/60 text-rose-300'
                    }`}>
                      {row.type === 'income' ? '其他收入' : '其他支出'}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-gray-200">{row.note || '（未填說明）'}</span>
                    <span className={`shrink-0 font-mono tabular-nums ${row.type === 'income' ? 'text-emerald-200' : 'text-rose-300'}`}>
                      {money(row.amount)}
                    </span>
                    <button
                      type="button"
                      onClick={() => saveRates(removeSpotWorkExtra(yearMonthValue, row.id, ratesKey))}
                      className="shrink-0 text-xs text-rose-300 px-1"
                    >
                      刪除
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {(finance.extraIncome > 0 || finance.extraExpense > 0) && (
              <p className="text-[11px] text-gray-400">
                其他收入 {money(finance.extraIncome)} · 其他支出 {money(finance.extraExpense)}
              </p>
            )}
          </div>

          <h3 className="text-xs sm:text-sm font-medium text-emerald-200/90 mb-2">本月案場合計</h3>
          <div className="rounded border border-gray-700 bg-gray-900/40 overflow-x-auto mb-3">
            <table className="w-full text-[11px] sm:text-sm">
              <thead className="text-gray-500">
                <tr className="border-b border-gray-800">
                  <th className="text-left font-medium px-2 py-1.5">案場</th>
                  <th className="text-right font-medium px-2 py-1.5">工</th>
                  <th className="text-right font-medium px-2 py-1.5">加班h</th>
                  <th className="text-right font-medium px-2 py-1.5">收入</th>
                  <th className="text-right font-medium px-2 py-1.5">支出</th>
                  <th className="text-right font-medium px-2 py-1.5">餘額</th>
                </tr>
              </thead>
              <tbody>
                {finance.sites.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-2 py-2 text-gray-500">此月份尚無點工</td>
                  </tr>
                ) : (
                  finance.sites.map((s) => (
                    <tr key={s.siteName} className="border-b border-gray-800/80">
                      <td className="px-2 py-1.5 text-yellow-400 truncate max-w-[8rem]">{recording ? m(s.siteName) : s.siteName}</td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums text-gray-200">{formatQty(s.workDays)}</td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums text-red-400">{s.overtimeHours > 0 ? formatQty(s.overtimeHours) : '—'}</td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums text-emerald-200">{money(s.income)}</td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums text-rose-300">{money(s.expense)}</td>
                      <td className={`px-2 py-1.5 text-right font-mono tabular-nums ${s.profit >= 0 ? 'text-amber-200' : 'text-rose-300'}`}>{money(s.profit)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
