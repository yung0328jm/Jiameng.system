import { rollFishMorph } from './fishMorphs'

export const ADMIN_PET_ACCOUNT = 'jiameng.system'

export function isAdminGiftAccount(username) {
  const acc = String(username || '').trim()
  return acc === ADMIN_PET_ACCOUNT || acc === 'jiameng.system'
}
export const ADMIN_GIFT_GLOW_ID = 'fish-gift-cn-loong-glow'
export const ADMIN_GIFT_WHITE_ID = 'fish-gift-cn-loong-white'
const FISH_CN_DRAGON_ITEM_ID = 'fish_cn_dragon'

const MAX_SLOTS = 50
const ADULT_MEALS = 45

function adultRec(morph, gender) {
  return {
    itemId: FISH_CN_DRAGON_ITEM_ID,
    species: 'cn_dragon',
    gender,
    growable: true,
    generation: 0,
    pretty: true,
    meals: ADULT_MEALS,
    today: 0,
    day: '',
    lastCountAt: 0,
    hueMin: 0,
    hueMax: 24,
    satMin: 0.08,
    satMax: 0.45,
    briMin: 1.05,
    briMax: 1.32,
    hue: 10,
    sat: 0.22,
    bri: 1.18,
    morph,
    loongGift: true,
    loongXp: 48,
    loongToday: 0,
    loongDay: '',
    loongLastAt: 0,
    pregnant: false,
    pregnantAt: 0,
    courtshipAt: 0,
    courtshipHeld: 0,
    courtshipMate: '',
    lastBirthAt: 0,
    births: 0,
    wormDay: '',
    wormToday: 0
  }
}

const GIFTS = [
  {
    id: ADMIN_GIFT_GLOW_ID,
    name: '發光巨體中國龍',
    gender: 'm',
    variant: 'a',
    gene: {
      bodyColor: 'gold',
      tailColor: 'gold',
      markColor: 'gold',
      bodyShade: 'pale',
      tailShade: 'pale',
      markShade: 'mid',
      shine: 2,
      pattern: 'solid',
      glow: 2,
      size: 1.32,
      length: 1.18,
      girth: 1.08
    }
  },
  {
    id: ADMIN_GIFT_WHITE_ID,
    name: '白色中國龍',
    gender: 'f',
    variant: 'a',
    gene: {
      bodyColor: 'white',
      tailColor: 'white',
      markColor: 'white',
      bodyShade: 'pale',
      tailShade: 'pale',
      markShade: 'pale',
      shine: 2,
      pattern: 'solid',
      glow: 0,
      size: 1,
      length: 1,
      girth: 1
    }
  }
]

export function applyAdminDragonGifts(row) {
  const cur = row && typeof row === 'object' ? row : {}
  const removed = cur.removed && typeof cur.removed === 'object' ? cur.removed : {}
  const owned = Array.isArray(cur.owned) ? [...cur.owned] : []
  const growth = { ...(cur.growth && typeof cur.growth === 'object' ? cur.growth : {}) }
  const names = { ...(cur.names && typeof cur.names === 'object' ? cur.names : {}) }
  const live = new Set(owned.map((o) => String(o?.id || '')))
  let dirty = false
  GIFTS.forEach((g) => {
    if (removed[g.id] || live.has(g.id) || owned.length >= MAX_SLOTS) return
    const morph = rollFishMorph('cn_dragon', {
      gene: g.gene,
      seed: `admin-gift:${g.id}`,
      stable: true,
      fry: false
    })
    growth[g.id] = adultRec(morph, g.gender)
    names[g.id] = g.name
    owned.push({
      id: g.id,
      itemId: FISH_CN_DRAGON_ITEM_ID,
      key: 'cn_dragon',
      born: false,
      variant: g.variant,
      addedAt: '2026-11-29T08:00:00.000Z'
    })
    live.add(g.id)
    dirty = true
  })
  if (!dirty) return cur
  return {
    ...cur,
    owned,
    ownedMigrated: true,
    growth,
    names,
    updatedAt: new Date().toISOString()
  }
}
