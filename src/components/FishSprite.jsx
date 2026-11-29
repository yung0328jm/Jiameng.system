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
  if (overlay) {
    draw(overlayLook?.filter, overlayLook?.opacity != null ? overlayLook.opacity : 1)
  }
  return sheet
}

function LoongBody({ src, parts, lookFace, overlay, overlayLook }) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)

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
    const bodyFilter = parts?.body || ''
    const washFilter = parts?.washFilter || ''
    const washOpacity = parts?.washOpacity
    const overlayFilter = overlayLook?.filter || ''
    const overlayOpacity = overlayLook?.opacity
    const ctx = canvas.getContext('2d', { alpha: true })

    const paint = (now) => {
      if (!live) return
      raf = requestAnimationFrame(paint)
      const w = Math.max(4, wrap.clientWidth | 0)
      const h = Math.max(4, wrap.clientHeight | 0)
      if (!img.naturalWidth) return
      const key = `${w}x${h}|${bodyFilter}|${washFilter}|${overlay}|${overlayFilter}`
      if (!sheet || sheetKey !== key) {
        sheet = compositeLoong(img, w, h, parts, overlay, overlayLook)
        sheetKey = key
      }
      const pad = Math.round(h * 0.48)
      const cw = w
      const ch = h + pad * 2
      if (canvas.width !== cw) canvas.width = cw
      if (canvas.height !== ch) canvas.height = ch
      const host = wrap.closest('.ocean-betta-loong')
      const actor = wrap.closest('.ocean-fish-actor')
      const sleep = !!host?.classList.contains('is-sleep')
      const peek = !!host?.classList.contains('is-peek')
      const dash = !!actor?.classList.contains('is-dash')
      const t = now * 0.001
      const omega = sleep ? 1.7 : peek ? 3.2 : dash ? 7.4 : 5.6
      const amp = sleep ? h * 0.08 : peek ? h * 0.16 : h * 0.42
      const waves = 1.25
      ctx.clearRect(0, 0, cw, ch)
      const step = 2
      const slice = 6
      for (let x = 0; x < w; x += step) {
        const fromHead = 1 - x / Math.max(1, w - 1)
        const ampHere = amp * (0.05 + 0.95 * fromHead * fromHead)
        const phase = fromHead * Math.PI * 2 * waves - t * omega
        const dy = Math.sin(phase) * ampHere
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
    }
  }, [src, lookFace, parts, overlay, overlayLook])

  return (
    <div
      ref={wrapRef}
      className="ocean-loong-wave"
      data-loong="swim-wave"
    >
      <canvas ref={canvasRef} className="ocean-loong-live" aria-hidden="true" />
    </div>
  )
}

export default function FishSprite({ src, variant, wide, shape, width, height, parts, className = '', face }) {
  const overlay = parts?.overlay || ''
  const mask = parts?.overlayMask || ''
  const lookFace = face === 'left' || face === 'right' ? face : artFaceFromSrc(src, variant)
  const overlayLook = overlayMaskStyle(mask, {
    filter: overlay === 'panda' ? undefined : parts?.overlayFilter || undefined,
    WebkitFilter: overlay === 'panda' ? undefined : parts?.overlayFilter || undefined,
    opacity: parts?.overlayOpacity != null ? parts?.overlayOpacity : undefined
  })
  const loong = shape === 'loong'
  return (
    <div
      className={`ocean-betta ocean-betta-${variant || 'a'}${wide ? ' ocean-betta-wide' : ''}${shape === 'ray' || shape === 'turtle' ? ' ocean-betta-ray' : ''}${shape === 'cichlid' || shape === 'angel' ? ' ocean-betta-cichlid' : ''}${shape === 'shark' ? ' ocean-betta-shark' : ''}${shape === 'koi' ? ' ocean-betta-koi' : ''}${shape === 'giant' ? ' ocean-betta-giant' : ''}${loong ? ' ocean-betta-loong' : ''}${lookFace === 'left' ? ' ocean-betta-face-left' : ''}${parts?.glow ? ' ocean-betta-glow' : ''} ${className}`.trim()}
      style={{
        width: width ? `${width}px` : undefined,
        height: height ? `${height}px` : undefined,
        ...(parts?.glowAura || {})
      }}
    >
      {loong ? (
        <>
          <LoongBody src={src} parts={parts} lookFace={lookFace} overlay={overlay} overlayLook={overlayLook} />
          <div className="ocean-loong-lids" aria-hidden="true" />
        </>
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
            <img
              src={src}
              alt=""
              className="ocean-betta-layer ocean-betta-wash"
              style={overlayMaskStyle(parts.washMask, {
                filter: parts.washFilter || undefined,
                WebkitFilter: parts.washFilter || undefined,
                opacity: parts.washOpacity != null ? parts.washOpacity : 0.22
              })}
              draggable={false}
            />
          ) : null}
          {overlay === 'panda' ? (
            <img src={src} alt="" className="ocean-betta-layer ocean-betta-overlay ocean-betta-overlay-panda" style={overlayLook} draggable={false} />
          ) : overlay === 'spots' ? (
            <img src={src} alt="" className="ocean-betta-layer ocean-betta-overlay ocean-betta-overlay-spots" style={overlayLook} draggable={false} />
          ) : overlay ? (
            <img src={src} alt="" className={`ocean-betta-layer ocean-betta-overlay ocean-betta-overlay-${overlay}`} style={overlayLook} draggable={false} />
          ) : null}
        </>
      )}
    </div>
  )
}
