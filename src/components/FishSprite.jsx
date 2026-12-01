import { useEffect, useRef } from 'react'
import { artFaceFromSrc } from '../utils/fishSkinStorage'

function overlayMaskStyle(mask, extra = {}) {
  if (!mask) return extra
  return {
    ...extra,
    WebkitMaskImage: mask,
    maskImage: mask,
    WebkitMaskRepeat: 'no-repeat',
    maskRepeat: 'no-repeat',
    WebkitMaskSize: '100% 100%',
    maskSize: '100% 100%'
  }
}

function PatternLayer({ src, overlay, overlayLook, wash }) {
  if (!wash && !overlay) return null
  const layerClass = wash
    ? 'ocean-betta-layer ocean-betta-wash'
    : `ocean-betta-layer ocean-betta-overlay ocean-betta-overlay-${overlay}`
  return (
    <>
      <div className="ocean-betta-pattern-clip ocean-betta-overlay-body">
        <img src={src} alt="" className={layerClass} style={overlayLook} draggable={false} />
      </div>
      <div className="ocean-betta-pattern-clip ocean-betta-overlay-tail">
        <img src={src} alt="" className={layerClass} style={overlayLook} draggable={false} />
      </div>
    </>
  )
}

function compositeLoong(img, w, h, parts, overlay, overlayLook) {
  const sheet = document.createElement('canvas')
  sheet.width = w
  sheet.height = h
  const g = sheet.getContext('2d')
  const draw = (filter, alpha) => {
    g.save()
    g.globalAlpha = alpha == null ? 1 : alpha
    if (filter) g.filter = filter
    g.drawImage(img, 0, 0, w, h)
    g.restore()
  }
  draw(parts?.body, 1)
  if (parts?.washMask) draw(parts.washFilter, parts.washOpacity != null ? parts.washOpacity : 0.22)
  if (overlay) draw(overlayLook?.filter, overlayLook?.opacity != null ? overlayLook.opacity : 1)
  return sheet
}

function LoongBody({ src, parts, overlay, overlayLook }) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)
  const lookRef = useRef({ parts, overlay, overlayLook })
  lookRef.current = { parts, overlay, overlayLook }

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return
    const img = new Image()
    img.decoding = 'async'
    img.src = src
    let live = true
    let raf = 0
    let sheet = null
    let sheetKey = ''
    let boxW = Math.max(4, wrap.clientWidth | 0)
    let boxH = Math.max(4, wrap.clientHeight | 0)
    const ctx = canvas.getContext('2d', { alpha: true, desynchronized: true })
    if (ctx) ctx.imageSmoothingEnabled = true
    const actor = wrap.closest('.ocean-fish-actor')
    const ro = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver((entries) => {
        const r = entries[0]?.contentRect
        if (!r) return
        boxW = Math.max(4, r.width | 0)
        boxH = Math.max(4, r.height | 0)
      })
      : null
    if (ro) ro.observe(wrap)

    const paint = (now) => {
      if (!live) return
      raf = requestAnimationFrame(paint)
      const w = boxW
      const h = boxH
      if (!img.naturalWidth || !ctx) return
      const look = lookRef.current
      const bodyFilter = look.parts?.body || ''
      const washFilter = look.parts?.washFilter || ''
      const overlayFilter = look.overlayLook?.filter || ''
      const key = `${w}x${h}|${bodyFilter}|${washFilter}|${look.overlay}|${overlayFilter}`
      if (!sheet || sheetKey !== key) {
        sheet = compositeLoong(img, w, h, look.parts, look.overlay, look.overlayLook)
        sheetKey = key
      }
      const pad = Math.round(h * 0.28)
      const cw = w
      const ch = h + pad * 2
      if (canvas.width !== cw) canvas.width = cw
      if (canvas.height !== ch) canvas.height = ch
      if (typeof document !== 'undefined' && document.hidden) return
      const dash = !!actor?.classList.contains('is-dash')
      const t = now * 0.001
      const omega = dash ? 6.4 : 4.6
      const amp = h * (dash ? 0.16 : 0.14)
      ctx.clearRect(0, 0, cw, ch)
      const step = 12
      const slice = 14
      const span = Math.max(1, w - 1)
      for (let x = 0; x < w; x += step) {
        const fromHead = 1 - x / span
        const dy = Math.sin(fromHead * Math.PI * 1.8 - t * omega) * amp * (0.12 + 0.88 * fromHead * fromHead)
        ctx.drawImage(sheet, x, 0, slice, h, x, pad + dy, slice, h)
      }
    }

    const start = () => {
      if (!live) return
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(paint)
    }
    img.onload = start
    if (img.complete && img.naturalWidth) start()
    return () => {
      live = false
      cancelAnimationFrame(raf)
      if (ro) ro.disconnect()
    }
  }, [src])

  return (
    <div ref={wrapRef} className="ocean-loong-wave" data-loong="swim-wave">
      <canvas ref={canvasRef} className="ocean-loong-live" aria-hidden="true" />
    </div>
  )
}

export default function FishSprite({ src, variant, wide, shape, width, height, parts, className = '', face, motion = '' }) {
  const overlay = parts?.overlay || ''
  const mask = parts?.overlayMask || ''
  const lookFace = face === 'left' || face === 'right' ? face : artFaceFromSrc(src, variant)
  const overlayLook = overlayMaskStyle(mask, {
    filter: overlay === 'panda' ? undefined : parts?.overlayFilter || undefined,
    WebkitFilter: overlay === 'panda' ? undefined : parts?.overlayFilter || undefined,
    opacity: parts?.overlayOpacity != null ? parts?.overlayOpacity : undefined
  })
  const loong = shape === 'loong'
  const cutMask = lookFace === 'left' && !loong
  return (
    <div
      className={`ocean-betta ocean-betta-${variant || 'a'}${wide ? ' ocean-betta-wide' : ''}${shape === 'ray' || shape === 'turtle' ? ' ocean-betta-ray' : ''}${shape === 'cichlid' || shape === 'angel' ? ' ocean-betta-cichlid' : ''}${shape === 'shark' ? ' ocean-betta-shark' : ''}${shape === 'koi' ? ' ocean-betta-koi' : ''}${shape === 'giant' ? ' ocean-betta-giant' : ''}${loong ? ' ocean-betta-loong' : ''}${cutMask ? ' ocean-betta-face-left' : ''}${parts?.glow ? ' ocean-betta-glow' : ''}${motion === 'still' ? ' ocean-betta-still' : ''} ${className}`.trim()}
      style={{
        width: width ? `${width}px` : undefined,
        height: height ? `${height}px` : undefined,
        transform: lookFace === 'left' ? 'scaleX(-1)' : undefined,
        ...(parts?.glowAura || {})
      }}
    >
      {loong && motion !== 'still' ? (
        <LoongBody src={src} parts={parts} overlay={overlay} overlayLook={overlayLook} />
      ) : loong ? (
        <div className="ocean-loong-still-inner">
          <img
            src={src}
            alt=""
            className="ocean-betta-layer ocean-betta-body"
            style={{ filter: parts?.body || undefined, WebkitFilter: parts?.body || undefined }}
            draggable={false}
          />
          {parts?.washMask ? (
            <PatternLayer
              src={src}
              wash
              overlayLook={overlayMaskStyle(parts.washMask, {
                filter: parts.washFilter || undefined,
                WebkitFilter: parts.washFilter || undefined,
                opacity: parts.washOpacity != null ? parts.washOpacity : 0.22
              })}
            />
          ) : null}
          <PatternLayer src={src} overlay={overlay} overlayLook={overlayLook} />
        </div>
      ) : (
        <>
          <img
            src={src}
            alt=""
            className="ocean-betta-layer ocean-betta-body"
            style={{ filter: parts?.body || undefined, WebkitFilter: parts?.body || undefined }}
            draggable={false}
          />
          <img
            src={src}
            alt=""
            className="ocean-betta-layer ocean-betta-tail"
            style={{ filter: parts?.tail || undefined, WebkitFilter: parts?.tail || undefined }}
            draggable={false}
          />
          {parts?.washMask ? (
            <PatternLayer
              src={src}
              wash
              overlayLook={overlayMaskStyle(parts.washMask, {
                filter: parts.washFilter || undefined,
                WebkitFilter: parts.washFilter || undefined,
                opacity: parts.washOpacity != null ? parts.washOpacity : 0.22
              })}
            />
          ) : null}
          <PatternLayer src={src} overlay={overlay} overlayLook={overlayLook} />
        </>
      )}
    </div>
  )
}
