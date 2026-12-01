import { useMemo, useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { getCurrentUser } from '../utils/authStorage'
import { FISH_ADULT_CM, FISH_PACKS, TANK_CM, fishScreenSize, getFishSpeciesName, speciesAdultScale, speciesKeyFromRefs, speciesSwimLayer, tankPxPerCm } from '../utils/fishSkinStorage'
import {
  getPetAppearance,
  getShowcaseWorldRoster,
  getTankRoamRoster,
  getUserPets,
  formatFeedCountdown,
  hungerStatus,
  nextFeedWait,
  spriteLengthRatio,
  listBreedPairs,
  recentHelpers,
  recordPetEat,
  PET_GROWTH_GAP_MS,
  PET_RANCHU_MEALS,
  PET_WORM_MEALS,
  tickPetBreeding
} from '../utils/petStorage'
import { REALTIME_UPDATE_EVENT } from '../utils/supabaseRealtime'
import { TANK_LIGHT_ITEM_ID, FISH_POTION_WORM_ID, FISH_FEED_RANCHU_ID, getItem, ITEM_TYPES, PLANT_LOOKS, SAND_LOOKS, isSandLook } from '../utils/itemStorage'
import { TANK_DECOR_ART } from '../utils/tankDecorArt'
import { addItemToInventory, countInventoryItem, getUserInventory, removeItemFromInventory } from '../utils/inventoryStorage'
import {
  beginPlaceTankLight,
  endPlaceTankLight,
  isPlacingTankLight,
  itemIdFromLight,
  listTankLights,
  moveTankLight,
  placeTankLight,
  recallTankLight,
  setTankLightColor,
  toggleTankLight
} from '../utils/tankLightStorage'
import {
  TANK_EDIT_EVENT,
  listTankDecors,
  moveTankDecor,
  placeTankDecor,
  recallTankDecor,
  updateTankDecor
} from '../utils/tankDecorStorage'
import {
  clearAllTankRallies,
  clearTankRally,
  listTankRallies,
  upsertTankRally
} from '../utils/tankRallyStorage'
import FishSprite from './FishSprite'

const BUBBLES = Array.from({ length: 18 }, (_, i) => ({
  id: i,
  left: `${4 + ((i * 17) % 92)}%`,
  size: `${7 + (i % 5) * 3}px`,
  duration: `${10 + (i % 7) * 2.2}s`,
  delay: `${-(i * 1.3)}s`
}))

const WORLD_FISH_HIDE_KEY = 'jiameng_hide_world_fish'
const WORLD_FISH_HIDE_EVENT = 'jiameng_hide_world_fish_change'

function isWorldFishHidden() {
  try {
    return localStorage.getItem(WORLD_FISH_HIDE_KEY) === '1'
  } catch (_) {
    return false
  }
}

function setWorldFishHidden(hidden) {
  try {
    localStorage.setItem(WORLD_FISH_HIDE_KEY, hidden ? '1' : '0')
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(WORLD_FISH_HIDE_EVENT))
    }
  } catch (_) {}
}

function TankScenery({ w = 0, h = 0, lights = [], unlit = false, shade = 0 }) {
  const width = Math.max(0, Math.round(Number(w) || 0))
  const height = Math.max(0, Math.round(Number(h) || 0))
  const frame = Math.max(10, Math.min(20, Math.round(width * 0.012)))
  const sized = width > 0 && height > 0
  const lamps = Array.isArray(lights) ? lights : []
  return (
    <div
      className="ocean-tank-scenery"
      aria-hidden
      style={sized ? { width: `${width}px`, height: `${height}px` } : undefined}
    >
      <div className="ocean-tank-back" />
      <div className="ocean-tank-caustic" />
      <div className="ocean-tank-surface" />
      {unlit ? <div className="ocean-tank-ambient" style={{ opacity: shade }} /> : null}
      {lamps.map((lamp) => {
        const kind = lamp.kind || 'barrel'
        const color = lamp.color || 'white'
        const left = `${Math.max(5, Math.min(95, (Number(lamp.x) || 0.5) * 100))}%`
        return (
          <div key={lamp.id}>
            {lamp.on ? (
              <div
                className={`ocean-tank-beam is-${kind} is-${color}`}
                style={{ left, width: kind === 'bar' ? '54%' : '14%' }}
              >
                <span className="ocean-tank-beam-core" />
                <span className="ocean-tank-beam-glow" />
              </div>
            ) : null}
            <div className={`ocean-tank-lamp is-${kind} is-${color}${lamp.on ? ' is-on' : ''}`} style={{ left }}>
              {kind !== 'bar' ? <span className="ocean-tank-lamp-hang" /> : null}
              <span className="ocean-tank-lamp-body" />
            </div>
          </div>
        )
      })}
      <div className="ocean-tank-glass" />
      <div className="ocean-tank-rim ocean-tank-rim-top" style={sized ? { width: `${width}px` } : undefined} />
      <div
        className="ocean-tank-frame ocean-tank-frame-left"
        style={sized ? { width: `${frame}px`, height: `${height}px` } : undefined}
      />
      <div
        className="ocean-tank-frame ocean-tank-frame-right"
        style={sized ? { width: `${frame}px`, height: `${height}px`, left: `${Math.max(0, width - frame)}px` } : undefined}
      />
      <div className="ocean-tank-rim ocean-tank-rim-bot" style={sized ? { width: `${width}px` } : undefined} />
    </div>
  )
}

function genId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export const TANK_WIDE_CLASS = 'tank-widewatch'

export function isTankWideWatch() {
  return typeof document !== 'undefined' && document.body.classList.contains(TANK_WIDE_CLASS)
}

export async function enterTankWideWatch() {
  if (typeof document === 'undefined') return
  document.body.classList.add(TANK_WIDE_CLASS)
  try {
    const el = document.documentElement
    if (el.requestFullscreen) await el.requestFullscreen()
    else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen()
  } catch (_) {}
  try {
    if (typeof screen !== 'undefined' && screen.orientation?.lock) {
      await screen.orientation.lock('landscape')
    }
  } catch (_) {}
}

export async function exitTankWideWatch() {
  if (typeof document === 'undefined') return
  document.body.classList.remove(TANK_WIDE_CLASS)
  try {
    if (typeof screen !== 'undefined' && screen.orientation?.unlock) screen.orientation.unlock()
  } catch (_) {}
  try {
    if (document.fullscreenElement && document.exitFullscreen) await document.exitFullscreen()
    else if (document.webkitFullscreenElement && document.webkitExitFullscreen) await document.webkitExitFullscreen()
  } catch (_) {}
}

export const TANK_ZOOM_STEPS = [1, 2, 4, 8]
export const TANK_ZOOM_MAX = 8
const TANK_ZOOM_EVENT = 'ocean-tank-zoom'

let tankZoom = 0
let tankZoomGoal = 0
let zoomRaf = 0

function stopZoomAnim() {
  if (zoomRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(zoomRaf)
  zoomRaf = 0
}

function tankUiBottom() {
  if (typeof document === 'undefined') return 140
  if (isTankWideWatch()) return 56
  const ui = document.querySelector('[data-ocean-tank-ui]')
  if (ui) return Math.max(12, Math.ceil(ui.getBoundingClientRect().bottom) + 10)
  const nav = document.querySelector('[data-ocean-nav]')
  if (nav) return Math.max(12, Math.ceil(nav.getBoundingClientRect().bottom) + 8)
  return isMobile() ? 128 : 148
}

function tankFitZoom() {
  if (typeof window === 'undefined') return 0.12
  const box = viewBox()
  const wide = isTankWideWatch()
  const rotate = wide && box.h > box.w
  const viewHpx = rotate ? box.w : box.h
  const viewSpan = rotate ? box.h : box.w
  const uiTop = rotate ? 0 : tankUiBottom()
  const innerH = Math.max(80, viewHpx - uiTop - 36)
  const heightFillW = Math.max(1, innerH * (TANK_CM.length / TANK_CM.height))
  return Math.max(0.05, Math.min(1, viewSpan / heightFillW))
}

export function getTankZoom() {
  return tankZoom
}

export function setTankZoom(z, opts = {}) {
  const fit = tankFitZoom()
  const raw = Number(z)
  const next = Math.max(fit, Math.min(TANK_ZOOM_MAX, Number.isFinite(raw) ? raw : fit))
  const from = tankZoom > 0 ? tankZoom : fit
  if (opts.instant || typeof requestAnimationFrame !== 'function') {
    stopZoomAnim()
    if (Math.abs(next - from) < 0.0008) {
      tankZoom = next
      return tankZoom
    }
    tankZoom = next
    tankZoomGoal = next
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(TANK_ZOOM_EVENT, { detail: { zoom: next } }))
    }
    return next
  }
  tankZoomGoal = next
  stopZoomAnim()
  if (Math.abs(next - from) < 0.0008) {
    tankZoom = next
    return tankZoom
  }
  const t0 = performance.now()
  const dur = 560
  const tick = (now) => {
    const u = Math.min(1, (now - t0) / dur)
    const e = 1 - (1 - u) * (1 - u) * (1 - u)
    tankZoom = from + (next - from) * e
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(TANK_ZOOM_EVENT, { detail: { zoom: tankZoom } }))
    }
    if (u < 1) zoomRaf = requestAnimationFrame(tick)
    else {
      zoomRaf = 0
      tankZoom = next
    }
  }
  zoomRaf = requestAnimationFrame(tick)
  return next
}

export function stepTankZoom(dir) {
  const fit = tankFitZoom()
  const z = Math.max(fit, tankZoomGoal || getTankZoom() || fit)
  const factor = 1.4
  return setTankZoom(dir > 0 ? z * factor : z / factor)
}

export function resetTankZoom() {
  stopZoomAnim()
  tankZoom = 0
  tankZoomGoal = 0
  return setTankZoom(tankFitZoom(), { instant: true })
}

function tankFocusFromClient(el, clientX, clientY, rotate) {
  const world = el?.querySelector?.('.ocean-world')
  if (!world) return { fx: 0.5, fy: 0.5 }
  if (rotate) return { fx: 0.5, fy: 0.5 }
  const wr = world.getBoundingClientRect()
  return {
    fx: Math.max(0, Math.min(1, (clientX - wr.left) / Math.max(1, wr.width))),
    fy: Math.max(0, Math.min(1, (clientY - wr.top) / Math.max(1, wr.height)))
  }
}

function applyTankFocus(el, fx = 0.5, fy = 0.5) {
  if (!el) return
  const world = el.querySelector('.ocean-world')
  const shell = world?.parentElement
  const maxL = Math.max(0, el.scrollWidth - el.clientWidth)
  const maxT = Math.max(0, el.scrollHeight - el.clientHeight)
  if (maxL < 1 && maxT < 1) return
  const left = (shell?.offsetLeft || 0) + (world?.offsetLeft || 0)
  const top = (shell?.offsetTop || 0) + (world?.offsetTop || 0)
  const ww = world?.offsetWidth || el.scrollWidth
  const wh = world?.offsetHeight || el.scrollHeight
  el.scrollLeft = Math.min(maxL, Math.max(0, left + ww * fx - el.clientWidth / 2))
  el.scrollTop = Math.min(maxT, Math.max(0, top + wh * fy - el.clientHeight / 2))
}

export const TANK_RALLY_EVENT = 'ocean-tank-rally'
export const TANK_BAIT_EVENT = 'ocean-tank-bait'

export function openTankRally() {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(TANK_RALLY_EVENT, { detail: { action: 'open' } }))
}

export function setTankBait(kind) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(TANK_BAIT_EVENT, { detail: { kind } }))
}

export { openTankEdit } from '../utils/tankDecorStorage'

function listTankPlaceables(user) {
  return (getUserInventory(user) || []).map((row) => {
    const item = getItem(row?.itemId)
    if (!item) return null
    if (item.type !== ITEM_TYPES.TANK_DECOR && item.type !== ITEM_TYPES.TANK_LIGHT) return null
    return {
      itemId: item.id,
      qty: Math.max(0, Number(row.quantity) || 0),
      name: item.name || '道具',
      icon: item.icon || '🎁',
      type: item.type,
      look: item.look || 'plant'
    }
  }).filter((row) => row && row.qty > 0)
}

function tankDecorBox(look, worldH, worldW = 0) {
  const h = Math.max(80, Number(worldH) || 160)
  const ww = Math.max(120, Number(worldW) || Math.round(h * 1.8))
  if (isSandLook(look)) {
    return { w: Math.max(220, Math.round(ww * 0.98)), h: Math.max(64, Math.round(h * 0.28)) }
  }
  if (look === 'wood' || look === 'moss' || look === 'spider' || look === 'redmoor' || look === 'mangrove' || look === 'cholla' || look === 'anubias') {
    return { w: Math.max(72, Math.round(h * 0.58)), h: Math.max(40, Math.round(h * 0.3)) }
  }
  if (look === 'rock' || look === 'lava' || look === 'ohko' || look === 'ryuoh' || look === 'strata' || look === 'petrified' || look === 'river' || look === 'elephant' || look === 'taihu' || look === 'blacklava' || look === 'mountain') {
    return { w: Math.max(58, Math.round(h * 0.4)), h: Math.max(42, Math.round(h * 0.32)) }
  }
  if (look === 'bridge' || look === 'boat' || look === 'pavilion' || look === 'hut') {
    return { w: Math.max(64, Math.round(h * 0.46)), h: Math.max(40, Math.round(h * 0.32)) }
  }
  if (look === 'pagoda' || look === 'lantern' || look === 'waterfall') {
    return { w: Math.max(42, Math.round(h * 0.3)), h: Math.max(70, Math.round(h * 0.54)) }
  }
  if (look === 'cave') return { w: Math.max(60, Math.round(h * 0.44)), h: Math.max(40, Math.round(h * 0.3)) }
  if (look === 'tape' || look === 'rotala' || look === 'ludwigia') return { w: Math.max(40, Math.round(h * 0.28)), h: Math.max(72, Math.round(h * 0.58)) }
  if (look === 'fern' || look === 'crypt' || look === 'buce') return { w: Math.max(52, Math.round(h * 0.38)), h: Math.max(64, Math.round(h * 0.5)) }
  if (look === 'hydro') return { w: Math.max(64, Math.round(h * 0.46)), h: Math.max(32, Math.round(h * 0.24)) }
  if (look === 'guanyin' || look === 'guandi' || look === 'tudi') return { w: Math.max(40, Math.round(h * 0.28)), h: Math.max(72, Math.round(h * 0.58)) }
  if (look === 'dragon' || look === 'buddha' || look === 'caishen' || look === 'cointree') {
    return { w: Math.max(48, Math.round(h * 0.34)), h: Math.max(70, Math.round(h * 0.54)) }
  }
  if (look === 'pixiu' || look === 'toad' || look === 'qilin' || look === 'shishi' || look === 'censer') {
    return { w: Math.max(58, Math.round(h * 0.4)), h: Math.max(48, Math.round(h * 0.36)) }
  }
  return { w: Math.max(52, Math.round(h * 0.4)), h: Math.max(68, Math.round(h * 0.52)) }
}

function TankDecorArt({ look = 'plant' }) {
  const src = TANK_DECOR_ART[look] || TANK_DECOR_ART.plant
  return <img className="ocean-tank-decor-art" src={src} alt="" draggable={false} />
}

function isMobile() {
  if (typeof window === 'undefined') return false
  return Math.min(window.innerWidth, window.innerHeight) <= 640
}

function headerClearance() {
  if (typeof document === 'undefined') return 140
  if (isTankWideWatch()) return 36
  const nav = document.querySelector('[data-ocean-nav]')
  if (nav) {
    const bottom = nav.getBoundingClientRect().bottom
    return Math.max(8, Math.ceil(bottom) + 8)
  }
  return isMobile() ? 128 : 148
}

function viewBox() {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null
  return {
    w: Math.max(1, Math.round(vv?.width || window.innerWidth || 1)),
    h: Math.max(1, Math.round(vv?.height || window.innerHeight || 1))
  }
}

let layoutMemo = { key: '', zoom: 0, at: 0, L: null }

function stableLayout(mode = 'world', fishCount = 0) {
  const L = layout(mode, fishCount)
  const zoom = Number(L.zoom) || 1
  const now = typeof performance !== 'undefined' ? performance.now() : 0
  const prev = layoutMemo.L
  if (
    prev &&
    prev.tank === L.tank &&
    prev.pan === L.pan &&
    prev.fit === L.fit &&
    Math.abs((layoutMemo.zoom || 0) - zoom) < 0.0008 &&
    Math.abs(prev.w - L.w) <= 1 &&
    Math.abs(prev.h - L.h) <= 1 &&
    Math.abs((prev.uiTop || 0) - (L.uiTop || 0)) <= 1 &&
    now - layoutMemo.at < 480
  ) {
    return prev
  }
  layoutMemo = { L, zoom, at: now, key: `${L.w}x${L.h}` }
  return L
}

function layout(mode = 'world', fishCount = 0) {
  const mobile = isMobile()
  const box = viewBox()
  const viewW = box.w
  const viewH = box.h
  const wide = mode === 'tank' && isTankWideWatch()
  const rotate = wide && viewH > viewW
  const viewHpx = rotate ? viewW : viewH
  const viewSpan = rotate ? viewH : viewW
  const uiTop = mode === 'tank' && !rotate ? tankUiBottom() : (mode === 'tank' && wide ? 56 : 0)
  const innerH = Math.max(80, viewHpx - uiTop - (mode === 'tank' ? 36 : 0))
  const fitZoom = tankFitZoom()
  const zoom = mode === 'tank' ? Math.max(fitZoom, getTankZoom()) : 1
  const tankFrontW = Math.round(innerH * (TANK_CM.length / TANK_CM.height) * zoom)
  const worldH = Math.round(innerH * zoom)
  const pan = mode === 'tank' && (zoom > fitZoom + 0.03 || viewSpan + 2 < tankFrontW || worldH > innerH + 2)
  const fit = mode === 'tank' && zoom <= fitZoom + 0.02
  let w = pan ? tankFrontW : Math.min(viewSpan, tankFrontW)
  let h = pan ? worldH : Math.min(innerH, worldH)
  if (mode !== 'tank') {
    w = viewSpan
    h = viewHpx
  } else if (fit) {
    const minFitH = Math.round(innerH * (mobile ? 0.34 : 0.22))
    h = Math.min(innerH, Math.max(h, minFitH))
  }
  const floor = mode === 'tank' ? 10 : 8
  return {
    mobile,
    tank: mode === 'tank',
    pan,
    fit,
    wide,
    rotate,
    wrapX: mode === 'world' && mobile,
    viewW,
    viewH: viewHpx,
    uiTop,
    w,
    h,
    zoom,
    fitZoom,
    floor,
    top: 14,
    cruise: (mobile ? 52 : 78) * zoom,
    dash: (mobile ? 260 : 380) * zoom,
    eatRange: Math.max(8, (mobile ? 14 : 18) * zoom + tankPxPerCm(w, h) * 2)
  }
}

function feedPelletPx(worldW, worldH, tank) {
  if (!tank) return 7
  return Math.max(1.6, Math.min(10, 0.28 * tankPxPerCm(worldW, worldH)))
}

function readFeedStock() {
  const me = getCurrentUser()
  return {
    worm: countInventoryItem(me, FISH_POTION_WORM_ID),
    ranchu: countInventoryItem(me, FISH_FEED_RANCHU_ID)
  }
}

function refundPaidFood(p) {
  if (!p || p.refunded || p.eaten) return false
  const itemId = p.itemId
  if (!itemId) return false
  p.refunded = true
  addItemToInventory(getCurrentUser(), itemId, 1)
  return true
}

function mapClientToTank(clientX, clientY, panEl) {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const sl = panEl?.scrollLeft || 0
  const st = panEl?.scrollTop || 0
  const world = panEl?.querySelector?.('.ocean-world')
  const worldRect = world?.getBoundingClientRect?.()
  if (isTankWideWatch() && vh > vw) {
    if (worldRect && worldRect.width > 1 && worldRect.height > 1) {
      const dx = clientX - vw / 2
      const dy = clientY - vh / 2
      const lx = -dy
      const ly = dx
      const cx = worldRect.left + worldRect.width / 2 - vw / 2
      const cy = worldRect.top + worldRect.height / 2 - vh / 2
      return { x: lx - cx + worldRect.width / 2, y: ly - cy + worldRect.height / 2 }
    }
    const w = vh
    const h = vw
    const dx = clientX - vw / 2
    const dy = clientY - vh / 2
    return { x: -dy + w / 2 + sl, y: dx + h / 2 + st }
  }
  if (worldRect && worldRect.width > 1 && worldRect.height > 1) {
    return { x: clientX - worldRect.left, y: clientY - worldRect.top }
  }
  const rect = panEl?.getBoundingClientRect?.()
  const padTop = panEl && typeof getComputedStyle === 'function'
    ? parseFloat(getComputedStyle(panEl).paddingTop) || 0
    : 0
  const left = rect?.left || 0
  const top = rect?.top || 0
  return { x: clientX - left + sl, y: clientY - top - padTop + st }
}

function clampRallyPoint(x, y, L) {
  const r = rallyRadius(L)
  const top = Math.max(12, Number(L?.top) || 14)
  const floor = Math.max(12, (Number(L?.floor) || 10) + 8)
  const w = Math.max(8, Number(L?.w) || 8)
  const h = Math.max(8, Number(L?.h) || 8)
  const minX = Math.min(r, w / 2)
  const maxX = Math.max(minX, w - r)
  const minY = Math.min(top + r * 0.25, h / 2)
  const maxY = Math.max(minY, h - floor - r * 0.2)
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y)),
    r
  }
}

function scaleSimToWorld(state, sx, sy) {
  if (!state || !(sx !== 1 || sy !== 1)) return
  ;(state.fish || []).forEach((f) => {
    f.x *= sx
    f.y *= sy
    f.tx = (Number(f.tx) || 0) * sx
    f.ty = (Number(f.ty) || 0) * sy
  })
  ;(state.food || []).forEach((p) => {
    p.x *= sx
    p.y *= sy
  })
  ;(state.hearts || []).forEach((h) => {
    h.x *= sx
    h.y *= sy
  })
}

function showcaseFishSize(entry, mobile, form = {}) {
  const sp = speciesAdultScale(entry?.key)
  let width
  let height
  if (entry?.shape === 'ray' || entry?.shape === 'turtle') {
    width = Math.round((mobile ? 70 : 118) * sp)
    height = Math.round(width * (entry?.shape === 'turtle' ? 0.72 : 0.58))
  } else if (entry?.shape === 'angel') {
    width = Math.round((mobile ? 58 : 96) * sp)
    height = Math.round(width * 1.05)
  } else if (entry?.shape === 'cichlid') {
    width = Math.round((mobile ? 78 : 132) * sp)
    height = Math.round(width * 0.56)
  } else if (entry?.shape === 'shark') {
    width = Math.round((mobile ? 90 : 152) * sp)
    height = Math.round(width * 0.46)
  } else if (entry?.shape === 'koi') {
    width = Math.round((mobile ? 86 : 146) * sp)
    height = Math.round(width * 0.5)
  } else if (entry?.shape === 'loong') {
    width = Math.round((mobile ? 108 : 188) * sp)
    height = Math.round(width * 0.4)
  } else if (entry?.shape === 'giant') {
    width = Math.round((mobile ? 96 : 160) * sp)
    height = Math.round(width * 0.28)
  } else if (entry?.wide) {
    width = Math.round((mobile ? 88 : 148) * sp)
    height = Math.round(width * 0.32)
  } else {
    width = Math.round((mobile ? 72 : 128) * sp)
    height = Math.round(width * 0.52)
  }
  const s = spriteLengthRatio(form, entry?.key)
  const length = Number(form.lengthMul) > 0 ? form.lengthMul : 1
  const girth = Number(form.girthMul) > 0 ? form.girthMul : 1
  return {
    width: Math.max(36, Math.round(width * s)),
    height: Math.max(20, Math.round(height * s * (girth / length)))
  }
}

function fishSize(entry, L, form = {}) {
  if (!L?.tank) return showcaseFishSize(entry, !!L?.mobile, form)
  const cm = Number(form.lengthCm)
  const lengthCm = Number.isFinite(cm) && cm > 0 ? cm : (FISH_ADULT_CM[entry?.key] || FISH_ADULT_CM.betta)
  const length = Number(form.lengthMul) > 0 ? form.lengthMul : 1
  const girth = Number(form.girthMul) > 0 ? form.girthMul : 1
  const size = fishScreenSize(lengthCm, L?.w, L?.h, entry?.shape, entry?.wide, girth / length)
  const maxH = Math.max(8, (Number(L?.h) || size.height) - (Number(L?.top) || 0) - (Number(L?.floor) || 0) - 2)
  const maxW = Math.max(16, (Number(L?.w) || size.width) - 8)
  let width = size.width
  let height = size.height
  if (height > maxH) {
    const k = maxH / height
    width = Math.max(8, Math.round(width * k))
    height = maxH
  }
  if (width > maxW) {
    const k = maxW / width
    width = maxW
    height = Math.max(8, Math.round(height * k))
  }
  return { width, height }
}

function beamFromLight(L, lamp) {
  const kind = lamp?.kind || 'barrel'
  const xFrac = Number(lamp?.x) || 0.5
  const cx = L.w * Math.max(0.05, Math.min(0.95, xFrac))
  if (kind === 'bar') {
    return { cx, topHalf: L.w * 0.24, botHalf: L.w * 0.28 }
  }
  const topHalf = L.w * (L.mobile ? 0.038 : 0.028)
  const botHalf = L.w * (L.mobile ? 0.072 : 0.058)
  return { cx, topHalf, botHalf }
}

function tankDaylight(now = new Date()) {
  const h = now.getHours() + now.getMinutes() / 60
  if (h >= 5 && h < 11) return { key: 'morn', shade: 0.32, fish: 0.74 }
  if (h >= 11 && h < 17) return { key: 'aft', shade: 0.58, fish: 0.44 }
  return { key: 'night', shade: 0.84, fish: 0.2 }
}

function fishInTankBeam(fish, size, L, lights) {
  const ons = (lights || []).filter((row) => row && row.on)
  if (!ons.length) return { amount: 0, color: 'white' }
  const midX = (fish?.x || 0) + (size?.width || 0) * 0.5
  const midY = (fish?.y || 0) + (size?.height || 0) * 0.45
  const t = Math.max(0, Math.min(1, midY / Math.max(1, L.h)))
  let best = 0
  let color = 'white'
  ons.forEach((lamp) => {
    const { cx, topHalf, botHalf } = beamFromLight(L, lamp)
    const half = topHalf + (botHalf - topHalf) * t
    const d = Math.abs(midX - cx)
    if (d >= half) return
    const amount = 1 - d / half
    if (amount > best) {
      best = amount
      color = lamp.kind === 'color' ? (lamp.color || 'white') : 'white'
    }
  })
  return { amount: Math.max(0, Math.min(1, best)), color }
}

function lampSwitchLabel(lamp) {
  if (lamp?.kind === 'bar') return '排燈'
  if (lamp?.kind === 'color') return '調色桶燈'
  return '桶燈'
}

function beamFilter(lit, color) {
  if (lit <= 0.04) return ''
  if (color === 'blue') {
    return `saturate(${(1.2 + lit * 1.2).toFixed(2)}) brightness(${(0.88 + lit * 0.32).toFixed(2)}) hue-rotate(190deg)`
  }
  if (color === 'red') {
    return `saturate(${(1.15 + lit * 1.1).toFixed(2)}) brightness(${(0.92 + lit * 0.28).toFixed(2)}) hue-rotate(-18deg)`
  }
  return `saturate(${(1 + lit * 1.15).toFixed(2)}) brightness(${(1 + lit * 0.28).toFixed(2)}) contrast(${(1 + lit * 0.1).toFixed(2)})`
}

function cruiseSpeed(L, entry, size) {
  const w = Math.max(40, Number(size?.width) || 80)
  const fromWidth = Math.max(0.72, Math.min(1.08, 150 / (w + 40)))
  let kind = 1
  if (entry?.shape === 'loong') kind = 0.78
  else if (entry?.shape === 'giant') kind = 0.88
  else if (entry?.shape === 'shark') kind = 0.92
  else if (entry?.shape === 'koi') kind = 0.9
  else if (entry?.wide) kind = 0.94
  else if (entry?.shape === 'cichlid' || entry?.shape === 'angel') kind = 0.9
  else if (entry?.shape === 'turtle') kind = 0.72
  else if (entry?.shape === 'ray') kind = 0.92
  return L.cruise * fromWidth * kind
}

function startKick(fish, now, strength = 0.7) {
  fish.kick = Math.max(fish.kick || 0, strength)
  fish.kickDecay = 0.55 + Math.random() * 1.15
  fish.nextKick = now + 220 + Math.random() * 520
}

function inHomeLayer(fish, L, size) {
  const { minY, maxY } = layerBand(L, size, fish._layer)
  return fish.y >= minY - 8 && fish.y <= maxY + 8
}

function tankHostFromPath(pathname) {
  const m = String(pathname || '').match(/\/tank\/([^/?#]+)/)
  if (!m) return ''
  try {
    return decodeURIComponent(m[1])
  } catch (_) {
    return String(m[1] || '')
  }
}

function loadLooks(roster, asHelper) {
  const map = {}
  const petsByOwner = {}
  const opts = { asHelper: !!asHelper }
  ;(roster || []).forEach((entry) => {
    const id = entry?.id || ''
    const owner = entry?.owner || getCurrentUser()
    const slot = entry?.growthSlotId || id
    if (!petsByOwner[owner]) petsByOwner[owner] = getUserPets(owner)
    const rec = petsByOwner[owner]?.growth?.[slot]
    const fedAt = petsByOwner[owner]?.fedAt?.[slot]
    const wait = nextFeedWait(fedAt, rec, Date.now(), opts)
    map[id] = {
      ...getPetAppearance(owner, slot, entry?.itemId, entry?.key),
      hunger: hungerStatus(fedAt, rec, Date.now(), opts).key,
      helpers: recentHelpers(rec),
      feedWait: {
        ...wait,
        readyAt: wait.waiting ? Date.now() + wait.ms : 0
      }
    }
  })
  return map
}

const LAYER_BANDS = {
  top: [0.00, 0.20],
  upperMid: [0.16, 0.38],
  mid: [0.34, 0.56],
  lowerMid: [0.50, 0.74],
  bottom: [0.68, 0.96]
}

function tankBox(L, size) {
  const side = L.tank ? 14 : 0
  const top = L.tank ? Math.max(12, Number(L.top) || 12) : (L.top ?? headerClearance())
  const floor = Number(L.floor) || 8
  const maxX = Math.max(0, L.w - size.width - side)
  const minX = Math.min(side, maxX)
  const maxY = Math.max(0, L.h - size.height - floor)
  const minY = Math.min(top, maxY)
  return { minX, maxX, minY, maxY }
}

function skyBox(L, size) {
  const vw = Math.max(
    typeof window !== 'undefined' ? window.innerWidth : Number(L.viewW) || L.w || 0,
    size.width + 16
  )
  const vh = Math.max(
    typeof window !== 'undefined' ? window.innerHeight : Number(L.viewH) || L.h || 0,
    size.height + 16
  )
  const pad = Math.max(6, Math.min(20, size.height * 0.08))
  const maxX = Math.max(pad, vw - size.width - pad)
  const maxY = Math.max(pad, vh - size.height - pad)
  return { minX: pad, maxX, minY: pad, maxY }
}

function loongBox(L, size, fish) {
  if (L.tank && (fish?._sky || fish?._shape === 'loong')) return skyBox(L, size)
  return tankBox(L, size)
}

function layerBand(L, size, layer) {
  const box = tankBox(L, size)
  const [t0, t1] = LAYER_BANDS[layer] || LAYER_BANDS.mid
  const topPad = box.minY
  const floor = Number(L.floor) || 8
  const usable = Math.max(8, L.h - topPad - floor)
  let minY = topPad + usable * t0
  let maxY = topPad + usable * t1 - size.height
  if (maxY < minY + 8) {
    minY = box.minY
    maxY = box.maxY
  }
  return {
    minY: Math.max(box.minY, Math.min(minY, box.maxY)),
    maxY: Math.max(box.minY, Math.min(Math.max(minY, maxY), box.maxY))
  }
}

function waterColumn(L, size) {
  const box = tankBox(L, size)
  return { minY: box.minY, maxY: box.maxY }
}

function swimBand(L, size, layer, roamAll) {
  return roamAll ? waterColumn(L, size) : layerBand(L, size, layer)
}

function fishIsFull(fish, look, now) {
  if (!fish) return true
  if (fish.sated || now < (fish.satedUntil || 0)) return true
  if (look?.hunger === 'full') return true
  const wait = look?.feedWait
  if (wait?.waiting || wait?.reason === 'day') return true
  return false
}

function mouthOf(fish, size, entry) {
  const mouthRatio = entry?.shape === 'ray' || entry?.shape === 'turtle' ? 0.9 : (entry?.wide ? 0.9 : 0.84)
  return {
    x: fish.face === 1 ? fish.x + size.width * mouthRatio : fish.x + size.width * (1 - mouthRatio),
    y: fish.y + size.height * 0.5
  }
}

function separateFish(fish, i, all, sizes) {
  const size = sizes[i]
  const cx = fish.x + size.width * 0.5
  const cy = fish.y + size.height * 0.5
  const meLoong = fish._shape === 'loong'
  let sx = 0
  let sy = 0
  all.forEach((other, j) => {
    if (j === i || !sizes[j]) return
    const ox = other.x + sizes[j].width * 0.5
    const oy = other.y + sizes[j].height * 0.5
    const dx = cx - ox
    const dy = cy - oy
    if (fish._sky || other._sky) return
    const otherLoong = other._shape === 'loong'
    let gap = 0.42
    if (otherLoong && !meLoong) gap = 0.78
    else if (meLoong && !otherLoong) gap = 0.22
    const minD = (size.width + sizes[j].width) * gap
    const d = Math.sqrt(dx * dx + dy * dy) || 0.001
    if (d >= minD) return
    const push = (minD - d) / minD
    const force = otherLoong && !meLoong ? 1.7 : 1
    sx += (dx / d) * push * force
    sy += (dy / d) * push * force
  })
  return { sx, sy }
}

function yieldFromLoong(fish, i, all, sizes, L, now, worldRect) {
  if (!fish || fish._shape === 'loong' || now < (fish.fleeUntil || 0)) return false
  const size = sizes[i]
  if (!size) return false
  const cx = fish.x + size.width * 0.5
  const cy = fish.y + size.height * 0.5
  const wr = worldRect
  for (let j = 0; j < all.length; j++) {
    if (j === i || all[j]?._shape !== 'loong' || !sizes[j]) continue
    const lo = all[j]
    const ls = sizes[j]
    let lx = lo.x + ls.width * 0.5
    let ly = lo.y + ls.height * 0.5
    if (lo._sky && wr) {
      lx -= wr.left
      ly -= wr.top
    }
    const minD = (size.width + ls.width) * 0.58
    if (Math.hypot(cx - lx, cy - ly) < minD) {
      shooFish(fish, L, size, lx, ly)
      return true
    }
  }
  return false
}

function wrapLoongSky(fish, L, size) {
  const vw = Math.max(
    typeof window !== 'undefined' ? window.innerWidth : Number(L.viewW) || L.w || 0,
    1
  )
  const vh = Math.max(
    typeof window !== 'undefined' ? window.innerHeight : Number(L.viewH) || L.h || 0,
    1
  )
  const w = Math.max(8, Number(size?.width) || 1)
  const h = Math.max(8, Number(size?.height) || 1)
  if (fish.x > vw) fish.x = -w
  else if (fish.x + w < 0) fish.x = vw
  if (fish.y > vh) fish.y = -h
  else if (fish.y + h < 0) fish.y = vh
}

function clampFish(fish, L, size, layer = fish._layer, roamAll = false) {
  if (L.tank && fish._shape === 'loong') {
    wrapLoongSky(fish, L, size)
    return
  }
  const box = tankBox(L, size)
  const { minY, maxY } = swimBand(L, size, layer, roamAll)
  const lo = Math.max(box.minY, Math.min(minY, box.maxY))
  const hi = Math.max(lo, Math.min(maxY, box.maxY))
  if (L.wrapX && !L.tank) {
    const span = L.w + size.width
    if (span <= 1) return
    let wrapped = false
    if (fish.x > L.w) {
      fish.x -= span
      wrapped = true
    } else if (fish.x < -size.width) {
      fish.x += span
      wrapped = true
    }
    fish.y = Math.max(lo, Math.min(hi, fish.y))
    if (wrapped) {
      const inward = fish.face >= 0 ? L.w * 0.28 : L.w * 0.55
      fish.tx = Math.max(box.minX, Math.min(box.maxX, inward))
      fish.ty = Math.max(lo, Math.min(hi, Number(fish.ty) || fish.y))
      fish.turnAt = performance.now() + 1400 + Math.random() * 1800
    }
    return
  }
  fish.x = Math.max(box.minX, Math.min(box.maxX, fish.x))
  fish.y = Math.max(lo, Math.min(hi, fish.y))
  fish.tx = Math.max(box.minX, Math.min(box.maxX, Number(fish.tx) || fish.x))
  fish.ty = Math.max(lo, Math.min(hi, Number(fish.ty) || fish.y))
}

function pickWander(fish, L, size, roamAll = false) {
  if (L.tank && fish._rally) {
    setFishRallyTarget(fish, L, size, fish._rally)
    return
  }
  if (fish._shape === 'loong') {
    pickLoongPath(fish)
    startKick(fish, performance.now(), 0.4 + Math.random() * 0.35)
    return
  }
  const box = tankBox(L, size)
  const { minY, maxY } = swimBand(L, size, fish._layer, roamAll)
  const lo = Math.max(box.minY, Math.min(minY, box.maxY))
  const hi = Math.max(lo, Math.min(maxY, box.maxY))
  const spanY = Math.max(4, hi - lo)
  fish.ty = lo + Math.random() * spanY
  if (L.wrapX && !L.tank) {
    const padX = L.pan ? 8 : 16
    const face = fish.face >= 0 ? 1 : -1
    if (Math.random() < 0.62) {
      fish.tx = face > 0 ? L.w + size.width * 0.85 : -size.width * 0.85
    } else {
      fish.tx = padX + Math.random() * Math.max(40, L.w - size.width - padX * 2)
    }
    fish.turnAt = performance.now() + 1800 + Math.random() * 3800
    startKick(fish, performance.now(), 0.55 + Math.random() * 0.4)
    return
  }
  fish.tx = box.minX + Math.random() * Math.max(4, box.maxX - box.minX)
  fish.turnAt = performance.now() + 1600 + Math.random() * 4200
  startKick(fish, performance.now(), 0.55 + Math.random() * 0.4)
}

function rallyRadius(L) {
  return Math.max(42, Math.min(Number(L?.h) * 0.2, Number(L?.w) * 0.11) || 56)
}

function fishSpeciesKey(entry, look) {
  return speciesKeyFromRefs({
    itemId: entry?.itemId,
    key: entry?.key,
    rec: { species: look?.species, itemId: entry?.itemId },
    nick: entry?.nick
  }) || entry?.key || ''
}

function rallyForFish(entry, look, rallies) {
  if (!entry || !Array.isArray(rallies) || !rallies.length) return null
  const key = fishSpeciesKey(entry, look)
  const specific = rallies.find((row) => row.species && row.species !== 'all' && row.species === key)
  if (specific) return specific
  return rallies.find((row) => !row.species || row.species === 'all') || null
}

function worldRallies(rows, L) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    ...row,
    ...clampRallyPoint((Number(row.xf) || 0.5) * L.w, (Number(row.yf) || 0.5) * L.h, L)
  }))
}

function rallyGroupSettled(rally, fishList, sizes) {
  const limit = Math.max(24, Number(rally?.r) || 48) * 1.35
  for (let i = 0; i < (fishList || []).length; i += 1) {
    const fish = fishList[i]
    if (!fish?._rally || fish._rally.species !== rally.species) continue
    const size = sizes[i]
    if (!size) continue
    const cx = fish.x + size.width * 0.5
    const cy = fish.y + size.height * 0.5
    if (Math.hypot(cx - rally.x, cy - rally.y) > limit) return false
  }
  return true
}

function rallyGroupLabel(species, roster) {
  if (!species || species === 'all') return '全部'
  const hit = rosterSpeciesOptions(roster).find((row) => row.key === species)
  return hit?.name || species
}

function rosterSpeciesOptions(roster) {
  const seen = new Map()
  ;(roster || []).forEach((entry) => {
    const key = speciesKeyFromRefs({
      itemId: entry?.itemId,
      key: entry?.key,
      rec: { itemId: entry?.itemId },
      nick: entry?.nick
    }) || entry?.key
    if (!key || seen.has(key)) return
    seen.set(key, getFishSpeciesName({ ...entry, key }))
  })
  return Array.from(seen, ([key, name]) => ({ key, name }))
}

function setFishRallyTarget(fish, L, size, rally) {
  const box = tankBox(L, size)
  const { minY, maxY } = swimBand(L, size, fish._layer, true)
  const lo = Math.max(box.minY, Math.min(minY, box.maxY))
  const hi = Math.max(lo, Math.min(maxY, box.maxY))
  const ang = Math.random() * Math.PI * 2
  const rad = Math.sqrt(Math.random()) * Math.max(12, Number(rally.r) || 40)
  const tx = Number(rally.x) + Math.cos(ang) * rad - size.width * 0.5
  const ty = Number(rally.y) + Math.sin(ang) * rad - size.height * 0.5
  fish.tx = Math.max(box.minX, Math.min(box.maxX, tx))
  fish.ty = Math.max(lo, Math.min(hi, ty))
  fish.turnAt = performance.now() + 800 + Math.random() * 1400
  startKick(fish, performance.now(), 0.45 + Math.random() * 0.3)
}

function spawnFish(i, count, L, size, layer, roamAll = false, rally = null) {
  const cols = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, count))))
  const col = i % cols
  const cellW = L.w / cols
  const { minY, maxY } = swimBand(L, size, layer, roamAll)
  const y = minY + ((i * 37) % Math.max(12, maxY - minY))
  const fish = {
    x: col * cellW + Math.max(10, (cellW - size.width) * 0.28),
    y,
    face: i % 2 === 0 ? 1 : -1,
    tilt: 0,
    eatUntil: 0,
    fleeUntil: 0,
    _layer: layer,
    _roamAll: roamAll,
    tx: col * cellW + cellW * 0.45,
    ty: minY + (maxY - minY) * 0.45,
    turnAt: 0
  }
  if (rally && Number.isFinite(Number(rally.x))) {
    setFishRallyTarget(fish, L, size, rally)
    fish.x = fish.tx
    fish.y = fish.ty
    fish.dash = false
  }
  return fish
}

function placeLoongInSky(fish, L, size) {
  const box = skyBox(L, size)
  const spanX = Math.max(4, box.maxX - box.minX)
  const spanY = Math.max(4, box.maxY - box.minY)
  fish._sky = 1
  fish.x = box.minX + Math.random() * spanX
  fish.y = box.minY + Math.random() * spanY
  fish.tx = fish.x
  fish.ty = fish.y
  fish._loongH = fish.x < (box.minX + box.maxX) / 2 ? 0 : Math.PI
}

function flyLoongCruise(fish, L, size, now, dt, i, aimAlong, dashSpeed) {
  const w = Math.max(8, Number(size.width) || 1)
  const h = Math.max(8, Number(size.height) || 1)
  const cx = fish.x + w * 0.5
  const cy = fish.y + h * 0.5
  if (!Number.isFinite(fish._loongH)) fish._loongH = fish.face >= 0 ? 0 : Math.PI
  if (fish._loongAim) {
    const dx = fish._loongAim.x - cx
    const dy = fish._loongAim.y - cy
    fish._loongH = Math.atan2(dy, dx)
    fish._loongChargeUntil = now + 1600
    fish._loongAim = null
  }
  const charging = now < (fish._loongChargeUntil || 0)
  if (!charging) fish._loongH += Math.sin(now * 0.00042 + i * 1.7) * 0.12 * dt
  const speed = dashSpeed * (charging ? 2.7 : 0.72)
  fish.x += Math.cos(fish._loongH) * speed * dt
  fish.y += Math.sin(fish._loongH) * speed * dt
  wrapLoongSky(fish, L, size)
  fish.dash = charging
  const hx = Math.cos(fish._loongH)
  const hy = Math.sin(fish._loongH)
  aimAlong(fish, hx * 40, hy * 40)
}

function catchOrigin(L) {
  const btn = typeof document === 'undefined' ? null : document.querySelector('.ocean-world-fish-toggle')
  if (btn) {
    const r = btn.getBoundingClientRect()
    return { x: r.left + r.width * 0.5, y: r.top }
  }
  return { x: L.w - 36, y: L.h - 90 }
}

function catchFloorY(L, fish, size) {
  const ground = L.h - (L.mobile ? 92 : 78)
  if (!fish || !size) return ground
  return Math.min(ground, Math.max(ground * 0.55, fish.y + size.height + 4))
}

function easeOutCubic(u) {
  const t = 1 - Math.min(1, Math.max(0, u))
  return 1 - t * t * t
}

function burstCatchSparks(cap, x, y) {
  if (!cap.sparks) cap.sparks = []
  for (let n = 0; n < 8; n += 1) {
    cap.sparks.push({
      id: genId(),
      kind: 'spark',
      x: x + (Math.random() - 0.5) * 12,
      y: y + (Math.random() - 0.5) * 12,
      vx: (Math.random() - 0.5) * 90,
      vy: -30 - Math.random() * 70,
      life: 0.4 + Math.random() * 0.28,
      max: 0.68
    })
  }
}

function burstCatchPowder(cap, x, y) {
  if (!cap.sparks) cap.sparks = []
  for (let n = 0; n < 26; n += 1) {
    const ang = (Math.PI * 2 * n) / 26 + Math.random() * 0.4
    const spd = 46 + Math.random() * 120
    cap.sparks.push({
      id: genId(),
      kind: 'powder',
      x: x + (Math.random() - 0.5) * 8,
      y: y + (Math.random() - 0.5) * 8,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd - 18,
      rot: Math.random() * 360,
      life: 0.55 + Math.random() * 0.45,
      max: 1
    })
  }
}

function burstCatchOpenFx(cap, x, y) {
  if (!cap.sparks) cap.sparks = []
  cap.sparks.push(
    { id: genId(), kind: 'beam', x, y, rot: 0, life: 0.95, max: 0.95 },
    { id: genId(), kind: 'ripple', x, y, rot: 0, r: 10, life: 0.95, max: 0.95 },
    { id: genId(), kind: 'ripple', x, y, rot: 40, r: 6, life: 0.72, max: 0.72 }
  )
  burstCatchSparks(cap, x, y)
}

function tickWorldFishCatch(cap, state, currentRoster, sizes, L, dt) {
  if (!cap?.active) return cap
  cap.t = (cap.t || 0) + dt
  const origin = catchOrigin(L)
  const kind = cap.kind === 'out' ? 'out' : 'in'
  const fly = kind === 'out' ? 0.62 : 0.52
  const hold = kind === 'in' ? 0.7 : 0.22
  const gone = kind === 'in' ? 0.78 : 0.9
  if (!cap.balls) {
    const rows = []
    state.fish.forEach((fish, i) => {
      if (!fish || !sizes[i]) return
      rows.push({ fish, size: sizes[i], id: currentRoster[i]?.id || `catch-${i}` })
    })
    if (!rows.length) {
      if (cap.t < 0.28) return cap
      cap.active = false
      cap.done = true
      return cap
    }
    cap.balls = rows.map((row) => {
      const landX = row.fish.x + row.size.width * 0.5
      const landY = kind === 'out'
        ? catchFloorY(L, row.fish, row.size)
        : row.fish.y + row.size.height * 0.5
      if (kind === 'out') {
        row.fish.eaten = true
        row.fish.eatFade = 0
        row.fish.dash = false
        row.fish.released = false
      }
      return {
        id: `ball-${row.id}`,
        fishId: row.id,
        ox: origin.x,
        oy: origin.y,
        tx: landX,
        ty: landY,
        x: origin.x,
        y: origin.y,
        rot: kind === 'in' ? -40 : 40,
        scale: 1,
        opacity: 1,
        phase: 'fly',
        u: 0
      }
    })
    cap.sparks = []
  }

  let allDone = true
  cap.balls.forEach((b) => {
    const i = currentRoster.findIndex((row) => row?.id === b.fishId)
    const fish = i >= 0 ? state.fish[i] : null
    const size = i >= 0 ? sizes[i] : null
    if (fish && size && kind === 'in' && (b.phase === 'fly' || b.phase === 'hold' || b.phase === 'open')) {
      b.tx = fish.x + size.width * 0.5
      b.ty = fish.y + size.height * 0.5
    }
    const tx = b.tx ?? origin.x
    const ty = b.ty ?? origin.y
    if (b.phase === 'fly') {
      allDone = false
      b.u = Math.min(1, (b.u || 0) + dt / fly)
      const u = easeOutCubic(b.u)
      const lift = Math.min(150, Math.hypot(tx - b.ox, ty - b.oy) * 0.3 + 58)
      b.x = b.ox + (tx - b.ox) * u
      b.y = b.oy + (ty - b.oy) * u - 4 * lift * u * (1 - u)
      b.rot += (kind === 'in' ? 780 : -620) * dt
      if (b.u >= 1) {
        b.hold = 0
        b.rot = 0
        if (kind === 'in') {
          b.phase = 'hold'
          if (fish) {
            fish.eaten = true
            fish.eatFade = 1
            fish.dash = false
          }
          burstCatchSparks(cap, b.x, b.y)
        } else {
          b.phase = 'dust'
          b.tx = b.x
          b.ty = b.y
          burstCatchPowder(cap, b.x, b.y)
        }
      }
    } else if (b.phase === 'dust') {
      allDone = false
      b.hold = (b.hold || 0) + dt
      b.x = tx
      b.y = ty
      b.opacity = Math.max(0, 1 - b.hold * 5.5)
      b.scale = Math.max(0, 1 - b.hold * 4.5)
      if (b.hold >= 0.28) {
        b.phase = 'open'
        b.hold = 0
        b.opacity = 0
        b.scale = 0
        if (fish && size) {
          fish.x = b.x - size.width * 0.5
          fish.y = b.y - size.height * 0.5
          fish.tx = fish.x
          fish.ty = fish.y
          fish.eaten = false
          fish.eatFade = 1
          fish.released = true
          fish.dash = false
          clampFish(fish, L, size, fish._layer, true)
        }
        burstCatchOpenFx(cap, b.x, b.y)
      }
    } else if (b.phase === 'hold') {
      allDone = false
      b.hold = (b.hold || 0) + dt
      b.x = tx
      b.y = ty
      b.rot = Math.sin(b.hold * 16) * 22
      b.scale = 1 + Math.sin(b.hold * 24) * 0.07
      if (fish) fish.eatFade = Math.max(0, (fish.eatFade ?? 1) - dt * 5)
      if (b.hold >= hold) {
        b.phase = 'gone'
        b.gone = 0
      }
    } else if (b.phase === 'open') {
      allDone = false
      b.hold = (b.hold || 0) + dt
      b.opacity = 0
      b.scale = 0
      if (b.hold >= 0.85) {
        b.phase = 'gone'
        b.gone = 0
      }
    } else if (b.phase === 'gone') {
      b.gone = (b.gone || 0) + dt
      const g = Math.min(1, b.gone / gone)
      if (kind === 'in') {
        if (!b.dusted) {
          b.dusted = true
          burstCatchPowder(cap, tx, ty)
        }
        b.opacity = Math.max(0, 1 - g * 2.4)
        b.scale = Math.max(0, 1 - g * 1.6)
      } else {
        b.opacity = 0
        b.scale = 0
      }
      if (g < 1) allDone = false
    }
  })

  cap.sparks = (cap.sparks || []).filter((s) => {
    const kindFx = s.kind || 'spark'
    if (kindFx === 'powder') {
      s.x += s.vx * dt
      s.y += s.vy * dt
      s.vx *= Math.exp(-2.6 * dt)
      s.vy *= Math.exp(-2.2 * dt)
      s.vy -= 28 * dt
      s.rot = (s.rot || 0) + 260 * dt
    } else if (kindFx === 'ripple') {
      s.r = (s.r || 8) + 210 * dt
      s.rot = (s.rot || 0) + 240 * dt
    } else if (kindFx === 'beam') {
      s.rot = (s.rot || 0) + 480 * dt
    } else {
      s.x += (s.vx || 0) * dt
      s.y += (s.vy || 0) * dt
      s.vy = (s.vy || 0) + 80 * dt
    }
    s.life -= dt
    return s.life > 0
  })
  if (allDone && !(cap.sparks || []).length && cap.t > fly) {
    cap.active = false
    cap.done = true
  }
  if (cap.t > 6.2) {
    cap.active = false
    cap.done = true
  }
  return cap
}

function syncCatchFx(map, layer, items) {
  if (!layer) {
    map.forEach((el) => el.remove())
    map.clear()
    return
  }
  const keep = new Set()
  ;(items || []).forEach((s) => {
    if (!s?.id) return
    keep.add(s.id)
    const kind = s.kind || 'spark'
    const cls = kind === 'powder'
      ? 'ocean-catch-powder'
      : kind === 'ripple'
        ? 'ocean-catch-ripple'
        : kind === 'beam'
          ? 'ocean-catch-beam'
          : 'ocean-catch-spark'
    let el = map.get(s.id)
    if (!el) {
      el = document.createElement('span')
      el.className = cls
      layer.appendChild(el)
      map.set(s.id, el)
    } else if (el.className !== cls) {
      el.className = cls
    }
    const life = Math.max(0, Math.min(1, s.life / (s.max || 0.7)))
    if (kind === 'ripple') {
      const r = Math.max(8, s.r || 10)
      el.style.width = `${r * 2}px`
      el.style.height = `${r * 2}px`
      el.style.marginLeft = `${-r}px`
      el.style.marginTop = `${-r}px`
      el.style.transform = `translate3d(${s.x}px, ${s.y}px, 0) rotate(${Math.round(s.rot || 0)}deg)`
      el.style.opacity = `${life * 0.9}`
    } else if (kind === 'beam') {
      const sc = 0.55 + (1 - life) * 1.15
      el.style.transform = `translate3d(${s.x}px, ${s.y}px, 0) rotate(${Math.round(s.rot || 0)}deg) scale(${sc})`
      el.style.opacity = `${Math.min(1, life * 1.2)}`
    } else if (kind === 'powder') {
      el.style.transform = `translate3d(${s.x}px, ${s.y}px, 0) rotate(${Math.round(s.rot || 0)}deg) scale(${0.35 + life * 0.9})`
      el.style.opacity = `${life}`
    } else {
      el.style.transform = `translate3d(${s.x}px, ${s.y}px, 0) scale(${0.45 + life * 0.7})`
      el.style.opacity = `${life}`
    }
  })
  map.forEach((el, id) => {
    if (keep.has(id)) return
    el.remove()
    map.delete(id)
  })
}

function syncCatchBalls(map, layer, balls) {
  if (!layer) {
    map.forEach((el) => el.remove())
    map.clear()
    return
  }
  const keep = new Set()
  ;(balls || []).forEach((b) => {
    if (!b?.id) return
    keep.add(b.id)
    let el = map.get(b.id)
    if (!el) {
      el = document.createElement('div')
      el.className = 'ocean-catch-ball'
      el.innerHTML = '<i class="ocean-catch-ball-glow"></i><i class="ocean-catch-ball-lid"></i><i class="ocean-catch-ball-bowl"></i><i class="ocean-catch-ball-band"></i><i class="ocean-catch-ball-btn"></i>'
      layer.appendChild(el)
      map.set(b.id, el)
    }
    el.classList.toggle('is-hold', b.phase === 'hold')
    el.classList.toggle('is-open', b.phase === 'open')
    el.style.transform = `translate3d(${b.x}px, ${b.y}px, 0) rotate(${Math.round(b.rot)}deg) scale(${Number(b.scale) || 1})`
    el.style.opacity = `${b.opacity ?? 1}`
  })
  map.forEach((el, id) => {
    if (keep.has(id)) return
    el.remove()
    map.delete(id)
  })
}

function pickLoongPath(fish) {
  const roll = Math.random()
  fish._loongPath = roll < 0.42 ? 'coil' : roll < 0.78 ? 'wall' : 'rise'
  const hold = fish._loongPath === 'rise'
    ? 6500 + Math.random() * 4500
    : fish._loongPath === 'wall'
      ? 14000 + Math.random() * 9000
      : 11000 + Math.random() * 8000
  fish.turnAt = performance.now() + hold
}

function loongCoursePoint(fish, L, size, t, i) {
  const box = loongBox(L, size, fish)
  const minX = box.minX
  const maxX = box.maxX
  const minY = box.minY
  const maxY = box.maxY
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const rx = Math.max(36, (maxX - minX) * 0.42)
  const ry = Math.max(18, (maxY - minY) * 0.38)
  const kind = fish._loongPath
  const spin = t + i * 0.85
  let px
  let py
  if (kind === 'wall') {
    const hug = Math.max(4, size.height * 0.06)
    const x0 = minX + hug
    const x1 = maxX - hug
    const y0 = minY + hug
    const y1 = maxY - hug
    const w = Math.max(12, x1 - x0)
    const h = Math.max(12, y1 - y0)
    const peri = 2 * (w + h)
    let d = ((spin * 38) % peri + peri) % peri
    if (d < w) {
      px = x0 + d
      py = y0
    } else if (d < w + h) {
      px = x1
      py = y0 + (d - w)
    } else if (d < w + h + w) {
      px = x1 - (d - w - h)
      py = y1
    } else {
      px = x0
      py = y1 - (d - w - h - w)
    }
  } else if (kind === 'rise') {
    const a = spin * 0.4
    px = cx + Math.sin(a) * rx * 0.9
    const surface = minY + (maxY - minY) * 0.06
    py = surface + Math.abs(Math.sin(spin * 0.85)) * ry * 0.22
  } else {
    const a = spin * 0.58
    const pulse = 0.68 + 0.32 * Math.sin(spin * 0.28)
    px = cx + Math.cos(a) * rx * pulse
    py = cy + Math.sin(a * 2.2) * ry * pulse
  }
  return { x: px - size.width * 0.5, y: py - size.height * 0.5 }
}

function bootLoongMind(fish, i, now, L, size) {
  const perchActs = { rest: 1, settle: 1, peek: 1, climb: 1, dive: 1, descend: 1 }
  if (perchActs[fish._loongAct]) {
    fish._loongAct = 'soar'
    fish._loongPose = ''
    pickWander(fish, L, size, true)
    if (Number.isFinite(fish.tx)) fish.x = fish.tx
    if (Number.isFinite(fish.ty)) fish.y = fish.ty
  }
  if (fish._loongAct) return
  fish._loongMood = 0.26 + ((i * 17) % 55) / 100
  fish._loongEnergy = 0.3 + ((i * 29) % 45) / 100
  fish._loongAct = 'soar'
  fish._loongPose = ''
  fish._loongUntil = now + 9000
  pickWander(fish, L, size, true)
  if (Number.isFinite(fish.tx)) fish.x = fish.tx
  if (Number.isFinite(fish.ty)) fish.y = fish.ty
}

function tickLoongMind(fish, L, size, now, dt, i) {
  bootLoongMind(fish, i, now, L, size)
  if (fish._loongTap) {
    fish._loongTap = 0
    fish.dash = true
  }
  return false
}

function shooFish(fish, L, size, fromX, fromY) {
  const cx = fish.x + size.width * 0.5
  const cy = fish.y + size.height * 0.5
  let dx = cx - fromX
  let dy = cy - fromY
  if (dx * dx + dy * dy < 36) {
    dx = cx < L.w * 0.5 ? 1 : -1
    dy = cy < L.h * 0.5 ? 0.65 : -0.65
  }
  const dist = Math.sqrt(dx * dx + dy * dy) || 1
  const run = L.mobile ? 220 : 300
  const box = tankBox(L, size)
  const { minY, maxY } = swimBand(L, size, fish._layer, !!fish._roamAll)
  const nx = fish.x + (dx / dist) * run
  fish.tx = L.wrapX && !L.tank ? nx : Math.max(box.minX, Math.min(box.maxX, nx))
  fish.ty = Math.max(box.minY, Math.min(box.maxY, Math.max(minY, Math.min(maxY, fish.y + (dy / dist) * run))))
  fish.fleeUntil = performance.now() + 900
  fish.turnAt = fish.fleeUntil + 500
  fish.eatUntil = 0
  fish.dash = true
  startKick(fish, performance.now(), 1)
}

function rosterKey(roster) {
  return (roster || []).map((f) => `${f.id}:${f.key}:${f.src}:${f.owner || ''}`).join('|')
}

function actorLookSig(roster, looks) {
  return (roster || []).map((entry) => {
    const look = looks?.[entry?.id] || {}
    return [
      entry?.id,
      look.art === 'b' ? 'b' : 'a',
      look.gender || '',
      look.pregnant ? 1 : 0,
      look.generation || 0,
      entry?.nick || '',
      look.morphLabel || '',
      look.shineText || '',
      look.feedWait?.waiting ? 1 : 0,
      look.feedWait?.today || 0,
      look.feedWait?.helpToday || 0,
      (look.helpers || []).length
    ].join(':')
  }).join('|')
}

function syncFloatLayer(map, layer, items, className, apply, text) {
  if (!layer) {
    map.forEach((el) => el.remove())
    map.clear()
    return
  }
  const keep = new Set()
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    if (!item?.id) continue
    keep.add(item.id)
    let el = map.get(item.id)
    if (!el) {
      el = document.createElement('span')
      el.className = className
      if (text) el.textContent = text
      layer.appendChild(el)
      map.set(item.id, el)
    }
    apply(el, item)
  }
  map.forEach((el, id) => {
    if (keep.has(id)) return
    el.remove()
    map.delete(id)
  })
}


function loadRoster(mode, host) {
  const user = mode === 'tank' ? (host || getCurrentUser()) : getCurrentUser()
  return mode === 'tank' ? getTankRoamRoster(user) : getShowcaseWorldRoster(user)
}

export default function OceanAmbience({ mode = 'world' }) {
  const location = useLocation()
  const navigate = useNavigate()
  const path = String(location?.pathname || '')
  const host = tankHostFromPath(path)
  const me = getCurrentUser()
  const visiting = mode === 'tank' && !!host && host !== me
  const onTankPage = path.includes('my-tank') || /\/tank\//.test(path)
  const busyPage = path.includes('my-backpack') || (path.includes('/exchange') && !path.includes('exchange-shop')) || path.includes('fish-swap')
  const pathHidden = (mode === 'world' && (onTankPage || busyPage)) || (mode === 'tank' && !onTankPage)
  const [hideWorldFish, setHideWorldFish] = useState(() => isWorldFishHidden())
  const [worldFx, setWorldFx] = useState('')
  const hidden = pathHidden || (mode === 'world' && hideWorldFish && worldFx !== 'out')
  const showWorldFishToggle = mode === 'world' && !onTankPage && !busyPage
  const catchRef = useRef(null)
  const catchBallRef = useRef(null)
  const catchBallNodeRef = useRef(new Map())
  const catchSparkRef = useRef(null)
  const catchSparkNodeRef = useRef(new Map())
  const bubbles = useMemo(() => BUBBLES, [])
  const [rallyPhase, setRallyPhase] = useState('')
  const [rallySpecies, setRallySpecies] = useState('all')
  const [rallyLabel, setRallyLabel] = useState('全部')
  const rallyPhaseRef = useRef('')
  const rallySpeciesRef = useRef('all')
  const rallyMarkRef = useRef(null)
  const rallyIgnoreFeedUntil = useRef(0)
  const paidFeedAt = useRef(0)
  const tankOwner = visiting ? host : me
  const [rallyList, setRallyList] = useState(() => (mode === 'tank' ? listTankRallies(visiting ? host : me) : []))
  const [tankLights, setTankLights] = useState(() => listTankLights(tankOwner))
  const tankLightsRef = useRef(tankLights)
  const [lightHudOpen, setLightHudOpen] = useState(false)
  const [clockMs, setClockMs] = useState(() => Date.now())
  const daylight = tankDaylight(new Date(clockMs))
  const tankUnlit = mode === 'tank'
  const daylightRef = useRef(daylight)
  const [placeLight, setPlaceLight] = useState(() => !visiting && isPlacingTankLight())
  const placeLightRef = useRef(false)
  const [tankEdit, setTankEdit] = useState(false)
  const tankEditRef = useRef(false)
  const [tankDecors, setTankDecors] = useState(() => listTankDecors(tankOwner))
  const [placeItem, setPlaceItem] = useState(null)
  const placeItemRef = useRef(null)
  const [pickProp, setPickProp] = useState(null)
  const pickPropRef = useRef(null)
  const [moveProp, setMoveProp] = useState(false)
  const movePropRef = useRef(false)
  const dragPropRef = useRef(null)
  const tankDecorsRef = useRef([])
  const [placeables, setPlaceables] = useState(() => listTankPlaceables(me))
  const [editBagOpen, setEditBagOpen] = useState(true)
  const [feedHud, setFeedHud] = useState('')
  const [bait, setBait] = useState('flake')
  const [feedPickOpen, setFeedPickOpen] = useState(false)
  const [feedStock, setFeedStock] = useState(() => ({
    worm: countInventoryItem(getCurrentUser(), FISH_POTION_WORM_ID),
    ranchu: countInventoryItem(getCurrentUser(), FISH_FEED_RANCHU_ID)
  }))
  const feedHudRef = useRef('')
  const lookBump = useRef(0)
  const shooRef = useRef([])
  const loongTapRef = useRef(0)
  const loongAimRef = useRef(null)
  const panRef = useRef(null)
  const worldRef = useRef(null)
  const foodLayerRef = useRef(null)
  const heartLayerRef = useRef(null)
  const foodNodeRef = useRef(new Map())
  const heartNodeRef = useRef(new Map())
  const actorNodeRef = useRef(new Map())
  const baitRef = useRef('flake')
  const actorSigRef = useRef('')
  const fitZoomRef = useRef(typeof window === 'undefined' ? 0.12 : tankFitZoom())
  const rosterRef = useRef(loadRoster(mode, host))
  const bootLayout = typeof window === 'undefined' ? { w: 0, pan: false, wide: false, rotate: false } : layout(mode, (rosterRef.current || []).length)
  const uiTopRef = useRef(bootLayout.uiTop || 0)
  const worldWRef = useRef(bootLayout.w)
  const worldHRef = useRef(bootLayout.h || 0)
  const panFlagRef = useRef(!!bootLayout.pan)
  const wideFlagRef = useRef(!!bootLayout.wide)
  const rotateFlagRef = useRef(!!bootLayout.rotate)
  const [worldW, setWorldW] = useState(bootLayout.w)
  const [worldH, setWorldH] = useState(bootLayout.h || 0)
  const [pan, setPan] = useState(!!bootLayout.pan)
  const [wide, setWide] = useState(!!bootLayout.wide)
  const [rotate, setRotate] = useState(!!bootLayout.rotate)
  const [zoom, setZoom] = useState(() => getTankZoom())
  const [fitZoom, setFitZoom] = useState(() => (typeof window === 'undefined' ? 0.12 : tankFitZoom()))
  const [uiTop, setUiTop] = useState(() => bootLayout.uiTop || 0)
  const zoomRef = useRef(getTankZoom())
  const pinchRef = useRef(null)
  const [actors, setActors] = useState(() => loadRoster(mode, host).map((f, i) => ({
    ...f,
    x: 40 + i * 80,
    y: 120 + i * 80,
    face: i % 2 === 0 ? 1 : -1,
    tilt: 0,
    dash: false,
    eating: false
  })))
  const sim = useRef(null)
  baitRef.current = bait
  rallyPhaseRef.current = rallyPhase
  rallySpeciesRef.current = rallySpecies
  tankLightsRef.current = tankLights
  daylightRef.current = daylight
  placeLightRef.current = !!placeLight
  tankEditRef.current = !!tankEdit
  placeItemRef.current = placeItem
  pickPropRef.current = pickProp
  movePropRef.current = !!moveProp
  tankDecorsRef.current = tankDecors

  useEffect(() => {
    const sync = () => setHideWorldFish(isWorldFishHidden())
    window.addEventListener(WORLD_FISH_HIDE_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(WORLD_FISH_HIDE_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  useEffect(() => {
    const onBait = (e) => {
      const kind = e?.detail?.kind
      if (kind === 'flake' || kind === 'worm' || kind === 'ranchu') setBait(kind)
    }
    window.addEventListener(TANK_BAIT_EVENT, onBait)
    return () => window.removeEventListener(TANK_BAIT_EVENT, onBait)
  }, [])

  useEffect(() => {
    if (hidden || mode !== 'tank') return undefined
    const tick = () => setClockMs(Date.now())
    tick()
    const t = window.setInterval(tick, 30000)
    return () => window.clearInterval(t)
  }, [hidden, mode])

  useEffect(() => {
    if (mode !== 'tank') return undefined
    if (hidden) {
      exitTankWideWatch()
      resetTankZoom()
      return undefined
    }
    return () => {
      exitTankWideWatch()
      resetTankZoom()
    }
  }, [hidden, mode])

  useEffect(() => {
    if (hidden || mode !== 'tank') return undefined
    const onZoom = (e) => {
      const next = Number(e?.detail?.zoom) || getTankZoom()
      zoomRef.current = next
      setZoom(next)
      const el = panRef.current
      const focus = pinchRef.current
      requestAnimationFrame(() => {
        applyTankFocus(el, focus?.fx ?? 0.5, focus?.fy ?? 0.5)
      })
    }
    window.addEventListener(TANK_ZOOM_EVENT, onZoom)
    const el = panRef.current
    const distOf = (e) => {
      if (!e.touches || e.touches.length < 2) return 0
      const a = e.touches[0]
      const b = e.touches[1]
      return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    }
    const onStart = (e) => {
      if (e.touches.length !== 2 || !el) return
      const a = e.touches[0]
      const b = e.touches[1]
      const focus = tankFocusFromClient(el, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, rotateFlagRef.current)
      pinchRef.current = { dist: distOf(e), zoom: getTankZoom(), fx: focus.fx, fy: focus.fy }
    }
    const onMove = (e) => {
      if (!pinchRef.current || e.touches.length !== 2) return
      e.preventDefault()
      const d = distOf(e)
      if (d < 10 || pinchRef.current.dist < 10) return
      setTankZoom(pinchRef.current.zoom * (d / pinchRef.current.dist), { instant: true })
    }
    const onEnd = (e) => {
      if (e.touches && e.touches.length >= 2) return
      pinchRef.current = null
    }
    const onGesture = (e) => {
      e.preventDefault()
    }
    if (el) {
      el.addEventListener('touchstart', onStart, { passive: true })
      el.addEventListener('touchmove', onMove, { passive: false })
      el.addEventListener('touchend', onEnd)
      el.addEventListener('touchcancel', onEnd)
      el.addEventListener('gesturestart', onGesture, { passive: false })
      el.addEventListener('gesturechange', onGesture, { passive: false })
    }
    return () => {
      window.removeEventListener(TANK_ZOOM_EVENT, onZoom)
      if (el) {
        el.removeEventListener('touchstart', onStart)
        el.removeEventListener('touchmove', onMove)
        el.removeEventListener('touchend', onEnd)
        el.removeEventListener('touchcancel', onEnd)
        el.removeEventListener('gesturestart', onGesture)
        el.removeEventListener('gesturechange', onGesture)
      }
    }
  }, [hidden, mode])

  useEffect(() => {
    if (!pan) return
    applyTankFocus(panRef.current, pinchRef.current?.fx ?? 0.5, pinchRef.current?.fy ?? 0.5)
  }, [pan])

  useEffect(() => {
    if (mode !== 'tank' || visiting) return undefined
    if (location?.state?.placeLight || isPlacingTankLight()) {
      beginPlaceTankLight()
      setPlaceLight(true)
    }
    const itemId = String(location?.state?.editItemId || '')
    if (location?.state?.tankEdit || itemId) {
      setTankEdit(true)
      setPlaceables(listTankPlaceables(getCurrentUser()))
      if (itemId) {
        const item = getItem(itemId)
        if (item) {
          setPlaceItem({
            itemId: item.id,
            qty: 1,
            name: item.name || '道具',
            icon: item.icon || '🎁',
            type: item.type,
            look: item.look || 'plant'
          })
          setPickProp(null)
          setMoveProp(false)
        }
      }
      navigate(location.pathname, { replace: true, state: {} })
    }
    return undefined
  }, [mode, visiting, location?.state?.placeLight, location?.state?.tankEdit, location?.state?.editItemId, location?.pathname, navigate])

  useEffect(() => {
    const owner = visiting ? host : getCurrentUser()
    const refresh = () => {
      setTankLights(listTankLights(owner))
      setTankDecors(listTankDecors(owner))
      const rallies = listTankRallies(owner)
      setRallyList(rallies)
      if (sim.current) sim.current.rallies = rallies
      if (rallies.length && rallyPhaseRef.current !== 'pick' && rallyPhaseRef.current !== 'aim') {
        setRallyPhase('on')
      } else if (!rallies.length && rallyPhaseRef.current === 'on') {
        setRallyPhase('')
      }
      if (!visiting) setPlaceables(listTankPlaceables(getCurrentUser()))
      const me = getCurrentUser()
      setFeedStock({
        worm: countInventoryItem(me, FISH_POTION_WORM_ID),
        ranchu: countInventoryItem(me, FISH_FEED_RANCHU_ID)
      })
    }
    refresh()
    const onRt = (e) => {
      const key = e?.detail?.key
      if (
        key &&
        key !== '__ALL__' &&
        key !== 'jiameng_tank_lights' &&
        key !== 'jiameng_tank_decors' &&
        key !== 'jiameng_tank_rallies' &&
        key !== 'jiameng_inventories'
      ) return
      refresh()
    }
    window.addEventListener(REALTIME_UPDATE_EVENT, onRt)
    return () => window.removeEventListener(REALTIME_UPDATE_EVENT, onRt)
  }, [visiting, host])

  useEffect(() => {
    if (hidden || mode !== 'tank' || visiting) return undefined
    const onEdit = (e) => {
      const action = e?.detail?.action
      if (action === 'close') {
        setTankEdit(false)
        setPlaceItem(null)
        setPickProp(null)
        setMoveProp(false)
        endPlaceTankLight()
        setPlaceLight(false)
        return
      }
      setTankEdit(true)
      setPlaceables(listTankPlaceables(getCurrentUser()))
      const itemId = String(e?.detail?.itemId || '')
      if (itemId) {
        const item = getItem(itemId)
        if (item) {
          setPlaceItem({
            itemId: item.id,
            type: item.type,
            look: item.look || 'plant',
            name: item.name || '道具'
          })
          setPickProp(null)
          setMoveProp(false)
        }
      }
    }
    window.addEventListener(TANK_EDIT_EVENT, onEdit)
    return () => window.removeEventListener(TANK_EDIT_EVENT, onEdit)
  }, [hidden, mode, visiting])

  useEffect(() => {
    if (hidden || mode !== 'tank' || visiting || !tankEdit) return undefined
    const frac = (cx, cy) => {
      const mapped = mapClientToTank(cx, cy, panRef.current)
      const L = stableLayout(mode, (rosterRef.current || []).length)
      return {
        x: mapped.x / Math.max(1, L.w),
        y: mapped.y / Math.max(1, L.h)
      }
    }
    const onMove = (e) => {
      const drag = dragPropRef.current
      if (!drag) return
      e.preventDefault()
      const f = frac(e.clientX, e.clientY)
      if (drag.kind === 'light') {
        const x = Math.max(0.06, Math.min(0.94, f.x))
        setTankLights((prev) => prev.map((row) => (row.id === drag.id ? { ...row, x } : row)))
        return
      }
      const x = Math.max(0.06, Math.min(0.94, f.x))
      const y = Math.max(0.18, Math.min(0.94, f.y))
      setTankDecors((prev) => prev.map((row) => (row.id === drag.id ? { ...row, x, y } : row)))
    }
    const onUp = () => {
      const drag = dragPropRef.current
      if (!drag) return
      dragPropRef.current = null
      const user = getCurrentUser()
      if (drag.kind === 'light') {
        const row = (tankLightsRef.current || []).find((it) => it.id === drag.id)
        if (row) {
          const r = moveTankLight(user, drag.id, row.x)
          if (r.success) setTankLights(r.lights || [])
        }
        return
      }
      const row = (tankDecorsRef.current || []).find((it) => it.id === drag.id)
      if (row) {
        const r = updateTankDecor(user, drag.id, { x: row.x, y: row.y })
        if (r.success) setTankDecors(r.decors || [])
      }
    }
    window.addEventListener('pointermove', onMove, { passive: false })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [hidden, mode, visiting, tankEdit])

  useEffect(() => {
    if (hidden || mode !== 'tank') return undefined
    const onRally = (e) => {
      if (visiting) return
      const action = e?.detail?.action
      if (action === 'clear') {
        const r = clearAllTankRallies(getCurrentUser())
        if (sim.current) sim.current.rallies = r.rallies || []
        setRallyList(r.rallies || [])
        setRallyPhase('')
        return
      }
      setRallyPhase('pick')
    }
    window.addEventListener(TANK_RALLY_EVENT, onRally)
    return () => window.removeEventListener(TANK_RALLY_EVENT, onRally)
  }, [hidden, mode, visiting])

  useEffect(() => {
    const refresh = (force) => {
      const next = loadRoster(mode, host)
      if (!force && rosterKey(rosterRef.current) === rosterKey(next)) return
      rosterRef.current = next
    }
    refresh(true)
    const onRt = (e) => {
      const key = e?.detail?.key
      if (
        key &&
        key !== '__ALL__' &&
        key !== 'jiameng_equipped_effects' &&
        key !== 'jiameng_inventories' &&
        key !== 'jiameng_items' &&
        key !== 'jiameng_pets'
      ) return
      refresh(true)
    }
    const timer = window.setInterval(() => refresh(false), 1200)
    window.addEventListener(REALTIME_UPDATE_EVENT, onRt)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener(REALTIME_UPDATE_EVENT, onRt)
    }
  }, [mode, host, hidden])

  useEffect(() => {
    if (hidden) return undefined
    const startRoster = rosterRef.current
    const L0 = layout(mode, startRoster.length)
    worldWRef.current = L0.w
    panFlagRef.current = !!L0.pan
    wideFlagRef.current = !!L0.wide
    rotateFlagRef.current = !!L0.rotate
    setWorldW(L0.w)
    setWorldH(L0.h)
    if (L0.fitZoom) setFitZoom(L0.fitZoom)
    setPan(!!L0.pan)
    setWide(!!L0.wide)
    setRotate(!!L0.rotate)
    const startLooks = loadLooks(startRoster, visiting)
    const startRallies = mode === 'tank' ? listTankRallies(host || getCurrentUser()) : []
    const startLive = worldRallies(startRallies, L0)
    sim.current = {
      food: [],
      hearts: [],
      heartAt: {},
      looks: startLooks,
      looksAt: 0,
      breedPairs: mode === 'tank' ? listBreedPairs(host || getCurrentUser()) : [],
      rallies: startRallies,
      rallyShow: {},
      fish: startRoster.map((entry, i) => {
        const size = fishSize(entry, L0, startLooks[entry.id])
        return spawnFish(
          i,
          startRoster.length,
          L0,
          size,
          speciesSwimLayer(entry?.key),
          mode !== 'tank',
          rallyForFish(entry, startLooks[entry.id], startLive)
        )
      })
    }

    let last = performance.now()
    let raf = 0

    const tick = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const L = stableLayout(mode, (rosterRef.current || []).length)
      if (worldWRef.current !== L.w || worldHRef.current !== L.h) {
        const ox = Math.max(1, worldWRef.current || L.w)
        const oy = Math.max(1, worldHRef.current || L.h)
        if (sim.current && ox > 8 && oy > 8) {
          scaleSimToWorld(sim.current, L.w / ox, L.h / oy)
        }
        worldWRef.current = L.w
        worldHRef.current = L.h
        setWorldW(L.w)
        setWorldH(L.h)
      }
      if (L.fitZoom && Math.abs(fitZoomRef.current - L.fitZoom) > 0.0008) {
        fitZoomRef.current = L.fitZoom
        setFitZoom(L.fitZoom)
      }
      if (L.uiTop != null && uiTopRef.current !== L.uiTop) {
        uiTopRef.current = L.uiTop
        setUiTop(L.uiTop)
      }
      if (panFlagRef.current !== !!L.pan) {
        panFlagRef.current = !!L.pan
        setPan(!!L.pan)
      }
      if (wideFlagRef.current !== !!L.wide) {
        wideFlagRef.current = !!L.wide
        setWide(!!L.wide)
      }
      if (rotateFlagRef.current !== !!L.rotate) {
        rotateFlagRef.current = !!L.rotate
        setRotate(!!L.rotate)
      }
      const state = sim.current
      if (!state) return
      const currentRoster = rosterRef.current || []

      const sig = rosterKey(currentRoster)
      if (
        state.rosterSig !== sig ||
        !state.looks ||
        now - (state.looksAt || 0) > (mode === 'tank' ? 800 : 2000) ||
        state.lookTick !== lookBump.current
      ) {
        if (!visiting) tickPetBreeding(getCurrentUser())
        state.looks = loadLooks(currentRoster, visiting)
        state.looksAt = now
        state.lookTick = lookBump.current
        state.rosterSig = sig
        if (mode === 'tank') state.breedPairs = listBreedPairs(host || getCurrentUser())
      }

      while (state.fish.length < currentRoster.length) {
        const i = state.fish.length
        const look = state.looks?.[currentRoster[i]?.id] || {}
        const size = fishSize(currentRoster[i], L, look)
        const born = spawnFish(
          i,
          currentRoster.length,
          L,
          size,
          speciesSwimLayer(currentRoster[i]?.key),
          mode !== 'tank',
          rallyForFish(currentRoster[i], look, worldRallies(state.rallies, L))
        )
        if (mode === 'tank' && currentRoster[i]?.shape === 'loong') {
          born._shape = 'loong'
          placeLoongInSky(born, L, size)
        }
        state.fish.push(born)
      }
      if (state.fish.length > currentRoster.length) {
        state.fish.length = currentRoster.length
      }

      const aimAlong = (fish, vx, vy) => {
        const ax = Math.abs(vx)
        const ay = Math.abs(vy)
        const loong = fish._shape === 'loong'
        if (ax > (loong ? 8 : 2.8) && ax > ay * (loong ? 0.22 : 0.5)) {
          const wantFace = vx >= 0 ? 1 : -1
          if (wantFace === fish.face) {
            fish._flipHold = 0
          } else {
            fish._flipHold = (fish._flipHold || 0) + dt
            if (fish._flipHold > (loong ? 0.42 : 0.18)) {
              fish.face = wantFace
              fish._flipHold = 0
            }
          }
        }
        const want = ax < 1.2 ? 0 : Math.atan2(vy, ax + 0.0001) * (180 / Math.PI)
        const maxTilt = L.tank
          ? (loong ? 52 : 16)
          : (ay >= ax * 0.65 ? 88 : 68)
        const clamped = Math.max(-maxTilt, Math.min(maxTilt, want))
        fish.tilt += (clamped - (fish.tilt || 0)) * Math.min(1, 3.4 * dt)
      }

      let foodBack = false
      state.food = state.food.filter((p) => {
        p.vy += 90 * dt
        if (p.vy > 62) p.vy = 62
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.life -= dt
        const keep = p.y < L.h + 20 && p.y > -40 && p.life > 0 && !p.eaten
        if (!keep && !p.eaten) foodBack = refundPaidFood(p) || foodBack
        return keep
      })
      if (foodBack) setFeedStock(readFeedStock())

      const sizes = currentRoster.map((entry, i) =>
        fishSize(entry, L, state.looks?.[entry?.id])
      )
      const liveRallies = mode === 'tank' ? worldRallies(state.rallies, L) : []
      state.fish.forEach((fish, i) => {
        const size = sizes[i]
        const entry = currentRoster[i]
        const look = state.looks?.[entry?.id]
        const hungry = !fishIsFull(fish, look, now)
        fish._w = size.width
        fish._h = size.height
        fish._shape = entry?.shape || ''
        fish._layer = speciesSwimLayer(entry?.key)
        if (mode === 'tank' && entry?.shape === 'loong' && !fish._sky) placeLoongInSky(fish, L, size)
        fish._headHome = mode === 'tank' && !hungry && entry?.shape !== 'loong' && !inHomeLayer(fish, L, size)
        fish._rally = liveRallies.length ? rallyForFish(entry, look, liveRallies) : null
        fish._roamAll = mode !== 'tank' || hungry || fish._headHome || !!fish._rally || entry?.shape === 'loong'
        clampFish(fish, L, size, fish._layer, fish._roamAll)
      })

      const foodClaim = new Map()
      ;(state.food || []).forEach((p) => {
        if (p.eaten) return
        let bestI = -1
        let bestD = Infinity
        state.fish.forEach((fish, i) => {
          if (now < (fish.fleeUntil || 0)) return
          if (fishIsFull(fish, state.looks?.[currentRoster[i]?.id], now)) return
          const mouth = mouthOf(fish, sizes[i], currentRoster[i])
          const d = (p.x - mouth.x) ** 2 + (p.y - mouth.y) ** 2
          if (d < bestD) {
            bestD = d
            bestI = i
          }
        })
        if (bestI >= 0) foodClaim.set(p.id, bestI)
      })

      const pendingShoo = shooRef.current
      if (pendingShoo.length) {
        pendingShoo.forEach((s) => {
          const i = currentRoster.findIndex((entry) => entry?.id === s.id)
          if (i < 0 || !state.fish[i] || !sizes[i]) return
          if (s.kind === 'nudge' || currentRoster[i]?.shape === 'loong') {
            state.fish[i]._loongTap = 1
            return
          }
          shooFish(state.fish[i], L, sizes[i], s.x, s.y)
        })
        shooRef.current = []
      }
      const loongAim = loongAimRef.current
      if (loongAim) loongAimRef.current = null
      if (loongTapRef.current) {
        loongTapRef.current = 0
        state.fish.forEach((fish, i) => {
          if (currentRoster[i]?.shape === 'loong') fish._loongTap = 1
        })
      }

      const worldRect = mode === 'tank' ? worldRef.current?.getBoundingClientRect?.() : null
      state.fish.forEach((fish, i) => {
        const size = sizes[i]
        if (fish?.eaten || !size) {
          if (fish) fish.dash = false
          return
        }
        const entry = currentRoster[i]
        const isLoong = entry?.shape === 'loong'
        if (isLoong && mode === 'tank') {
          if (loongAim) fish._loongAim = { x: loongAim.x, y: loongAim.y }
          flyLoongCruise(fish, L, size, now, dt, i, aimAlong, L.dash)
          return
        }
        const look = state.looks?.[entry?.id]
        const mouth = mouthOf(fish, size, entry)
        const target = (state.food || []).find((p) => !p.eaten && foodClaim.get(p.id) === i) || null
        const full = fishIsFull(fish, look, now)
        const sep = separateFish(fish, i, state.fish, sizes)

        if (now < fish.eatUntil) {
          fish.dash = false
          fish.tilt += (0 - (fish.tilt || 0)) * Math.min(1, 8 * dt)
          fish.x += sep.sx * 90 * dt
          fish.y += sep.sy * 90 * dt
          clampFish(fish, L, size, fish._layer, fish._roamAll)
          return
        }

        if (mode === 'tank' && !isLoong) yieldFromLoong(fish, i, state.fish, sizes, L, now, worldRect)

        if (now < (fish.fleeUntil || 0)) {
          const fx = (fish.tx ?? fish.x) - fish.x
          const fy = (fish.ty ?? fish.y) - fish.y
          const fd = Math.sqrt(fx * fx + fy * fy) || 1
          if (fd < 28) {
            fish.fleeUntil = 0
            pickWander(fish, L, size, fish._headHome ? false : fish._roamAll)
          } else {
            fish.dash = true
            aimAlong(fish, fx, fy)
            const sprint = L.dash * (L.mobile ? 1.7 : 1.85)
            fish.x += (fx / fd) * sprint * dt + sep.sx * 110 * dt
            fish.y += (fy / fd) * sprint * dt + sep.sy * 110 * dt
            clampFish(fish, L, size, fish._layer, fish._roamAll)
            return
          }
        }

        if (target && !full && !(isLoong && mode === 'tank')) {
          const dx = target.x - mouth.x
          const dy = target.y - mouth.y
          const dist = Math.sqrt(dx * dx + dy * dy) || 1
          if (dist < L.eatRange) {
            target.eaten = true
            fish.eatUntil = now + 220
            fish.sated = true
            fish.satedUntil = now + PET_GROWTH_GAP_MS
            fish._headHome = mode === 'tank' && !inHomeLayer(fish, L, size)
            fish._roamAll = mode !== 'tank' || fish._headHome
            fish.dash = false
            const owner = entry?.owner || getCurrentUser()
            const helper = visiting || (owner && owner !== getCurrentUser()) ? getCurrentUser() : ''
            const ate = recordPetEat(
              owner,
              entry?.growthSlotId || entry?.id,
              entry?.itemId,
              entry?.key,
              helper,
              {
                bait: target.kind || 'flake',
                amount: target.kind === 'ranchu' ? PET_RANCHU_MEALS : target.kind === 'worm' ? PET_WORM_MEALS : 1
              }
            )
            if ((target.kind === 'worm' || target.kind === 'ranchu') && !ate?.counted) {
              if (refundPaidFood(target)) setFeedStock(readFeedStock())
            } else {
              target.refunded = true
            }
            state.looks = loadLooks(currentRoster, visiting)
            state.looksAt = now
            state.fish.forEach((other, j) => {
              if (j === i || !sizes[j]) return
              const ocx = other.x + sizes[j].width * 0.5
              const ocy = other.y + sizes[j].height * 0.5
              const od = Math.hypot(ocx - target.x, ocy - target.y)
              if (od < 140) {
                if (currentRoster[j]?.shape === 'loong') other._loongTap = 1
                else shooFish(other, L, sizes[j], target.x, target.y)
              }
            })
            pickWander(fish, L, size, false)
            return
          }
          fish.dash = true
          aimAlong(fish, dx, dy)
          fish.x += (dx / dist) * L.dash * dt + sep.sx * 80 * dt
          fish.y += (dy / dist) * L.dash * dt + sep.sy * 80 * dt
          clampFish(fish, L, size, fish._layer, true)
        } else {
          if (!full) {
            const near = (state.food || []).find((p) => !p.eaten)
            if (near) {
              const nd = Math.hypot(near.x - mouth.x, near.y - mouth.y)
              if (nd < 130) {
                if (isLoong) fish._loongTap = 1
                else shooFish(fish, L, size, near.x, near.y)
                if (!isLoong) {
                  fish.dash = true
                  return
                }
              }
            }
          }
          fish.dash = false
          if (fish._rally) {
            const rcx = fish.x + size.width * 0.5
            const rcy = fish.y + size.height * 0.5
            const limit = Math.max(24, Number(fish._rally.r) || 48)
            const rd = Math.hypot(rcx - fish._rally.x, rcy - fish._rally.y)
            if (rd > limit * 1.25) {
              setFishRallyTarget(fish, L, size, fish._rally)
              fish.dash = rd > limit * 1.9
            } else if (!fish.turnAt || now > fish.turnAt) {
              setFishRallyTarget(fish, L, size, fish._rally)
              fish.dash = false
            }
          } else if (mode === 'tank' && (!fish.turnAt || now > fish.turnAt)) {
            const slot = entry?.growthSlotId || entry?.id
            const pair = (state.breedPairs || []).find((p) => p.maleId === slot || p.femaleId === slot)
            const mateId = pair ? (pair.maleId === slot ? pair.femaleId : pair.maleId) : ''
            const mateIdx = mateId ? currentRoster.findIndex((row) => (row.growthSlotId || row.id) === mateId) : -1
            if (mateIdx >= 0 && state.fish[mateIdx] && sizes[mateIdx]) {
              const mate = state.fish[mateIdx]
              const msize = sizes[mateIdx]
              const dxm = (mate.x + msize.width * 0.5) - (fish.x + size.width * 0.5)
              const dym = (mate.y + msize.height * 0.5) - (fish.y + size.height * 0.5)
              const dm = Math.sqrt(dxm * dxm + dym * dym) || 1
              if (dm > 88) {
                const band = swimBand(L, size, fish._layer, fish._roamAll)
                fish.tx = Math.max(12, Math.min(L.w - size.width - 12, mate.x + dxm * 0.35))
                fish.ty = Math.max(band.minY, Math.min(band.maxY, mate.y + dym * 0.2))
                fish.turnAt = now + 900 + Math.random() * 700
              }
            }
          }
          if (isLoong) {
            fish._loongT = (fish._loongT || i * 1.7) + dt
            if (!fish.turnAt || now > fish.turnAt) pickLoongPath(fish)
            const course = loongCoursePoint(fish, L, size, fish._loongT, i)
            fish.tx = course.x
            fish.ty = course.y
            let wx = course.x - fish.x + sep.sx * 6
            let wy = course.y - fish.y + sep.sy * 6
            const wd = Math.sqrt(wx * wx + wy * wy) || 1
            aimAlong(fish, wx, wy)
            const path = fish._loongPath
            const mul = path === 'wall' ? 0.5 : path === 'rise' ? 0.72 : 0.64
            const speed = cruiseSpeed(L, entry, size) * mul
            fish.x += (wx / wd) * speed * dt
            fish.y += (wy / wd) * speed * dt
            clampFish(fish, L, size, fish._layer, fish._roamAll)
            return
          }
          const dx = (fish.tx ?? fish.x) - fish.x
          const dy = (fish.ty ?? fish.y) - fish.y
          const dist = Math.sqrt(dx * dx + dy * dy) || 1
          const near = dist < Math.max(14, Math.min(36, size.width * 0.45))
          if (!fish.turnAt || now > fish.turnAt) {
            pickWander(fish, L, size, fish._headHome ? false : fish._roamAll)
          } else if (near) {
            fish.tilt += (0 - (fish.tilt || 0)) * Math.min(1, 4 * dt)
            fish.x += sep.sx * 18 * dt
            fish.y += sep.sy * 18 * dt
            clampFish(fish, L, size, fish._layer, fish._roamAll)
            return
          }
          let wx = (fish.tx ?? fish.x) - fish.x + sep.sx * 22
          let wy = (fish.ty ?? fish.y) - fish.y + sep.sy * 22
          const wd = Math.sqrt(wx * wx + wy * wy) || 1
          aimAlong(fish, wx, wy)
          const speed = cruiseSpeed(L, entry, size) * (fish._headHome ? 1.2 : 1)
          fish.x += (wx / wd) * speed * dt
          fish.y += (wy / wd) * speed * dt
          clampFish(fish, L, size, fish._layer, fish._roamAll)
        }
      })

      if (mode === 'world' && catchRef.current?.active) {
        tickWorldFishCatch(catchRef.current, state, currentRoster, sizes, L, dt)
        if (catchRef.current.done && !catchRef.current.flushed) {
          const kind = catchRef.current.kind
          catchRef.current.flushed = true
          if (kind === 'out') {
            state.fish.forEach((fish) => {
              if (!fish) return
              fish.eaten = false
              fish.eatFade = 1
              fish.released = true
            })
            setWorldFx('')
          } else {
            setWorldFx('')
            setWorldFishHidden(true)
          }
        }
      }

      if (mode === 'tank') {
        if (!state.hearts) state.hearts = []
        if (!state.heartAt) state.heartAt = {}
        ;(state.breedPairs || []).forEach((pair) => {
          const ia = currentRoster.findIndex((row) => (row.growthSlotId || row.id) === pair.maleId)
          const ib = currentRoster.findIndex((row) => (row.growthSlotId || row.id) === pair.femaleId)
          if (ia < 0 || ib < 0 || !state.fish[ia] || !state.fish[ib] || !sizes[ia] || !sizes[ib]) return
          const a = state.fish[ia]
          const b = state.fish[ib]
          const sa = sizes[ia]
          const sb = sizes[ib]
          const pad = 14
          const hit = !(a.x + sa.width + pad < b.x || b.x + sb.width + pad < a.x || a.y + sa.height + pad < b.y || b.y + sb.height + pad < a.y)
          if (!hit) return
          const key = `${pair.maleId}:${pair.femaleId}`
          if (now - (state.heartAt[key] || 0) < 520) return
          state.heartAt[key] = now
          const cx = (a.x + sa.width * 0.5 + b.x + sb.width * 0.5) / 2
          const cy = Math.min(a.y, b.y) + 8
          state.hearts.push({
            id: genId(),
            x: cx + (Math.random() - 0.5) * 18,
            y: cy,
            vy: -38 - Math.random() * 18,
            life: 1.15
          })
        })
        state.hearts = state.hearts.filter((h) => {
          h.y += h.vy * dt
          h.life -= dt
          return h.life > 0
        }).slice(-24)
      }

      const lookSig = actorLookSig(currentRoster, state.looks)
      if (lookSig !== actorSigRef.current) {
        actorSigRef.current = lookSig
        setActors(currentRoster.map((entry, i) => {
          const look = state.looks?.[entry.id] || {}
          const speciesKey = speciesKeyFromRefs({
            itemId: entry.itemId,
            key: entry.key,
            rec: { species: look.species, itemId: entry.itemId },
            nick: entry.nick
          })
          const pack = FISH_PACKS[speciesKey] || FISH_PACKS[entry.key] || FISH_PACKS.betta
          const size = sizes[i] || fishSize({ ...entry, key: pack.key, wide: pack.wide, shape: pack.shape || 'fish' }, L, look)
          const art = look.art === 'b' ? 'b' : 'a'
          const f = state.fish[i] || {}
        return {
          id: entry.id || `fish-${i}`,
            src: pack[art] || entry.src,
            wide: !!pack.wide,
            shape: pack.shape || entry.shape || 'fish',
            variant: art,
            parts: look.parts || null,
            morphLabel: look.morphLabel || '',
            shineText: look.shineText || '',
            gender: look.gender || '',
            pregnant: !!look.pregnant,
            generation: Math.max(0, Number(look.generation) || 0),
            width: size.width,
            height: size.height,
            owner: entry.owner || getCurrentUser() || '',
            growthSlotId: entry.growthSlotId || entry.id || '',
            nick: entry.nick || '',
            species: getFishSpeciesName({ ...entry, key: pack.key }),
          x: f.x,
          y: f.y,
          face: f.face,
          tilt: f.tilt || 0,
            dash: !!f.dash,
            eating: now < f.eatUntil,
            lit: 0,
            feedWait: look.feedWait || null,
            helpers: look.helpers || []
          }
        }))
      }

      const pellet = feedPelletPx(L.w, L.h, !!L.tank)
      const pelletH = Math.max(1.2, pellet * 0.78)
      syncFloatLayer(foodNodeRef.current, foodLayerRef.current, state.food || [], 'ocean-feed', (el, p) => {
        const big = p.kind === 'worm' || p.kind === 'ranchu'
        const w = big ? pellet * 1.7 : pellet
        const h = big ? pelletH * 1.7 : pelletH
        el.classList.toggle('is-worm', p.kind === 'worm')
        el.classList.toggle('is-ranchu', p.kind === 'ranchu')
        el.style.width = `${w}px`
        el.style.height = `${h}px`
        el.style.marginLeft = `${-w / 2}px`
        el.style.marginTop = `${-h / 2}px`
        el.style.transform = `translate3d(${p.x}px, ${p.y}px, 0)`
      })
      syncFloatLayer(
        heartNodeRef.current,
        heartLayerRef.current,
        mode === 'tank' ? (state.hearts || []) : [],
        'ocean-heart',
        (el, h) => {
          const life = Math.max(0, Math.min(1, h.life))
          el.style.transform = `translate3d(${h.x}px, ${h.y}px, 0) scale(${0.7 + (1 - life) * 0.45})`
          el.style.opacity = `${life}`
        },
        '♥'
      )

      const markLayer = rallyMarkRef.current
      if (markLayer) {
        liveRallies.forEach((row) => {
          if (!state.rallyShow?.[row.species]) return
          if (rallyGroupSettled(row, state.fish, sizes)) delete state.rallyShow[row.species]
        })
        const rings = liveRallies.filter((row) => (
          Number.isFinite(row.x)
          && Number.isFinite(row.y)
          && !!state.rallyShow?.[row.species]
        ))
        while (markLayer.childNodes.length > rings.length) markLayer.removeChild(markLayer.lastChild)
        rings.forEach((rally, i) => {
          let ring = markLayer.childNodes[i]
          if (!ring) {
            ring = document.createElement('span')
            ring.className = 'ocean-rally-mark'
            markLayer.appendChild(ring)
          }
          const rr = Math.max(16, Number(rally.r) || 32)
          ring.style.display = 'block'
          ring.style.width = `${rr * 2}px`
          ring.style.height = `${rr * 2}px`
          ring.style.transform = `translate3d(${rally.x - rr}px, ${rally.y - rr}px, 0)`
        })
      }

      const nodes = actorNodeRef.current
      currentRoster.forEach((entry, i) => {
        const f = state.fish[i]
        const size = sizes[i]
        const id = entry?.id || `fish-${i}`
        if (!f || !size) return
        let node = nodes.get(id)
        if (node?.el && (!node.face || !node.sprite)) {
          node.face = node.el.querySelector('.ocean-fish-face')
          node.sprite = node.el.querySelector('.ocean-betta')
        }
        if (!node?.el) return
        const beam = mode === 'tank' && entry?.shape !== 'loong' ? fishInTankBeam(f, size, L, tankLightsRef.current) : { amount: 0, color: 'white' }
        const lit = beam.amount
        const ambient = mode === 'tank' ? daylightRef.current : null
        const px = Math.round(f.x * 4) / 4
        const py = Math.round(f.y * 4) / 4
        const fade = f.eaten ? Math.max(0, f.eatFade ?? 0) : 1
        const tf = fade < 0.999
          ? `translate3d(${px}px, ${py}px, 0) scale(${fade})`
          : `translate3d(${px}px, ${py}px, 0)`
        if (node.tf !== tf) {
          node.tf = tf
          node.el.style.transform = tf
        }
        if (node.fade !== fade) {
          node.fade = fade
          node.el.style.opacity = fade < 0.999 ? `${fade}` : ''
          node.el.classList.toggle('is-eaten', !!f.eaten)
          node.el.classList.toggle('is-released', !!f.released)
        }
        if (node.sw !== size.width || node.sh !== size.height) {
          node.sw = size.width
          node.sh = size.height
          node.el.style.width = `${size.width}px`
          node.el.style.height = `${size.height}px`
          if (node.sprite) {
            node.sprite.style.width = `${size.width}px`
            node.sprite.style.height = `${size.height}px`
          }
        }
        const dash = !!f.dash
        const eating = now < f.eatUntil
        const isLit = lit > 0.18
        if (node.dash !== dash) {
          node.dash = dash
          node.el.classList.toggle('is-dash', dash)
        }
        if (node.eating !== eating) {
          node.eating = eating
          node.el.classList.toggle('is-eating', eating)
        }
        if (node.isLit !== isLit) {
          node.isLit = isLit
          node.el.classList.toggle('is-lit', isLit)
        }
        if (node.loongPerch) {
          node.loongPerch = false
          node.el.classList.remove('is-loong-perch')
        }
        if (node.loongPose) {
          node.loongPose = ''
          node.el.classList.remove('is-loong-sleep', 'is-loong-peek')
          if (node.sprite) {
            node.sprite.classList.remove('is-sleep', 'is-peek')
          }
        }
        const filter = lit > 0.04
          ? beamFilter(lit, beam.color)
          : ambient
            ? `brightness(${ambient.fish}) saturate(${ambient.key === 'night' ? 0.55 : ambient.key === 'aft' ? 0.72 : 0.88})`
            : ''
        if (node.filter !== filter) {
          node.filter = filter
          node.el.style.filter = filter
        }
        const faceTf = `scaleX(${f.face}) rotate(${(Math.round((f.tilt || 0) * 4) / 4)}deg)`
        if (node.face && node.faceTf !== faceTf) {
          node.faceTf = faceTf
          node.face.style.transform = faceTf
        }
      })

      const catchNow = catchRef.current
      syncCatchBalls(
        catchBallNodeRef.current,
        catchBallRef.current,
        mode === 'world' ? (catchNow?.balls || []) : []
      )
      syncCatchFx(
        catchSparkNodeRef.current,
        catchSparkRef.current,
        mode === 'world' ? (catchNow?.sparks || []) : []
      )

      if (mode === 'tank') {
        let ready = 0
        let soonest = Infinity
        currentRoster.forEach((row) => {
          const w = state.looks?.[row?.id]?.feedWait
          if (!w || w.reason === 'adult') return
          if (!w.waiting) ready += 1
          else if (w.readyAt && w.readyAt < soonest) soonest = w.readyAt
        })
        const left = soonest < Infinity ? Math.max(0, soonest - Date.now()) : 0
        const anyGrow = currentRoster.some((row) => {
          const w = state.looks?.[row?.id]?.feedWait
          return w && w.reason !== 'adult'
        })
        const line = ready > 0
          ? (visiting ? `幫忙可餵 ${ready} 隻` : `可餵食 ${ready} 隻`)
          : left > 0
            ? (visiting ? `下次幫忙 ${formatFeedCountdown(left)}` : `下次可餵 ${formatFeedCountdown(left)}`)
            : visiting && anyGrow
              ? '今天幫忙次數已滿'
              : ''
        if (line !== feedHudRef.current) {
          feedHudRef.current = line
          setFeedHud(line)
        }
      }

      raf = requestAnimationFrame(tick)
    }

    raf = requestAnimationFrame(tick)

    const onFeed = (e) => {
      const mapped = e.detail?.mapped
        ? { x: Number(e.detail.x), y: Number(e.detail.y) }
        : mapClientToTank(Number(e.detail?.x), Number(e.detail?.y), panRef.current)
      const x = mapped.x
      const y = mapped.y
      if (!Number.isFinite(x) || !Number.isFinite(y) || !sim.current) return
      if (performance.now() < (rallyIgnoreFeedUntil.current || 0)) return
      if (mode === 'tank' && rallyPhaseRef.current === 'aim' && !visiting) {
        const L = stableLayout(mode, (rosterRef.current || []).length)
        const owner = getCurrentUser()
        const saved = upsertTankRally(
          owner,
          rallySpeciesRef.current || 'all',
          x / Math.max(1, L.w),
          y / Math.max(1, L.h)
        )
        if (sim.current) {
          sim.current.rallies = saved.rallies || []
          sim.current.rallyShow = { ...(sim.current.rallyShow || {}), [rallySpeciesRef.current || 'all']: true }
        }
        setRallyList(saved.rallies || [])
        rallyPhaseRef.current = 'on'
        rallyIgnoreFeedUntil.current = performance.now() + 700
        setRallyPhase('on')
        return
      }
      if (mode === 'tank' && tankEditRef.current && !visiting) {
        const L = stableLayout(mode, (rosterRef.current || []).length)
        const user = getCurrentUser()
        const xf = x / Math.max(1, L.w)
        const yf = y / Math.max(1, L.h)
        if (movePropRef.current && pickPropRef.current) {
          const pick = pickPropRef.current
          if (pick.kind === 'light') {
            const moved = moveTankLight(user, pick.id, xf)
            if (moved.success) setTankLights(moved.lights || [])
          } else {
            const moved = moveTankDecor(user, pick.id, xf, yf)
            if (moved.success) setTankDecors(moved.decors || [])
          }
          setMoveProp(false)
          rallyIgnoreFeedUntil.current = performance.now() + 400
          return
        }
        const pending = placeItemRef.current
        if (pending?.type === ITEM_TYPES.TANK_LIGHT) {
          const placed = placeTankLight(user, xf, pending.itemId)
          if (placed.success) {
            removeItemFromInventory(user, pending.itemId || TANK_LIGHT_ITEM_ID, 1)
            setTankLights(placed.lights || [])
            if (placed.id) {
              dragPropRef.current = { kind: 'light', id: placed.id }
              setPickProp({ kind: 'light', id: placed.id })
            }
            const next = listTankPlaceables(user)
            setPlaceables(next)
            if (!next.some((row) => row.itemId === pending.itemId)) setPlaceItem(null)
          }
          rallyIgnoreFeedUntil.current = performance.now() + 400
          return
        }
        if (pending?.itemId) {
          const placed = placeTankDecor(user, pending.itemId, xf, yf, pending.look)
          if (placed.success) {
            removeItemFromInventory(user, pending.itemId, 1)
            setTankDecors(placed.decors || [])
            if (placed.id) {
              dragPropRef.current = { kind: 'decor', id: placed.id }
              setPickProp({ kind: 'decor', id: placed.id })
            }
            const next = listTankPlaceables(user)
            setPlaceables(next)
            if (!next.some((row) => row.itemId === pending.itemId)) setPlaceItem(null)
          }
          rallyIgnoreFeedUntil.current = performance.now() + 400
          return
        }
        return
      }
      if (mode === 'tank' && placeLightRef.current && !visiting) {
        const L = stableLayout(mode, (rosterRef.current || []).length)
        const placed = placeTankLight(getCurrentUser(), x / Math.max(1, L.w), TANK_LIGHT_ITEM_ID)
        if (placed.success) {
          removeItemFromInventory(getCurrentUser(), TANK_LIGHT_ITEM_ID, 1)
          endPlaceTankLight()
          placeLightRef.current = false
          setPlaceLight(false)
          setTankLights(placed.lights || [])
          rallyIgnoreFeedUntil.current = performance.now() + 700
        }
        return
      }
      const roster = rosterRef.current || []
      const looks = sim.current.looks || {}
      const kind = visiting || mode !== 'tank' ? 'flake' : (baitRef.current || 'flake')
      if (kind === 'flake') {
        const anyHungry = roster.some((row, i) => !fishIsFull(sim.current.fish[i], looks[row?.id], Date.now()))
        if (!anyHungry) {
          let soonest = Infinity
          roster.forEach((row) => {
            const at = looks[row?.id]?.feedWait?.readyAt || 0
            if (at > 0 && at < soonest) soonest = at
          })
          const left = soonest < Infinity ? soonest - Date.now() : 0
          const line = left > 0
            ? (visiting ? `下次幫忙 ${formatFeedCountdown(left)}` : `下次可餵 ${formatFeedCountdown(left)}`)
            : visiting
              ? '今天幫忙次數已滿'
              : '今天都餵滿了'
          feedHudRef.current = line
          setFeedHud(line)
          return
        }
      } else {
        const now = performance.now()
        if (now < paidFeedAt.current) return
        paidFeedAt.current = now + 280
        const itemId = kind === 'worm' ? FISH_POTION_WORM_ID : FISH_FEED_RANCHU_ID
        const me = getCurrentUser()
        const spent = removeItemFromInventory(me, itemId, 1)
        if (!spent.success) {
          paidFeedAt.current = 0
          const line = spent.message || (kind === 'worm' ? '沒有紅蟲' : '沒有朱文錦')
          feedHudRef.current = line
          setFeedHud(line)
          return
        }
        setFeedStock(readFeedStock())
        const next = [{
          id: genId(),
          x: x + (Math.random() - 0.5) * 10,
          y: y + (Math.random() - 0.2) * 6,
          vx: (Math.random() - 0.5) * 10,
          vy: -36 - Math.random() * 16,
          life: 6,
          eaten: false,
          kind,
          itemId,
          refunded: false
        }]
        const prev = sim.current.food || []
        const merged = [...prev, ...next]
        let back = false
        if (merged.length > 12) {
          merged.slice(0, merged.length - 12).forEach((p) => { back = refundPaidFood(p) || back })
        }
        if (back) setFeedStock(readFeedStock())
        sim.current.food = merged.slice(-12)
        return
      }
      const next = [{
        id: genId(),
        x: x + (Math.random() - 0.5) * 10,
        y: y + (Math.random() - 0.2) * 6,
        vx: (Math.random() - 0.5) * 10,
        vy: -36 - Math.random() * 16,
        life: 6,
        eaten: false,
        kind
      }]
      sim.current.food = [...(sim.current.food || []), ...next].slice(-12)
    }

    window.addEventListener('ocean-feed', onFeed)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('ocean-feed', onFeed)
      foodNodeRef.current.forEach((el) => el.remove())
      foodNodeRef.current.clear()
      catchBallNodeRef.current.forEach((el) => el.remove())
      catchBallNodeRef.current.clear()
      catchSparkNodeRef.current.forEach((el) => el.remove())
      catchSparkNodeRef.current.clear()
      heartNodeRef.current.forEach((el) => el.remove())
      heartNodeRef.current.clear()
    }
  }, [hidden, mode, host, visiting])

  if (typeof document === 'undefined') return null

  const worldFishToggle = showWorldFishToggle
    ? createPortal(
      <button
        type="button"
        className="ocean-world-fish-toggle"
        aria-pressed={hideWorldFish && worldFx !== 'out'}
        disabled={!!worldFx}
        onClick={() => {
          if (worldFx) return
          if (hideWorldFish) {
            catchRef.current = { active: true, kind: 'out', t: 0 }
            setWorldFx('out')
            setWorldFishHidden(false)
            return
          }
          catchRef.current = { active: true, kind: 'in', t: 0 }
          setWorldFx('in')
        }}
      >
        {worldFx === 'in' ? '收服中' : worldFx === 'out' ? '放出中' : hideWorldFish ? '顯示展示魚' : '關閉展示魚'}
      </button>,
      document.body
    )
    : null

  const feedPicker = mode === 'tank' && !visiting && !hidden && !tankEdit && wide
    ? createPortal(
      <div
        className={`ocean-feed-picker${wide ? ' is-widewatch' : ''}${feedPickOpen ? ' is-open' : ''}`}
        style={!wide && !rotate ? { top: `${Math.max(72, (uiTop || 0) + 6)}px` } : undefined}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="ocean-feed-picker-toggle"
          onClick={() => setFeedPickOpen((open) => !open)}
        >
          飼料
        </button>
        {feedPickOpen ? (
          <>
            <button
              type="button"
              className={bait === 'flake' ? 'is-on' : ''}
              onClick={() => {
                setBait('flake')
                setFeedPickOpen(false)
              }}
            >
              小飼料
            </button>
            <button
              type="button"
              className={`${bait === 'worm' ? 'is-on' : ''}${feedStock.worm < 1 ? ' is-empty' : ''}`}
              onClick={() => {
                setBait('worm')
                setFeedPickOpen(false)
              }}
            >
              紅蟲 {feedStock.worm}
            </button>
            <button
              type="button"
              className={`${bait === 'ranchu' ? 'is-on' : ''}${feedStock.ranchu < 1 ? ' is-empty' : ''}`}
              onClick={() => {
                setBait('ranchu')
                setFeedPickOpen(false)
              }}
            >
              朱文錦 {feedStock.ranchu}
            </button>
          </>
        ) : null}
      </div>,
      document.body
    )
    : null

  const feedHudNode = mode === 'tank' && feedHud && !hidden
    ? createPortal(<div className="ocean-feed-hud">{feedHud}</div>, document.body)
    : null

  if (hidden) return worldFishToggle

  return (
    <>
      {worldFishToggle}
      {feedPicker}
      {feedHudNode}
      {createPortal(
    <div
      ref={panRef}
      className={`ocean-ambience${mode === 'tank' ? ' is-tank' : ''}${visiting ? ' is-visiting' : ''}${pan ? ' is-pan' : ''}${pan ? ' is-close' : ''}${mode === 'tank' && !pan && zoom <= fitZoom + 0.02 ? ' is-fit' : ''}${wide ? ' is-widewatch' : ''}${rotate ? ' is-widewatch-rotate' : ''}${rallyPhase === 'aim' ? ' is-rally-aim' : ''}${rallyPhase === 'on' || rallyList.length ? ' is-rally-on' : ''}${placeLight || tankEdit ? ' is-place-light' : ''}${tankEdit ? ' is-tank-edit' : ''}${worldFx ? ` is-hunt is-catch is-catch-${worldFx}` : ''}${mode === 'tank' ? ` is-unlit is-tod-${daylight.key}` : ''}`}
      style={
        mode === 'tank' && !rotate
          ? { ['--tank-ui-top']: `${uiTop || 0}px` }
          : undefined
      }
      aria-hidden={!wide}
      onPointerDownCapture={(e) => {
        if (mode !== 'tank' || tankEdit || placeLight) return
        if (e.target.closest('.ocean-zoom-bar, .ocean-rally-panel, .ocean-light-hud, .ocean-feed-picker, .ocean-tank-edit-panel, .ocean-widewatch-exit')) return
        loongAimRef.current = { x: e.clientX, y: e.clientY }
      }}
      onPointerDown={(e) => {
        if (e.target.closest('.ocean-fish-owner-tip, .ocean-widewatch-exit, .ocean-zoom-bar, .ocean-rally-panel, .ocean-light-hud, .ocean-feed-picker, .ocean-tank-edit-panel, .ocean-tank-lamp-hit')) return
        if (rallyPhase === 'aim' || placeLight || tankEdit) {
          e.preventDefault()
          e.stopPropagation()
          const p = mapClientToTank(e.clientX, e.clientY, panRef.current)
          window.dispatchEvent(new CustomEvent('ocean-feed', { detail: { x: p.x, y: p.y, mapped: true } }))
          return
        }
        if (!wide) return
        const p = mapClientToTank(e.clientX, e.clientY, panRef.current)
        window.dispatchEvent(new CustomEvent('ocean-feed', { detail: { x: p.x, y: p.y, mapped: true } }))
      }}
    >
      {mode === 'tank' && !isMobile() ? (
        <div className="ocean-zoom-bar">
          <button
            type="button"
            className="ocean-zoom-btn"
            disabled={zoom <= fitZoom + 0.02}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              pinchRef.current = { fx: 0.5, fy: 0.5 }
              stepTankZoom(-1)
            }}
          >
            拉開
          </button>
          <span className="ocean-zoom-label">{zoom <= fitZoom + 0.02 ? '整缸' : zoom < 1.02 ? '遠看' : `${zoom % 1 ? zoom.toFixed(1) : zoom}×`}</span>
          <button
            type="button"
            className="ocean-zoom-btn"
            disabled={zoom >= TANK_ZOOM_MAX - 0.02}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              pinchRef.current = { fx: 0.5, fy: 0.5 }
              stepTankZoom(1)
            }}
          >
            走近看
          </button>
        </div>
      ) : null}
      {mode === 'tank' && rallyPhase === 'pick' ? createPortal(
        <>
          <div
            className="ocean-rally-scrim"
            onPointerDown={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setRallyPhase((sim.current?.rallies || []).length ? 'on' : '')
            }}
          />
          <div
            className="ocean-rally-panel"
            style={{ top: Math.max(12, (uiTop || 0) + 8) }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <p>集結誰？可分組多次指定</p>
            <button
              type="button"
              className={rallySpecies === 'all' || rallyList.some((row) => row.species === 'all') ? 'is-on' : ''}
              onClick={() => {
                setRallySpecies('all')
                setRallyLabel('全部')
                setRallyPhase('aim')
              }}
            >
              全部
            </button>
            {rosterSpeciesOptions(rosterRef.current).map((row) => (
              <button
                key={row.key}
                type="button"
                className={rallySpecies === row.key || rallyList.some((it) => it.species === row.key) ? 'is-on' : ''}
                onClick={() => {
                  setRallySpecies(row.key)
                  setRallyLabel(row.name)
                  setRallyPhase('aim')
                }}
              >
                {row.name}
              </button>
            ))}
            <button
              type="button"
              className="is-cancel"
              onClick={() => setRallyPhase((sim.current?.rallies || []).length ? 'on' : '')}
            >
              取消
            </button>
          </div>
        </>,
        document.body
      ) : null}
      {mode === 'tank' && rallyPhase === 'aim' ? createPortal(
        <div className="ocean-rally-hud" style={{ top: Math.max(12, (uiTop || 0) + 8) }}>
          點魚缸指定集結處 · {rallyLabel}
        </div>,
        document.body
      ) : null}
      {mode === 'tank' && !visiting && rallyPhase !== 'pick' && rallyPhase !== 'aim' && rallyList.length ? createPortal(
        <div className="ocean-rally-hud is-actions" style={{ top: Math.max(12, (uiTop || 0) + 8) }}>
          <span>集結中 · {rallyList.map((row) => rallyGroupLabel(row.species, rosterRef.current)).join('、')}</span>
          <button
            type="button"
            onClick={() => setRallyPhase('pick')}
          >
            再集結
          </button>
          {rallyList.map((row) => (
            <button
              key={row.species}
              type="button"
              onClick={() => {
                const r = clearTankRally(getCurrentUser(), row.species)
                if (sim.current) sim.current.rallies = r.rallies || []
                setRallyList(r.rallies || [])
                if (!(r.rallies || []).length) setRallyPhase('')
              }}
            >
              解散{rallyGroupLabel(row.species, rosterRef.current)}
            </button>
          ))}
          {rallyList.length > 1 ? (
            <button
              type="button"
              onClick={() => {
                const r = clearAllTankRallies(getCurrentUser())
                if (sim.current) sim.current.rallies = []
                setRallyList([])
                setRallyPhase('')
              }}
            >
              全部解散
            </button>
          ) : null}
        </div>,
        document.body
      ) : null}
      {mode === 'tank' && tankEdit && !visiting ? createPortal(
        <div
          className={`ocean-tank-edit-panel${editBagOpen ? '' : ' is-stow'}`}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="ocean-tank-edit-row">
            <p>{moveProp ? '點魚缸換位置' : placeItem ? (isSandLook(placeItem.look) ? `拖到魚缸，${placeItem.name}會鋪在缸底` : `按住拖到魚缸擺放${placeItem.name}`) : pickProp?.kind === 'light' ? '可拖曳換位置或收回' : pickProp?.kind === 'decor' && isSandLook(tankDecors.find((it) => it.id === pickProp.id)?.look) ? '底沙鋪在缸底，可左右拖、鋪寬鋪窄或收回' : pickProp ? '可拖曳、旋轉、鏡向、放大縮小或收回' : '選背包道具拖到魚缸，或拖缸裡的道具'}</p>
            <button
              type="button"
              className={editBagOpen ? 'is-on' : ''}
              onClick={() => setEditBagOpen((v) => !v)}
            >
              {editBagOpen ? '收合道具' : '選道具'}
            </button>
            <button
              type="button"
              className="is-cancel"
              onClick={() => {
                setTankEdit(false)
                setPlaceItem(null)
                setPickProp(null)
                setMoveProp(false)
                setEditBagOpen(true)
                endPlaceTankLight()
                setPlaceLight(false)
              }}
            >
              結束編輯
            </button>
          </div>
          {pickProp ? (
            <div className="ocean-tank-edit-row">
              {pickProp.kind === 'decor' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const row = tankDecors.find((it) => it.id === pickProp.id)
                      if (!row) return
                      const r = updateTankDecor(getCurrentUser(), pickProp.id, { scale: (Number(row.scale) || 1) - 0.15 })
                      if (r.success) setTankDecors(r.decors || [])
                    }}
                  >
                    {isSandLook(tankDecors.find((it) => it.id === pickProp.id)?.look) ? '鋪窄' : '縮小'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const row = tankDecors.find((it) => it.id === pickProp.id)
                      if (!row) return
                      const r = updateTankDecor(getCurrentUser(), pickProp.id, { scale: (Number(row.scale) || 1) + 0.15 })
                      if (r.success) setTankDecors(r.decors || [])
                    }}
                  >
                    {isSandLook(tankDecors.find((it) => it.id === pickProp.id)?.look) ? '鋪寬' : '放大'}
                  </button>
                  {isSandLook(tankDecors.find((it) => it.id === pickProp.id)?.look) ? null : (
                    <>
                  <button
                    type="button"
                    onClick={() => {
                      const row = tankDecors.find((it) => it.id === pickProp.id)
                      if (!row) return
                      const r = updateTankDecor(getCurrentUser(), pickProp.id, { rot: (Number(row.rot) || 0) - 15 })
                      if (r.success) setTankDecors(r.decors || [])
                    }}
                  >
                    左轉
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const row = tankDecors.find((it) => it.id === pickProp.id)
                      if (!row) return
                      const r = updateTankDecor(getCurrentUser(), pickProp.id, { rot: (Number(row.rot) || 0) + 15 })
                      if (r.success) setTankDecors(r.decors || [])
                    }}
                  >
                    右轉
                  </button>
                  <button
                    type="button"
                    className={(Number(tankDecors.find((it) => it.id === pickProp.id)?.flip) || 1) < 0 ? 'is-on' : ''}
                    onClick={() => {
                      const row = tankDecors.find((it) => it.id === pickProp.id)
                      if (!row) return
                      const r = updateTankDecor(getCurrentUser(), pickProp.id, { flip: (Number(row.flip) || 1) < 0 ? 1 : -1 })
                      if (r.success) setTankDecors(r.decors || [])
                    }}
                  >
                    鏡向
                  </button>
                    </>
                  )}
                </>
              ) : (
                <>
                  {tankLights.find((it) => it.id === pickProp.id)?.kind === 'color' ? (
                    <>
                      <button
                        type="button"
                        className={tankLights.find((it) => it.id === pickProp.id)?.color === 'white' ? 'is-on' : ''}
                        onClick={() => {
                          const r = setTankLightColor(getCurrentUser(), pickProp.id, 'white')
                          if (r.success) setTankLights(r.lights || [])
                        }}
                      >
                        白光
                      </button>
                      <button
                        type="button"
                        className={tankLights.find((it) => it.id === pickProp.id)?.color === 'blue' ? 'is-on' : ''}
                        onClick={() => {
                          const r = setTankLightColor(getCurrentUser(), pickProp.id, 'blue')
                          if (r.success) setTankLights(r.lights || [])
                        }}
                      >
                        藍光
                      </button>
                      <button
                        type="button"
                        className={tankLights.find((it) => it.id === pickProp.id)?.color === 'red' ? 'is-on' : ''}
                        onClick={() => {
                          const r = setTankLightColor(getCurrentUser(), pickProp.id, 'red')
                          if (r.success) setTankLights(r.lights || [])
                        }}
                      >
                        紅光
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    className={moveProp ? 'is-on' : ''}
                    onClick={() => setMoveProp((v) => !v)}
                  >
                    換位置
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  const user = getCurrentUser()
                  if (pickProp.kind === 'light') {
                    const r = recallTankLight(user, pickProp.id)
                    if (r.success) {
                      addItemToInventory(user, r.itemId || itemIdFromLight(r) || TANK_LIGHT_ITEM_ID, 1)
                      setTankLights(r.lights || [])
                    }
                  } else {
                    const r = recallTankDecor(user, pickProp.id)
                    if (r.success && r.itemId) {
                      addItemToInventory(user, r.itemId, 1)
                      setTankDecors(r.decors || [])
                    }
                  }
                  setPickProp(null)
                  setMoveProp(false)
                  dragPropRef.current = null
                  setPlaceables(listTankPlaceables(user))
                }}
              >
                收回
              </button>
            </div>
          ) : null}
          {editBagOpen ? (() => {
            const groups = [
              { label: '燈具', rows: placeables.filter((row) => row.type === ITEM_TYPES.TANK_LIGHT) },
              { label: '植物類', rows: placeables.filter((row) => row.type === ITEM_TYPES.TANK_DECOR && PLANT_LOOKS.has(row.look)) },
              { label: '底沙類', rows: placeables.filter((row) => row.type === ITEM_TYPES.TANK_DECOR && SAND_LOOKS.has(row.look)) },
              { label: '擺件', rows: placeables.filter((row) => row.type === ITEM_TYPES.TANK_DECOR && !PLANT_LOOKS.has(row.look) && !SAND_LOOKS.has(row.look)) }
            ]
            if (!placeables.length) {
              return <span className="ocean-tank-edit-empty">背包沒有水族道具</span>
            }
            return (
              <div className="ocean-tank-edit-bag">
                {groups.filter((g) => g.rows.length).map((g) => (
                  <div key={g.label} className="ocean-tank-edit-row">
                    <p>{g.label}</p>
                    {g.rows.map((row) => (
                      <button
                        key={row.itemId}
                        type="button"
                        className={placeItem?.itemId === row.itemId ? 'is-on' : ''}
                        onClick={() => {
                          setPlaceItem(row)
                          setPickProp(null)
                          setMoveProp(false)
                          setEditBagOpen(false)
                        }}
                      >
                        {row.icon} {row.name} ×{row.qty}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )
          })() : null}
        </div>,
        document.body
      ) : null}
      {mode === 'tank' && placeLight && !visiting && !tankEdit ? createPortal(
        <div className="ocean-rally-hud is-actions" style={{ top: Math.max(12, (uiTop || 0) + 8) }}>
          <span>點魚缸頂部擺放桶燈</span>
          <button
            type="button"
            onClick={() => {
              endPlaceTankLight()
              setPlaceLight(false)
            }}
          >
            取消
          </button>
        </div>,
        document.body
      ) : null}
      {mode === 'tank' && !placeLight && !tankEdit && tankLights.length ? createPortal(
        <div className={`ocean-light-hud${lightHudOpen ? ' is-open' : ''}`}>
          <button
            type="button"
            className={`ocean-light-toggle${tankLights.some((lamp) => lamp.on) ? ' is-on' : ''}`}
            onClick={() => setLightHudOpen((v) => !v)}
          >
            燈 {tankLights.filter((lamp) => lamp.on).length}/{tankLights.length}
          </button>
          {lightHudOpen ? tankLights.map((lamp, i) => (
            <div key={lamp.id} className="ocean-light-hud-row">
              <button
                type="button"
                className={lamp.on ? 'is-on' : ''}
                onClick={() => {
                  const r = toggleTankLight(tankOwner, lamp.id)
                  if (r.success) setTankLights(r.lights || [])
                }}
              >
                {lampSwitchLabel(lamp)}{tankLights.length > 1 ? i + 1 : ''} {lamp.on ? '開' : '關'}
              </button>
              {lamp.kind === 'color' && !visiting ? ['white', 'blue', 'red'].map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`ocean-light-color is-${c}${lamp.color === c ? ' is-on' : ''}`}
                  onClick={() => {
                    const r = setTankLightColor(tankOwner, lamp.id, c)
                    if (r.success) setTankLights(r.lights || [])
                  }}
                >
                  {c === 'white' ? '白' : c === 'blue' ? '藍' : '紅'}
                </button>
              )) : null}
            </div>
          )) : null}
        </div>,
        document.body
      ) : null}
      {wide ? (
        <button
          type="button"
          className="ocean-widewatch-exit"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            exitTankWideWatch()
          }}
        >
          結束橫向
        </button>
      ) : null}
      <div
        className={mode === 'tank' ? 'ocean-tank-shell' : undefined}
        style={
          mode === 'tank' && worldW
            ? { width: `${worldW}px` }
            : (pan || rotate) && worldW
              ? { width: `${worldW}px` }
              : undefined
        }
      >
      <div
        ref={worldRef}
        className="ocean-world"
        style={
          mode === 'tank' && worldW && worldH
            ? { width: `${worldW}px`, height: `${worldH}px` }
            : undefined
        }
      >
      {mode === 'tank' ? <TankScenery w={worldW} h={worldH} lights={tankLights} unlit={tankUnlit} shade={daylight.shade} /> : null}
      {mode === 'tank' ? tankDecors.map((row) => {
        const look = row.look || 'plant'
        const sand = isSandLook(look)
        const box = tankDecorBox(look, worldH, worldW)
        const scale = Number(row.scale) || 1
        const rot = sand ? 0 : (Number(row.rot) || 0)
        const flip = sand ? 1 : ((Number(row.flip) || 1) < 0 ? -1 : 1)
        const selected = pickProp?.kind === 'decor' && pickProp?.id === row.id
        const inBeam = fishInTankBeam(
          { x: row.x * worldW, y: row.y * worldH },
          { width: 8, height: 8 },
          { w: worldW, h: worldH },
          tankLights
        ).amount > 0.12
        return (
        <button
          key={row.id}
          type="button"
          className={`ocean-tank-decor is-${look}${sand ? ' is-bed' : ''}${selected ? ' is-sel' : ''}${inBeam ? ' is-beam-lit' : ''}`}
          style={{
            left: `${row.x * 100}%`,
            top: `${sand ? 100 : row.y * 100}%`,
            width: `${Math.round(box.w * scale)}px`,
            height: `${Math.round(box.h * scale)}px`,
            transform: sand
              ? 'translate(-50%, -100%)'
              : `translate(-50%, -92%) scaleX(${flip}) rotate(${rot}deg)`
          }}
          onPointerDown={(e) => {
            if (visiting || !tankEdit) return
            e.stopPropagation()
            e.preventDefault()
            setPickProp({ kind: 'decor', id: row.id })
            setPlaceItem(null)
            setMoveProp(false)
            dragPropRef.current = { kind: 'decor', id: row.id }
          }}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
        >
          <TankDecorArt look={look} />
        </button>
        )
      }) : null}
      {mode === 'tank' && tankEdit && !visiting ? tankLights.map((lamp) => (
        <button
          key={`hit-${lamp.id}`}
          type="button"
          className={`ocean-tank-lamp-hit is-${lamp.kind || 'barrel'}${pickProp?.kind === 'light' && pickProp?.id === lamp.id ? ' is-sel' : ''}`}
          style={{ left: `${Math.max(5, Math.min(95, (Number(lamp.x) || 0.5) * 100))}%` }}
          onPointerDown={(e) => {
            e.stopPropagation()
            e.preventDefault()
            setPickProp({ kind: 'light', id: lamp.id })
            setPlaceItem(null)
            setMoveProp(false)
            dragPropRef.current = { kind: 'light', id: lamp.id }
          }}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
        />
      )) : null}
      {bubbles.map((b) => (
        <span
          key={b.id}
          className="ocean-bubble"
          style={{
            left: b.left,
            width: b.size,
            height: b.size,
            WebkitAnimationDuration: b.duration,
            animationDuration: b.duration,
            WebkitAnimationDelay: b.delay,
            animationDelay: b.delay
          }}
        />
      ))}

      <div ref={rallyMarkRef} className="ocean-rally-marks" />
      <div ref={foodLayerRef} className="ocean-float-layer" />
      <div ref={heartLayerRef} className="ocean-float-layer is-hearts" />
      {mode === 'world' ? <div ref={catchSparkRef} className="ocean-float-layer is-catch-spark" /> : null}
      {mode === 'world' ? <div ref={catchBallRef} className="ocean-float-layer is-catch-ball" /> : null}

      {(mode === 'tank' ? actors.filter((fish) => fish.shape !== 'loong') : actors).map((fish) => (
        <div
          key={fish.id}
          ref={(el) => {
            const map = actorNodeRef.current
            if (!el) {
              map.delete(fish.id)
              return
            }
            map.set(fish.id, {
              el,
              face: el.querySelector('.ocean-fish-face'),
              sprite: el.querySelector('.ocean-betta')
            })
          }}
          className={`ocean-fish-actor${visiting ? ' is-viewonly' : ''}`}
          style={{
            transform: `translate3d(${fish.x}px, ${fish.y}px, 0)`,
            width: fish.width ? `${fish.width}px` : undefined,
            height: fish.height ? `${fish.height}px` : undefined
          }}
        >
          <div
            className="ocean-fish-face"
            style={{
              transform: `scaleX(${fish.face}) rotate(${fish.tilt || 0}deg)`
            }}
          >
            <div className="ocean-fish-bob">
              <FishSprite
                src={fish.src}
                variant={fish.variant}
                wide={fish.wide}
                shape={fish.shape}
                width={fish.width}
                height={fish.height}
                parts={fish.parts}
              />
            </div>
          </div>
        </div>
      ))}

      </div>
      {mode === 'tank' ? <div className="ocean-tank-base" /> : null}
      </div>
    </div>,
    document.body
      )}
      {mode === 'tank' && !hidden ? createPortal(
        <div className="ocean-loong-sky">
          {actors.filter((fish) => fish.shape === 'loong').map((fish) => (
            <div
              key={fish.id}
              ref={(el) => {
                const map = actorNodeRef.current
                if (!el) {
                  map.delete(fish.id)
                  return
                }
                map.set(fish.id, {
                  el,
                  face: el.querySelector('.ocean-fish-face'),
                  sprite: el.querySelector('.ocean-betta')
                })
              }}
              className={`ocean-fish-actor${visiting ? ' is-viewonly' : ''}`}
              style={{
                transform: `translate3d(${fish.x}px, ${fish.y}px, 0)`,
                width: fish.width ? `${fish.width}px` : undefined,
                height: fish.height ? `${fish.height}px` : undefined
              }}
            >
              <div
                className="ocean-fish-face"
                style={{
                  transform: `scaleX(${fish.face}) rotate(${fish.tilt || 0}deg)`
                }}
              >
                <div className="ocean-fish-bob">
                  <FishSprite
                    src={fish.src}
                    variant={fish.variant}
                    wide={fish.wide}
                    shape={fish.shape}
                    width={fish.width}
                    height={fish.height}
                    parts={fish.parts}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>,
        document.body
      ) : null}
    </>
  )
}
