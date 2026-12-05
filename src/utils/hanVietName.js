import { HAN_VIET_CHAR } from './hanVietCharMap.js'

/** 系統標籤 → 越南文（唯讀頁顯示用） */
const LABEL_REPLACEMENTS = [
  [/打工無名編號/g, 'NV tạm'],
  [/無名編號/g, 'Mã tạm'],
  [/新竹打工/g, 'LD TX'],
  [/新竹夜班/g, 'Ca đêm TX'],
  [/新竹點工/g, 'Công TX'],
  [/打工/g, 'LD']
]

function capitalizeSyllable(s) {
  const t = String(s || '').trim()
  if (!t) return ''
  return t.charAt(0).toUpperCase() + t.slice(1)
}

function isHanVietToken(p) {
  return /^[A-Za-zÀ-ỹĐđ]/.test(p)
}

/** 單一字串：漢字→漢越音，其餘原樣保留 */
export function toHanVietText(raw) {
  let s = String(raw || '').trim()
  if (!s) return ''
  LABEL_REPLACEMENTS.forEach(([re, rep]) => {
    s = s.replace(re, rep)
  })

  const parts = []
  let buf = ''
  const flushBuf = () => {
    if (!buf) return
    parts.push(buf)
    buf = ''
  }
  for (const ch of s) {
    const hv = HAN_VIET_CHAR[ch]
    if (hv) {
      flushBuf()
      parts.push(capitalizeSyllable(hv))
    } else {
      buf += ch
    }
  }
  flushBuf()

  let out = ''
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    const prev = parts[i - 1]
    if (i === 0) {
      out = p
      continue
    }
    if (isHanVietToken(p) && isHanVietToken(prev)) {
      out += ` ${p}`
    } else if (isHanVietToken(p) && /[A-Za-zÀ-ỹĐđ0-9]$/.test(prev) && !/[-/(]$/.test(prev)) {
      out += ` ${p}`
    } else if (isHanVietToken(p) && /[-]$/.test(prev)) {
      out += p
    } else {
      out += p
    }
  }
  return out.replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim()
}

export function displayNameVi(name) {
  return toHanVietText(name) || String(name || '').trim()
}
