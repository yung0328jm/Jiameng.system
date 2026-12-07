// 道具系統存儲工具（魚類／魚缸目錄已停用，僅保留過濾與一般道具 CRUD）
import { syncKeyToSupabase } from './supabaseSync'
import { isSupabaseEnabled } from './supabaseClient'

const ITEM_STORAGE_KEY = 'jiameng_items'
const ITEM_BACKUP_KEY = 'jiameng_items_backup'

export const ITEM_TYPES = {
  DANMU: 'danmu',
  NAME_EFFECT: 'name_effect',
  MESSAGE_EFFECT: 'message_effect',
  TITLE: 'title',
  FISH_SKIN: 'fish_skin',
  FISH_SLOT: 'fish_slot',
  FISH_POTION: 'fish_potion',
  FISH_FEED: 'fish_feed',
  TANK_LIGHT: 'tank_light',
  TANK_DECOR: 'tank_decor',
  SOUL_CRYSTAL: 'soul_crystal'
}

export const SHOP_CAT_LIVE = '活體'
export const SHOP_CAT_FEED = '飼料'
export const SHOP_CAT_PLANT = '植物類'
export const SHOP_CAT_SAND = '底沙類'
export const SHOP_CAT_DECOR = '擺件'
export const SHOP_CAT_LIGHT = '燈具'
export const SHOP_CAT_SOUL = '魂晶'

// 舊魚類道具 ID（簽到／背包 remap 相容；不再種子到商城）
export const FISH_POTION_WORM_ID = 'fish_potion_worm'
export const FISH_SLOT_EXPAND_ITEM_ID = 'fish_slot_expand'

/** 魚缸／活體／飼料／魂晶等水族相關道具（已下架，UI／商城用來過濾） */
export function isFishRelatedItem(item) {
  const type = String(item?.type || '')
  const id = String(item?.id || '').trim()
  if (
    type === ITEM_TYPES.FISH_SKIN ||
    type === ITEM_TYPES.FISH_SLOT ||
    type === ITEM_TYPES.FISH_POTION ||
    type === ITEM_TYPES.FISH_FEED ||
    type === ITEM_TYPES.TANK_LIGHT ||
    type === ITEM_TYPES.TANK_DECOR ||
    type === ITEM_TYPES.SOUL_CRYSTAL
  ) {
    return true
  }
  if (!id) return false
  return (
    id.startsWith('fish_') ||
    id.startsWith('tank_') ||
    id.startsWith('soul_') ||
    id.includes('dragon_egg')
  )
}

export function aquariumShopCategory() {
  return ''
}

export const getItems = () => {
  try {
    const data = localStorage.getItem(ITEM_STORAGE_KEY)
    if (data) {
      const parsed = JSON.parse(data)
      return Array.isArray(parsed) ? parsed : []
    }
    const defaultItems = [
      {
        id: 'danmu_item',
        name: '彈幕道具',
        type: ITEM_TYPES.DANMU,
        description: '使用後可以發送彈幕',
        icon: '💬',
        price: 10,
        createdAt: new Date().toISOString()
      }
    ]
    const val = JSON.stringify(defaultItems)
    localStorage.setItem(ITEM_STORAGE_KEY, val)
    if (!isSupabaseEnabled()) {
      syncKeyToSupabase(ITEM_STORAGE_KEY, val)
    }
    return defaultItems
  } catch (error) {
    console.error('Error getting items:', error)
    return []
  }
}

export const getItem = (itemId) => {
  try {
    const items = getItems()
    return items.find((item) => item.id === itemId) || null
  } catch (error) {
    console.error('Error getting item:', error)
    return null
  }
}

const backupItemsSnapshot = (items) => {
  try {
    const payload = {
      savedAt: new Date().toISOString(),
      items: Array.isArray(items) ? items : []
    }
    const val = JSON.stringify(payload)
    localStorage.setItem(ITEM_BACKUP_KEY, val)
    syncKeyToSupabase(ITEM_BACKUP_KEY, val)
  } catch (e) {
    console.warn('backupItemsSnapshot failed', e)
  }
}

export const createItem = (itemData) => {
  try {
    const prev = getItems()
    backupItemsSnapshot(prev)
    const items = Array.isArray(prev) ? [...prev] : []
    const desiredId = String(itemData?.id || '').trim()
    if (desiredId && items.some((it) => String(it?.id || '').trim() === desiredId)) {
      return { success: false, message: `道具 ID 已存在：${desiredId}` }
    }
    if (isFishRelatedItem(itemData || {})) {
      return { success: false, message: '魚類相關道具已下架，無法新增' }
    }
    const newItem = {
      id: desiredId || `item_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`,
      ...itemData,
      createdAt: itemData.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
    items.push(newItem)
    const val = JSON.stringify(items)
    localStorage.setItem(ITEM_STORAGE_KEY, val)
    syncKeyToSupabase(ITEM_STORAGE_KEY, val)
    return { success: true, item: newItem }
  } catch (error) {
    console.error('Error creating item:', error)
    return { success: false, message: '創建道具失敗' }
  }
}

export const updateItem = (itemId, updates) => {
  try {
    const prev = getItems()
    backupItemsSnapshot(prev)
    const items = Array.isArray(prev) ? [...prev] : []
    const itemIndex = items.findIndex((item) => item.id === itemId)
    if (itemIndex === -1) {
      return { success: false, message: '道具不存在' }
    }
    const next = { ...items[itemIndex], ...updates, updatedAt: new Date().toISOString() }
    if (isFishRelatedItem(next)) {
      return { success: false, message: '魚類相關道具已下架，無法更新' }
    }
    items[itemIndex] = next
    const val = JSON.stringify(items)
    localStorage.setItem(ITEM_STORAGE_KEY, val)
    syncKeyToSupabase(ITEM_STORAGE_KEY, val)
    return { success: true, item: items[itemIndex] }
  } catch (error) {
    console.error('Error updating item:', error)
    return { success: false, message: '更新道具失敗' }
  }
}

export const deleteItem = (itemId) => {
  try {
    const prev = getItems()
    backupItemsSnapshot(prev)
    const items = Array.isArray(prev) ? [...prev] : []
    const filtered = items.filter((item) => item.id !== itemId)
    const val = JSON.stringify(filtered)
    localStorage.setItem(ITEM_STORAGE_KEY, val)
    syncKeyToSupabase(ITEM_STORAGE_KEY, val)
    return { success: true }
  } catch (error) {
    console.error('Error deleting item:', error)
    return { success: false, message: '刪除道具失敗' }
  }
}

export const setItems = (items) => {
  try {
    const prev = getItems()
    backupItemsSnapshot(prev)
    // 不在此剔除雲端既有魚類列，避免 silent shrink；顯示層用 isFishRelatedItem 過濾
    const next = Array.isArray(items) ? items : []
    const val = JSON.stringify(next)
    localStorage.setItem(ITEM_STORAGE_KEY, val)
    syncKeyToSupabase(ITEM_STORAGE_KEY, val)
    return { success: true, count: next.length }
  } catch (e) {
    console.error('setItems failed', e)
    return { success: false, message: '更新道具清單失敗' }
  }
}
