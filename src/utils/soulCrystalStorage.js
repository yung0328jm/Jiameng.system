import { geneFromMorph } from './fishMorphs'
import { syncKeyToSupabase } from './supabaseSync'

export const SOUL_PAYOUT_KEY = 'jiameng_soul_payout'
export const SOUL_RECIPE_KEY = 'jiameng_soul_recipes'

export const SOUL_CRYSTAL_TYPE = 'soul_crystal'
export const SHOP_CAT_SOUL = '魂晶'
export const SOUL_GLOW_ID = 'soul_glow'
export const SOUL_GLOW_RARE_ID = 'soul_glow_rare'
export const SOUL_LINE_ID = 'soul_lineage'
export const FISH_SOUL_DRAGON_EGG_ID = 'fish_soul_dragon_egg'

const SPECIES_NAMES = {
  betta: '鬥魚',
  guppy: '孔雀魚',
  gar: '雀鱔',
  genghis: '成吉思汗',
  koi_platinum: '白金蝴蝶龍鯉',
  redtail_cat: '招財貓',
  arowana: '龍魚',
  ray_crown: '皇冠魟',
  ray_albino: '黃冠白子魟',
  arapaima: '巨骨蛇魚',
  turtle_slider: '巴西龜',
  turtle_pig: '豬鼻龜',
  turtle_map: '地圖龜',
  payara: '巨爆牙魚',
  tigerfish: '魚虎',
  flowerhorn: '羅漢魚',
  angelfish: '神仙魚',
  cn_dragon: '中國神話龍'
}

const SPECIES_KEYS = Object.keys(SPECIES_NAMES)

function soulSpeciesKey(species) {
  const key = String(species || '').trim()
  if (key === 'arowana_blue') return 'arowana'
  if (SPECIES_NAMES[key]) return key
  return 'betta'
}

export function soulCrystalId(species) {
  return `soul_${soulSpeciesKey(species)}`
}

function shopItem(row) {
  return {
    ...row,
    price: 0,
    isHidden: true,
    category: row.category || SHOP_CAT_SOUL,
    createdAt: '2026-12-01T00:00:00.000Z'
  }
}

export const SOUL_SHOP_ITEMS = [
  ...SPECIES_KEYS.map((key) => shopItem({
    id: soulCrystalId(key),
    name: `${SPECIES_NAMES[key]}魂晶`,
    type: SOUL_CRYSTAL_TYPE,
    soulSpecies: key,
    description: `放生「繁殖出來」的${SPECIES_NAMES[key]}獲得。商城買來直接放生沒有。`,
    icon: '💠'
  })),
  shopItem({
    id: SOUL_GLOW_ID,
    name: '靈輝',
    type: SOUL_CRYSTAL_TYPE,
    description: '放生「微光」魚獲得。稀有發光給的是稀輝，不是這個。',
    icon: '✨'
  }),
  shopItem({
    id: SOUL_GLOW_RARE_ID,
    name: '稀輝',
    type: SOUL_CRYSTAL_TYPE,
    description: '放生「稀有發光」魚獲得。微光只給靈輝，不會出稀輝。',
    icon: '🌟'
  }),
  shopItem({
    id: SOUL_LINE_ID,
    name: '血脈晶',
    type: SOUL_CRYSTAL_TYPE,
    description: '放生有繁育代數的魚獲得，數量等於代數（1代×1、20代×20）。',
    icon: '🧬'
  }),
  shopItem({
    id: FISH_SOUL_DRAGON_EGG_ID,
    name: '中國神話龍蛋',
    type: 'fish_skin',
    fishKey: 'cn_dragon',
    category: '活體',
    description: '魂晶配方兌換。孵化後進入我的寵物，再放入魚缸。',
    icon: '🥚',
    image: '/images/cn-dragon-a.png'
  })
]

export const SOUL_RECIPES = [
  {
    id: 'dragon_egg',
    name: '中國神話龍蛋',
    detail: '魂晶材料另加金框活魚當祭材，不限魚種。金框也可以放生拆魂晶。',
    hatch: true,
    liveGold: 2,
    cost: [
      { itemId: soulCrystalId('cn_dragon'), qty: 6 },
      { itemId: SOUL_GLOW_RARE_ID, qty: 2 },
      { itemId: SOUL_LINE_ID, qty: 8 },
      { itemId: soulCrystalId('betta'), qty: 6 },
      { itemId: soulCrystalId('arowana'), qty: 3 }
    ],
    rewardId: FISH_SOUL_DRAGON_EGG_ID
  }
]

function isBredFish(rec, extra = {}) {
  const gen = Math.max(0, Math.floor(Number(rec?.generation) || 0))
  if (gen >= 1) return true
  if (extra.born === true) return true
  return false
}

function lineageSoulQty(rec) {
  const gen = Math.max(0, Math.floor(Number(rec?.generation) || 0))
  if (gen < 1) return 0
  return Math.min(20, gen)
}

export const SOUL_PAYOUT_FIELDS = [
  { key: 'species', label: '魚種晶' },
  { key: 'glow', label: '靈輝' },
  { key: 'rare', label: '稀輝' },
  { key: 'line', label: '血脈晶' }
]

export const DEFAULT_SOUL_PAYOUT = {
  white: { species: 0, glow: 0, rare: 0, line: 0, lineGen: false },
  green: { species: 1, glow: 0, rare: 0, line: 0, lineGen: true },
  blue: { species: 2, glow: 1, rare: 0, line: 0, lineGen: true },
  red: { species: 3, glow: 1, rare: 1, line: 0, lineGen: true },
  gold: { species: 5, glow: 2, rare: 2, line: 0, lineGen: true }
}

function clampPayoutQty(n) {
  return Math.max(0, Math.min(99, Math.floor(Number(n) || 0)))
}

function normalizePayoutRow(row, fallback) {
  const base = fallback && typeof fallback === 'object' ? fallback : DEFAULT_SOUL_PAYOUT.white
  const src = row && typeof row === 'object' ? row : {}
  return {
    species: clampPayoutQty(src.species ?? base.species),
    glow: clampPayoutQty(src.glow ?? base.glow),
    rare: clampPayoutQty(src.rare ?? base.rare),
    line: clampPayoutQty(src.line ?? base.line),
    lineGen: src.lineGen == null ? !!base.lineGen : !!src.lineGen
  }
}

export function getSoulPayoutConfig() {
  let stored = {}
  try {
    const raw = typeof localStorage !== 'undefined' && localStorage.getItem(SOUL_PAYOUT_KEY)
    stored = raw ? JSON.parse(raw) : {}
  } catch (_) {
    stored = {}
  }
  const src = stored && typeof stored === 'object' ? stored : {}
  const out = {}
  Object.keys(PET_QUALITY).forEach((id) => {
    out[id] = normalizePayoutRow(src[id], DEFAULT_SOUL_PAYOUT[id])
  })
  return out
}

export function saveSoulPayoutConfig(next) {
  const out = {}
  Object.keys(PET_QUALITY).forEach((id) => {
    out[id] = normalizePayoutRow(next?.[id], DEFAULT_SOUL_PAYOUT[id])
  })
  try {
    const val = JSON.stringify(out)
    localStorage.setItem(SOUL_PAYOUT_KEY, val)
    syncKeyToSupabase(SOUL_PAYOUT_KEY, val)
    return { success: true, config: out }
  } catch (_) {
    return { success: false, message: '儲存失敗' }
  }
}

export const PET_QUALITY = {
  white: { id: 'white', label: '凡品', hint: '商城魚／0 代，放生幾乎沒魂晶' },
  green: { id: 'green', label: '良品', hint: '繁殖但無光也無花紋，成魚才出框' },
  blue: { id: 'blue', label: '稀有', hint: '微光或花紋／雙色，達標後約 40% 才出藍框' },
  red: { id: 'red', label: '史詩', hint: '發光達標後約 15% 才出紅框，沒過就是藍' },
  gold: { id: 'gold', label: '傳說', hint: '發光＋花紋＋雙色達標後約 5% 出金框，沒過就是紅' }
}

export const PET_QUALITY_HIDDEN = { id: 'hidden', label: '', hint: '成魚才會顯品質' }

export const QUALITY_PROMOTE_CHANCE = {
  blue: 0.4,
  red: 0.15,
  gold: 0.05
}

const QUALITY_FALLBACK = {
  gold: 'red',
  red: 'blue',
  blue: 'green'
}

export const PET_QUALITY_FRAME = {
  hidden: 'border-gray-700/80 bg-gray-900/50',
  white: 'border-gray-200/80 bg-gray-900/55 shadow-[inset_0_0_0_1px_rgba(226,232,240,0.35)]',
  green: 'border-emerald-400 bg-emerald-950/30 shadow-[0_0_10px_rgba(52,211,153,0.18)]',
  blue: 'border-sky-400 bg-sky-950/30 shadow-[0_0_10px_rgba(56,189,248,0.22)]',
  red: 'border-rose-500 bg-rose-950/30 shadow-[0_0_12px_rgba(244,63,94,0.22)]',
  gold: 'border-amber-300 bg-amber-950/35 shadow-[0_0_14px_rgba(251,191,36,0.35)]'
}

function qualityGene(rec) {
  const morph = rec?.morph
  const packed = morph?.gene && typeof morph.gene === 'object' ? morph.gene : null
  const g = packed?.bodyColor ? packed : (morph ? geneFromMorph(morph) : null)
  return g && typeof g === 'object' ? g : {}
}

export function petQualityPotential(rec, extra = {}) {
  if (!isBredFish(rec, extra)) return PET_QUALITY.white
  const g = qualityGene(rec)
  const glow = Math.max(0, Math.min(2, Math.floor(Number(g.glow ?? rec?.morph?.glow) || 0)))
  const pattern = String(g.pattern || rec?.morph?.overlay || 'solid')
  const fancy = pattern && pattern !== 'solid'
  const body = String(g.bodyColor || rec?.morph?.color || '')
  const tail = String(g.tailColor || body)
  const twoTone = !!body && !!tail && body !== tail
  const rareLook = fancy || twoTone
  if (glow >= 2 && fancy && twoTone) return PET_QUALITY.gold
  if (glow >= 2) return PET_QUALITY.red
  if (glow >= 1 || rareLook) return PET_QUALITY.blue
  return PET_QUALITY.green
}

export function isPetQualityRevealed(rec, extra = {}) {
  if (extra.adult === true) return true
  if (extra.adult === false) return false
  if (extra.growable === false || rec?.growable === false) return true
  const meals = extra.meals != null ? extra.meals : rec?.meals
  const t = Math.max(0, Math.min(1, (Number(meals) || 0) / 45))
  const progress = 1 - Math.pow(1 - t, 1.45)
  return progress >= 0.88
}

export function rollShownQuality(potentialId, rng = Math.random) {
  const cap = PET_QUALITY[potentialId] ? potentialId : 'white'
  if (cap === 'white' || cap === 'green') return PET_QUALITY[cap]
  const chance = QUALITY_PROMOTE_CHANCE[cap]
  if (typeof chance === 'number' && rng() >= chance) {
    const down = QUALITY_FALLBACK[cap] || 'green'
    return PET_QUALITY[down] || PET_QUALITY.green
  }
  return PET_QUALITY[cap]
}

export function stampPetQuality(rec, extra = {}) {
  if (!rec) return { rec, quality: PET_QUALITY_HIDDEN, stamped: false }
  if (!isPetQualityRevealed(rec, extra)) {
    return { rec, quality: PET_QUALITY_HIDDEN, stamped: false }
  }
  if (rec.qualityId && PET_QUALITY[rec.qualityId]) {
    return { rec, quality: PET_QUALITY[rec.qualityId], stamped: false }
  }
  const cap = petQualityPotential(rec, extra)
  const quality = rollShownQuality(cap.id)
  return {
    rec: { ...rec, qualityId: quality.id, qualityCap: cap.id },
    quality,
    stamped: true
  }
}

export function petQuality(rec, extra = {}) {
  if (!isPetQualityRevealed(rec, extra)) return PET_QUALITY_HIDDEN
  if (rec?.qualityId && PET_QUALITY[rec.qualityId]) return PET_QUALITY[rec.qualityId]
  return PET_QUALITY_HIDDEN
}

function bumpSoulDrop(drops, itemId, name, qty) {
  const n = Math.max(0, Math.floor(Number(qty) || 0))
  if (n <= 0) return
  const found = drops.find((row) => row.itemId === itemId)
  if (found) found.qty += n
  else drops.push({ itemId, name, qty: n })
}

export function previewSoulRelease(species, rec, extra = {}) {
  const quality = petQuality(rec, extra)
  const payId = quality.id === 'hidden' ? 'white' : quality.id
  const pay = getSoulPayoutConfig()[payId] || DEFAULT_SOUL_PAYOUT.white
  const key = soulSpeciesKey(species)
  const drops = []
  bumpSoulDrop(drops, soulCrystalId(key), `${SPECIES_NAMES[key]}魂晶`, pay.species)
  bumpSoulDrop(drops, SOUL_GLOW_ID, '靈輝', pay.glow)
  bumpSoulDrop(drops, SOUL_GLOW_RARE_ID, '稀輝', pay.rare)
  const lineQty = clampPayoutQty(pay.line) + (pay.lineGen ? lineageSoulQty(rec) : 0)
  bumpSoulDrop(drops, SOUL_LINE_ID, '血脈晶', lineQty)
  return drops
}

export function formatSoulDrops(drops) {
  return (drops || [])
    .filter((row) => row?.qty > 0)
    .map((row) => `${row.name}×${row.qty}`)
    .join('、')
}

export function soulItemName(itemId) {
  const id = String(itemId || '')
  const found = SOUL_SHOP_ITEMS.find((it) => it.id === id)
  if (found) return found.name
  const recipe = SOUL_RECIPES.find((r) => r.rewardId === id)
  return recipe?.name || id
}

export function recipeNeed(recipe, qtyOf) {
  return (recipe?.cost || []).map((row) => ({
    ...row,
    name: soulItemName(row.itemId),
    have: Math.max(0, Number(qtyOf?.(row.itemId)) || 0)
  }))
}

export const SOUL_MATERIAL_ITEMS = SOUL_SHOP_ITEMS.filter((it) => it.type === SOUL_CRYSTAL_TYPE)

function clampLiveGold(n) {
  return Math.max(0, Math.min(6, Math.floor(Number(n) || 0)))
}

function normalizeRecipeCost(rows) {
  const out = []
  const seen = new Set()
  ;(Array.isArray(rows) ? rows : []).forEach((row) => {
    const itemId = String(row?.itemId || '').trim()
    const qty = clampPayoutQty(row?.qty)
    if (!itemId || qty <= 0) return
    if (seen.has(itemId)) {
      const found = out.find((x) => x.itemId === itemId)
      if (found) found.qty = clampPayoutQty(found.qty + qty)
      return
    }
    seen.add(itemId)
    out.push({ itemId, qty })
  })
  return out
}

export function defaultSoulRecipeConfig() {
  const out = {}
  SOUL_RECIPES.forEach((recipe) => {
    out[recipe.id] = {
      liveGold: clampLiveGold(recipe.liveGold),
      cost: (recipe.cost || []).map((row) => ({ itemId: String(row.itemId), qty: clampPayoutQty(row.qty) }))
    }
  })
  return out
}

export function getSoulRecipeConfig() {
  let stored = {}
  try {
    const raw = typeof localStorage !== 'undefined' && localStorage.getItem(SOUL_RECIPE_KEY)
    stored = raw ? JSON.parse(raw) : {}
  } catch (_) {
    stored = {}
  }
  const src = stored && typeof stored === 'object' ? stored : {}
  const out = {}
  SOUL_RECIPES.forEach((recipe) => {
    const row = src[recipe.id] && typeof src[recipe.id] === 'object' ? src[recipe.id] : {}
    out[recipe.id] = {
      liveGold: row.liveGold == null ? clampLiveGold(recipe.liveGold) : clampLiveGold(row.liveGold),
      cost: Array.isArray(row.cost) ? normalizeRecipeCost(row.cost) : normalizeRecipeCost(recipe.cost)
    }
  })
  return out
}

export function getSoulRecipes() {
  const cfg = getSoulRecipeConfig()
  return SOUL_RECIPES.map((recipe) => ({
    ...recipe,
    liveGold: cfg[recipe.id]?.liveGold ?? clampLiveGold(recipe.liveGold),
    cost: cfg[recipe.id]?.cost || recipe.cost
  }))
}

export function saveSoulRecipeConfig(next) {
  const out = {}
  SOUL_RECIPES.forEach((recipe) => {
    const row = next?.[recipe.id] && typeof next[recipe.id] === 'object' ? next[recipe.id] : {}
    out[recipe.id] = {
      liveGold: row.liveGold == null ? clampLiveGold(recipe.liveGold) : clampLiveGold(row.liveGold),
      cost: Array.isArray(row.cost) ? normalizeRecipeCost(row.cost) : normalizeRecipeCost(recipe.cost)
    }
  })
  try {
    const val = JSON.stringify(out)
    localStorage.setItem(SOUL_RECIPE_KEY, val)
    syncKeyToSupabase(SOUL_RECIPE_KEY, val)
    return { success: true, config: out }
  } catch (_) {
    return { success: false, message: '儲存失敗' }
  }
}
