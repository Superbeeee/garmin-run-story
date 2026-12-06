/**
 * GARMIN RUN STORY 前導影片第二版（60 秒，1920×1080，30fps）
 *
 * 分鏡與配樂沿用第一版（trailer/render.ts），畫面重做：
 * 像素場景加上太陽光束、泛光、移軸景深與暗角；時間從白天、黃昏走到夜晚；
 * 介面改成網站現在的金邊石板風格，標題用金屬色階字與掃光。
 *
 * 執行：pnpm trailer2            → 輸出到 ~/Downloads/GRS-前導影片-v2.mp4
 *      pnpm trailer2 --stills   → 只輸出關鍵畫面與總覽圖到 trailer/out/v2-*.png
 *
 * 去年的海報與人物圖放在 trailer/private/（已被 gitignore，不會進版控）。
 */
import { ROOT, seedRandom } from './env'
import { createCanvas, loadImage, type Image } from '@napi-rs/canvas'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  AvatarActor,
  CLOTH_COLORS,
  DEFAULT_CONFIG,
  GLASSES,
  HAIR_BY,
  HAIR_COLORS,
  HAIR_LABELS,
  HATS,
  HATS_FIXED_COLOR,
  PORTRAIT_H,
  PORTRAIT_W,
  SKINS,
  TOP_BY,
  drawPortrait,
  preloadAvatar,
  randomConfig,
  withGender,
  type AvatarConfig,
  type Option,
} from '../src/avatar'
import { Fx } from './fx'
import {
  CPS,
  DT,
  FPS,
  H,
  LW,
  W,
  blitPixel,
  clamp,
  dom,
  drawRunners,
  easeInOut,
  easeOut,
  easeOutBack,
  encodeVideo,
  fill,
  lerp,
  makeFlakes,
  makeRunner,
  o,
  out,
  p,
  scaled,
  seg,
  snow as snowOn,
  text,
  textWidth,
  typeTimes,
  type Runner,
} from './kit'
import * as L from './lux'
import { renderMusic } from './music'
import { drawWorld, orbPos, type Light } from './world'

const DUR = 60
const stillsMode = process.argv.includes('--stills')
const rnd = seedRandom(20261223)
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]
const labelOf = (opts: readonly Option[], v: string) => opts.find(([k]) => k === v)?.[1] ?? v
const SEC = DT / 1000
/** 這一格是否剛好跨過時間點 at */
const hit = (t: number, at: number) => t >= at && t - SEC < at

/** 電影黑邊高度（回憶段落用） */
const LB = 100
/** 有黑邊時字幕往上抬的距離 */
const LIFT = 60
/** 跑道場景的地平線 */
const HZ = 94

// ---------- 粒子 ----------
const flakes = makeFlakes(rnd)
const snow = (t: number, alpha?: number) => snowOn(flakes, t, alpha)
const snowBokeh = new L.Bokeh(rnd, 70, ['#ffffff', '#dfeaff', '#bcd2ff'], 1, 42)
const goldDust = new L.Bokeh(rnd, 64, [L.GOLD, L.GOLD_HI, '#ffb86a'], -1, 30)
const motes = new L.Bokeh(rnd, 46, [L.GOLD_HI, L.GOLD, '#bff8ff'], -1, 26)
const confetti = new L.Confetti(rnd, 70, [L.GOLD, L.GOLD_HI, L.CREAM, '#ffb86a'])
const partyFx = new Fx(rnd)

// ---------- 角色 ----------
// 場景 4：一個個跑進像素世界
const parade: Runner[] = Array.from({ length: 18 }, (_, i) =>
  makeRunner(rnd, randomConfig(), -26, 118 + ((i * 7) % 18) * 5.8, 1, rnd() < 0.72 ? 'run' : 'walk', 20.6 + i * 0.5),
)

// 場景 6：戴聖誕帽的大合照
const HAT_COLORS = ['red', 'red', 'red', 'green', 'forest', 'blue', 'pink']
const crowd: Runner[] = Array.from({ length: 30 }, (_, i) => {
  const row = i % 3
  const col = Math.floor(i / 3)
  const cfg = { ...randomConfig(), hat: rnd() < 0.8 ? 'christmas' : 'elf', hatColor: pick(HAT_COLORS) }
  return makeRunner(rnd, cfg, 30 + col * 46 + row * 15 + rnd() * 8, 140 + row * 35 + rnd() * 5, rnd() < 0.5 ? 1 : -1, rnd() < 0.5 ? 'walk' : 'idle')
})
const JUMPS = [45.0, 47.6, 50.1]

// 場景 7：片尾橫越雪地
const finale: Runner[] = Array.from({ length: 8 }, (_, i) => {
  const cfg = { ...randomConfig(), hat: i % 3 === 0 ? 'christmas' : randomConfig().hat, hatColor: 'red' }
  return makeRunner(rnd, cfg, -30 - i * 58, 262, 1, 'run', 52)
})
// 煙火：外圈一個顏色、內部填滿另一個顏色，火花帶著尾巴慢慢落下
interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  age: number
  life: number
  color: string
}
let sparks: Spark[] = []
const SPARK_COLORS = ['#ffd76a', '#ff6c7c', '#6ee7ff', '#7df08a', '#ff8fd2', '#fff1b8']
function launch(x: number, y: number) {
  const ring = pick(SPARK_COLORS)
  const core = pick(SPARK_COLORS)
  for (let i = 0; i < 96; i++) {
    const a = rnd() * Math.PI * 2
    const v = i < 46 ? 80 + rnd() * 10 : Math.sqrt(rnd()) * 70
    sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, life: 1 + rnd() * 0.8, color: i < 46 ? ring : i % 5 === 0 ? '#ffffff' : core })
  }
}
function stepSparks() {
  for (const s of sparks) {
    s.age += SEC
    s.vx *= 1 - 1.7 * SEC
    s.vy = s.vy * (1 - 1.7 * SEC) + 36 * SEC
    s.x += s.vx * SEC
    s.y += s.vy * SEC
  }
  sparks = sparks.filter((s) => s.age < s.life)
}
function drawSparks() {
  for (const s of sparks) {
    const k = s.age / s.life
    if (k > 0.72 && Math.floor(s.age * 24) % 2) continue
    const x = Math.round(s.x)
    const y = Math.round(s.y)
    p.fillStyle = s.color
    p.globalAlpha = 0.4 * (1 - k)
    p.fillRect(Math.round(s.x - s.vx * 0.05), Math.round(s.y - s.vy * 0.05), 1, 1)
    p.globalAlpha = 1 - k * k * 0.5
    const size = k < 0.3 ? 2 : 1
    p.fillRect(x, y, size, size)
  }
  p.globalAlpha = 1
}
const FIREWORKS: [at: number, x: number, y: number][] = [
  [52.75, 96, 70], [53.35, 392, 96], [54.15, 150, 44], [54.9, 330, 60], [55.6, 60, 100],
  [56.3, 424, 52], [57.0, 200, 30], [57.7, 110, 84], [58.3, 368, 76],
]

// 場景 5：捏角色快轉
type Op = 'hair' | 'hairColor' | 'top' | 'topColor' | 'skin' | 'gender' | `hat:${string}` | `glasses:${string}`
const OPS: Op[] = [
  'hair', 'hairColor', 'top', 'topColor', 'hat:christmas', 'glasses:sunglasses', 'skin', 'gender', 'hair', 'hairColor',
  'hat:crown', 'glasses:round', 'topColor', 'hat:wizard', 'hair', 'glasses:shades', 'skin', 'hat:elf', 'hairColor', 'topColor', 'hat:christmas',
]
const OP_START = 32.7
const OP_STEP = 0.42
const ROWS = ['性別', '髮型', '上衣', '帽子', '眼鏡', '膚色'] as const
type Row = (typeof ROWS)[number]
const rowOf = (op: Op): Row =>
  op === 'gender' ? '性別' : op.startsWith('hair') ? '髮型' : op.startsWith('top') ? '上衣' : op.startsWith('hat') ? '帽子' : op.startsWith('glasses') ? '眼鏡' : '膚色'
const nextOf = (opts: readonly Option[], cur: string) => pick(opts.filter(([k]) => k !== cur && k !== 'none'))[0]
const creatorConfigs: AvatarConfig[] = [{ ...DEFAULT_CONFIG, hairColor: 'dark_brown' }]
for (const op of OPS) {
  const c = { ...creatorConfigs[creatorConfigs.length - 1] }
  const g = c.gender
  if (op === 'hair') c.hair = nextOf(HAIR_BY[g], c.hair)
  else if (op === 'hairColor') c.hairColor = nextOf(HAIR_COLORS, c.hairColor)
  else if (op === 'top') c.top = nextOf(TOP_BY[g], c.top)
  else if (op === 'topColor') c.topColor = nextOf(CLOTH_COLORS, c.topColor)
  else if (op === 'skin') c.skin = nextOf(SKINS, c.skin)
  else if (op === 'gender') Object.assign(c, withGender(c, g === 'male' ? 'female' : 'male'))
  else if (op.startsWith('hat:')) {
    c.hat = op.slice(4)
    c.hatColor = pick(['red', 'green', 'navy', 'purple'])
  } else if (op.startsWith('glasses:')) {
    c.glasses = op.slice(8)
    c.glassesColor = pick(['black', 'red', 'navy'])
  }
  creatorConfigs.push(c)
}
const creatorActor = new AvatarActor()
const portrait = createCanvas(PORTRAIT_W, PORTRAIT_H)

function rowValue(row: Row, c: AvatarConfig): string {
  switch (row) {
    case '性別':
      return c.gender === 'male' ? '男' : '女'
    case '髮型':
      return `${HAIR_LABELS[c.hair]}・${labelOf(HAIR_COLORS, c.hairColor)}`
    case '上衣':
      return `${labelOf(TOP_BY[c.gender], c.top)}・${labelOf(CLOTH_COLORS, c.topColor)}`
    case '帽子':
      return c.hat === 'none' ? '不戴' : labelOf(HATS, c.hat) + (HATS_FIXED_COLOR.has(c.hat) ? '' : `・${labelOf(CLOTH_COLORS, c.hatColor)}`)
    case '眼鏡':
      return c.glasses === 'none' ? '不戴' : `${labelOf(GLASSES, c.glasses)}・${labelOf(CLOTH_COLORS, c.glassesColor)}`
    case '膚色':
      return labelOf(SKINS, c.skin)
  }
}

// ---------- 去年的素材 ----------
let poster: Image
let posterBg = '#5b0f14'
let chars: Image[] = []
/** 場景 2 最後一格的畫面，給場景 3 的馬賽克轉場用 */
const snap = createCanvas(W, H)
let snapped = false

async function loadPrivate() {
  poster = await loadImage(join(ROOT, 'trailer/private/poster.png'))
  const probe = createCanvas(4, 4)
  const pc = probe.getContext('2d')
  pc.drawImage(poster, 10, 10, 4, 4, 0, 0, 4, 4)
  const d = pc.getImageData(0, 0, 1, 1).data
  posterBg = '#' + ((1 << 24) | (d[0] << 16) | (d[1] << 8) | d[2]).toString(16).slice(1)
  const dir = join(ROOT, 'trailer/private/chars')
  chars = await Promise.all(
    readdirSync(dir)
      .filter((f) => f.endsWith('.png'))
      .sort()
      .map((f) => loadImage(join(dir, f))),
  )
}

/** 把像素層的發光點畫成高解析度的光暈 */
function glows(lights: Light[], k = 1) {
  for (const l of lights) L.glow(l.x * 4, l.y * 4, l.r, l.color, l.a * k)
}

// ---------- 場景 1：還記得去年嗎？ ----------
const S1_TEXT = '還記得去年嗎？'
const S1_T0 = 0.8
const S1_CPS = 5
const S3_TEXT = '今年……'
const S3_T0 = 15.8

function scene1(t: number) {
  L.backdrop([[0, '#03050c'], [0.55, '#091022'], [1, '#172142']])
  L.glow(W / 2, H / 2, 760, '#33479a', 0.45, 'screen', 420)
  snowBokeh.draw(t, 0.95)

  const all = [...S1_TEXT]
  const n = Math.min(all.length, Math.max(0, Math.floor((t - S1_T0) * S1_CPS) + 1))
  const a = 1 - seg(t, 4.2, 4.85)
  const shown = t >= S1_T0 ? all.slice(0, n).join('') : ''
  const fullW = textWidth(S1_TEXT, 88)
  const x0 = (W - fullW) / 2
  const shownW = textWidth(shown, 88)
  L.glow(x0 + shownW / 2, H / 2, shownW * 0.7 + 60, '#ffffff', 0.16 * a, 'lighter', 130)
  text(shown, x0, H / 2, { size: 88, align: 'left', outline: 0, alpha: a, color: L.CREAM })
  if (Math.floor(t * 2.5) % 2 === 0) {
    const cx = x0 + shownW + 14
    L.glow(cx + 19, H / 2, 90, L.GOLD, 0.5 * a)
    o.globalAlpha = a
    o.fillStyle = L.GOLD
    o.fillRect(cx, H / 2 - 40, 38, 80)
    o.fillStyle = L.GOLD_HI
    o.fillRect(cx, H / 2 - 40, 38, 10)
    o.globalAlpha = 1
  }
  L.vignette(0.75)
  L.letterbox(LB)
  fill('#000', Math.max(1 - seg(t, 0, 0.7), seg(t, 4.6, 5)))
}

// ---------- 場景 2：去年的海報與人物 ----------
function scene2Base(t: number) {
  // 紅絨布舞台與兩盞緩緩擺動的聚光燈
  const g = o.createRadialGradient(W / 2, H * 0.42, 60, W / 2, H * 0.5, 1300)
  g.addColorStop(0, L.mix(posterBg, '#ff5548', 0.3))
  g.addColorStop(0.45, posterBg)
  g.addColorStop(1, L.mix(posterBg, '#000000', 0.72))
  o.fillStyle = g
  o.fillRect(0, 0, W, H)
  const sway = Math.sin(t * 0.55) * 0.13
  L.lightLayer((c) => {
    L.wedge(c, W * 0.1, -280, 1.0 + sway, 0.16, 2000, '#ffdcae', 0.55)
    L.wedge(c, W * 0.9, -280, Math.PI - 1.0 - sway, 0.16, 2000, '#ffdcae', 0.55)
  }, 0.6, 'screen', 4)
  goldDust.draw(t, 0.9)

  // 海報：像一張相片滑進來，慢慢推近，最後迎面飛走
  const pa = Math.min(seg(t, 5, 5.8), 1 - seg(t, 10.4, 11.2))
  if (pa > 0) {
    const k = easeInOut(seg(t, 5, 11))
    const enter = easeOut(seg(t, 5, 6.2))
    const exit = easeInOut(seg(t, 10.4, 11.2))
    const ph = lerp(600, 668, k) * (1 + exit * 0.3)
    const pw = (poster.width / poster.height) * ph
    o.save()
    o.translate(W / 2, 472 + (1 - enter) * 130)
    o.rotate(lerp(-0.075, -0.02, k))
    o.globalAlpha = pa
    o.shadowColor = 'rgba(0,0,0,0.6)'
    o.shadowBlur = 70
    o.shadowOffsetY = 36
    o.fillStyle = L.CREAM
    o.fillRect(-pw / 2 - 16, -ph / 2 - 16, pw + 32, ph + 32)
    o.shadowColor = 'transparent'
    o.shadowBlur = 0
    o.shadowOffsetY = 0
    o.imageSmoothingEnabled = true
    o.drawImage(poster, -pw / 2, -ph / 2, pw, ph)
    o.strokeStyle = L.GOLD
    o.lineWidth = 3
    o.strokeRect(-pw / 2 - 8, -ph / 2 - 8, pw + 16, ph + 16)
    // 一道掃過相片的反光
    const sweep = seg(t, 7.2, 8.4)
    if (sweep > 0 && sweep < 1) {
      o.beginPath()
      o.rect(-pw / 2 - 16, -ph / 2 - 16, pw + 32, ph + 32)
      o.clip()
      const sx = lerp(-pw, pw, sweep)
      const sg = o.createLinearGradient(sx - 120, 0, sx + 120, 70)
      sg.addColorStop(0, 'rgba(255,255,255,0)')
      sg.addColorStop(0.5, 'rgba(255,255,255,0.42)')
      sg.addColorStop(1, 'rgba(255,255,255,0)')
      o.fillStyle = sg
      o.fillRect(-pw, -ph, pw * 2, ph * 2)
    }
    o.restore()
  }

  // 人物依序彈出，排成兩排
  const rows = [chars.slice(0, 11), chars.slice(11)]
  const boxH = 310
  rows.forEach((row, r) => {
    const boxW = W / (Math.max(...rows.map((x) => x.length)) + 0.6)
    row.forEach((img, i) => {
      const idx = r * 11 + i
      const t0 = 10.9 + idx * 0.12
      if (t < t0) return
      const k = easeOutBack(seg(t, t0, t0 + 0.38))
      const bob = Math.sin((t - t0) * 3 + idx) * 6 * seg(t, t0 + 0.4, t0 + 1)
      const w0 = (img.width / img.height) * boxH
      const fit = Math.min(1, (boxW * 1.02) / w0)
      const w = w0 * fit * k
      const h = boxH * fit * k
      const cx = (W - row.length * boxW) / 2 + boxW * (i + 0.5)
      const floor = 120 + boxH * (r + 1) + r * 40
      // 腳下的影子（人往上跳時影子變小變淡）
      o.fillStyle = `rgba(0,0,0,${0.34 * k})`
      o.beginPath()
      o.ellipse(cx, floor + 6, Math.max(1, w * 0.34 * (1 - bob / 60)), 11, 0, 0, Math.PI * 2)
      o.fill()
      o.imageSmoothingEnabled = true
      o.drawImage(img, cx - w / 2, floor + bob - h, w, h)
      // 彈出瞬間的星芒
      const sp = seg(t, t0, t0 + 0.5)
      if (sp < 1) L.glint(cx, floor - h * 0.55, 90 + 190 * sp, L.GOLD_HI, (1 - sp) * 0.9)
    })
  })
  confetti.draw(t - 10.9, 0.9)
  L.bloom(0.22)
  L.vignette(0.6)
}

function scene2(t: number) {
  scene2Base(t)
  if (t > 15 - 1.5 / FPS) grabSnap()
  L.dialog('去年，我們都是頒獎典禮的主角', t, 6.3, 14.7, LIFT)
  L.letterbox(LB)
  fill('#000', 1 - seg(t, 5, 5.5))
}

function grabSnap() {
  snap.getContext('2d').drawImage(out, 0, 0)
  snapped = true
}

// ---------- 場景 3：馬賽克化，走進像素世界 ----------
function scene3(t: number) {
  if (!snapped) {
    scene2Base(15)
    grabSnap()
  }
  const k = seg(t, 15, 18.6)
  const block = Math.max(1, Math.round(2 ** (k * k * 6.6)))
  const zoom = 1 + 0.4 * k * k
  const sw = W / zoom
  const sh = H / zoom
  const small = createCanvas(Math.ceil(W / block), Math.ceil(H / block))
  const sc = small.getContext('2d')
  sc.imageSmoothingEnabled = true
  sc.drawImage(snap, (W - sw) / 2, (H - sh) / 2, sw, sh, 0, 0, small.width, small.height)
  o.imageSmoothingEnabled = block === 1
  o.drawImage(small, 0, 0, small.width * block, small.height * block)

  // 從中央湧出的金光
  L.sunburst(W / 2, H / 2, 400 + 1600 * k, 22, t * 0.35, L.GOLD_HI, 0.55 * k)
  L.glow(W / 2, H / 2, 240 + 1500 * k * k, '#fff4d0', 0.9 * k * k, 'screen')
  L.bloom(0.5 * k)
  L.vignette(0.5 * (1 - k))
  L.dialog(S3_TEXT, t, S3_T0, 19.0, LIFT)
  L.letterbox(LB * (1 - easeInOut(seg(t, 18.2, 19.4))))
  fill('#fff', seg(t, 18.6, 19.7))
}

// ---------- 場景 4：白天，跑者一個個跑進來 ----------
function scene4(t: number, tms: number) {
  for (const r of parade) {
    if (t < r.spawn) continue
    r.actor.update(DT)
    r.x += r.dir * DT * r.actor.speed
    if (r.x > LW + 26) r.x = -26
    if (t >= r.next) {
      if (rnd() < 0.45) r.actor.jump()
      else r.actor.emote(Math.floor(rnd() * 8), tms)
      r.next = t + 1.2 + rnd() * 2.8
    }
  }
  drawWorld(p, { tod: 'day', horizon: HZ, ground: 'track', cam: (t - 20) * 9, t })
  drawRunners(parade.filter((r) => t >= r.spawn), tms)
  snow(t, 0.5)
  blitPixel()

  // 打光：太陽、斜射的光束、景深、泛光
  const sun = orbPos('day', HZ)
  L.glow(sun.x * 4, sun.y * 4, 640, '#fff3c4', 0.8, 'screen')
  L.rays(sun.x * 4, sun.y * 4, 0.2, 1.3, 7, t, '#fff1c0', 0.26)
  L.tiltShift(0.2, 0.15)
  L.bloom(0.34)
  L.grade('#ffd9a0', 0.1)
  motes.draw(t, 0.6)
  L.vignette(0.34)

  fill('#fff', 1 - seg(t, 20, 21))
  L.dialog('今年，換我們當遊戲的主角', t, 21.2, 31.4)
  L.wipeOut(seg(t, 31.5, 32))
}

// ---------- 場景 5：捏角色 ----------
let cursorY = 0
function scene5(t: number, tms: number) {
  L.backdrop([[0, '#060c17'], [0.5, '#0d1b2b'], [1, '#18323c']])
  L.glow(W * 0.23, H * 0.52, 820, '#1b8a99', 0.4, 'screen')
  L.glow(W * 0.78, H * 0.28, 900, '#2e67b8', 0.22, 'screen')
  motes.draw(t, 0.75)

  const step = Math.min(OPS.length, Math.max(0, Math.floor((t - OP_START) / OP_STEP) + 1))
  const cfg = creatorConfigs[step]
  const since = t - (OP_START + (step - 1) * OP_STEP)
  const changed = step > 0
  const activeRow = changed ? rowOf(OPS[step - 1]) : null
  if (changed && since < SEC + 1e-6 && step % 3 === 0) creatorActor.emote(step % 2 ? 1 : 0, tms)
  creatorActor.update(DT)

  L.fancyText('捏一個你的跑者', W / 2, 74, { size: 66, shadow: '#0c3440', glow: 0.3, shine: seg(t, 33.2, 34.4) })

  // 左：正面大圖，站在發光的台座上
  const bx = 190
  const by = 166
  const bw = 520
  const bh = 700
  L.panel(bx, by, bw, bh)
  const mx = bx + bw / 2
  const feet = by + bh - 74
  o.save()
  o.beginPath()
  o.rect(bx + 8, by + 8, bw - 16, bh - 16)
  o.clip()
  L.sunburst(mx, by + bh * 0.46, 620, 14, t * 0.22, L.TEAL, 0.2)
  L.glow(mx, by + bh * 0.42, 360, L.TEAL, 0.2, 'screen')
  L.glow(mx, feet + 6, 250, L.GOLD, 0.5, 'lighter', 64)
  o.restore()
  o.fillStyle = L.rgba(L.GOLD, 0.16)
  o.beginPath()
  o.ellipse(mx, feet + 4, 176, 32, 0, 0, Math.PI * 2)
  o.fill()
  o.strokeStyle = L.GOLD
  o.lineWidth = 4
  o.stroke()
  o.strokeStyle = L.rgba(L.GOLD_HI, 0.55)
  o.lineWidth = 2
  o.beginPath()
  o.ellipse(mx, feet + 4, 134, 22, 0, 0, Math.PI * 2)
  o.stroke()

  const pc = portrait.getContext('2d')
  pc.clearRect(0, 0, PORTRAIT_W, PORTRAIT_H)
  drawPortrait(dom(pc), cfg, creatorActor.pose(tms, cfg.face))
  const scale = 10
  // 換裝時輕輕彈一下
  const pop = changed ? 1 + 0.035 * (1 - easeOut(clamp(since / 0.22))) : 1
  o.imageSmoothingEnabled = false
  o.drawImage(portrait, mx - (PORTRAIT_W * scale * pop) / 2, feet + 2 - PORTRAIT_H * scale * pop, PORTRAIT_W * scale * pop, PORTRAIT_H * scale * pop)
  // 換裝瞬間的閃光與星芒
  if (changed && since < 0.4) {
    const kk = since / 0.4
    L.glow(mx, by + bh * 0.45, 330, '#ffffff', 0.3 * (1 - kk))
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + step * 0.9
      const rr = 130 + 150 * easeOut(kk)
      L.glint(mx + Math.cos(ang) * rr, by + bh * 0.45 + Math.sin(ang) * rr * 1.15, 70 * (1 - kk * 0.5), i % 2 ? L.GOLD_HI : '#d8fbff', 1 - kk)
    }
  }

  // 右：造型選項
  const rx = 800
  const rw = 930
  L.panel(rx, by, rw, bh)
  o.fillStyle = L.INK
  L.cut(rx + 30, by - 36, 236, 66, 6)
  o.fillStyle = L.goldFill(by - 30, by + 24)
  L.cut(rx + 36, by - 30, 224, 54, 5)
  L.plain('造型設定', rx + 148, by - 3, 33, L.INK)

  const rowY = (i: number) => by + 92 + i * 103
  const target = activeRow ? rowY(ROWS.indexOf(activeRow)) : rowY(0)
  cursorY = cursorY ? lerp(cursorY, target, 0.4) : target
  ROWS.forEach((row, i) => {
    const y = rowY(i)
    const active = row === activeRow && since < OP_STEP
    // 目前這一列的底色
    if (active) {
      const hg = o.createLinearGradient(rx, 0, rx + rw, 0)
      hg.addColorStop(0, L.rgba(L.GOLD, 0.2))
      hg.addColorStop(1, L.rgba(L.GOLD, 0))
      o.fillStyle = hg
      o.fillRect(rx + 16, y - 46, rw - 32, 92)
    }
    o.fillStyle = active ? L.GOLD : L.rgba(L.GOLD, 0.45)
    L.diamond(rx + 58, y, 9)
    L.plain(row, rx + 86, y, 44, active ? L.GOLD_HI : L.CREAM, 'left')
    const val = rowValue(row, cfg)
    const vw = textWidth(val, 40) + 60
    const vx = rx + rw - 48 - vw
    const s = active ? 1 + 0.1 * (1 - easeOut(clamp(since / 0.25))) : 1
    scaled(vx + vw / 2, y, s, () => {
      if (active) L.glow(0, 0, vw * 0.7, L.GOLD, 0.4, 'lighter', 80)
      o.fillStyle = active ? L.INK : L.rgba(L.GOLD_LO, 0.75)
      L.cut(-vw / 2 - 4, -38, vw + 8, 76, 6)
      o.fillStyle = active ? L.goldFill(-34, 34) : '#1d2b3e'
      L.cut(-vw / 2, -34, vw, 68, 5)
      L.plain(val, 0, 0, 40, active ? L.INK : L.CREAM)
    })
    if (i < ROWS.length - 1) {
      o.fillStyle = L.rgba(L.GOLD, 0.2)
      for (let dx = rx + 40; dx < rx + rw - 40; dx += 20) o.fillRect(dx, y + 50, 10, 3)
    }
  })
  // 指著目前這一列的游標
  if (activeRow) {
    const bobX = Math.sin(t * 9) * 5
    L.glow(rx + 14 + bobX, cursorY, 60, L.GOLD, 0.5)
    L.fancyText('▶', rx + 14 + bobX, cursorY, { size: 38, outline: 4 })
  }

  L.vignette(0.4)
  L.dialog('髮型、衣服、帽子、墨鏡——捏一個你自己', t, 32.9, 41.5)
  L.wipeIn(seg(t, 32, 32.5))
  L.wipeOut(seg(t, 41.5, 42))
}

// ---------- 場景 6：黃昏，戴聖誕帽的大合照 ----------
const BULBS = ['#ff5d6c', '#ffd76a', '#6ee7ff', '#7df08a', '#ff8fd2']
/** 掛在竿子之間的聖誕燈串 */
function garland(t: number): Light[] {
  const lights: Light[] = []
  const top = HZ - 46
  const span = 160
  for (let s = 0; s < 4; s++) {
    const x0 = -22 + s * span
    for (let i = 0; i <= span; i++) {
      const u = i / span
      const y = Math.round(top + 14 * 4 * u * (1 - u))
      p.fillStyle = '#2a2030'
      p.fillRect(x0 + i, y, 1, 1)
      if (i % 10 === 5) {
        const idx = s * 16 + i / 10
        const a = 0.55 + 0.45 * Math.sin(t * 3.4 + idx * 2.1)
        const col = BULBS[Math.floor(idx) % BULBS.length]
        p.fillStyle = col
        p.fillRect(x0 + i - 1, y + 1, 2, 2)
        if (a > 0.8) {
          p.fillStyle = '#ffffff'
          p.fillRect(x0 + i - 1, y + 1, 1, 1)
        }
        lights.push({ x: x0 + i, y: y + 2, color: col, r: 44, a: 0.7 * a })
      }
    }
  }
  for (let s = 1; s < 4; s++) {
    const x = -22 + s * span
    p.fillStyle = '#3a2c34'
    p.fillRect(x - 1, top - 3, 2, HZ + 7 - (top - 3))
    p.fillStyle = '#e3b78c'
    p.fillRect(x - 2, top - 5, 4, 2)
  }
  return lights
}

function scene6(t: number, tms: number) {
  for (const r of crowd) {
    const a = r.actor
    // 在原位附近來回走動
    if (a.mode === 'walk') {
      r.x += r.dir * DT * a.speed
      if (Math.abs(r.x - r.home) > 14) r.dir = -r.dir
    }
    a.update(DT)
    for (const j of JUMPS) if (hit(t, j + (r.x / LW) * 0.45)) a.jump()
    if (hit(t, 45.6 + ((r.x * 7) % 10) / 20)) a.emote(rnd() < 0.5 ? 1 : 0, tms)
    if (hit(t, 48.3 + ((r.y * 3) % 10) / 20)) a.emote(Math.floor(rnd() * 8), tms)
  }
  // 大家跳起來時灑彩帶
  for (const j of JUMPS) {
    if (hit(t, j + 0.1)) {
      partyFx.burst(110, 96, 56)
      partyFx.burst(370, 96, 56)
    }
  }
  partyFx.update(SEC)

  const lights = drawWorld(p, { tod: 'dusk', horizon: HZ, ground: 'track', cam: 40, t })
  lights.push(...garland(t))
  drawRunners(crowd, tms)
  partyFx.draw()
  snow(t, 0.75)
  blitPixel()

  // 打光：夕陽、燈串、景深、泛光
  const sun = orbPos('dusk', HZ)
  L.glow(sun.x * 4, sun.y * 4, 700, '#ff9d5c', 0.5, 'screen')
  L.glow(sun.x * 4, sun.y * 4, 190, '#fff0c0', 0.5, 'screen')
  L.rays(sun.x * 4, sun.y * 4, 0.35, Math.PI - 0.35, 9, t, '#ffc48a', 0.12)
  glows(lights, 0.8)
  L.tiltShift(0.18, 0.12)
  L.bloom(0.3)
  L.grade('#ff9d6b', 0.14)
  goldDust.draw(t, 0.55)
  L.vignette(0.46)

  L.dialog('12/24，用你的角色一起玩遊戲', t, 42.8, 51.5)
  L.wipeIn(seg(t, 42, 42.5))
  L.wipeOut(seg(t, 51.5, 52))
}

// ---------- 場景 7：夜晚，極光、煙火與片名 ----------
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

const SLOGAN = '現在就去捏你的跑者！'
function scene7(t: number, tms: number) {
  for (const [at, x, y] of FIREWORKS) if (hit(t, at)) launch(x, y)
  stepSparks()
  for (const r of finale) {
    r.actor.update(DT)
    r.x += DT * r.actor.speed
    if (r.x > LW + 30) r.x -= LW + 60 + 58 * 2
  }

  const lights = drawWorld(p, { tod: 'night', horizon: 236, ground: 'snow', cam: (t - 52) * 5, t, peak: 62 })
  drawSparks()
  drawRunners(finale.filter((r) => r.x > -30), tms)
  snow(t, 0.85)
  blitPixel()

  // 打光：極光、月暈、樹上的燈
  aurora(t, 0.7)
  for (const [at, x, y] of FIREWORKS) {
    const k = seg(t, at, at + 0.7)
    if (t >= at && k < 1) L.glow(x * 4, y * 4, 200 + 260 * k, '#ffe9b0', 0.55 * (1 - k))
  }
  const moon = orbPos('night', 236)
  L.glow(moon.x * 4, moon.y * 4, 460, '#cfe0ff', 0.55, 'screen')
  glows(lights)
  L.bloom(0.62)
  snowBokeh.draw(t, 0.5)
  L.vignette(0.5)

  // 片名
  const drop = (t0: number, y: number) => y - (1 - easeOutBack(seg(t, t0, t0 + 0.6))) * 260
  const fade = (t0: number) => seg(t, t0, t0 + 0.3)
  const sub = '★ GRC 聖誕交換禮物 ★'
  const subY = drop(52.4, 106)
  const half = textWidth(sub, 44) / 2 + 36
  o.globalAlpha = fade(52.4)
  for (const s of [-1, 1]) {
    const lg = o.createLinearGradient(W / 2 + s * half, 0, W / 2 + s * (half + 260), 0)
    lg.addColorStop(0, L.rgba(L.GOLD, 0.9))
    lg.addColorStop(1, L.rgba(L.GOLD, 0))
    o.fillStyle = lg
    o.fillRect(Math.min(W / 2 + s * half, W / 2 + s * (half + 260)), subY - 2, 260, 4)
  }
  o.globalAlpha = 1
  L.fancyText(sub, W / 2, subY, { size: 44, alpha: fade(52.4), glow: 0.25 })

  const shine = t < 57 ? seg(t, 55.3, 56.5) : seg(t, 57.7, 58.9)
  L.fancyText('GARMIN RUN STORY', W / 2, drop(52.7, 240), { size: 124, shadow: L.WINE, alpha: fade(52.7), glow: 0.4, shine })

  // GRS 帶著光芒彈出
  const grs = easeOutBack(seg(t, 53.3, 53.8))
  if (grs > 0) {
    L.sunburst(W / 2, 424, 560, 18, t * 0.25, L.GOLD, 0.34 * seg(t, 53.3, 53.9))
    const flash = 1 - seg(t, 53.3, 54.1)
    if (flash > 0) L.glint(W / 2, 424, 300 + 500 * (1 - flash), L.GOLD_HI, flash)
    scaled(W / 2, 424, grs, () => L.fancyText('GRS', 0, 0, { size: 184, shadow: L.WINE, glow: 0.5, shine }))
  }
  // 日期緞帶
  scaled(W / 2, 616, easeOutBack(seg(t, 54.1, 54.6)), () => {
    L.ribbon(0, 0, 400, 112)
    L.fancyText('12.24', 0, 2, { size: 96, stops: ['#ffffff', L.CREAM, '#e8dcc0'], outline: 6 })
  })
  if (t >= 55) {
    const all = [...SLOGAN]
    const n = Math.max(0, Math.min(all.length, Math.floor((t - 55) * CPS) + 1))
    text(all.slice(0, n).join(''), W / 2, 772, { size: 55, color: L.CREAM })
    if (n === all.length && Math.floor(t * 2.5) % 2 === 0) {
      const hw = textWidth(SLOGAN, 55) / 2 + 50
      L.fancyText('▶', W / 2 - hw, 772, { size: 34, outline: 4 })
      L.fancyText('◀', W / 2 + hw, 772, { size: 34, outline: 4 })
    }
  }

  L.wipeIn(seg(t, 52, 52.5))
  fill('#000', seg(t, 59, 59.9))
}

function renderFrame(f: number) {
  const t = f / FPS
  const tms = t * 1000
  if (t < 5) scene1(t)
  else if (t < 15) scene2(t)
  else if (t < 20) scene3(t)
  else if (t < 32) scene4(t, tms)
  else if (t < 42) scene5(t, tms)
  else if (t < 52) scene6(t, tms)
  else scene7(t, tms)
}

// ---------- 主程式 ----------
async function main() {
  await loadPrivate()
  await Promise.all([...parade, ...crowd, ...finale].map((r) => preloadAvatar(r.cfg)).concat(creatorConfigs.map(preloadAvatar)))

  const outDir = join(ROOT, 'trailer/out')
  mkdirSync(outDir, { recursive: true })

  if (stillsMode) {
    const times = [2.5, 7.8, 13.5, 16.8, 18.2, 22, 28, 35.2, 39, 45.3, 49, 53.6, 55.9, 57.9]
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
      writeFileSync(join(outDir, `v2-${s.toFixed(1).padStart(4, '0')}.png`), await out.encode('png'))
      sx.drawImage(out, (i % cols) * 640, Math.floor(i / cols) * 360, 640, 360)
      i++
    }
    writeFileSync(join(outDir, 'v2-sheet.png'), await sheet.encode('png'))
    console.log(`✓ 輸出 ${want.size} 張關鍵畫面與 v2-sheet.png 到 trailer/out/`)
    return
  }

  const wav = join(outDir, 'music2.wav')
  renderMusic({ typeBlips: [...typeTimes(S1_TEXT, S1_T0, S1_CPS), ...typeTimes(S3_TEXT, S3_T0, CPS)], chimes: [32, 42, 52] }, wav)

  await encodeVideo({ frames: FPS * DUR, render: renderFrame, wav, dest: join(homedir(), 'Downloads', 'GRS-前導影片-v2.mp4') })
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
