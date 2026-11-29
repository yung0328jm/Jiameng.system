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
      const sleep = !!root?.classList.contains('is-sleep')
      const peek = !!root?.classList.contains('is-peek')
      const dash = !!actor?.classList.contains('is-dash')
      const headLeft = lookFace === 'left'
      ctx.save()
      if (headLeft) {
        ctx.translate(w, 0)
        ctx.scale(-1, 1)
      }
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.filter = parts?.body || 'none'
      const iw = img.naturalWidth
      const ih = img.naturalHeight
      const slices = Math.max(56, Math.ceil(w / 1.6))
      const amp = h * (sleep ? 0.045 : peek ? 0.07 : dash ? 0.168 : 0.132)
      const cycles = 1.45
      const speed = dash ? 0.013 : sleep ? 0.0024 : peek ? 0.004 : 0.0072
      const phase = ms * speed
      const restBend = sleep ? h * 0.15 : peek ? h * 0.07 : 0
      const headLift = peek ? h * 0.26 : 0
      for (let i = 0; i < slices; i++) {
        const u0 = i / slices
        const u1 = (i + 1) / slices
        const u = (u0 + u1) * 0.5
        const head = u > 0.72 ? Math.min(1, (u - 0.72) / 0.26) : 0
        const tail = 1 - u
        const atten = (1 - head * 0.97) * (0.42 + 0.58 * tail)
        const wave =
          Math.sin(phase - u * Math.PI * 2 * cycles) * amp * atten +
          Math.sin(phase * 1.65 - u * Math.PI * 2 * 2.2) * amp * 0.22 * atten
        const coil = restBend * Math.sin(u * Math.PI)
        const lift = -headLift * u * u
        const sx = u0 * iw
        const sw = (u1 - u0) * iw + 1.2
        const dx = u0 * w - 0.4
        const dw = (u1 - u0) * w + 1.6
        ctx.drawImage(img, sx, 0, sw, ih, dx, wave + coil + lift, dw, h)
      }
      if (parts?.overlay && parts.overlay !== 'panda') {
        ctx.globalAlpha = Math.min(0.55, Number(parts.overlayOpacity) || 0.35)
        ctx.filter = parts.overlayFilter || parts.body || 'none'
        for (let i = 0; i < slices; i++) {
          const u0 = i / slices
          const u1 = (i + 1) / slices
          const u = (u0 + u1) * 0.5
          const head = u > 0.72 ? Math.min(1, (u - 0.72) / 0.26) : 0
          const tail = 1 - u
          const atten = (1 - head * 0.97) * (0.42 + 0.58 * tail)
          const wave =
            Math.sin(phase - u * Math.PI * 2 * cycles) * amp * atten +
            Math.sin(phase * 1.65 - u * Math.PI * 2 * 2.2) * amp * 0.22 * atten
          const coil = restBend * Math.sin(u * Math.PI)
          const lift = -headLift * u * u
          ctx.drawImage(img, u0 * iw, 0, (u1 - u0) * iw + 1.2, ih, u0 * w - 0.4, wave + coil + lift, (u1 - u0) * w + 1.6, h)
        }
        ctx.globalAlpha = 1
      }
      ctx.filter = 'none'
      ctx.restore()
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
