export const SOUL_CRYSTAL_TYPE = 'soul_crystal'
export const SHOP_CAT_SOUL = '魂晶'
export const SOUL_GLOW_ID = 'soul_glow'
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
    description: `放生${SPECIES_NAMES[key]}獲得。用來兌換龍蛋等配方。`,
    icon: '💠'
  })),
  shopItem({
    id: SOUL_GLOW_ID,
    name: '靈輝',
    type: SOUL_CRYSTAL_TYPE,
    description: '放生發光魚獲得。配方的稀有素材。',
    icon: '✨'
  }),
  shopItem({
    id: SOUL_LINE_ID,
    name: '血脈晶',
    type: SOUL_CRYSTAL_TYPE,
    description: '放生有繁育代數的魚獲得。',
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
    detail: '龍晶、靈輝，加上常見的鬥魚晶和龍魚晶。不想繁殖也能換到龍。',
    hatch: true,
    cost: [
      { itemId: soulCrystalId('cn_dragon'), qty: 8 },
      { itemId: SOUL_GLOW_ID, qty: 3 },
      { itemId: soulCrystalId('betta'), qty: 8 },
      { itemId: soulCrystalId('arowana'), qty: 4 }
    ],
    rewardId: FISH_SOUL_DRAGON_EGG_ID
  },
  {
    id: 'betta_stock',
    name: '鬥魚活體',
    detail: '消化多餘鬥魚魂晶。兌換後進入寵物欄。',
    hatch: true,
    cost: [
      { itemId: soulCrystalId('betta'), qty: 12 },
      { itemId: SOUL_LINE_ID, qty: 1 }
    ],
    rewardId: 'fish_betta'
  }
]

function soulQtyFromMeals(meals, growable) {
  if (growable === false) return 3
  const n = Math.max(0, Number(meals) || 0)
  if (n >= 45) return 4
  if (n >= 30) return 3
  if (n >= 15) return 2
  return 1
}

export function previewSoulRelease(species, rec) {
  const key = soulSpeciesKey(species)
  const drops = []
  drops.push({
    itemId: soulCrystalId(key),
    name: `${SPECIES_NAMES[key]}魂晶`,
    qty: soulQtyFromMeals(rec?.meals, rec?.growable)
  })
  const glow = Math.max(0, Math.min(2, Math.floor(Number(rec?.morph?.gene?.glow ?? rec?.morph?.glow) || 0)))
  if (glow >= 1) {
    drops.push({ itemId: SOUL_GLOW_ID, name: '靈輝', qty: glow >= 2 ? 2 : 1 })
  }
  const gen = Math.max(0, Math.floor(Number(rec?.generation) || 0))
  if (gen >= 1) {
    drops.push({ itemId: SOUL_LINE_ID, name: '血脈晶', qty: gen >= 3 ? 2 : 1 })
  }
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
