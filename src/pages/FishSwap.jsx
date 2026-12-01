import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import FishSprite from '../components/FishSprite'
import { getCurrentUser } from '../utils/authStorage'
import { getDisplayNameForAccount } from '../utils/displayName'
import { useRealtimeKeys } from '../contexts/SyncContext'
import { FISH_PACKS, getFishSpeciesName } from '../utils/fishSkinStorage'
import {
  cancelFishSwap,
  confirmFishSwap,
  getFishSwap,
  getOpenFishSwaps,
  offerFishSwap,
  rejectFishSwapOffer,
  withdrawFishSwapOffer
} from '../utils/fishSwapStorage'
import {
  canTradeTankFish,
  genderLabel,
  getPetAppearance,
  getTankRoster,
  getUserPets,
  lookFromSnapshot
} from '../utils/petStorage'

function packOf(species) {
  return FISH_PACKS[species] || FISH_PACKS.betta
}

function fishLine(snap) {
  if (!snap) return ''
  const look = lookFromSnapshot(snap)
  const species = getFishSpeciesName({ key: snap.species, itemId: snap.itemId })
  const bits = [
    species,
    look.gender ? (look.gender === 'f' ? '母' : '公') : '',
    Number(look.generation) > 0 ? `第${look.generation}代` : '',
    look.stage?.label || '',
    look.lengthText || ''
  ].filter(Boolean)
  return bits.join(' · ')
}

function FishShow({ snap, size = 'md' }) {
  const pack = packOf(snap?.species)
  const look = lookFromSnapshot(snap)
  const art = look.art === 'b' ? 'b' : 'a'
  const wide = !!pack.wide
  const shape = pack.shape || 'fish'
  const disc = shape === 'ray' || shape === 'turtle'
  const cichlid = shape === 'cichlid'
  const angel = shape === 'angel'
  const shark = shape === 'shark'
  const koi = shape === 'koi'
  const w = size === 'lg' ? (disc ? 280 : koi ? 300 : shark ? 320 : angel ? 200 : cichlid ? 260 : wide ? 340 : 220) : size === 'sm' ? (disc ? 72 : wide ? 82 : 56) : disc ? 118 : koi ? 140 : shark ? 148 : angel ? 86 : cichlid ? 110 : wide ? 140 : 92
  const h = size === 'lg' ? (disc ? 160 : koi ? 150 : shark ? 148 : angel ? 210 : cichlid ? 150 : wide ? 120 : 110) : size === 'sm' ? (disc ? 40 : wide ? 30 : 26) : disc ? 68 : koi ? 70 : shark ? 68 : angel ? 90 : cichlid ? 62 : wide ? 52 : 44
  return (
    <FishSprite
      src={pack[art]}
      variant={art}
      wide={wide}
      shape={shape}
      width={w}
      height={h}
      parts={look.parts}
    />
  )
}

function SwapSeat({ title, name, snap, empty }) {
  return (
    <div className="flex-1 min-w-0 rounded-xl bg-black/40 border border-gray-700 p-3">
      <p className="text-xs text-gray-400">{title}</p>
      <p className="text-sm text-cyan-100 truncate">{name || '—'}</p>
      <div className="mt-2 h-28 flex items-center justify-center overflow-hidden">
        {snap ? <FishShow snap={snap} /> : <p className="text-xs text-gray-500 text-center">{empty}</p>}
      </div>
      {snap ? <p className="text-[11px] text-gray-400 mt-1 leading-snug">{fishLine(snap)}</p> : null}
    </div>
  )
}

export default function FishSwap() {
  const navigate = useNavigate()
  const { swapId } = useParams()
  const user = getCurrentUser() || ''
  const [tick, setTick] = useState(0)
  const [pickId, setPickId] = useState('')
  const [message, setMessage] = useState('')

  const refresh = () => setTick((n) => n + 1)

  useRealtimeKeys(['jiameng_fish_swaps', 'jiameng_pets', 'jiameng_equipped_effects'], refresh)

  useEffect(() => {
    refresh()
  }, [])

  const live = useMemo(() => getOpenFishSwaps(user), [user, tick])
  const detail = useMemo(() => (swapId ? getFishSwap(swapId) : null), [swapId, tick])
  const mine = useMemo(() => getTankRoster(user), [user, tick])

  const offers = useMemo(
    () => mine.filter((f) => canTradeTankFish(f)),
    [mine]
  )

  if (swapId && !detail) {
    return (
      <div className="max-w-3xl mx-auto text-cn-parchment py-10 text-center">
        <p className="text-gray-400">找不到這筆交換</p>
        <button type="button" className="mt-4 text-cyan-300" onClick={() => navigate('/fish-swap')}>
          回交換列表
        </button>
      </div>
    )
  }

  if (detail) {
    const snap = detail.pet || {}
    const offerSnap = detail.offerPet || null
    const open = detail.status === 'open'
    const pending = detail.status === 'pending' && !!offerSnap
    const own = detail.seller === user
    const asTaker = detail.taker === user
    const myConfirmed = own ? !!detail.sellerConfirmed : asTaker ? !!detail.takerConfirmed : false
    const theirConfirmed = own ? !!detail.takerConfirmed : asTaker ? !!detail.sellerConfirmed : false
    return (
      <div className="max-w-2xl mx-auto text-cn-parchment pb-10">
        <button type="button" className="text-sm text-cyan-300 mb-4" onClick={() => navigate('/fish-swap')}>
          ← 全部交換
        </button>
        <div className="rounded-2xl border border-cyan-800/50 bg-gray-900/70 p-4 sm:p-6">
          <div className="flex flex-col sm:flex-row gap-3">
            <SwapSeat title="掛出" name={getDisplayNameForAccount(detail.seller)} snap={snap} />
            <SwapSeat
              title="來換"
              name={offerSnap ? getDisplayNameForAccount(detail.taker) : ''}
              snap={offerSnap}
              empty="還沒有人放上魚"
            />
          </div>
          <p className="text-sm text-cyan-200 mt-3">不限種類，免費交換。雙方都把魚放上桌後，兩邊都要按確認才會換走。</p>
          {!open && !pending && (
            <p className="mt-3 text-sm text-amber-200">
              {detail.status === 'done'
                ? `已與 ${getDisplayNameForAccount(detail.taker)} 交換完成`
                : '已取消，魚已退回'}
            </p>
          )}
          {pending && (
            <p className="mt-3 text-sm text-amber-100">
              {myConfirmed && theirConfirmed
                ? '雙方已確認'
                : myConfirmed
                  ? '你已確認，等對方也按確認'
                  : theirConfirmed
                    ? '對方已確認，等你按確認'
                    : '雙方魚都在桌上，請按確認交換'}
            </p>
          )}
          {open && own && (
            <button
              type="button"
              className="mt-4 px-4 py-2 rounded bg-gray-700 text-sm"
              onClick={() => {
                const r = cancelFishSwap(detail.id, user)
                setMessage(r.success ? '已取消，魚已回缸' : r.message || '取消失敗')
                if (r.success) navigate('/fish-swap')
                refresh()
              }}
            >
              取消掛出
            </button>
          )}
          {pending && own && (
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={myConfirmed}
                className="px-4 py-2 rounded bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 text-white text-sm"
                onClick={() => {
                  const r = confirmFishSwap(detail.id, user)
                  setMessage(r.success ? (r.waiting ? r.message : '交換完成，魚已進缸') : r.message || '確認失敗')
                  if (r.success && !r.waiting) navigate('/my-pets')
                  refresh()
                }}
              >
                {myConfirmed ? '已確認' : '確認交換'}
              </button>
              <button
                type="button"
                className="px-4 py-2 rounded bg-gray-700 text-sm"
                onClick={() => {
                  const r = rejectFishSwapOffer(detail.id, user)
                  setMessage(r.success ? '已退回對方的魚，仍掛著你的魚' : r.message || '退回失敗')
                  setPickId('')
                  refresh()
                }}
              >
                退回對方的魚
              </button>
              <button
                type="button"
                className="px-4 py-2 rounded bg-gray-800 text-sm"
                onClick={() => {
                  const r = cancelFishSwap(detail.id, user)
                  setMessage(r.success ? '已取消，雙方魚已回缸' : r.message || '取消失敗')
                  if (r.success) navigate('/fish-swap')
                  refresh()
                }}
              >
                取消掛出
              </button>
            </div>
          )}
          {pending && asTaker && (
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={myConfirmed}
                className="px-4 py-2 rounded bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 text-white text-sm"
                onClick={() => {
                  const r = confirmFishSwap(detail.id, user)
                  setMessage(r.success ? (r.waiting ? r.message : '交換完成，魚已進缸') : r.message || '確認失敗')
                  if (r.success && !r.waiting) navigate('/my-pets')
                  refresh()
                }}
              >
                {myConfirmed ? '已確認' : '確認交換'}
              </button>
              <button
                type="button"
                className="px-4 py-2 rounded bg-gray-700 text-sm"
                onClick={() => {
                  const r = withdrawFishSwapOffer(detail.id, user)
                  setMessage(r.success ? '已收回，魚已回缸' : r.message || '收回失敗')
                  setPickId('')
                  refresh()
                }}
              >
                收回我的魚
              </button>
            </div>
          )}
          {pending && !own && !asTaker && (
            <p className="mt-4 text-sm text-amber-200">已經有人放上魚，這筆正在等雙方確認。</p>
          )}
          {open && !own && (
            <div className="mt-4">
              {offers.length === 0 ? (
                <p className="text-sm text-amber-200">你沒有可拿來換的魚。</p>
              ) : (
                <>
                  <p className="text-xs text-gray-400 mb-2">先選一隻魚放上桌，不限種類；放上後雙方都要再按確認才會換走。</p>
                  <ul className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {offers.map((fish) => {
                      const app = getPetAppearance(user, fish.id, fish.itemId, fish.key)
                      const nick = String(getUserPets(user).names?.[fish.id] || '').trim()
                      const species = getFishSpeciesName(fish)
                      const pack = packOf(fish.key)
                      const art = app.art === 'b' ? 'b' : 'a'
                      const shape = pack.shape || 'fish'
                      const disc = shape === 'ray' || shape === 'turtle'
                      return (
                        <li key={fish.id}>
                          <label className={`flex flex-col items-center gap-1 rounded-lg border px-2 py-2 cursor-pointer ${pickId === fish.id ? 'border-emerald-400 bg-emerald-950/40' : 'border-gray-700'}`}>
                            <input
                              type="radio"
                              name="swap-offer"
                              className="sr-only"
                              checked={pickId === fish.id}
                              onChange={() => setPickId(fish.id)}
                            />
                            <FishSprite
                              src={pack[art]}
                              variant={art}
                              wide={!!pack.wide}
                              shape={shape}
                              width={disc ? 72 : pack.wide ? 82 : 56}
                              height={disc ? 40 : pack.wide ? 30 : 26}
                              parts={app.parts}
                            />
                            <span className="text-[11px] text-cyan-100 text-center leading-snug">
                              {nick || species}
                              {app.gender ? ` · ${genderLabel(app.gender)}` : ''}
                            </span>
                            <span className="text-[10px] text-gray-500">{species}</span>
                          </label>
                        </li>
                      )
                    })}
                  </ul>
                  <button
                    type="button"
                    disabled={!pickId}
                    className="mt-3 px-4 py-2 rounded bg-cyan-800 hover:bg-cyan-700 disabled:opacity-40 text-white text-sm"
                    onClick={() => {
                      const r = offerFishSwap(detail.id, user, pickId)
                      setMessage(r.success ? '已放上魚，等雙方按確認交換' : r.message || '放上失敗')
                      refresh()
                    }}
                  >
                    放上魚
                  </button>
                </>
              )}
            </div>
          )}
          {message && <p className="text-sm text-emerald-200 mt-2">{message}</p>}
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-3xl mx-auto text-cn-parchment pb-8">
      <h1 className="text-2xl sm:text-3xl font-bold text-cn-gold font-serif">魚類交換</h1>
      <p className="text-gray-400 text-sm mt-1">掛上自己的魚，別人可拿任何種類來換。雙方放上魚後，兩邊都要按確認才會換走。</p>
      {live.length === 0 ? (
        <p className="text-gray-500 mt-8 text-center">目前沒有掛出的魚，到「我的寵物」可掛上交換。</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {live.map((row) => {
            const snap = row.pet || {}
            return (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => navigate(`/fish-swap/${row.id}`)}
                  className="w-full text-left rounded-xl border border-cyan-800/40 bg-gray-900/50 p-3 flex gap-3 items-center hover:border-cyan-500/60"
                >
                  <div className="shrink-0 w-28 h-16 flex items-center justify-center rounded-lg bg-black/30 border border-gray-700 overflow-hidden">
                    <FishShow snap={snap} />
                  </div>
                  {row.offerPet ? (
                    <div className="shrink-0 w-28 h-16 flex items-center justify-center rounded-lg bg-black/30 border border-emerald-800/50 overflow-hidden">
                      <FishShow snap={row.offerPet} />
                    </div>
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <p className="text-cyan-100 font-medium truncate">{row.itemName}</p>
                    <p className="text-xs text-gray-400 mt-0.5">
                      {getFishSpeciesName({ key: row.species, itemId: snap.itemId })} · {getDisplayNameForAccount(row.seller)}
                      {row.seller === user ? ' · 我掛的' : ''}
                      {row.status === 'pending' ? ' · 等雙方確認' : ''}
                    </p>
                  </div>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
