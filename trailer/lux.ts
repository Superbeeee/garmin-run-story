/**
 * 高畫質合成層：光暈、光束、泛光、移軸景深、暗角、金屬字、金邊面板、對話框、散景粒子、菱形轉場。
 * 像素場景先畫在 480×270（kit 的 p），放大後再用這裡的工具打光，做出像素角色搭配電影感光影的質感。
 */
import { createCanvas, type Canvas } from '@napi-rs/canvas'
import { CPS, H, W, clamp, easeOut, o, out, seg, type Ctx } from './kit'

// 與網站 src/style.css 相同的色票
export const INK = '#141923'
export const GOLD = '#f0c44d'
export const GOLD_HI = '#fff1b8'
export const GOLD_LO = '#b07d1e'
export const TEAL = '#4deeea'
export const CREAM = '#fbf8ef'
export const RED = '#c93b4b'
export const RED_HI = '#e86870'
export const WINE = '#731d28'
const FONT = '"Cubic 11"'

type Blend = Ctx['globalCompositeOperation']

export function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`
}
export function mix(a: string, b: string, k: number): string {
  const x = parseInt(a.slice(1), 16)
  const y = parseInt(b.slice(1), 16)
  const ch = (s: number) => Math.round(((x >> s) & 255) + (((y >> s) & 255) - ((x >> s) & 255)) * k)
  return '#' + ((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1)
}

// ---------- 底色與光 ----------
/** 直向漸層鋪滿畫面 */
export function backdrop(stops: [number, string][]) {
  const g = o.createLinearGradient(0, 0, 0, H)
  for (const [k, c] of stops) g.addColorStop(k, c)
  o.fillStyle = g
  o.fillRect(0, 0, W, H)
}

const dots = new Map<string, Canvas>()
/** 柔邊光點貼圖（依顏色快取） */
function softDot(color: string): Canvas {
  let c = dots.get(color)
  if (!c) {
    c = createCanvas(128, 128)
    const x = c.getContext('2d')
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64)
    g.addColorStop(0, rgba(color, 1))
    g.addColorStop(0.22, rgba(color, 0.6))
    g.addColorStop(0.55, rgba(color, 0.16))
    g.addColorStop(1, rgba(color, 0))
    x.fillStyle = g
    x.fillRect(0, 0, 128, 128)
    dots.set(color, c)
  }
  return c
}

/** 一團柔光（rx、ry 可不同，做成橢圓） */
export function glow(x: number, y: number, r: number, color: string, alpha = 1, mode: Blend = 'lighter', ry = r) {
  if (alpha <= 0 || r <= 0) return
  o.save()
  o.globalCompositeOperation = mode
  o.globalAlpha = clamp(alpha)
  o.imageSmoothingEnabled = true
  o.drawImage(softDot(color), x - r, y - ry, r * 2, ry * 2)
  o.restore()
}

/** 十字星芒 */
export function glint(x: number, y: number, r: number, color: string, alpha = 1) {
  glow(x, y, r, color, alpha, 'lighter', r * 0.09)
  glow(x, y, r * 0.09, color, alpha, 'lighter', r)
  glow(x, y, r * 0.3, color, alpha * 0.8)
}

const LQ = 4
const lowA = createCanvas(W / LQ, H / LQ)
const la = lowA.getContext('2d')
const lowB = createCanvas(W / LQ, H / LQ)
const lb = lowB.getContext('2d')
/** 在低解析度畫布上畫光，模糊後疊回畫面（邊緣自然柔和，也比較快） */
export function lightLayer(draw: (c: Ctx) => void, alpha = 1, mode: Blend = 'screen', blur = 2.5) {
  if (alpha <= 0) return
  la.clearRect(0, 0, lowA.width, lowA.height)
  la.save()
  la.scale(1 / LQ, 1 / LQ)
  draw(la)
  la.restore()
  lb.clearRect(0, 0, lowB.width, lowB.height)
  lb.filter = `blur(${blur}px)`
  lb.drawImage(lowA, 0, 0)
  lb.filter = 'none'
  o.save()
  o.globalCompositeOperation = mode
  o.globalAlpha = clamp(alpha)
  o.imageSmoothingEnabled = true
  o.drawImage(lowB, 0, 0, W, H)
  o.restore()
}

/** 一道從 (sx, sy) 射出的光（給 lightLayer 用） */
export function wedge(c: Ctx, sx: number, sy: number, ang: number, half: number, len: number, color: string, a: number) {
  const g = c.createRadialGradient(sx, sy, 0, sx, sy, len)
  g.addColorStop(0, rgba(color, a))
  g.addColorStop(0.6, rgba(color, a * 0.35))
  g.addColorStop(1, rgba(color, 0))
  c.fillStyle = g
  c.beginPath()
  c.moveTo(sx, sy)
  c.lineTo(sx + Math.cos(ang - half) * len, sy + Math.sin(ang - half) * len)
  c.lineTo(sx + Math.cos(ang + half) * len, sy + Math.sin(ang + half) * len)
  c.closePath()
  c.fill()
}

/** 光束：從光源往 a0～a1 的角度灑下，粗細與亮度緩慢變化 */
export function rays(sx: number, sy: number, a0: number, a1: number, n: number, t: number, color: string, alpha: number, len = 1900) {
  lightLayer((c) => {
    for (let i = 0; i < n; i++) {
      const ang = a0 + ((a1 - a0) * (i + 0.5)) / n + Math.sin(t * 0.3 + i * 1.7) * 0.03
      const half = ((a1 - a0) / n) * (0.16 + 0.1 * Math.sin(t * 0.5 + i * 2.1))
      wedge(c, sx, sy, ang, half, len, color, 0.55 + 0.45 * Math.sin(t * 0.4 + i * 2.3))
    }
  }, alpha)
}

/** 放射光芒（一圈交錯的光） */
export function sunburst(cx: number, cy: number, r: number, n: number, rot: number, color: string, alpha: number) {
  lightLayer((c) => {
    for (let i = 0; i < n; i++) wedge(c, cx, cy, rot + (i / n) * Math.PI * 2, (Math.PI / n) * 0.42, r, color, i % 2 ? 0.55 : 1)
  }, alpha)
}

// ---------- 後製 ----------
const b1 = createCanvas(W / 8, H / 8)
const c1 = b1.getContext('2d')
const b2 = createCanvas(W / 8, H / 8)
const c2 = b2.getContext('2d')
/** 泛光：亮部往外暈開 */
export function bloom(alpha = 0.4) {
  if (alpha <= 0) return
  c1.imageSmoothingEnabled = true
  c1.filter = 'none'
  c1.globalCompositeOperation = 'copy'
  c1.drawImage(out, 0, 0, b1.width, b1.height)
  // 自己乘自己，壓掉暗部，只留亮的地方
  c2.globalCompositeOperation = 'copy'
  c2.drawImage(b1, 0, 0)
  c2.globalCompositeOperation = 'multiply'
  c2.drawImage(b1, 0, 0)
  c1.filter = 'blur(3px)'
  c1.drawImage(b2, 0, 0)
  c1.filter = 'none'
  o.save()
  o.globalCompositeOperation = 'screen'
  o.globalAlpha = clamp(alpha)
  o.imageSmoothingEnabled = true
  o.drawImage(b1, 0, 0, W, H)
  o.restore()
}

const t1 = createCanvas(W / 6, H / 6)
const tc1 = t1.getContext('2d')
const t2 = createCanvas(W, H)
const tc2 = t2.getContext('2d')
/** 移軸景深：畫面上緣 top、下緣 bottom（佔畫面高度的比例）逐漸模糊 */
export function tiltShift(top = 0.22, bottom = 0.16) {
  tc1.imageSmoothingEnabled = true
  tc1.globalCompositeOperation = 'copy'
  tc1.filter = 'blur(1.2px)'
  tc1.drawImage(out, 0, 0, t1.width, t1.height)
  tc1.filter = 'none'
  tc2.globalCompositeOperation = 'copy'
  tc2.imageSmoothingEnabled = true
  tc2.drawImage(t1, 0, 0, W, H)
  tc2.globalCompositeOperation = 'destination-in'
  const g = tc2.createLinearGradient(0, 0, 0, H)
  g.addColorStop(0, 'rgba(0,0,0,1)')
  g.addColorStop(Math.max(0.001, top), 'rgba(0,0,0,0)')
  g.addColorStop(Math.min(0.999, 1 - bottom), 'rgba(0,0,0,0)')
  g.addColorStop(1, `rgba(0,0,0,${bottom > 0 ? 1 : 0})`)
  tc2.fillStyle = g
  tc2.fillRect(0, 0, W, H)
  o.drawImage(t2, 0, 0)
}

let vig: Canvas | null = null
/** 暗角 */
export function vignette(alpha = 0.5) {
  if (!vig) {
    vig = createCanvas(W / 4, H / 4)
    const x = vig.getContext('2d')
    const g = x.createRadialGradient(W / 8, H / 8, H / 4 * 0.42, W / 8, H / 8, Math.hypot(W, H) / 8)
    g.addColorStop(0, 'rgba(0,0,0,0)')
    g.addColorStop(0.6, 'rgba(0,0,0,0.35)')
    g.addColorStop(1, 'rgba(0,0,0,1)')
    x.fillStyle = g
    x.fillRect(0, 0, W / 4, H / 4)
  }
  o.save()
  o.globalAlpha = clamp(alpha)
  o.imageSmoothingEnabled = true
  o.drawImage(vig, 0, 0, W, H)
  o.restore()
}

/** 整體調色（預設柔光混色） */
export function grade(color: string, alpha: number, mode: Blend = 'soft-light') {
  if (alpha <= 0) return
  o.save()
  o.globalCompositeOperation = mode
  o.globalAlpha = alpha
  o.fillStyle = color
  o.fillRect(0, 0, W, H)
  o.restore()
}

/** 電影黑邊 */
export function letterbox(h: number) {
  if (h <= 0) return
  o.fillStyle = '#000'
  o.fillRect(0, 0, W, h)
  o.fillRect(0, H - h, W, h)
}

// ---------- 轉場 ----------
const CELL = 120
function diamonds(local: (i: number, j: number) => number, color: string) {
  o.fillStyle = color
  const cols = Math.ceil(W / CELL)
  const rows = Math.ceil(H / CELL)
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const k = local(i / cols, j / rows)
      if (k <= 0) continue
      const s = k * CELL * 1.04
      const cx = i * CELL
      const cy = j * CELL
      o.beginPath()
      o.moveTo(cx, cy - s)
      o.lineTo(cx + s, cy)
      o.lineTo(cx, cy + s)
      o.lineTo(cx - s, cy)
      o.closePath()
      o.fill()
    }
  }
}
/** 菱形格由左上往右下蓋滿畫面（k：0 → 1） */
export function wipeOut(k: number, color = INK) {
  if (k <= 0) return
  diamonds((u, v) => clamp((k - ((u + v) / 2) * 0.5) / 0.5), color)
}
/** 菱形格由左上往右下退開（k：0 → 1） */
export function wipeIn(k: number, color = INK) {
  if (k >= 1) return
  diamonds((u, v) => 1 - clamp((k - ((u + v) / 2) * 0.5) / 0.5), color)
}

// ---------- 文字 ----------
interface Baked {
  c: Canvas
  sh: Canvas | null
  tw: number
  h: number
  pad: number
}
const baked = new Map<string, Baked>()
const RING = [[-1, 0], [1, 0], [0, -1], [0, 1], [1, 1], [-1, -1], [1, -1], [-1, 1]]

export interface FancyOpt {
  size: number
  align?: 'center' | 'left'
  alpha?: number
  /** 上、中、下三段色（預設金色） */
  stops?: [string, string, string]
  outline?: number
  /** 右下方立體落影的顏色 */
  shadow?: string
  /** 背後光暈強度 0～1 */
  glow?: number
  glowColor?: string
  /** 掃光位置 0～1（不給就沒有） */
  shine?: number
}

/** 金屬質感的像素字：三段色階、深色描邊、立體落影、光暈與掃光 */
export function fancyText(str: string, x: number, y: number, opt: FancyOpt) {
  const { size, align = 'center', alpha = 1, stops = [GOLD_HI, GOLD, GOLD_LO], outline = Math.max(3, Math.round(size / 14)), shadow, glow: gl = 0, glowColor = GOLD, shine } = opt
  if (alpha <= 0 || !str) return
  const key = [str, size, stops.join(), outline, shadow].join('|')
  let b = baked.get(key)
  if (!b) {
    o.font = `${size}px ${FONT}`
    const tw = Math.ceil(o.measureText(str).width)
    const pad = outline * 2 + 6
    const h = Math.ceil(size * 1.5) + pad * 2
    const make = (fillAll: string | null) => {
      const c = createCanvas(tw + pad * 2, h)
      const x2 = c.getContext('2d')
      x2.font = `${size}px ${FONT}`
      x2.textAlign = 'left'
      x2.textBaseline = 'middle'
      x2.fillStyle = fillAll ?? INK
      for (const [dx, dy] of RING) x2.fillText(str, pad + dx * outline, h / 2 + dy * outline)
      if (fillAll) {
        x2.fillText(str, pad, h / 2)
        return c
      }
      const g = x2.createLinearGradient(0, h / 2 - size * 0.46, 0, h / 2 + size * 0.46)
      g.addColorStop(0, stops[0])
      g.addColorStop(0.4, stops[0])
      g.addColorStop(0.4, stops[1])
      g.addColorStop(0.72, stops[1])
      g.addColorStop(0.72, stops[2])
      g.addColorStop(1, stops[2])
      x2.fillStyle = g
      x2.fillText(str, pad, h / 2)
      return c
    }
    b = { c: make(null), sh: shadow ? make(shadow) : null, tw, h, pad }
    baked.set(key, b)
  }
  const dx = (align === 'center' ? x - b.tw / 2 : x) - b.pad
  const dy = y - b.h / 2
  if (gl > 0) glow(dx + b.pad + b.tw / 2, y, b.tw * 0.62, glowColor, gl * alpha, 'lighter', size * 1.25)
  o.save()
  o.globalAlpha *= alpha
  o.imageSmoothingEnabled = true
  if (b.sh) {
    const d = Math.round(size / 9)
    o.drawImage(b.sh, dx + d, dy + d)
  }
  if (shine !== undefined && shine > 0 && shine < 1) {
    const s = createCanvas(b.c.width, b.c.height)
    const sx = s.getContext('2d')
    sx.drawImage(b.c, 0, 0)
    sx.globalCompositeOperation = 'source-atop'
    const bw = Math.max(90, b.tw * 0.14)
    const px = -bw + shine * (b.c.width + bw * 2)
    const g = sx.createLinearGradient(px - bw, 0, px + bw, bw * 0.6)
    g.addColorStop(0, 'rgba(255,255,255,0)')
    g.addColorStop(0.5, 'rgba(255,255,255,0.9)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    sx.fillStyle = g
    sx.fillRect(0, 0, s.width, s.height)
    o.drawImage(s, dx, dy)
  } else o.drawImage(b.c, dx, dy)
  o.restore()
}

/** 一般像素字（不描邊），給面板裡的內文用 */
export function plain(str: string, x: number, y: number, size: number, color = CREAM, align: CanvasTextAlign = 'center', alpha = 1) {
  if (alpha <= 0 || !str) return
  o.save()
  o.globalAlpha *= alpha
  o.font = `${size}px ${FONT}`
  o.textAlign = align
  o.textBaseline = 'middle'
  o.fillStyle = color
  o.fillText(str, x, y)
  o.restore()
}

// ---------- 面板 ----------
/** 缺角矩形 */
export function cut(x: number, y: number, w: number, h: number, b: number) {
  o.fillRect(x + b, y, w - 2 * b, h)
  o.fillRect(x, y + b, w, h - 2 * b)
}
export function goldFill(y0: number, y1: number) {
  const g = o.createLinearGradient(0, y0, 0, y1)
  g.addColorStop(0, GOLD_HI)
  g.addColorStop(0.3, GOLD)
  g.addColorStop(1, GOLD_LO)
  return g
}

/** 金邊石板面板（與網站深色模式的視窗同款）：深色落影、金色漸層外框、四角金紋 */
export function panel(x: number, y: number, w: number, h: number, opt: { alpha?: number; b?: number; ornaments?: boolean } = {}) {
  const { alpha = 1, b = 5, ornaments = true } = opt
  if (alpha <= 0) return
  o.save()
  o.globalAlpha *= alpha
  o.fillStyle = 'rgba(4,8,14,0.45)'
  cut(x - 2 * b + 10, y - 2 * b + 14, w + 4 * b, h + 4 * b, b)
  o.fillStyle = INK
  cut(x - 2 * b, y - 2 * b, w + 4 * b, h + 4 * b, b)
  o.fillStyle = goldFill(y - b, y + h + b)
  cut(x - b, y - b, w + 2 * b, h + 2 * b, b)
  const f = o.createLinearGradient(0, y, 0, y + h)
  f.addColorStop(0, '#1d2a3c')
  f.addColorStop(1, '#0e1620')
  o.fillStyle = f
  cut(x, y, w, h, b)
  o.strokeStyle = rgba(GOLD, 0.26)
  o.lineWidth = 2
  o.strokeRect(x + 2 * b + 1, y + 2 * b + 1, w - 4 * b - 2, h - 4 * b - 2)
  if (ornaments) {
    o.fillStyle = GOLD
    const r = (x0: number, y0: number, ww: number, hh: number) => o.fillRect(Math.min(x0, x0 + ww), Math.min(y0, y0 + hh), Math.abs(ww), Math.abs(hh))
    for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const cx = sx > 0 ? x + 3 * b : x + w - 3 * b
      const cy = sy > 0 ? y + 3 * b : y + h - 3 * b
      r(cx, cy, sx * 5 * b, sy * b)
      r(cx, cy, sx * b, sy * 5 * b)
      r(cx + sx * 2 * b, cy + sy * 2 * b, sx * b, sy * b)
    }
  }
  o.restore()
}

/** 對話框字幕：往上滑入、打字機效果、打完後出現閃爍的 ▼。lift 為往上抬的距離（有黑邊時用） */
export function dialog(str: string, t: number, t0: number, t1: number, lift = 0) {
  if (t < t0 || t > t1) return
  const chars = [...str]
  const n = Math.min(chars.length, Math.floor((t - t0) * CPS) + 1)
  const a = Math.min(seg(t, t0, t0 + 0.2), 1 - seg(t, t1 - 0.3, t1))
  o.font = `55px ${FONT}`
  const fullW = o.measureText(str).width
  const bw = Math.max(680, fullW + 190)
  const bh = 124
  const bx = (W - bw) / 2
  const by = H - 200 - lift + (1 - easeOut(seg(t, t0, t0 + 0.3))) * 28
  panel(bx, by, bw, bh, { alpha: a })
  plain(chars.slice(0, n).join(''), bx + (bw - fullW) / 2, by + bh / 2, 55, CREAM, 'left', a)
  if (n === chars.length && Math.floor(t * 2.5) % 2 === 0) plain('▼', bx + bw - 62, by + bh - 34, 22, GOLD, 'center', a)
}

/** 標題下方的金色分隔線（中間一顆菱形） */
export function divider(cx: number, y: number, half: number, alpha = 1) {
  o.save()
  o.globalAlpha *= alpha
  const g = o.createLinearGradient(cx - half, 0, cx + half, 0)
  g.addColorStop(0, rgba(GOLD, 0))
  g.addColorStop(0.5, rgba(GOLD, 0.9))
  g.addColorStop(1, rgba(GOLD, 0))
  o.fillStyle = g
  o.fillRect(cx - half, y - 1.5, half * 2, 3)
  o.fillStyle = INK
  diamond(cx, y, 15)
  o.fillStyle = GOLD
  diamond(cx, y, 10)
  o.fillStyle = GOLD_HI
  diamond(cx, y, 4)
  o.restore()
}
export function diamond(cx: number, cy: number, r: number) {
  o.beginPath()
  o.moveTo(cx, cy - r)
  o.lineTo(cx + r, cy)
  o.lineTo(cx, cy + r)
  o.lineTo(cx - r, cy)
  o.closePath()
  o.fill()
}

/** 紅色緞帶牌（兩端燕尾），文字畫在中央 */
export function ribbon(cx: number, cy: number, w: number, h: number) {
  const tail = 54
  const b = 6
  // 兩端折到後面的燕尾
  for (const s of [-1, 1]) {
    const x0 = cx + s * (w / 2 - 18)
    o.fillStyle = INK
    o.beginPath()
    o.moveTo(x0, cy - h / 2 + 14)
    o.lineTo(x0 + s * (tail + 26), cy - h / 2 + 14)
    o.lineTo(x0 + s * tail, cy + 10)
    o.lineTo(x0 + s * (tail + 26), cy + h / 2 + 22)
    o.lineTo(x0, cy + h / 2 + 22)
    o.closePath()
    o.fill()
    o.fillStyle = WINE
    o.beginPath()
    o.moveTo(x0, cy - h / 2 + 22)
    o.lineTo(x0 + s * (tail + 10), cy - h / 2 + 22)
    o.lineTo(x0 + s * (tail - 10), cy + 10)
    o.lineTo(x0 + s * (tail + 10), cy + h / 2 + 14)
    o.lineTo(x0, cy + h / 2 + 14)
    o.closePath()
    o.fill()
  }
  const x = cx - w / 2
  const y = cy - h / 2
  o.fillStyle = INK
  cut(x - 2 * b, y - 2 * b, w + 4 * b, h + 4 * b, b)
  o.fillStyle = goldFill(y - b, y + h + b)
  cut(x - b, y - b, w + 2 * b, h + 2 * b, b)
  const g = o.createLinearGradient(0, y, 0, y + h)
  g.addColorStop(0, RED_HI)
  g.addColorStop(0.18, RED_HI)
  g.addColorStop(0.18, RED)
  g.addColorStop(0.8, RED)
  g.addColorStop(0.8, WINE)
  g.addColorStop(1, WINE)
  o.fillStyle = g
  cut(x, y, w, h, b)
}

// ---------- 粒子 ----------
interface Mote {
  x: number
  y: number
  z: number
  ph: number
  c: string
}
/** 散景光點：近的大而淡、遠的小而亮，緩慢飄動並閃爍。dir 1 往下飄（雪），-1 往上飄（靈光） */
export class Bokeh {
  private ps: Mote[]
  constructor(rnd: () => number, n: number, colors: string[], private dir: 1 | -1, private speed = 36) {
    this.ps = Array.from({ length: n }, () => ({ x: rnd() * W, y: rnd() * (H + 240), z: 0.15 + rnd() ** 1.6 * 0.85, ph: rnd() * 6.28, c: colors[Math.floor(rnd() * colors.length)] }))
  }
  draw(t: number, alpha = 1, mode: Blend = 'lighter') {
    if (alpha <= 0) return
    o.save()
    o.globalCompositeOperation = mode
    o.imageSmoothingEnabled = true
    const span = H + 240
    for (const m of this.ps) {
      const y = ((((m.y + this.dir * t * this.speed * (0.4 + m.z)) % span) + span) % span) - 120
      const x = m.x + Math.sin(t * 0.5 + m.ph) * 36 * m.z
      const r = 5 + m.z * m.z * 44
      o.globalAlpha = clamp(alpha * (0.14 + 0.5 * (1 - m.z)) * (0.62 + 0.38 * Math.sin(t * 1.4 + m.ph * 3)))
      o.drawImage(softDot(m.c), x - r, y - r, r * 2, r * 2)
    }
    o.restore()
  }
}

interface Piece {
  x: number
  y: number
  v: number
  ph: number
  s: number
  c: string
}
/** 緩緩飄落、邊落邊翻面的紙片 */
export class Confetti {
  private ps: Piece[]
  constructor(rnd: () => number, n: number, colors: string[]) {
    this.ps = Array.from({ length: n }, () => ({ x: rnd() * W, y: rnd() * H, v: 110 + rnd() * 130, ph: rnd() * 6.28, s: 9 + rnd() * 11, c: colors[Math.floor(rnd() * colors.length)] }))
  }
  /** t 為開始飄落後經過的秒數 */
  draw(t: number, alpha = 1) {
    if (t <= 0 || alpha <= 0) return
    o.save()
    for (const q of this.ps) {
      const fall = t * q.v - q.y - 60
      if (fall < -40) continue
      const y = (fall % (H + 80)) - 40
      const x = q.x + Math.sin(t * 1.3 + q.ph) * 40
      const flip = Math.cos(t * 4.2 + q.ph)
      o.globalAlpha = alpha * (0.55 + 0.45 * Math.abs(flip))
      o.fillStyle = flip > 0 ? q.c : mix(q.c, '#000000', 0.3)
      o.fillRect(x - (q.s * Math.abs(flip)) / 2, y, Math.max(2, q.s * Math.abs(flip)), q.s * 0.62)
    }
    o.restore()
  }
}
