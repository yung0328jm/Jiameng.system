import { useEffect, useId, useRef } from 'react'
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

let sineMapHref = ''

function sineMap() {
  if (sineMapHref) return sineMapHref
  const w = 1536
  const h = 24
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  const pix = ctx.createImageData(w, h)
  for (let x = 0; x < w; x += 1) {
    const g = Math.round(128 + 127 * Math.sin((x / 512) * Math.PI * 2))
    for (let y = 0; y < h; y += 1) {
      const i = (y * w + x) * 4
      pix.data[i] = 128
      pix.data[i + 1] = g
      pix.data[i + 2] = 128
      pix.data[i + 3] = 255
    }
  }
  ctx.putImageData(pix, 0, 0)
  sineMapHref = c.toDataURL('image/png')
  return sineMapHref
}

function LoongBody({ src, parts, lookFace, overlay, overlayLook }) {
  const rawId = useId().replace(/:/g, '')
  const fid = `loong-wave-${rawId}`
  const wrapRef = useRef(null)
  const offsetRef = useRef(null)
  const scaleRef = useRef(null)

  useEffect(() => {
    let raf = 0
    let alive = true
    const loop = (ms) => {
      if (!alive) return
      raf = requestAnimationFrame(loop)
      const root = wrapRef.current?.closest('.ocean-betta-loong')
      const actor = wrapRef.current?.closest('.ocean-fish-actor')
      const sleep = !!root?.classList.contains('is-sleep')
      const peek = !!root?.classList.contains('is-peek')
      const dash = !!actor?.classList.contains('is-dash')
      const speed = dash ? 0.09 : sleep ? 0.014 : peek ? 0.028 : 0.046
      const scale = sleep ? 7 : peek ? 11 : dash ? 30 : 24
      offsetRef.current?.setAttribute('dx', String(-((ms * speed) % 512)))
      scaleRef.current?.setAttribute('scale', String(scale))
    }
    raf = requestAnimationFrame(loop)
    return () => {
      alive = false
      cancelAnimationFrame(raf)
    }
  }, [])

  const wave = `url(#${fid})`
  const bodyFilter = [parts?.body, wave].filter(Boolean).join(' ')
  const overlayFilter = overlay === 'panda'
    ? overlayLook
    : {
        ...overlayLook,
        filter: [overlayLook.filter, wave].filter(Boolean).join(' '),
        WebkitFilter: [overlayLook.WebkitFilter || overlayLook.filter, wave].filter(Boolean).join(' ')
      }

  return (
    <div
      ref={wrapRef}
      className="ocean-loong-wave"
      style={{ transform: lookFace === 'left' ? 'scaleX(-1)' : undefined }}
    >
      <svg className="ocean-loong-filter" width="0" height="0" aria-hidden="true" focusable="false">
        <filter id={fid} x="-12%" y="-48%" width="124%" height="196%" colorInterpolationFilters="sRGB">
          <feImage href={sineMap()} xlinkHref={sineMap()} x="0" y="0" width="300%" height="100%" preserveAspectRatio="none" result="wave" />
          <feOffset ref={offsetRef} in="wave" dx="0" dy="0" result="shifted" />
          <feDisplacementMap ref={scaleRef} in="SourceGraphic" in2="shifted" scale="24" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </svg>
      <img src={src} alt="" className="ocean-betta-layer" style={{ filter: bodyFilter, WebkitFilter: bodyFilter }} draggable={false} />
      {parts?.washMask ? (
        <img
          src={src}
          alt=""
          className="ocean-betta-layer ocean-betta-wash"
          style={overlayMaskStyle(parts.washMask, {
            filter: [parts.washFilter, wave].filter(Boolean).join(' '),
            WebkitFilter: [parts.washFilter, wave].filter(Boolean).join(' '),
            opacity: parts.washOpacity != null ? parts.washOpacity : 0.22
          })}
          draggable={false}
        />
      ) : null}
      {overlay === 'panda' ? (
        <img src={src} alt="" className="ocean-betta-layer ocean-betta-overlay ocean-betta-overlay-panda" style={overlayFilter} draggable={false} />
      ) : overlay === 'spots' ? (
        <img src={src} alt="" className="ocean-betta-layer ocean-betta-overlay ocean-betta-overlay-spots" style={overlayFilter} draggable={false} />
      ) : overlay ? (
        <img src={src} alt="" className={`ocean-betta-layer ocean-betta-overlay ocean-betta-overlay-${overlay}`} style={overlayFilter} draggable={false} />
      ) : null}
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
