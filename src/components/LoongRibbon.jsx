import { useEffect, useRef } from 'react'

const SEGS = 84
const VS = `
attribute vec3 aPos;
attribute vec2 aUv;
attribute float aShade;
uniform mat4 uMVP;
varying vec2 vUv;
varying float vShade;
void main() {
  vUv = aUv;
  vShade = aShade;
  gl_Position = uMVP * vec4(aPos, 1.0);
}
`
const FS = `
precision mediump float;
uniform sampler2D uTex;
varying vec2 vUv;
varying float vShade;
void main() {
  vec4 c = texture2D(uTex, vUv);
  if (c.a < 0.06) discard;
  gl_FragColor = vec4(c.rgb * vShade, c.a);
}
`

function compile(gl, type, src) {
  const sh = gl.createShader(type)
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh)
    return null
  }
  return sh
}

function makeProgram(gl) {
  const vs = compile(gl, gl.VERTEX_SHADER, VS)
  const fs = compile(gl, gl.FRAGMENT_SHADER, FS)
  if (!vs || !fs) return null
  const prog = gl.createProgram()
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog)
    return null
  }
  return prog
}

function perspective(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2)
  const nf = 1 / (near - far)
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0
  ])
}

function lookAt(ex, ey, ez) {
  let z0 = ex
  let z1 = ey
  let z2 = ez
  const zl = 1 / Math.hypot(z0, z1, z2)
  z0 *= zl
  z1 *= zl
  z2 *= zl
  let x0 = z2
  let x1 = 0
  let x2 = -z0
  const xl = 1 / (Math.hypot(x0, x1, x2) || 1)
  x0 *= xl
  x1 *= xl
  x2 *= xl
  const y0 = z1 * x2 - z2 * x1
  const y1 = z2 * x0 - z0 * x2
  const y2 = z0 * x1 - z1 * x0
  return new Float32Array([
    x0, y0, z0, 0,
    x1, y1, z1, 0,
    x2, y2, z2, 0,
    -(x0 * ex + x1 * ey + x2 * ez),
    -(y0 * ex + y1 * ey + y2 * ez),
    -(z0 * ex + z1 * ey + z2 * ez),
    1
  ])
}

function mul4(a, b) {
  const o = new Float32Array(16)
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] =
        a[r] * b[c * 4] +
        a[4 + r] * b[c * 4 + 1] +
        a[8 + r] * b[c * 4 + 2] +
        a[12 + r] * b[c * 4 + 3]
    }
  }
  return o
}

function helix(s, coils, radius, length, spin, swim, swimAmp) {
  const a = s * coils * Math.PI * 2 - spin
  const wave = Math.sin(s * Math.PI * 2.15 - swim) * swimAmp * (0.15 + 0.85 * s)
  return [
    (s - 0.5) * length,
    radius * Math.sin(a) + wave,
    radius * Math.cos(a)
  ]
}

function fillRibbon(buf, coils, radius, length, spin, swim, swimAmp) {
  const half = 0.2
  let o = 0
  for (let i = 0; i < SEGS; i++) {
    const s = i / (SEGS - 1)
    const s2 = Math.min(1, s + 1 / (SEGS - 1))
    const p = helix(s, coils, radius, length, spin, swim, swimAmp)
    const q = helix(s2, coils, radius, length, spin, swim, swimAmp)
    let tx = q[0] - p[0]
    let ty = q[1] - p[1]
    let tz = q[2] - p[2]
    const tl = Math.hypot(tx, ty, tz) || 1
    tx /= tl
    ty /= tl
    tz /= tl
    let sx = ty * 0 - 1 * tz
    let sy = tz * 0 - tx * 0
    let sz = tx * 1 - ty * 0
    let sl = Math.hypot(sx, sy, sz)
    if (sl < 0.08) {
      sx = ty * 1 - tz * 0
      sy = tz * 0 - tx * 1
      sz = tx * 0 - ty * 0
      sl = Math.hypot(sx, sy, sz) || 1
    }
    sx /= sl
    sy /= sl
    sz /= sl
    const ux = sy * tz - sz * ty
    const uy = sz * tx - sx * tz
    const uz = sx * ty - sy * tx
    const hw = half * (0.72 + 0.28 * s)
    const shade = 0.58 + 0.42 * (0.5 + 0.5 * sz)
    const u = s
    buf[o++] = p[0] + ux * hw
    buf[o++] = p[1] + uy * hw
    buf[o++] = p[2] + uz * hw
    buf[o++] = u
    buf[o++] = 0
    buf[o++] = shade
    buf[o++] = p[0] - ux * hw
    buf[o++] = p[1] - uy * hw
    buf[o++] = p[2] - uz * hw
    buf[o++] = u
    buf[o++] = 1
    buf[o++] = shade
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
  if (overlay) draw(overlayLook?.filter, overlayLook?.opacity != null ? overlayLook.opacity : 1)
  return sheet
}

export default function LoongRibbon({ src, parts, overlay, overlayLook }) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return
    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: true })
    if (!gl) return undefined
    const prog = makeProgram(gl)
    if (!prog) return undefined
    const buf = gl.createBuffer()
    const tex = gl.createTexture()
    const verts = new Float32Array(SEGS * 2 * 6)
    const locPos = gl.getAttribLocation(prog, 'aPos')
    const locUv = gl.getAttribLocation(prog, 'aUv')
    const locShade = gl.getAttribLocation(prog, 'aShade')
    const locMvp = gl.getUniformLocation(prog, 'uMVP')
    gl.useProgram(prog)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.disable(gl.CULL_FACE)

    const img = new Image()
    img.decoding = 'async'
    img.crossOrigin = 'anonymous'
    img.src = src
    let live = true
    let raf = 0
    let sheetKey = ''
    const bodyFilter = parts?.body || ''
    const washFilter = parts?.washFilter || ''
    const overlayFilter = overlayLook?.filter || ''

    const upload = (sheet) => {
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet)
    }

    const paint = (now) => {
      if (!live) return
      raf = requestAnimationFrame(paint)
      if (!img.naturalWidth) return
      const w = Math.max(8, wrap.clientWidth | 0)
      const h = Math.max(8, wrap.clientHeight | 0)
      const cw = Math.max(32, Math.round(w * 1.55))
      const ch = Math.max(32, Math.round(h * 2.1))
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw
        canvas.height = ch
        gl.viewport(0, 0, cw, ch)
      }
      const key = `${img.naturalWidth}|${bodyFilter}|${washFilter}|${overlay}|${overlayFilter}`
      if (sheetKey !== key) {
        const sheet = compositeLoong(img, img.naturalWidth, img.naturalHeight, parts, overlay, overlayLook)
        upload(sheet)
        sheetKey = key
      }
      const host = wrap.closest('.ocean-betta-loong')
      const actor = wrap.closest('.ocean-fish-actor')
      const sleep = !!host?.classList.contains('is-sleep')
      const peek = !!host?.classList.contains('is-peek')
      const dash = !!actor?.classList.contains('is-dash')
      const t = now * 0.001
      const coils = sleep ? 0.85 : peek ? 1.05 : 1.35
      const radius = sleep ? 0.12 : peek ? 0.2 : 0.34
      const spin = t * (sleep ? 0.7 : peek ? 1.2 : dash ? 2.4 : 1.55)
      const swim = t * (sleep ? 1.6 : peek ? 2.8 : dash ? 6.2 : 4.6)
      const swimAmp = sleep ? 0.03 : peek ? 0.05 : 0.09
      fillRibbon(verts, coils, radius, 2.15, spin, swim, swimAmp)
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW)
      const stride = 24
      gl.enableVertexAttribArray(locPos)
      gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, stride, 0)
      gl.enableVertexAttribArray(locUv)
      gl.vertexAttribPointer(locUv, 2, gl.FLOAT, false, stride, 12)
      gl.enableVertexAttribArray(locShade)
      gl.vertexAttribPointer(locShade, 1, gl.FLOAT, false, stride, 20)
      const aspect = cw / ch
      const mvp = mul4(perspective(0.72, aspect, 0.2, 12), lookAt(0, 0.12, 2.55))
      gl.uniformMatrix4fv(locMvp, false, mvp)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, SEGS * 2)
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
      gl.deleteBuffer(buf)
      gl.deleteTexture(tex)
      gl.deleteProgram(prog)
    }
  }, [src, parts, overlay, overlayLook])

  return (
    <div ref={wrapRef} className="ocean-loong-wave" data-loong="ribbon-3d">
      <canvas ref={canvasRef} className="ocean-loong-live" aria-hidden="true" />
    </div>
  )
}
