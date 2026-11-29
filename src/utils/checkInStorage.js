// 每日簽到儲存：獎勵設定（每日 1–31 格）、使用者簽到紀錄
import { syncKeyToSupabase } from './supabaseSync'
import { FISH_POTION_WORM_ID, FISH_SLOT_EXPAND_ITEM_ID } from './itemStorage'
const REWARD_CONFIG_KEY = 'jiameng_checkin_rewards'
const CHECKIN_RECORDS_KEY = 'jiameng_checkin_records'

function rewriteRewardText(s) {
  return String(s || '')
    .replace(/魚隻擴充欄/g, '紅蟲')
    .replace(/魚隻擴充/g, '紅蟲')
    .replace(/彈幕道具/g, '紅蟲')
    .replace(/彈幕/g, '紅蟲')
    .replace(/佳盟幣/g, '毓承幣')
}

function isDanmuReward(row) {
  const id = String(row?.rewardItemId || '')
  const desc = String(row?.rewardDescription || '')
  return /danmu/i.test(id) || /彈幕/.test(desc)
}

const defaultCoin = (day) => Math.min(10 + day, 50) * 25

const defaultDayReward = (day) => ({
  rewardType: 'jiameng_coin',
  rewardAmount: defaultCoin(day),
  rewardDescription: `${defaultCoin(day)} 毓承幣`
})

function migrateDayReward(day, raw, { scaleCoins } = {}) {
  const base = raw && typeof raw === 'object' ? raw : defaultDayReward(day)
  const next = { ...base }
  if (
    next.rewardItemId === FISH_SLOT_EXPAND_ITEM_ID ||
    next.rewardItemId === 'fish_slot_expand' ||
    (next.rewardType === 'item' && isDanmuReward(next))
  ) {
    next.rewardType = 'item'
    next.rewardItemId = FISH_POTION_WORM_ID
    const qty = Math.max(1, Number(next.rewardAmount) || 1)
    next.rewardAmount = qty
    next.rewardDescription = `紅蟲 x${qty}`
  } else if (scaleCoins && next.rewardType === 'jiameng_coin') {
    const amt = Math.max(0, Number(next.rewardAmount) || 0)
    next.rewardAmount = amt * 25
    next.rewardDescription = `${next.rewardAmount} 毓承幣`
  } else {
    next.rewardDescription = rewriteRewardText(next.rewardDescription)
  }
  return next
}

function persistRewardConfig(config) {
  const val = JSON.stringify({ ...config, coinTimes25: 1 })
  localStorage.setItem(REWARD_CONFIG_KEY, val)
  syncKeyToSupabase(REWARD_CONFIG_KEY, val)
}

// 取得整月（1–31 格）獎勵設定
export const getRewardConfig = () => {
  try {
    const data = localStorage.getItem(REWARD_CONFIG_KEY)
    const parsed = data ? JSON.parse(data) : { days: {} }
    const scaleCoins = parsed.coinTimes25 !== 1
    const days = {}
    let changed = scaleCoins
    for (let d = 1; d <= 31; d++) {
      const src = parsed.days?.[d]
      const next = migrateDayReward(d, src || defaultDayReward(d), { scaleCoins: scaleCoins && !!src })
      days[d] = next
      if (JSON.stringify(next) !== JSON.stringify(src || {})) changed = true
    }
    const out = { days, coinTimes25: 1 }
    if (changed) persistRewardConfig(out)
    return out
  } catch (e) {
    console.error('getRewardConfig error', e)
    const defaultConfig = { days: {} }
    for (let d = 1; d <= 31; d++) defaultConfig.days[d] = defaultDayReward(d)
    return defaultConfig
  }
}

// 儲存獎勵設定（管理員）
export const setRewardConfig = (config) => {
  try {
    const next = { days: { ...(config.days || {}) } }
    for (let d = 1; d <= 31; d++) {
      next.days[d] = migrateDayReward(d, next.days[d] || defaultDayReward(d))
    }
    persistRewardConfig(next)
    return { success: true }
  } catch (e) {
    console.error('setRewardConfig error', e)
    return { success: false, message: '儲存失敗' }
  }
}

// 取得某使用者所有簽到日期 { 'YYYY-MM-DD': true }
export const getCheckInRecords = (username) => {
  try {
    const data = localStorage.getItem(CHECKIN_RECORDS_KEY)
    const all = data ? JSON.parse(data) : {}
    return all[username] || {}
  } catch (e) {
    console.error('getCheckInRecords error', e)
    return {}
  }
}

// 是否已在某日簽到
export const hasCheckedIn = (username, dateStr) => {
  const records = getCheckInRecords(username)
  return !!records[dateStr]
}

// 簽到：寫入紀錄並回傳該日獎勵設定（由頁面負責發放毓承幣/道具與寫入交易紀錄）
export const performCheckIn = (username, dateStr) => {
  try {
    const records = getCheckInRecords(username)
    if (records[dateStr]) {
      return { success: false, message: '當日已簽到過' }
    }
    const day = parseInt(dateStr.split('-')[2], 10)
    if (day < 1 || day > 31) {
      return { success: false, message: '日期無效' }
    }
    const config = getRewardConfig()
    const reward = config.days[day] || defaultDayReward(day)

    const data = localStorage.getItem(CHECKIN_RECORDS_KEY)
    const all = data ? JSON.parse(data) : {}
    if (!all[username]) all[username] = {}
    all[username][dateStr] = true
    const val = JSON.stringify(all)
    localStorage.setItem(CHECKIN_RECORDS_KEY, val)
    syncKeyToSupabase(CHECKIN_RECORDS_KEY, val)

    return { success: true, reward, day }
  } catch (e) {
    console.error('performCheckIn error', e)
    return { success: false, message: '簽到失敗' }
  }
}
