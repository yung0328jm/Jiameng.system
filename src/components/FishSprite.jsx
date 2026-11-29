import { useEffect, useRef } from 'react'
import { artFaceFromSrc } from '../utils/fishSkinStorage'

const imgWait = new Map()

function loadImg(src) {
  const key = String(src || '')
  if (!key) return Promise.resolve(null)
  if (imgWait.has(key)) return imgWait.get(key)
  const wait = new Promise((resolve) => {
    const im = new Image()
    im.onload = () => resolve(im)
    im.onerror = () => resolve(null)
    im.src = key
  })
  imgWait.set(key, wait)
  return wait
}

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

function drawTexturedTriangle(ctx, image, sx0, sy0, sx1, sy1, sx2, sy2, dx0, dy0, dx1, dy1, dx2, dy2) {
  const den = sx0 * (sy1 - sy2) + sx1 * (sy2 - sy0) + sx2 * (sy0 - sy1)
  if (Math.abs(den) < 0.0001) return
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(dx0, dy0)
  ctx.lineTo(dx1, dy1)
  ctx.lineTo(dx2, dy2)
  ctx.closePath()
  ctx.clip()
  ctx.transform(
    (dx0 * (sy1 - sy2) + dx1 * (sy2 - sy0) + dx2 * (sy0 - sy1)) / den,
    (dy0 * (sy1 - sy2) + dy1 * (sy2 - sy0) + dy2 * (sy0 - sy1)) / den,
    (dx0 * (sx2 - sx1) + dx1 * (sx0 - sx2) + dx2 * (sx1 - sx0)) / den,
    (dy0 * (sx2 - sx1) + dy1 * (sx0 - sx2) + dy2 * (sx1 - sx0)) / den,
    (dx0 * (sx1 * sy2 - sx2 * sy1) + dx1 * (sx2 * sy0 - sx0 * sy2) + dx2 * (sx0 * sy1 - sx1 * sy0)) / den,
    (dy0 * (sx1 * sy2 - sx2 * sy1) + dy1 * (sx2 * sy0 - sx0 * sy2) + dy2 * (sx0 * sy1 - sx1 * sy0)) / den
  )
  ctx.drawImage(image, 0, 0)
  ctx.restore()
}

function loongOffset(u, h, phase, amp, restBend, headLift) {
  const head = u > 0.74 ? Math.min(1, (u - 0.74) / 0.24) : 0
  const atten = (1 - head * 0.98) * (0.38 + 0.62 * (1 - u))
  return (
    Math.sin(phase - u * Math.PI * 2 * 1.15) * amp * atten +
    Math.sin(phase * 1.55 - u * Math.PI * 2 * 1.9) * amp * 0.18 * atten +
    restBend * Math.sin(u * Math.PI) -
    headLift * u * u
  )
}

function paintLoongRibbon(ctx, img, w, h, ms, { sleep, peek, dash, headLeft, bodyFilter, overlay, overlayFilter, overlayOpacity }) {
  ctx.save()
  if (headLeft) {
    ctx.translate(w, 0)
    ctx.scale(-1, 1)
  }
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.filter = bodyFilter || 'none'
  const iw = img.naturalWidth
  const ih = img.naturalHeight
  const bones = Math.max(28, Math.round(w / 10))
  const amp = h * (sleep ? 0.035 : peek ? 0.055 : dash ? 0.11 : 0.09)
  const speed = dash ? 0.011 : sleep ? 0.0022 : peek ? 0.0036 : 0.0064
  const phase = ms * speed
  const restBend = sleep ? h * 0.12 : peek ? h * 0.055 : 0
  const headLift = peek ? h * 0.22 : 0
  const ys = new Array(bones + 1)
  for (let i = 0; i <= bones; i += 1) {
    ys[i] = loongOffset(i / bones, h, phase, amp, restBend, headLift)
  }
  const pad = 1.1 / bones
  for (let i = 0; i < bones; i += 1) {
    const u0 = Math.max(0, i / bones - pad)
    const u1 = Math.min(1, (i + 1) / bones + pad)
    const x0 = (i / bones) * w
    const x1 = ((i + 1) / bones) * w
    const y0 = ys[i]
    const y1 = ys[i + 1]
    const sx0 = u0 * iw
    const sx1 = u1 * iw
    drawTexturedTriangle(ctx, img, sx0, 0, sx1, 0, sx0, ih, x0, y0, x1, y1, x0, y0 + h)
    drawTexturedTriangle(ctx, img, sx1, 0, sx1, ih, sx0, ih, x1, y1, x1, y1 + h, x0, y0 + h)
  }
  if (overlay && overlay !== 'panda') {
    ctx.globalAlpha = Math.min(0.5, Number(overlayOpacity) || 0.32)
    ctx.filter = overlayFilter || bodyFilter || 'none'
    for (let i = 0; i < bones; i += 1) {
      const u0 = Math.max(0, i / bones - pad)
      const u1 = Math.min(1, (i + 1) / bones + pad)
      const x0 = (i / bones) * w
      const x1 = ((i + 1) / bones) * w
      const y0 = ys[i]
      const y1 = ys[i + 1]
      const sx0 = u0 * iw
      const sx1 = u1 * iw
      drawTexturedTriangle(ctx, img, sx0, 0, sx1, 0, sx0, ih, x0, y0, x1, y1, x0, y0 + h)
      drawTexturedTriangle(ctx, img, sx1, 0, sx1, ih, sx0, ih, x1, y1, x1, y1 + h, x0, y0 + h)
    }
    ctx.globalAlpha = 1
  }
  ctx.filter = 'none'
  ctx.restore()
}

function LoongCanvas({ src, parts, lookFace }) {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let img = null
    let raf = 0
    let alive = true
    loadImg(src).then((im) => {
      if (alive) img = im
    })
    const ctx = canvas.getContext('2d', { alpha: true })
    const loop = (ms) => {
      if (!alive) return
      raf = requestAnimationFrame(loop)
      if (!ctx) return
      const w = canvas.clientWidth || 1
      const h = canvas.clientHeight || 1
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const bw = Math.max(1, Math.round(w * dpr))
      const bh = Math.max(1, Math.round(h * dpr))
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw
        canvas.height = bh
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      if (!img || !img.naturalWidth) return
      const root = canvas.closest('.ocean-betta-loong')
      const actor = canvas.closest('.ocean-fish-actor')
      paintLoongRibbon(ctx, img, w, h, ms, {
        sleep: !!root?.classList.contains('is-sleep'),
        peek: !!root?.classList.contains('is-peek'),
        dash: !!actor?.classList.contains('is-dash'),
        headLeft: lookFace === 'left',
        bodyFilter: parts?.body,
        overlay: parts?.overlay,
        overlayFilter: parts?.overlayFilter,
        overlayOpacity: parts?.overlayOpacity
      })
    }
    raf = requestAnimationFrame(loop)
    return () => {
      alive = false
      cancelAnimationFrame(raf)
    }
  }, [src, parts?.body, parts?.overlay, parts?.overlayFilter, parts?.overlayOpacity, lookFace])

  return <canvas ref={canvasRef} className="ocean-loong-canvas" />
}

export default function FishSprite({ src, variant, wide, shape, width, height, parts, className = '', face }) {
  const overlay = parts?.overlay || ''
  const mask = parts?.overlayMask || ''
  const lookFace = face === 'left' || face === 'right' ? face : artFaceFromSrc(src, variant)
  const overlayLook = overlayMaskStyle(mask, {
    filter: overlay === 'panda' ? undefined : parts?.overlayFilter || undefined,
    WebkitFilter: overlay === 'panda' ? undefined : parts?.overlayFilter || undefined,
    opacity: parts?.overlayOpacity != null ? parts.overlayOpacity : undefined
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
          <LoongCanvas src={src} parts={parts} lookFace={lookFace} />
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
            <img
              src={src}
              alt=""
              className="ocean-betta-layer ocean-betta-overlay ocean-betta-overlay-panda"
              style={overlayLook}
              draggable={false}
            />
          ) : overlay === 'spots' ? (
            <img
              src={src}
              alt=""
              className="ocean-betta-layer ocean-betta-overlay ocean-betta-overlay-spots"
              style={overlayLook}
              draggable={false}
            />
          ) : overlay ? (
            <img
              src={src}
              alt=""
              className={`ocean-betta-layer ocean-betta-overlay ocean-betta-overlay-${overlay}`}
              style={overlayLook}
              draggable={false}
            />
          ) : null}
        </>
      )}
    </div>
  )
}
