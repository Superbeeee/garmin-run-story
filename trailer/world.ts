/**
 * 像素世界場景（畫在 480×270 像素層）：分層天空、太陽或月亮、流雲、雪山、城堡、丘陵、松樹，
 * 以及石板跑道（與網站 src/scene/track.ts 同款）或雪地。
 * 提供白天、黃昏、夜晚三套色盤，遠近各層依鏡頭位置做視差捲動。
 * 會發光的東西（樹上的燈、路燈、城堡窗戶）以清單回傳，讓呼叫端在高解析度層加上光暈。
 */
import { createCanvas, type Canvas } from '@napi-rs/canvas'
import { LH, LW, type Ctx } from './kit'

export type Tod = 'day' | 'dusk' | 'night'
export type Ground = 'track' | 'snow'

/** 發光點（座標為像素層座標，r 為高解析度層的光暈半徑） */
export interface Light {
  x: number
  y: number
  color: string
  r: number
  a: number
}

export interface WorldOpts {
  tod: Tod
  /** 地平線的 y；跑道場景的跑道上緣在地平線下方 10 px */
  horizon: number
  ground: Ground
  /** 鏡頭往右移動的距離（0 ～ PAN） */
  cam?: number
  t: number
  /** 遠山最高的高度 */
  peak?: number
}

/** 鏡頭最多可以移動的距離 */
export const PAN = 420

interface Pal {
  sky: string[]
  orb: string
  orbLo: string
  cloudHi: string
  cloudLo: string
  far: string
  farShade: string
  cap: string
  capShade: string
  mid: string
  midShade: string
  castle: string
  castleHi: string
  win: string | null
  hill: string
  hillHi: string
  hill2: string
  pine: string
  pineHi: string
  trunk: string
  fence: string
  fenceHi: string
  fenceLo: string
  grass: string
  grassHi: string
  track: string
  trackLo: string
  trackHi: string
  curb: string
  curbLo: string
  lane: string
  snow: string
  snowLo: string
  snowHi: string
}

const PAL: Record<Tod, Pal> = {
  day: {
    sky: ['#3d83c0', '#5a9fd0', '#82bddc', '#b2dae0', '#e6f1d6'],
    orb: '#fff6c9', orbLo: '#ffe89a',
    cloudHi: '#fffdf2', cloudLo: '#cfe2ee',
    far: '#93b6d0', farShade: '#7da2c0', cap: '#f6fcff', capShade: '#cfe3f0',
    mid: '#7fabb8', midShade: '#6c99a8',
    castle: '#6d91ac', castleHi: '#86a8c0', win: null,
    hill: '#6da67a', hillHi: '#8fc48a', hill2: '#4e8a62',
    pine: '#2f6b4f', pineHi: '#4f9566', trunk: '#5a4636',
    fence: '#6b7785', fenceHi: '#aeb9c4', fenceLo: '#55606e',
    grass: '#3f8454', grassHi: '#63ab66',
    track: '#3b4b5c', trackLo: '#334150', trackHi: '#46586b', curb: '#c8b892', curbLo: '#8b7b5b', lane: '#e6dbb8',
    snow: '#eef4fa', snowLo: '#cbd9e8', snowHi: '#ffffff',
  },
  dusk: {
    sky: ['#2a2d6a', '#63488e', '#b95d88', '#ee866a', '#ffcd84'],
    orb: '#fff4c0', orbLo: '#ffd27a',
    cloudHi: '#ffbb98', cloudLo: '#a55d8c',
    far: '#5c4180', farShade: '#4a336e', cap: '#ffc9b0', capShade: '#b97f9c',
    mid: '#453263', midShade: '#392956',
    castle: '#2f2148', castleHi: '#5a3f6c', win: '#ffd76a',
    hill: '#3f4a5e', hillHi: '#c98468', hill2: '#2e3b48',
    pine: '#1f3c40', pineHi: '#467058', trunk: '#3a2c2c',
    fence: '#6a6078', fenceHi: '#e8bc9c', fenceLo: '#4a4258',
    grass: '#3c634f', grassHi: '#b0a462',
    track: '#463f55', trackLo: '#393347', trackHi: '#5b5169', curb: '#e3b78c', curbLo: '#96685a', lane: '#f3d5a6',
    snow: '#f0d9d2', snowLo: '#c9a6b4', snowHi: '#fff1e4',
  },
  night: {
    sky: ['#060a1a', '#0a1330', '#111f4a', '#1a3166', '#2b4c80'],
    orb: '#fdf6d8', orbLo: '#e3d9b4',
    cloudHi: '#30446f', cloudLo: '#1f2f54',
    far: '#203463', farShade: '#172750', cap: '#a4bbe2', capShade: '#6680b4',
    mid: '#182851', midShade: '#121f42',
    castle: '#0f1a3a', castleHi: '#1c2c58', win: '#ffd76a',
    hill: '#132c46', hillHi: '#24496c', hill2: '#0d2038',
    pine: '#0f2a36', pineHi: '#1f4a50', trunk: '#1e1a22',
    fence: '#2a3350', fenceHi: '#6c7a9e', fenceLo: '#1c2338',
    grass: '#12303a', grassHi: '#1f4a4c',
    track: '#1c2536', trackLo: '#161e2d', trackHi: '#27324a', curb: '#6c7691', curbLo: '#3d4560', lane: '#8f9bb8',
    snow: '#a3b6da', snowLo: '#7e93bf', snowHi: '#dce7fb',
  },
}

const BULBS = ['#ff5d6c', '#ffd76a', '#6ee7ff', '#7df08a', '#ff8fd2']

/** 固定的雜湊亂數（0～1），讓場景每次都長一樣 */
const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}

/** 太陽或月亮在像素層的位置 */
export function orbPos(tod: Tod, horizon: number): { x: number; y: number; r: number } {
  if (tod === 'day') return { x: 84, y: Math.round(horizon * 0.3), r: 9 }
  if (tod === 'dusk') return { x: 322, y: horizon - 30, r: 15 }
  return { x: 406, y: 40, r: 14 }
}

function disc(c: Ctx, cx: number, cy: number, r: number) {
  for (let dy = -r; dy <= r; dy++) {
    const w = Math.floor(Math.sqrt(r * r - dy * dy) + 0.5)
    c.fillRect(cx - w, cy + dy, w * 2 + 1, 1)
  }
}

// ---------- 靜態圖層 ----------
function buildSky(pal: Pal, horizon: number): Canvas {
  const cv = createCanvas(LW, horizon)
  const c = cv.getContext('2d')
  const edges = [0, 0.3, 0.54, 0.74, 0.9, 1].map((v) => Math.round(v * horizon))
  pal.sky.forEach((col, i) => {
    c.fillStyle = col
    c.fillRect(0, edges[i], LW, edges[i + 1] - edges[i])
  })
  // 色帶交界用抖色過渡
  const dots = (y: number, step: number, off: number, col: string) => {
    c.fillStyle = col
    for (let x = off; x < LW; x += step) c.fillRect(x, y, 1, 1)
  }
  for (let i = 1; i < pal.sky.length; i++) {
    const e = edges[i]
    dots(e - 3, 4, 0, pal.sky[i])
    dots(e - 2, 2, 1, pal.sky[i])
    dots(e - 1, 2, 0, pal.sky[i])
    dots(e - 1, 4, 1, pal.sky[i])
    dots(e, 2, 1, pal.sky[i - 1])
    dots(e + 1, 4, 2, pal.sky[i - 1])
  }
  return cv
}

interface Peak {
  px: number
  ph: number
}
/** 山稜線：每一欄取最高的山，右側為背光面，山頂積雪 */
function ridge(c: Ctx, width: number, baseY: number, peaks: Peak[], slope: number, body: string, shade: string, cap: [string, string] | null) {
  for (let i = 0; i < width; i++) {
    let best = 0
    let bp: Peak | null = null
    for (const pk of peaks) {
      const v = pk.ph - Math.abs(i - pk.px) * slope
      if (v > best) {
        best = v
        bp = pk
      }
    }
    if (!bp) continue
    const hh = Math.round(best + (hash(i * 0.71) < 0.22 ? 1 : 0))
    const lit = i <= bp.px
    c.fillStyle = lit ? body : shade
    c.fillRect(i, baseY - hh, 1, hh)
    if (cap) {
      const depth = Math.round(bp.ph * 0.2) + (i % 3 === 0 ? 2 : 0) + (i % 5 === 0 ? 1 : 0)
      const rows = depth - Math.round(bp.ph - best)
      if (rows > 0) {
        c.fillStyle = lit ? cap[0] : cap[1]
        c.fillRect(i, baseY - hh, 1, Math.min(hh, rows))
      }
    }
  }
}

interface Castle {
  x: number
  y: number
  wins: [number, number][]
}
function buildFar(pal: Pal, horizon: number, peak: number): { cv: Canvas; castle: Castle } {
  const width = LW + Math.ceil(PAN * 0.1) + 4
  const cv = createCanvas(width, horizon)
  const c = cv.getContext('2d')
  const peaks: Peak[] = []
  for (let j = -1; j * 66 < width + 66; j++) peaks.push({ px: j * 66 + hash(j + 3) * 34, ph: peak * (0.58 + 0.42 * hash(j + 11)) })
  ridge(c, width, horizon, peaks, 0.92, pal.far, pal.farShade, [pal.cap, pal.capShade])

  // 山丘上的城堡
  const cx = Math.round(LW * 0.6)
  const by = horizon - Math.round(peak * 0.26)
  c.fillStyle = pal.mid
  for (let i = -34; i <= 34; i++) {
    const hh = Math.round((horizon - by + 2) * Math.cos((i / 34) * (Math.PI / 2)) ** 0.8)
    c.fillRect(cx + i, horizon - hh, 1, hh)
  }
  c.fillStyle = pal.castle
  c.fillRect(cx - 15, by - 8, 31, 9) // 城牆
  for (let i = -15; i < 16; i += 4) c.fillRect(cx + i, by - 10, 2, 2) // 城垛
  const tower = (tx: number, w: number, h: number) => {
    c.fillRect(tx, by - h, w, h + 1)
    for (let k = 0; k * 2 < w; k++) c.fillRect(tx + k, by - h - 2 * (k + 1), w - 2 * k, 2)
  }
  tower(cx - 18, 6, 16)
  tower(cx + 13, 6, 16)
  tower(cx - 9, 4, 20)
  tower(cx + 6, 4, 20)
  tower(cx - 4, 9, 27)
  c.fillRect(cx, by - 27 - 14, 1, 5) // 旗桿
  c.fillStyle = '#c93b4b'
  c.fillRect(cx + 1, by - 27 - 14, 4, 2)
  // 受光面
  c.fillStyle = pal.castleHi
  c.fillRect(cx - 4, by - 27, 2, 27)
  c.fillRect(cx - 18, by - 16, 1, 16)
  c.fillRect(cx + 13, by - 16, 1, 16)
  c.fillRect(cx - 15, by - 8, 31, 1)
  const wins: [number, number][] = [[-2, -22], [1, -22], [-1, -15], [2, -9], [-16, -11], [15, -11], [-8, -14], [7, -14], [-10, -4], [-4, -4], [5, -4], [11, -4]]
  if (pal.win) {
    c.fillStyle = pal.win
    for (const [wx, wy] of wins) c.fillRect(cx + wx, by + wy, 1, 2)
  }
  return { cv, castle: { x: cx, y: by, wins } }
}

function buildMid(pal: Pal, horizon: number, peak: number): Canvas {
  const width = LW + Math.ceil(PAN * 0.18) + 4
  const cv = createCanvas(width, horizon)
  const c = cv.getContext('2d')
  const peaks: Peak[] = []
  for (let j = -1; j * 52 < width + 52; j++) peaks.push({ px: j * 52 + hash(j + 31) * 30, ph: peak * 0.5 * (0.55 + 0.45 * hash(j + 47)) })
  ridge(c, width, horizon, peaks, 0.5, pal.mid, pal.midShade, null)
  return cv
}

function buildHills(pal: Pal, horizon: number): Canvas {
  const width = LW + Math.ceil(PAN * 0.32) + 4
  const cv = createCanvas(width, horizon)
  const c = cv.getContext('2d')
  for (let i = 0; i < width; i++) {
    const h1 = Math.round(11 + 4 * Math.sin(i * 0.043 + 1) + 2.2 * Math.sin(i * 0.127))
    c.fillStyle = pal.hill
    c.fillRect(i, horizon - h1, 1, h1)
    c.fillStyle = pal.hillHi
    c.fillRect(i, horizon - h1, 1, 1)
  }
  for (let i = 0; i < width; i++) {
    const h2 = Math.round(5.5 + 2 * Math.sin(i * 0.07 + 2.2) + 1.5 * Math.sin(i * 0.19 + 0.4))
    c.fillStyle = pal.hill2
    c.fillRect(i, horizon - h2, 1, h2)
  }
  return cv
}

interface Pine {
  cx: number
  top: number
  h: number
  bulbs: [dx: number, dy: number, ci: number][]
}
/** 松樹每一列的半寬（三層樹冠，由上往下） */
function pineRows(h: number): number[] {
  const body = h - 3
  const per = body / 3
  return Array.from({ length: body }, (_, r) => {
    const tier = Math.min(2, Math.floor(r / per))
    const local = r - tier * per
    const max = 3 + tier * 2.3
    return Math.max(0, Math.round(tier * 1.3 + ((local + 1) / per) * (max - tier * 1.3)))
  })
}
function drawPine(c: Ctx, pal: Pal, pn: Pine, snowy: boolean) {
  const rows = pineRows(pn.h)
  const base = pn.top + pn.h
  c.fillStyle = pal.trunk
  c.fillRect(pn.cx - 1, base - 4, 2, 4)
  rows.forEach((hw, r) => {
    const y = pn.top + r
    c.fillStyle = pal.pine
    c.fillRect(pn.cx - hw, y, hw * 2 + 1, 1)
    c.fillStyle = pal.pineHi
    c.fillRect(pn.cx - hw, y, Math.max(1, Math.ceil(hw * 0.6)), 1)
    if (snowy) {
      c.fillStyle = pal.snowHi
      if (r < 2) c.fillRect(pn.cx - hw, y, hw * 2 + 1, 1)
      else if (rows[r + 1] !== undefined && rows[r + 1] < hw) {
        // 每層樹冠下緣積雪
        c.fillRect(pn.cx - hw, y, 2, 1)
        c.fillStyle = pal.snow
        c.fillRect(pn.cx + hw - 2, y, 3, 1)
      } else c.fillRect(pn.cx - hw, y, 1, 1)
    }
  })
}
function makePines(width: number, baseAt: (i: number) => number, tall: [number, number]): Pine[] {
  const pines: Pine[] = []
  for (let i = 0; i * 44 < width + 44; i++) {
    if (hash(i + 71) < 0.2) continue
    const h = Math.round(tall[0] + hash(i + 83) * (tall[1] - tall[0]))
    const cx = Math.round(i * 44 - 10 + hash(i + 97) * 22)
    const rows = pineRows(h)
    const bulbs: Pine['bulbs'] = []
    for (let k = 0; k < 6; k++) {
      const r = Math.min(rows.length - 1, 3 + Math.round((k * (rows.length - 4)) / 5))
      bulbs.push([Math.round((hash(i * 13 + k * 7) * 2 - 1) * rows[r] * 0.8), r, (i + k) % BULBS.length])
    }
    pines.push({ cx, top: baseAt(i) - h, h, bulbs })
  }
  return pines.sort((a, b) => a.top + a.h - (b.top + b.h))
}

function buildTrack(pal: Pal, horizon: number): { cv: Canvas; pines: Pine[] } {
  const width = LW + PAN + 4
  const cv = createCanvas(width, LH)
  const c = cv.getContext('2d')
  const trackTop = horizon + 10
  const pines = makePines(width, () => horizon + 4, [18, 28])
  for (const pn of pines) drawPine(c, pal, pn, false)

  // 欄杆後方的地面
  c.fillStyle = pal.hill2
  c.fillRect(0, horizon, width, 4)
  // 古代石造矮欄杆
  c.fillStyle = pal.fence
  c.fillRect(0, horizon, width, 2)
  c.fillStyle = pal.fenceHi
  c.fillRect(0, horizon, width, 1)
  for (let i = 4; i < width; i += 12) {
    c.fillStyle = pal.fenceLo
    c.fillRect(i, horizon - 2, 3, 7)
    c.fillStyle = pal.fenceHi
    c.fillRect(i, horizon - 2, 2, 2)
  }
  // 草地與小花
  const grassTop = horizon + 4
  c.fillStyle = pal.grass
  c.fillRect(0, grassTop, width, trackTop - grassTop)
  c.fillStyle = pal.grassHi
  c.fillRect(0, grassTop, width, 2)
  for (let i = 6; i < width; i += 24) {
    c.fillStyle = '#67e8f9'
    c.fillRect(i, grassTop + 1, 3, 2)
    c.fillStyle = '#ffffff'
    c.fillRect(i + 1, grassTop + 1, 1, 1)
    c.fillStyle = '#f5c84c'
    c.fillRect(i + 13, grassTop + 2, 2, 2)
    c.fillStyle = '#fff3b0'
    c.fillRect(i + 13, grassTop + 2, 1, 1)
  }

  // 石板跑道
  const trackH = LH - trackTop
  c.fillStyle = pal.track
  c.fillRect(0, trackTop, width, trackH)
  c.fillStyle = pal.curb
  c.fillRect(0, trackTop, width, 2)
  c.fillStyle = pal.curbLo
  c.fillRect(0, trackTop + 2, width, 1)
  c.fillStyle = pal.trackLo
  for (let y = trackTop + 10; y < LH - 4; y += 14) {
    for (let x = (y * 7) % 16; x < width; x += 22) {
      c.fillRect(x, y, 10, 1)
      c.fillRect(x + 4, y - 3, 1, 3)
    }
  }
  c.fillStyle = pal.trackHi
  for (let y = trackTop + 16; y < LH - 4; y += 18) {
    for (let x = (y * 11) % 20; x < width; x += 28) c.fillRect(x, y, 8, 1)
  }
  c.fillStyle = pal.lane
  for (let i = 0; i <= 6; i++) c.fillRect(0, Math.round(trackTop + 6 + ((trackH - 10) * i) / 6), width, 1)
  return { cv, pines }
}

function buildSnow(pal: Pal, horizon: number): { cv: Canvas; pines: Pine[] } {
  const width = LW + PAN + 4
  const cv = createCanvas(width, LH)
  const c = cv.getContext('2d')
  c.fillStyle = pal.snow
  c.fillRect(0, horizon, width, LH - horizon)
  c.fillStyle = pal.snowHi
  c.fillRect(0, horizon, width, 1)
  // 雪丘的陰影與反光
  for (let i = 0; i < 90; i++) {
    const y = horizon + 3 + Math.floor(hash(i + 5) * (LH - horizon - 6))
    const x = Math.floor(hash(i + 17) * width)
    const w = 8 + Math.floor(hash(i + 29) * 26)
    c.fillStyle = hash(i + 41) < 0.6 ? pal.snowLo : pal.snowHi
    c.fillRect(x, y, w, 1)
    c.fillRect(x + 3, y + 1, Math.max(2, w - 8), 1)
  }
  const pines = makePines(width, (i) => horizon + 2 + Math.round(hash(i + 59) * 7), [24, 42])
  for (const pn of pines) drawPine(c, pal, pn, true)
  return { cv, pines }
}

interface Layers {
  sky: Canvas
  far: Canvas
  castle: Castle
  mid: Canvas
  hills: Canvas
  ground: Canvas
  pines: Pine[]
}
const cache = new Map<string, Layers>()
function layers(o: WorldOpts, peak: number): Layers {
  const key = [o.tod, o.horizon, o.ground, peak].join(':')
  let L = cache.get(key)
  if (!L) {
    const pal = PAL[o.tod]
    const far = buildFar(pal, o.horizon, peak)
    const g = o.ground === 'track' ? buildTrack(pal, o.horizon) : buildSnow(pal, o.horizon)
    L = { sky: buildSky(pal, o.horizon), far: far.cv, castle: far.castle, mid: buildMid(pal, o.horizon, peak), hills: buildHills(pal, o.horizon), ground: g.cv, pines: g.pines }
    cache.set(key, L)
  }
  return L
}

/** 畫出整個場景，回傳會發光的點 */
export function drawWorld(c: Ctx, opts: WorldOpts): Light[] {
  const { tod, horizon, t } = opts
  const cam = Math.max(0, Math.min(PAN, opts.cam ?? 0))
  const peak = opts.peak ?? Math.min(54, Math.round(horizon * 0.56))
  const pal = PAL[tod]
  const L = layers(opts, peak)
  const lights: Light[] = []
  c.imageSmoothingEnabled = false
  c.globalAlpha = 1
  c.drawImage(L.sky, 0, 0)

  // 星星
  if (tod !== 'day') {
    const n = tod === 'night' ? 110 : 26
    for (let i = 0; i < n; i++) {
      const x = Math.floor(hash(i + 0.5) * LW)
      const y = Math.floor(hash(i + 50.5) ** (tod === 'night' ? 1.3 : 2.4) * horizon * 0.86)
      const tw = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * (1 + hash(i + 7) * 2.4) + i))
      c.globalAlpha = tw * (tod === 'night' ? 1 : 0.6)
      c.fillStyle = i % 9 === 0 ? '#ffe9a8' : i % 7 === 0 ? '#a8d8ff' : '#ffffff'
      c.fillRect(x, y, 1, 1)
      if (i % 13 === 0 && tw > 0.75) {
        c.fillRect(x - 1, y, 3, 1)
        c.fillRect(x, y - 1, 1, 3)
      }
    }
    c.globalAlpha = 1
  }

  // 太陽或月亮
  const orb = orbPos(tod, horizon)
  c.fillStyle = pal.orbLo
  disc(c, orb.x, orb.y, orb.r)
  c.fillStyle = pal.orb
  disc(c, orb.x - 1, orb.y - 1, orb.r - 2)
  if (tod === 'night') {
    c.fillStyle = pal.orbLo
    c.fillRect(orb.x - 6, orb.y - 4, 3, 2)
    c.fillRect(orb.x + 2, orb.y + 3, 4, 3)
    c.fillRect(orb.x + 3, orb.y - 7, 2, 2)
    c.fillRect(orb.x - 4, orb.y + 5, 2, 1)
  }

  // 流雲
  const span = LW + 140
  for (let i = 0; i < 6; i++) {
    const w = Math.round(28 + hash(i + 2) * 34)
    const y = Math.round(5 + hash(i + 20) * horizon * 0.4)
    const x = Math.round(((((hash(i + 60) * span + t * (1.4 + hash(i + 40) * 2.6) - cam * 0.05) % span) + span) % span) - 70)
    c.fillStyle = pal.cloudLo
    c.fillRect(x + 3, y + 5, w - 6, 3)
    c.fillStyle = pal.cloudHi
    c.fillRect(x, y + 2, w, 4)
    c.fillRect(x + 5, y, w - 12, 3)
    c.fillRect(x + Math.round(w * 0.3), y - 2, Math.round(w * 0.36), 2)
  }

  c.drawImage(L.far, -Math.round(cam * 0.1), 0)
  c.drawImage(L.mid, -Math.round(cam * 0.18), 0)
  c.drawImage(L.hills, -Math.round(cam * 0.32), 0)
  c.drawImage(L.ground, -Math.round(cam), 0)

  if (tod !== 'day') {
    // 城堡的窗
    for (const [wx, wy] of L.castle.wins) {
      const flick = 0.75 + 0.25 * Math.sin(t * 2.3 + wx * 1.7 + wy)
      lights.push({ x: L.castle.x + wx - Math.round(cam * 0.1), y: L.castle.y + wy + 1, color: '#ffd76a', r: 13, a: 0.34 * flick })
    }
    // 松樹上的聖誕燈
    const gx = Math.round(cam)
    L.pines.forEach((pn, pi) => {
      const sx = pn.cx - gx
      if (sx < -12 || sx > LW + 12) return
      pn.bulbs.forEach(([dx, dy, ci], k) => {
        const a = 0.5 + 0.5 * Math.sin(t * 3.2 + pi * 1.9 + k * 2.4)
        if (a < 0.18) return
        const col = BULBS[ci]
        c.globalAlpha = 0.45 + 0.55 * a
        c.fillStyle = col
        c.fillRect(sx + dx, pn.top + dy, 1, 1)
        if (a > 0.7) {
          c.fillStyle = '#ffffff'
          c.globalAlpha = (a - 0.7) * 2
          c.fillRect(sx + dx, pn.top + dy, 1, 1)
        }
        lights.push({ x: sx + dx + 0.5, y: pn.top + dy + 0.5, color: col, r: 30, a: 0.55 * a })
      })
    })
    c.globalAlpha = 1
    // 跑道旁的路燈
    if (opts.ground === 'track') {
      for (let lx = 58; lx < LW + PAN; lx += 118) {
        const sx = lx - gx
        if (sx < -8 || sx > LW + 8) continue
        c.fillStyle = pal.fenceLo
        c.fillRect(sx, horizon - 15, 1, 17)
        c.fillRect(sx - 2, horizon - 16, 5, 1)
        c.fillStyle = '#fff1b8'
        c.fillRect(sx - 1, horizon - 15, 3, 3)
        lights.push({ x: sx + 0.5, y: horizon - 13.5, color: '#ffcf7a', r: 64, a: 0.4 })
      }
    }
  }
  return lights
}
