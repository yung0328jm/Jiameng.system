import { artFaceFromSrc } from '../utils/fishSkinStorage'

const LOONG_SEGS = 8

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

function SpriteLayers({ src, parts, overlay, overlayLook }) {
  return (
    <>
      <img
        src={src}
        alt=""
        className="ocean-betta-layer"
        style={{ filter: parts?.body || undefined, WebkitFilter: parts?.body || undefined }}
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
          {Array.from({ length: LOONG_SEGS }, (_, i) => (
            <div key={i} className={`ocean-loong-seg ocean-loong-seg-${i}`}>
              <SpriteLayers src={src} parts={parts} overlay={overlay} overlayLook={overlayLook} />
            </div>
          ))}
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
