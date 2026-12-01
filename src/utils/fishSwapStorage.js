import { isGuestAccount } from './guestAuth'
import { isLoongSpecies } from './fishSkinStorage'
import { attachLiveFish, canTradeTankFish, getTankRoster, removeLiveFish } from './petStorage'
import { syncKeyToSupabase } from './supabaseSync'

export const FISH_SWAP_STORAGE_KEY = 'jiameng_fish_swaps'

const persist = (rows) => {
  const val = JSON.stringify(rows)
  localStorage.setItem(FISH_SWAP_STORAGE_KEY, val)
  syncKeyToSupabase(FISH_SWAP_STORAGE_KEY, val)
}

const isLive = (row) => row?.status === 'open' || row?.status === 'pending'

const guestsOk = (seller, viewer) => {
  const me = String(viewer || '').trim()
  const them = String(seller || '')
  if (isGuestAccount(them) && them !== me) return false
  if (isGuestAccount(me) && them !== me) return false
  return true
}

export function getFishSwaps() {
  try {
    const data = localStorage.getItem(FISH_SWAP_STORAGE_KEY)
    return data ? JSON.parse(data) : []
  } catch (e) {
    return []
  }
}

export function getFishSwap(id) {
  return getFishSwaps().find((row) => row.id === id) || null
}

export function getOpenFishSwaps(viewer) {
  const me = String(viewer || '').trim()
  return getFishSwaps()
    .filter((row) => {
      if (!isLive(row)) return false
      if (!guestsOk(row.seller, me)) return false
      if (row.status === 'pending') return row.seller === me || row.taker === me
      return true
    })
    .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''))
}

export function createFishSwap({ seller, pet, itemName }) {
  const user = String(seller || '').trim()
  if (!user || !pet) return { success: false, message: '資料不完整' }
  if (isLoongSpecies(pet.species || pet.key) || pet.shape === 'loong') {
    return { success: false, message: '神話寵物不能交換' }
  }
  const species = String(pet.species || '').trim()
  if (!species) return { success: false, message: '魚種不明' }
  const now = Date.now()
  const row = {
    id: `swap_${now}_${Math.random().toString(36).slice(2, 9)}`,
    seller: user,
    pet,
    species,
    itemName: String(itemName || '魚').trim() || '魚',
    status: 'open',
    createdAt: new Date(now).toISOString(),
    taker: '',
    offerPet: null,
    sellerConfirmed: false,
    takerConfirmed: false,
    completedAt: null
  }
  persist([...getFishSwaps(), row])
  return { success: true, swap: row }
}

function returnOffer(row) {
  if (row?.offerPet && row.taker) attachLiveFish(row.taker, row.offerPet)
}

export function cancelFishSwap(swapId, username) {
  const user = String(username || '').trim()
  if (!user) return { success: false, message: '請先登入' }
  const rows = getFishSwaps()
  const i = rows.findIndex((row) => row.id === swapId)
  if (i < 0) return { success: false, message: '找不到這筆交換' }
  const row = rows[i]
  if (!isLive(row)) return { success: false, message: '這筆交換已結束' }
  if (row.seller !== user) return { success: false, message: '只能取消自己掛上的魚' }
  returnOffer(row)
  attachLiveFish(user, row.pet)
  const next = [...rows]
  next[i] = {
    ...row,
    status: 'cancelled',
    offerPet: null,
    taker: '',
    sellerConfirmed: false,
    takerConfirmed: false,
    completedAt: new Date().toISOString()
  }
  persist(next)
  return { success: true, swap: next[i] }
}

export function offerFishSwap(swapId, username, slotId) {
  const user = String(username || '').trim()
  if (!user) return { success: false, message: '請先登入' }
  const rows = getFishSwaps()
  const i = rows.findIndex((row) => row.id === swapId)
  if (i < 0) return { success: false, message: '找不到這筆交換' }
  const row = rows[i]
  if (row.status !== 'open') return { success: false, message: row.offerPet ? '已經有人放上魚了' : '這筆交換已結束' }
  if (row.seller === user) return { success: false, message: '不能跟自己交換' }
  if (!guestsOk(row.seller, user)) return { success: false, message: '訪客與正式帳號不能互換' }
  const offer = getTankRoster(user).find((f) => f.id === slotId)
  if (!offer) return { success: false, message: '請選擇要拿來換的魚' }
  if (!canTradeTankFish(offer)) return { success: false, message: '請選擇要拿來換的魚' }
  const removed = removeLiveFish(user, offer.id)
  if (!removed.success) return removed
  const next = [...rows]
  next[i] = {
    ...row,
    status: 'pending',
    taker: user,
    offerPet: removed.snapshot,
    sellerConfirmed: false,
    takerConfirmed: false
  }
  persist(next)
  return { success: true, swap: next[i] }
}

export function withdrawFishSwapOffer(swapId, username) {
  const user = String(username || '').trim()
  if (!user) return { success: false, message: '請先登入' }
  const rows = getFishSwaps()
  const i = rows.findIndex((row) => row.id === swapId)
  if (i < 0) return { success: false, message: '找不到這筆交換' }
  const row = rows[i]
  if (row.status !== 'pending' || !row.offerPet) return { success: false, message: '目前沒有放上的魚' }
  if (row.taker !== user) return { success: false, message: '只能收回自己放上的魚' }
  returnOffer(row)
  const next = [...rows]
  next[i] = {
    ...row,
    status: 'open',
    taker: '',
    offerPet: null,
    sellerConfirmed: false,
    takerConfirmed: false
  }
  persist(next)
  return { success: true, swap: next[i] }
}

export function rejectFishSwapOffer(swapId, username) {
  const user = String(username || '').trim()
  if (!user) return { success: false, message: '請先登入' }
  const rows = getFishSwaps()
  const i = rows.findIndex((row) => row.id === swapId)
  if (i < 0) return { success: false, message: '找不到這筆交換' }
  const row = rows[i]
  if (row.status !== 'pending' || !row.offerPet) return { success: false, message: '目前沒有對方放上的魚' }
  if (row.seller !== user) return { success: false, message: '只能退回別人放上你掛單的魚' }
  returnOffer(row)
  const next = [...rows]
  next[i] = {
    ...row,
    status: 'open',
    taker: '',
    offerPet: null,
    sellerConfirmed: false,
    takerConfirmed: false
  }
  persist(next)
  return { success: true, swap: next[i] }
}

function settle(row) {
  const toTaker = attachLiveFish(row.taker, row.pet)
  if (!toTaker.success) {
    return { success: false, message: toTaker.message || '對方寵物欄已滿，魚先留在交換桌' }
  }
  const toSeller = attachLiveFish(row.seller, row.offerPet)
  if (!toSeller.success) {
    attachLiveFish(row.taker, row.offerPet)
    attachLiveFish(row.seller, row.pet)
    return { success: false, message: toSeller.message || '交換失敗，雙方魚已退回' }
  }
  return { success: true }
}

export function confirmFishSwap(swapId, username) {
  const user = String(username || '').trim()
  if (!user) return { success: false, message: '請先登入' }
  const rows = getFishSwaps()
  const i = rows.findIndex((row) => row.id === swapId)
  if (i < 0) return { success: false, message: '找不到這筆交換' }
  const row = rows[i]
  if (row.status !== 'pending' || !row.offerPet || !row.taker) {
    return { success: false, message: '要雙方都放上魚，才能確認交換' }
  }
  const asSeller = row.seller === user
  const asTaker = row.taker === user
  if (!asSeller && !asTaker) return { success: false, message: '這筆交換不是你的' }
  let sellerConfirmed = !!row.sellerConfirmed
  let takerConfirmed = !!row.takerConfirmed
  if (asSeller) {
    if (sellerConfirmed) return { success: true, swap: row, waiting: true, message: '你已確認，等對方按確認' }
    sellerConfirmed = true
  }
  if (asTaker) {
    if (takerConfirmed) return { success: true, swap: row, waiting: true, message: '你已確認，等對方按確認' }
    takerConfirmed = true
  }
  if (sellerConfirmed && takerConfirmed) {
    const done = settle(row)
    if (!done.success) return done
    const next = [...rows]
    next[i] = {
      ...row,
      status: 'done',
      sellerConfirmed: true,
      takerConfirmed: true,
      completedAt: new Date().toISOString()
    }
    persist(next)
    return { success: true, swap: next[i] }
  }
  const next = [...rows]
  next[i] = { ...row, sellerConfirmed, takerConfirmed }
  persist(next)
  return { success: true, swap: next[i], waiting: true, message: '已確認，等對方也按確認才會換走' }
}
