/**
 * 開服地圖解鎖短片（22 秒，1920×1080，30fps）：配合活動地點公告。
 *
 *   0–4.5   夜晚雪地，「開服地圖解鎖！」，樹屋亮燈、地標落下
 *   4.5–9   角色從兩側跑向樹屋，一個個被光柱傳送走；上方顯示傳送點
 *   9–17    四張資訊卡：時間、地點、Dress Code、交換禮物與補給
 *   17–22   「傳送門還開著」、預約截止日，最後一位跑者跳進傳送門
 *
 * 執行：pnpm map            → 輸出到 ~/Downloads/GRS-開服地圖.mp4
 *      pnpm map --stills   → 只輸出關鍵畫面與總覽圖到 trailer/out/map-*.png
 */
import { ROOT, seedRandom } from './env'
import { createCanvas } from '@napi-rs/canvas'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { AvatarActor, drawAvatar, preloadAvatar, randomConfig, type AvatarConfig } from '../src/avatar'
import {
  CPS,
  DT,
  FPS,
  H,
  W,
  blitPixel,
  clamp,
  dom,
  easeInOut,
  easeOut,
  easeOutBack,
  encodeVideo,
  fill,
  lerp,
  makeFlakes,
  o,
  out,
  p,
  scaled,
  seg,
  snow as snowOn,
  text,
  textWidth,
  typeTimes,
} from './kit'
import * as L from './lux'
import { DECK, DECK_BAR13, DECK_CHORDS, ROOT as BASS, createSynth, freq } from './synth'
import { drawWorld, orbPos, type Light } from './world'

const DUR = 22
const stillsMode = process.argv.includes('--stills')
const rnd = seedRandom(20261224)
const SEC = DT / 1000
const hit = (t: number, at: number) => t >= at && t - SEC < at

/** 地平線、樹屋位置（像素層座標） */
const HZ = 230
const HOUSE_X = 240
const HOUSE_Y = 248
/** 地圖解鎖的瞬間 */
const UNLOCK = 2.6
/** 跑者速度（px/s）：跑步動畫的 1.7 倍，看起來是衝刺 */
const RUN = 0.055 * 1.7 * 1000

// ---------- 粒子 ----------
const flakes = makeFlakes(rnd)
const snow = (t: number, alpha?: number) => snowOn(flakes, t, alpha)
const snowBokeh = new L.Bokeh(rnd, 60, ['#ffffff', '#dfeaff', '#bcd2ff'], 1, 40)
const motes = new L.Bokeh(rnd, 46, [L.GOLD_HI, L.GOLD, '#bff8ff'], -1, 26)

// ---------- 跑者 ----------
interface Jumper {
  cfg: AvatarConfig
  actor: AvatarActor
  x0: number
  y: number
  dir: 1 | -1
  spawn: number
  /** 跑到傳送點的時間 */
  at: number
}
function jumper(x0: number, y: number, dir: 1 | -1, spawn: number, hat: boolean): Jumper {
  const cfg = { ...randomConfig(), ...(hat ? { hat: 'christmas', hatColor: 'red' } : {}) }
  const actor = new AvatarActor()
  actor.setMode('run')
  const dist = Math.abs(HOUSE_X - x0) - 12
  return { cfg, actor, x0, y, dir, spawn, at: spawn + dist / RUN }
}
const jumpers: Jumper[] = [
  ...Array.from({ length: 5 }, (_, i) => jumper(-20 - i * 42, 254 + ((i * 7) % 13), 1, 3.9, i % 2 === 0)),
  ...Array.from({ length: 5 }, (_, i) => jumper(505 + i * 40, 256 + ((i * 5) % 12), -1, 3.9, i % 2 === 1)),
]
/** 片尾最後跳進傳送門的人 */
const latecomer = jumper(-20, 262, 1, 17.4, true)
const xAt = (j: Jumper, t: number) => j.x0 + j.dir * (Math.min(t, j.at) - j.spawn) * RUN

// ---------- 像素樹屋 ----------
const BULBS = ['#ff5d6c', '#ffd76a', '#6ee7ff', '#7df08a', '#ff8fd2']
const DIGITS: Record<string, string[]> = {
  '9': ['111', '101', '111', '001', '111'],
  '0': ['111', '101', '101', '101', '111'],
  '2': ['111', '001', '111', '100', '111'],
}
function disc(cx: number, cy: number, r: number) {
  for (let dy = -r; dy <= r; dy++) {
    const w = Math.floor(Math.sqrt(r * r - dy * dy) + 0.5)
    p.fillRect(cx - w, cy + dy, w * 2 + 1, 1)
  }
}
function px(x: number, y: number, w: number, h: number, c: string) {
  p.fillStyle = c
  p.fillRect(Math.round(x), Math.round(y), w, h)
}

/** 雪地上的樹屋；lit 為 0～1 的亮燈程度，回傳會發光的點 */
function treeHouse(cx: number, by: number, t: number, lit: number): Light[] {
  const lights: Light[] = []
  // 樹冠（在小屋後面）：每團先畫積雪，再畫葉子，留下上緣一圈雪
  const blobs: [number, number, number][] = [[-36, -74, 18], [36, -76, 18], [-18, -98, 21], [16, -102, 20], [0, -120, 16], [-44, -54, 13], [44, -56, 13]]
  p.fillStyle = '#08202b'
  for (const [dx, dy, r] of blobs) disc(cx + dx + 2, by + dy + 2, r)
  for (const [dx, dy, r] of blobs) {
    p.fillStyle = '#dce7fb'
    disc(cx + dx, by + dy - 2, r)
    p.fillStyle = '#123543'
    disc(cx + dx, by + dy + 1, r - 1)
    p.fillStyle = '#1f4f55'
    disc(cx + dx - Math.round(r * 0.3), by + dy - Math.round(r * 0.2), Math.round(r * 0.45))
  }

  // 樹幹與樹根
  px(cx - 8, by - 60, 16, 60, '#5a3d2b')
  px(cx - 8, by - 60, 3, 60, '#7a5638')
  px(cx + 5, by - 60, 3, 60, '#3e2a1f')
  px(cx - 12, by - 4, 24, 4, '#5a3d2b')
  px(cx - 15, by - 2, 30, 2, '#4a3223')
  px(cx - 2, by - 30, 3, 4, '#2a1c14')
  px(cx - 18, by - 1, 36, 2, '#eef4fa')

  // 平台的斜撐、木板與欄杆
  for (let k = 0; k < 12; k++) {
    px(cx - 9 - k * 2.4, by - 34 - k, 3, 2, '#4a3223')
    px(cx + 6 + k * 2.4, by - 34 - k, 3, 2, '#4a3223')
  }
  px(cx - 40, by - 48, 80, 5, '#6b4129')
  px(cx - 40, by - 48, 80, 1, '#a56c43')
  px(cx - 40, by - 44, 80, 1, '#3e2a1f')
  for (let x = cx - 40; x <= cx + 38; x += 7) px(x, by - 55, 2, 7, '#5a3d2b')
  px(cx - 40, by - 56, 80, 2, '#7a5638')
  px(cx - 40, by - 57, 80, 1, '#eef4fa')

  // 門牌 902
  px(cx - 35, by - 44, 1, 3, '#2a1c14')
  px(cx - 25, by - 44, 1, 3, '#2a1c14')
  px(cx - 38, by - 41, 15, 9, '#2a1c14')
  px(cx - 37, by - 40, 13, 7, '#c99a64')
  ;[...'902'].forEach((d, i) => DIGITS[d].forEach((row, ry) => [...row].forEach((b, rx) => b === '1' && px(cx - 36 + i * 4 + rx, by - 39 + ry, 1, 1, '#2a1c14'))))

  // 煙囪（屋頂會蓋住下半）
  px(cx + 12, by - 98, 7, 16, '#2a1c14')
  px(cx + 13, by - 97, 5, 14, '#7a3b2e')
  px(cx + 12, by - 99, 7, 2, '#eef4fa')

  // 小屋
  px(cx - 25, by - 75, 50, 27, '#2a1c14')
  px(cx - 24, by - 74, 48, 26, '#8c5a36')
  for (let y = by - 70; y < by - 48; y += 4) px(cx - 24, y, 48, 1, '#6e4529')
  const win = L.mix('#1c2238', '#ffd76a', lit)
  for (const wx of [cx - 19, cx + 10]) {
    px(wx - 1, by - 69, 11, 11, '#3e2a1f')
    px(wx, by - 68, 9, 9, win)
    px(wx + 4, by - 68, 1, 9, '#3e2a1f')
    px(wx, by - 64, 9, 1, '#3e2a1f')
    if (lit > 0) lights.push({ x: wx + 4.5, y: by - 63.5, color: '#ffcf7a', r: 80, a: 0.55 * lit * (0.9 + 0.1 * Math.sin(t * 2.6 + wx)) })
  }
  px(cx - 5, by - 66, 10, 18, '#3e2a1f')
  px(cx - 4, by - 65, 8, 17, '#5a3a24')
  px(cx - 2, by - 62, 4, 3, win)
  px(cx + 2, by - 57, 1, 2, '#f0c44d')

  // 屋頂：紅瓦、上半積雪、左側斜面有一道雪
  for (let r = 0; r <= 20; r++) {
    const w = Math.round(4 + r * 3.4)
    const y = by - 96 + r
    px(cx - w / 2 - 1, y, w + 2, 1, '#2a1c14')
    px(cx - w / 2, y, w, 1, r > 17 ? '#7a2230' : '#a8323f')
    if (r < 6) px(cx - w / 2, y, w, 1, r === 0 ? '#ffffff' : '#eef4fa')
    else {
      px(cx - w / 2, y, 2, 1, '#eef4fa')
      if (r % 4 === 2) px(cx - w / 2 + 3, y, w - 6, 1, '#8e2a36')
    }
  }
  for (let x = cx - 36; x <= cx + 36; x += 5) px(x, by - 75, 1, 1 + (Math.abs(x) % 3), '#dce7fb')

  // 屋簷下的燈串
  if (lit > 0) {
    for (let i = 0; i < 12; i++) {
      const x = cx - 33 + i * 6
      const y = by - 74 + (i % 2)
      const a = lit * (0.55 + 0.45 * Math.sin(t * 3.2 + i * 1.7))
      p.globalAlpha = a
      px(x, y, 1, 2, BULBS[i % BULBS.length])
      p.globalAlpha = 1
      lights.push({ x: x + 0.5, y: y + 1, color: BULBS[i % BULBS.length], r: 30, a: 0.55 * a })
    }
    // 煙囪冒煙
    for (let i = 0; i < 4; i++) {
      const age = (t * 0.55 + i / 4) % 1
      const s = Math.round(2 + age * 4)
      p.globalAlpha = (1 - age) * 0.45 * lit
      px(cx + 15 + Math.sin(t * 1.3 + i) * 2 + age * 8 - s / 2, by - 102 - age * 32, s, s, '#aab6cc')
    }
    p.globalAlpha = 1
  }

  // 梯子
  px(cx + 28, by - 46, 1, 46, '#7a5638')
  px(cx + 34, by - 46, 1, 46, '#7a5638')
  for (let y = by - 42; y < by; y += 5) px(cx + 28, y, 7, 1, '#a56c43')
  return lights
}

// ---------- 高解析度層 ----------
function glows(lights: Light[], k = 1) {
  for (const l of lights) L.glow(l.x * 4, l.y * 4, l.r, l.color, l.a * k)
}

/** 地圖標記：tipY 為尖端位置 */
function pin(x: number, tipY: number, alpha: number) {
  if (alpha <= 0) return
  L.glow(x, tipY - 70, 220, L.GOLD, 0.45 * alpha)
  o.save()
  o.globalAlpha = alpha
  const g = o.createLinearGradient(0, tipY - 120, 0, tipY)
  g.addColorStop(0, L.GOLD_HI)
  g.addColorStop(0.45, L.GOLD)
  g.addColorStop(1, L.GOLD_LO)
  o.beginPath()
  o.arc(x, tipY - 72, 42, Math.PI * 0.82, Math.PI * 2.18)
  o.lineTo(x, tipY)
  o.closePath()
  o.lineWidth = 8
  o.strokeStyle = L.INK
  o.stroke()
  o.fillStyle = g
  o.fill()
  o.beginPath()
  o.arc(x, tipY - 72, 17, 0, Math.PI * 2)
  o.fillStyle = L.INK
  o.fill()
  o.beginPath()
  o.arc(x, tipY - 72, 10, 0, Math.PI * 2)
  o.fillStyle = L.CREAM
  o.fill()
  o.restore()
}

/** 傳送光柱：age 為傳送後經過的秒數，0.9 秒後消失 */
function beam(x: number, y: number, age: number) {
  if (age < 0 || age > 0.9) return
  const k = age < 0.12 ? age / 0.12 : 1 - (age - 0.12) / 0.78
  L.glow(x, y - 260, 80, L.TEAL, 0.85 * k, 'lighter', 400)
  L.glow(x, y - 260, 24, '#ffffff', k, 'lighter', 380)
  L.glow(x, y, 110 * (1 + age), L.TEAL, 0.7 * k, 'lighter', 26)
  for (let j = 0; j < 6; j++) {
    const sy = y - 50 - age * 440 * (0.5 + j * 0.12)
    L.glint(x + Math.sin(j * 2.1) * 46, sy, 46, j % 2 ? L.GOLD_HI : '#d8fbff', k * 0.9)
  }
}

function aurora(t: number, alpha: number) {
  L.lightLayer((c) => {
    for (let x = -40; x < W + 40; x += 16) {
      const u = x / W
      const y0 = 20 + 70 * Math.sin(u * 5.2 + t * 0.22) + 40 * Math.sin(u * 11 - t * 0.31)
      const hgt = 330 + 130 * Math.sin(u * 7.3 + t * 0.4) + 70 * Math.sin(u * 17 + t * 0.7)
      const k = 0.5 + 0.5 * Math.sin(u * 6 + t * 0.5 + 1)
      const col = L.mix('#35e6a8', '#7a6cff', clamp(u * 1.1 - 0.1 + 0.2 * Math.sin(t * 0.3)))
      const g = c.createLinearGradient(0, y0, 0, y0 + hgt)
      g.addColorStop(0, L.rgba(col, 0))
      g.addColorStop(0.12, L.rgba(col, 0.2 + 0.5 * k))
      g.addColorStop(1, L.rgba(col, 0))
      c.fillStyle = g
      c.fillRect(x, y0, 17, hgt)
    }
  }, alpha, 'screen', 3.5)
}

/** 畫一位跑者；傳送後先閃爍 0.3 秒再消失 */
function drawJumper(j: Jumper, t: number, cam: number) {
  if (t < j.spawn) return
  const age = t - j.at
  if (age > 0.3) return
  if (age > 0 && Math.floor(age * 30) % 2) return
  const x = xAt(j, t) - cam
  if (x < -30 || x > 510) return
  drawAvatar(dom(p), j.cfg, j.actor.pose(t * 1000, j.cfg.face), x, j.y, { flip: j.dir < 0 })
}
function stepJumper(j: Jumper, t: number) {
  if (t < j.spawn || t > j.at + 0.3) return
  if (hit(t, j.at)) j.actor.jump()
  j.actor.update(DT * 1.5)
}

/** 夜晚雪地、樹屋、跑者；回傳要加光暈的點 */
function world(t: number, cam: number, lit: number, runners: Jumper[]) {
  const lights = drawWorld(p, { tod: 'night', horizon: HZ, ground: 'snow', cam, t, peak: 62 })
  lights.push(...treeHouse(HOUSE_X - cam, HOUSE_Y, t, lit))
  for (const j of [...runners].sort((a, b) => a.y - b.y)) drawJumper(j, t, cam)
  snow(t, 0.85)
  blitPixel()
  aurora(t, 0.55)
  const moon = orbPos('night', HZ)
  L.glow((moon.x - cam * 0.05) * 4, moon.y * 4, 460, '#cfe0ff', 0.5, 'screen')
  glows(lights)
}

// ---------- 場景 1：開服地圖解鎖 ----------
const S1_DIALOG = '角色創好了，現在告訴你，我們在哪裡集合。'
const S1_T0 = 0.9
function scene1(t: number) {
  const cam = lerp(60, 0, easeInOut(seg(t, 0, 4.2)))
  const lit = seg(t, UNLOCK, UNLOCK + 0.4)
  world(t, cam, lit, jumpers)
  const hx = (HOUSE_X - cam) * 4
  // 解鎖：光芒、閃光、地標落下
  if (t >= UNLOCK) {
    const k = seg(t, UNLOCK, UNLOCK + 0.5)
    L.sunburst(hx, (HOUSE_Y - 80) * 4, 900, 20, t * 0.25, L.GOLD, 0.32 * k * (1 - 0.5 * seg(t, 3.6, 4.5)))
    const flash = 1 - seg(t, UNLOCK, UNLOCK + 0.8)
    if (flash > 0) L.glint(hx, (HOUSE_Y - 80) * 4, 300 + 700 * (1 - flash), L.GOLD_HI, flash)
    const drop = easeOutBack(seg(t, UNLOCK + 0.1, UNLOCK + 0.7))
    pin(hx, (HOUSE_Y - 128) * 4 - (1 - drop) * 300 + Math.sin(t * 3) * 8, seg(t, UNLOCK + 0.1, UNLOCK + 0.3))
  }
  L.bloom(0.5)
  snowBokeh.draw(t, 0.45)
  L.vignette(0.5)

  const out1 = 1 - seg(t, 4.1, 4.5)
  const drop = (t0: number, y: number) => y - (1 - easeOutBack(seg(t, t0, t0 + 0.6))) * 240
  L.fancyText('★ GRS 聖誕交換禮物 ★', W / 2, drop(0.4, 66), { size: 40, alpha: seg(t, 0.4, 0.7) * out1, glow: 0.25 })
  L.fancyText('開服地圖解鎖！', W / 2, drop(0.7, 168), { size: 112, shadow: L.WINE, alpha: seg(t, 0.7, 1.0) * out1, glow: 0.45, shine: seg(t, UNLOCK, UNLOCK + 1) })
  L.dialog(S1_DIALOG, t, S1_T0, 4.0)
  fill('#000', 1 - seg(t, 0, 0.6))
}

// ---------- 場景 2：傳送 ----------
function scene2(t: number) {
  world(t, 0, 1, jumpers)
  for (const j of jumpers) beam(xAt(j, j.at) * 4, j.y * 4, t - j.at)
  pin(HOUSE_X * 4, (HOUSE_Y - 128) * 4 + Math.sin(t * 3) * 8, 1)
  L.bloom(0.5)
  snowBokeh.draw(t, 0.45)
  L.vignette(0.5)

  const drop = (t0: number, y: number) => y - (1 - easeOutBack(seg(t, t0, t0 + 0.6))) * 240
  L.fancyText('傳送點', W / 2, drop(4.5, 66), { size: 40, alpha: seg(t, 4.5, 4.8), glow: 0.25 })
  L.fancyText('小樹屋｜蒲公英 902', W / 2, drop(4.7, 162), { size: 100, shadow: L.WINE, alpha: seg(t, 4.7, 5.0), glow: 0.45, shine: seg(t, 5.6, 6.6) })
  L.plain('12.24（四）19:00　即將傳送', W / 2, 254, 42, L.CREAM, 'center', seg(t, 5.3, 5.7))
  L.wipeOut(seg(t, 8.6, 9.0))
}

// ---------- 場景 3：資訊卡 ----------
const PAL: Record<string, string> = { K: L.INK, R: '#c93b4b', W: '#fbf8ef', D: '#5c635a', G: '#f0c44d', B: '#2e67b8', E: '#32a862', Y: '#fff1b8' }
const ICONS: Record<string, string[]> = {
  calendar: [
    '..K......K..',
    '.KKKKKKKKKK.',
    'KRRRRRRRRRRK',
    'KRRRRRRRRRRK',
    'KKKKKKKKKKKK',
    'KWWWWWWWWWWK',
    'KWDWDWDWDWWK',
    'KWWWWWWWWWWK',
    'KWDWDWDWGGWK',
    'KWWWWWWWGGWK',
    'KWWWWWWWWWWK',
    'KKKKKKKKKKKK',
  ],
  pin: [
    '...KKKKKK...',
    '..KRRRRRRK..',
    '.KRRRKKRRRK.',
    '.KRRKWWKRRK.',
    '.KRRKWWKRRK.',
    '.KRRRKKRRRK.',
    '..KRRRRRRK..',
    '..KRRRRRRK..',
    '...KRRRRK...',
    '....KRRK....',
    '.....KK.....',
    '............',
  ],
  pad: [
    '............',
    '............',
    '.KKKKKKKKKK.',
    'KBBBBBBBBBBK',
    'KBBWBBBBRBBK',
    'KBWWWBBRBRBK',
    'KBBWBBBBRBBK',
    'KBBBBBBBBBBK',
    'KBBKKKKKKBBK',
    '.KKK....KKK.',
    '............',
    '............',
  ],
  gift: [
    '...K....K...',
    '..KRK..KRK..',
    '...KRKKRK...',
    'KKKKKRRKKKKK',
    'KEEEERREEEEK',
    'KKKKKRRKKKKK',
    '.KEEERREEEK.',
    '.KEEERREEEK.',
    '.KEEERREEEK.',
    '.KEEERREEEK.',
    '.KKKKKKKKKK.',
    '............',
  ],
  battery: [
    '............',
    '..KKKKKKKK..',
    '.KWWWWWWWWK.',
    '.KWEEEEEEWKK',
    '.KWEEEEEEWKK',
    '.KWWWWWWWWK.',
    '..KKKKKKKK..',
  ],
}
function icon(name: string, x: number, y: number, s: number) {
  ICONS[name].forEach((row, r) =>
    [...row].forEach((ch, c) => {
      if (ch === '.') return
      o.fillStyle = PAL[ch]
      o.fillRect(x + c * s, y + r * s, s, s)
    }),
  )
}

interface Card {
  at: number
  tag: string
  icon: string
  big: string
  bigSize: number
  lines: string[]
}
const CARDS: Card[] = [
  { at: 9.4, tag: '開服時間', icon: 'calendar', big: '12.24（四）', bigSize: 72, lines: ['19:00 開服－22:00 關服'] },
  { at: 10.0, tag: '傳送點', icon: 'pin', big: '小樹屋｜蒲公英 902', bigSize: 54, lines: ['臺北市中山區復興北路150號 9樓', '捷運南京復興站 8 號出口 步行 2 分鐘'] },
  { at: 10.6, tag: 'Dress Code', icon: 'pad', big: '遊戲・動畫・卡通', bigSize: 60, lines: ['cosplay、主題 T、配件、髮箍通通算', '把你最愛的角色穿來現實世界'] },
  { at: 11.2, tag: '交換禮物・補給', icon: 'gift', big: 'NTD 500', bigSize: 72, lines: ['補給品：我們會統一訂餐', '也歡迎帶自己想吃的'] },
]
const CW = 820
const CH = 270
const CX = [110, 990]
const CY = [200, 540]
const FOOTER_AT = 12.0

function drawCard(c: Card, x: number, y: number, t: number) {
  const k = easeOutBack(seg(t, c.at, c.at + 0.45))
  if (k <= 0) return
  scaled(x + CW / 2, y + CH / 2, k, () => {
    const lx = -CW / 2
    const ly = -CH / 2
    L.panel(lx, ly, CW, CH)
    // 左上角的頁籤
    const tw = textWidth(c.tag, 30) + 48
    o.fillStyle = L.INK
    L.cut(lx + 28, ly - 34, tw + 12, 62, 6)
    o.fillStyle = L.goldFill(ly - 28, ly + 22)
    L.cut(lx + 34, ly - 28, tw, 50, 5)
    L.plain(c.tag, lx + 34 + tw / 2, ly - 3, 30, L.INK)
    // 圖示站在一圈光上
    L.glow(lx + 92, ly + CH / 2 + 6, 110, L.GOLD, 0.22)
    icon(c.icon, lx + 50, ly + CH / 2 - 36, 7)
    L.fancyText(c.big, lx + 176, ly + 96, { size: c.bigSize, align: 'left', outline: 4 })
    c.lines.forEach((s, i) => L.plain(s, lx + 178, ly + 168 + i * 52, 32, L.CREAM, 'left'))
  })
}

function scene3(t: number) {
  L.backdrop([[0, '#060c17'], [0.5, '#0d1b2b'], [1, '#18323c']])
  L.glow(W * 0.25, H * 0.55, 820, '#1b8a99', 0.35, 'screen')
  L.glow(W * 0.78, H * 0.3, 900, '#2e67b8', 0.22, 'screen')
  motes.draw(t, 0.75)
  L.fancyText('傳送點資訊', W / 2, 84, { size: 62, shadow: '#0c3440', glow: 0.3, alpha: seg(t, 9.1, 9.4), shine: seg(t, 9.4, 10.4) })
  CARDS.forEach((c, i) => drawCard(c, CX[i % 2], CY[Math.floor(i / 2)], t))
  // 底部：裝備檢查
  const f = easeOut(seg(t, FOOTER_AT, FOOTER_AT + 0.4))
  if (f > 0) {
    const str = '裝備檢查：手機請充飽電，當天遊戲會用到'
    const sw = textWidth(str, 40)
    const x0 = (W - sw - 90) / 2
    const y = 920 + (1 - f) * 30
    o.globalAlpha = f
    icon('battery', x0, y - 26, 8)
    o.globalAlpha = 1
    L.plain(str, x0 + 110, y, 40, L.CREAM, 'left', f)
  }
  L.vignette(0.4)
  L.wipeIn(seg(t, 9.0, 9.4))
  L.wipeOut(seg(t, 16.6, 17.0))
}

// ---------- 場景 4：傳送門還開著 ----------
const PORTAL_X = HOUSE_X * 4
const PORTAL_Y = 1030
function portal(t: number, k: number) {
  if (k <= 0) return
  L.glow(PORTAL_X, PORTAL_Y - 160, 170 * k, L.TEAL, 0.4, 'lighter', 300)
  L.glow(PORTAL_X, PORTAL_Y, 260 * k, L.TEAL, 0.65, 'lighter', 60)
  o.save()
  o.translate(PORTAL_X, PORTAL_Y)
  o.scale(k, k)
  for (let i = 0; i < 5; i++) {
    o.beginPath()
    o.ellipse(0, 0, 200 - i * 30, 44 - i * 7, 0, 0, Math.PI * 2)
    o.setLineDash([34, 18])
    o.lineDashOffset = t * 90 * (i % 2 ? 1 : -1)
    o.lineWidth = 7 - i
    o.strokeStyle = i % 2 ? L.GOLD : L.TEAL
    o.stroke()
  }
  o.setLineDash([])
  o.restore()
  // 往上飄的光點
  for (let j = 0; j < 8; j++) {
    const age = (t * 0.7 + j / 8) % 1
    L.glint(PORTAL_X + Math.sin(j * 2.4 + t) * 150 * k, PORTAL_Y - age * 360, 40, j % 2 ? L.GOLD_HI : '#d8fbff', (1 - age) * k)
  }
}

const SLOGAN = '還沒創角色？現在就去捏你的跑者！'
const SLOGAN_T0 = 18.7
const DEADLINE = '預約截止 12/17（四）24:00'
function scene4(t: number) {
  world(t, 0, 1, [latecomer])
  portal(t, easeOutBack(seg(t, 17.5, 18.1)))
  beam(xAt(latecomer, latecomer.at) * 4, latecomer.y * 4, t - latecomer.at)
  L.bloom(0.5)
  snowBokeh.draw(t, 0.45)
  L.vignette(0.5)

  const drop = (t0: number, y: number) => y - (1 - easeOutBack(seg(t, t0, t0 + 0.6))) * 240
  L.fancyText('傳送門還開著', W / 2, drop(17.4, 128), { size: 104, shadow: L.WINE, alpha: seg(t, 17.4, 17.7), glow: 0.5, glowColor: L.TEAL, shine: seg(t, 18.4, 19.4) })
  scaled(W / 2, 290, easeOutBack(seg(t, 17.9, 18.4)), () => {
    L.ribbon(0, 0, textWidth(DEADLINE, 50) + 130, 100)
    L.fancyText(DEADLINE, 0, 2, { size: 50, stops: ['#ffffff', L.CREAM, '#e8dcc0'], outline: 5 })
  })
  if (t >= SLOGAN_T0) {
    const all = [...SLOGAN]
    const n = Math.min(all.length, Math.floor((t - SLOGAN_T0) * CPS) + 1)
    text(all.slice(0, n).join(''), W / 2, 424, { size: 55, color: L.CREAM })
  }
  L.wipeIn(seg(t, 17.0, 17.4))
  fill('#000', seg(t, 21.2, 22))
}

function renderFrame(f: number) {
  const t = f / FPS
  for (const j of jumpers) stepJumper(j, t)
  stepJumper(latecomer, t)
  if (t < 4.5) scene1(t)
  else if (t < 9) scene2(t)
  else if (t < 17) scene3(t)
  else scene4(t)
}

// ---------- 配樂 ----------
function renderMusic(file: string) {
  const s = createSynth(DUR)
  // 0–2.6：往上走的音樂盒琶音與漸強的雜訊
  const arp = ['C5', 'E5', 'G5', 'C6', 'E5', 'G5', 'C6', 'E6', 'G5', 'C6', 'E6', 'G6']
  arp.forEach((n, i) => s.musicBox(0.3 + i * 0.19, freq(n), 0.16))
  s.add(1.0, UNLOCK - 1.0, (tt) => s.noise() * 0.08 * (tt / (UNLOCK - 1.0)) ** 2)
  typeTimes(S1_DIALOG, S1_T0, CPS).forEach((t, i) => s.blip(t, i % 2 ? 988 : 880))
  // 解鎖：鈸聲與和弦鈴聲
  s.crash(UNLOCK, 1.6, 0.26)
  for (const [i, n] of ['C6', 'E6', 'G6', 'C7'].entries()) s.musicBox(UNLOCK + i * 0.05, freq(n), 0.14)

  // 2.8 起 Deck the Halls（150 bpm）：前 8 小節，接最後 4 小節收尾，剛好在 22 秒結束
  const beat = 0.4
  const t0 = UNLOCK + 0.2
  let t = s.melody(DECK.slice(0, 34), t0, beat, (at, f, d) => s.square(at, d, f, 0.14))
  t = s.melody(DECK.slice(DECK_BAR13), t, beat, (at, f, d) => s.square(at, d, f, 0.14))
  ;[...DECK_CHORDS.slice(0, 8), ...DECK_CHORDS.slice(12)].forEach((ch, b) => s.bandBar(t0 + b * beat * 4, beat, ...BASS[ch]))

  // 傳送音效：往上滑的方波
  const sweep = (at: number) =>
    s.add(at, 0.32, (tt) => {
      const f = 500 + 2600 * (tt / 0.32) ** 1.5
      return ((tt * f) % 1 < 0.5 ? 1 : -1) * 0.05 * (1 - tt / 0.32)
    })
  for (const j of [...jumpers, latecomer]) sweep(j.at)
  // 資訊卡彈出
  for (const c of CARDS) s.blip(c.at, 1318)
  s.blip(FOOTER_AT, 1568)
  s.crash(17.4, 1.2, 0.16)
  for (const n of ['G6', 'C7']) s.musicBox(17.5, freq(n), 0.1)
  typeTimes(SLOGAN, SLOGAN_T0, CPS).forEach((tt, i) => s.blip(tt, i % 2 ? 988 : 880))
  s.writeWav(file)
}

// ---------- 主程式 ----------
async function main() {
  await Promise.all([...jumpers, latecomer].map((j) => preloadAvatar(j.cfg)))
  const outDir = join(ROOT, 'trailer/out')
  mkdirSync(outDir, { recursive: true })

  if (stillsMode) {
    const times = [1.6, 3.0, 4.0, 6.2, 7.4, 8.4, 10.3, 12.4, 15.5, 17.8, 19.2, 20.4]
    const want = new Map(times.map((s) => [Math.round(s * FPS), s]))
    const last = Math.max(...want.keys())
    const cols = 3
    const sheet = createCanvas(cols * 640, Math.ceil(times.length / cols) * 360)
    const sx = sheet.getContext('2d')
    let i = 0
    for (let f = 0; f <= last; f++) {
      renderFrame(f)
      const s = want.get(f)
      if (s === undefined) continue
      writeFileSync(join(outDir, `map-${s.toFixed(1).padStart(4, '0')}.png`), await out.encode('png'))
      sx.drawImage(out, (i % cols) * 640, Math.floor(i / cols) * 360, 640, 360)
      i++
    }
    writeFileSync(join(outDir, 'map-sheet.png'), await sheet.encode('png'))
    console.log(`✓ 輸出 ${want.size} 張關鍵畫面與 map-sheet.png 到 trailer/out/`)
    return
  }

  const wav = join(outDir, 'map.wav')
  renderMusic(wav)
  await encodeVideo({ frames: FPS * DUR, render: renderFrame, wav, dest: join(homedir(), 'Downloads', 'GRS-開服地圖.mp4') })
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
