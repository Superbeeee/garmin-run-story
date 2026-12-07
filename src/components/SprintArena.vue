<script setup lang="ts">
/**
 * 狂點衝刺賽的主持畫面：極光夜空下每人一條冰面跑道，角色依點擊進度往終點衝。
 *
 * 一張螢幕解析度的 canvas，用邏輯座標（W×H）作畫：
 *   背景（夜空、遠山、跑道）先畫好快取 → 極光、星星、終點拱門燈泡 → 光軌與火花 →
 *   角色（先畫在 W×H 的小 canvas 再放大，保持像素風）→ 煙火、雪花、名字與獎牌。
 * 位置來自各手機約每 0.4 秒的回報，兩次回報之間依點擊速度推算，看起來才連續。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AvatarActor, drawAvatar, preloadAvatar } from '../avatar'
import { useRafLoop } from '../composables/useRafLoop'
import type { RaceResult, RaceState } from '../lib/race'
import { TAPS } from '../lib/sprint'

const props = defineProps<{
  race: RaceState
  players: RaceResult[]
  /** 伺服器時間 − 本機時間（ms） */
  offset: number
}>()
const emit = defineEmits<{
  /** 目前的排名（約每 0.4 秒一次） */
  standings: [rows: { id: string; name: string; done: boolean }[]]
  /** 有人衝線（畫面上第一次看到他到終點）；rank 為畫面上的衝線順序 */
  finish: [player: RaceResult, rank: number]
  /** 收到不在名單上的人的回報（剛加入），請父層重新抓名單 */
  unknown: []
}>()

const W = 480
const H = 270
const HORIZON = 74
const TRACK_TOP = 84
const TRACK_BOT = 264
const START_X = 64
const FIN_X = 418
const HAPPY = 0

const el = ref<HTMLCanvasElement>()
const sprites = document.createElement('canvas')
sprites.width = W
sprites.height = H

// ---------- 跑者 ----------
interface Runner {
  player: RaceResult
  actor: AvatarActor
  ready: boolean
  lane: number
  y: number
  hue: number
  /** 畫面上的進度（點擊數，可以有小數） */
  shown: number
  x: number
  /** 最後一次回報的點擊數與時間（0 表示還沒收到） */
  rd: number
  rt: number
  /** 推算的每秒點擊數 */
  rate: number
  fever: boolean
  /** 衝線的名次（畫面上的順序），還沒衝線為 0 */
  place: number
  placeAt: number
  cheerAt: number
}
let runners: Runner[] = []
let places = 0

const laneY = (i: number, n: number) => (n <= 1 ? (TRACK_TOP + TRACK_BOT) / 2 + 10 : TRACK_TOP + 26 + (i / (n - 1)) * (TRACK_BOT - TRACK_TOP - 30))

watch(
  () => props.players,
  (players) => {
    const old = new Map(runners.map((s) => [s.player.id, s]))
    // 依加入順序決定跑道，名次變動時不會換道
    const sorted = [...players].sort((a, b) => a.id.localeCompare(b.id))
    runners = sorted.map((p, i) => {
      const prev = old.get(p.id)
      const y = laneY(i, sorted.length)
      if (prev) {
        prev.player = p
        prev.lane = i
        prev.y = y
        return prev
      }
      const s: Runner = {
        player: p,
        actor: new AvatarActor(),
        ready: false,
        lane: i,
        y,
        hue: (i * 137.5 + 10) % 360,
        shown: 0,
        x: START_X,
        rd: 0,
        rt: 0,
        rate: 0,
        fever: false,
        place: 0,
        placeAt: 0,
        cheerAt: 0,
      }
      preloadAvatar(p.avatar).then(() => (s.ready = true), () => {})
      return s
    })
  },
  { immediate: true },
)
// 換場次（例如重新開始）時清掉名次
watch(
  () => props.race.startsAt,
  () => {
    places = 0
    for (const s of runners) Object.assign(s, { shown: 0, x: START_X, rd: 0, rt: 0, rate: 0, place: 0, fever: false })
  },
)

const askedAt = new Map<string, number>()
/** 手機回報的點擊數；fever 為手機上是否在狂熱模式 */
function report(playerId: string, taps: number, fever: boolean) {
  const now = performance.now()
  const s = runners.find((x) => x.player.id === playerId)
  if (!s) {
    if (now - (askedAt.get(playerId) ?? -Infinity) < 5000) return
    askedAt.set(playerId, now)
    return emit('unknown')
  }
  if (s.rt > 0 && taps >= s.rd) {
    const inst = ((taps - s.rd) * 1000) / Math.max(120, now - s.rt)
    s.rate = s.rate * 0.35 + inst * 0.65
  }
  s.rd = Math.max(s.rd, taps)
  s.rt = now
  s.fever = fever
}
defineExpose({ report })

// ---------- 畫布尺寸 ----------
let k = 1
let backdrop: HTMLCanvasElement | null = null
let ro: ResizeObserver | undefined
function syncSize() {
  const c = el.value
  if (!c) return
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  c.width = Math.max(1, Math.round(c.clientWidth * dpr))
  c.height = Math.max(1, Math.round(c.clientHeight * dpr))
  k = c.width / W
  backdrop = null
}
onMounted(() => {
  if (!el.value) return
  ro = new ResizeObserver(syncSize)
  ro.observe(el.value)
  syncSize()
})
onBeforeUnmount(() => ro?.disconnect())

/** 固定的隨機數（遠山與星星每次重畫都一樣） */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const STARS = (() => {
  const r = rng(7)
  return Array.from({ length: 90 }, () => ({ x: r() * W, y: r() * (HORIZON - 14), s: r() < 0.15 ? 1.4 : 0.8, p: r() * 6.28, v: 0.001 + r() * 0.003 }))
})()

/** 畫不會動的部分：夜空、遠山、松樹、跑道 */
function buildBackdrop(): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = el.value!.width
  c.height = el.value!.height
  const g = c.getContext('2d')!
  g.scale(k, k)
  // 夜空
  const sky = g.createLinearGradient(0, 0, 0, TRACK_TOP)
  sky.addColorStop(0, '#060a1c')
  sky.addColorStop(0.55, '#121a3e')
  sky.addColorStop(1, '#2a2f5e')
  g.fillStyle = sky
  g.fillRect(0, 0, W, TRACK_TOP)
  // 月亮
  const moon = g.createRadialGradient(392, 20, 2, 392, 20, 26)
  moon.addColorStop(0, 'rgba(255,248,220,.95)')
  moon.addColorStop(0.3, 'rgba(255,240,200,.35)')
  moon.addColorStop(1, 'rgba(255,240,200,0)')
  g.fillStyle = moon
  g.fillRect(360, 0, 70, 50)
  g.fillStyle = '#fff8e2'
  g.beginPath()
  g.arc(392, 20, 7, 0, Math.PI * 2)
  g.fill()
  // 兩層遠山（遠的偏紫、近的偏藍，山頂有雪）
  const ridge = (seed: number, base: number, amp: number, fill: string, snow: string) => {
    const r = rng(seed)
    const pts: [number, number][] = []
    for (let x = -10; x <= W + 10; x += 16 + r() * 22) pts.push([x, base - r() * amp])
    g.fillStyle = fill
    g.beginPath()
    g.moveTo(-10, TRACK_TOP)
    for (const [x, y] of pts) g.lineTo(x, y)
    g.lineTo(W + 10, TRACK_TOP)
    g.fill()
    g.fillStyle = snow
    for (const [x, y] of pts) {
      if (y > base - amp * 0.55) continue
      g.beginPath()
      g.moveTo(x, y)
      g.lineTo(x - 5, y + 5)
      g.lineTo(x + 5, y + 5)
      g.fill()
    }
  }
  ridge(3, 62, 30, '#262a55', 'rgba(220,230,255,.55)')
  ridge(11, 74, 22, '#1b2546', 'rgba(220,235,255,.7)')
  // 松樹
  const r = rng(29)
  for (let x = 2; x < W; x += 7 + r() * 12) {
    const h = 9 + r() * 10
    g.fillStyle = r() < 0.5 ? '#123a34' : '#0f2f2c'
    g.beginPath()
    g.moveTo(x, TRACK_TOP - 4 - h)
    g.lineTo(x - h * 0.38, TRACK_TOP - 4)
    g.lineTo(x + h * 0.38, TRACK_TOP - 4)
    g.fill()
    g.fillStyle = 'rgba(240,248,255,.75)'
    g.fillRect(x - 1, TRACK_TOP - 4 - h, 2, 2)
  }
  // 冰面跑道
  const ice = g.createLinearGradient(0, TRACK_TOP - 6, 0, H)
  ice.addColorStop(0, '#2b4a72')
  ice.addColorStop(0.15, '#1d3354')
  ice.addColorStop(1, '#101c33')
  g.fillStyle = ice
  g.fillRect(0, TRACK_TOP - 6, W, H - TRACK_TOP + 6)
  g.fillStyle = 'rgba(220,240,255,.75)'
  g.fillRect(0, TRACK_TOP - 6, W, 1.2)
  // 冰面反光斜紋
  g.save()
  g.globalAlpha = 0.05
  g.fillStyle = '#cfe8ff'
  for (let x = -H; x < W; x += 38) {
    g.beginPath()
    g.moveTo(x, H)
    g.lineTo(x + 14, H)
    g.lineTo(x + 14 + (H - TRACK_TOP), TRACK_TOP)
    g.lineTo(x + (H - TRACK_TOP), TRACK_TOP)
    g.fill()
  }
  g.restore()
  // 25%、50%、75% 的距離線
  g.fillStyle = 'rgba(180,210,255,.13)'
  for (const f of [0.25, 0.5, 0.75]) {
    const x = START_X + (FIN_X - START_X) * f
    for (let y = TRACK_TOP; y < H; y += 6) g.fillRect(x - 0.4, y, 0.8, 3)
  }
  // 起跑線
  g.fillStyle = 'rgba(255,255,255,.55)'
  g.fillRect(START_X - 1, TRACK_TOP - 4, 1.5, H - TRACK_TOP + 4)
  // 終點：黑白格
  for (let y = TRACK_TOP - 4, row = 0; y < H; y += 3, row++) {
    for (let c2 = 0; c2 < 2; c2++) {
      g.fillStyle = (row + c2) % 2 ? '#f6f6f6' : '#141923'
      g.fillRect(FIN_X - 3 + c2 * 3, y, 3, 3)
    }
  }
  // 名字欄底色
  const tag = g.createLinearGradient(0, 0, START_X, 0)
  tag.addColorStop(0, 'rgba(6,10,24,.55)')
  tag.addColorStop(1, 'rgba(6,10,24,0)')
  g.fillStyle = tag
  g.fillRect(0, TRACK_TOP - 6, START_X, H)
  return c
}

// ---------- 粒子：火花、煙火、雪花 ----------
interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
  color: string
  size: number
  g: number
  drag: number
}
let sparks: Spark[] = []
function spark(p: Omit<Spark, 'life'>) {
  if (sparks.length < 1800) sparks.push({ ...p, life: p.max })
}
interface Rocket {
  x: number
  y: number
  vy: number
  ty: number
  hue: number
  big: boolean
}
let rockets: Rocket[] = []
function boom(x: number, y: number, hue: number, n: number, speed: number) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.2
    const v = speed * (0.55 + Math.random() * 0.45)
    const light = 60 + Math.random() * 25
    spark({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, max: 900 + Math.random() * 700, color: `hsl(${hue + (Math.random() * 40 - 20)} 100% ${light}%)`, size: 1 + Math.random() * 0.8, g: 0.00006, drag: 0.985 })
  }
  // 中心白光
  for (let i = 0; i < n / 4; i++) {
    const a = Math.random() * Math.PI * 2
    const v = speed * Math.random() * 0.4
    spark({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, max: 400, color: '#fffbe8', size: 1.4, g: 0, drag: 0.95 })
  }
}
const SNOW = Array.from({ length: 150 }, () => ({ x: Math.random() * W, y: Math.random() * H, r: 0.3 + Math.random() * 1.1, v: 0.006 + Math.random() * 0.016, p: Math.random() * 6.28 }))

let flash = 0
let shake = 0
let lastEmit = 0

const isDone = (s: Runner) => s.player.ms !== null || s.rd >= TAPS
const RANK_COLOR = ['#ffd55a', '#dfe7f2', '#f0a35e']

/** 圓角矩形（舊瀏覽器沒有 roundRect） */
function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath()
  g.moveTo(x + r, y)
  g.arcTo(x + w, y, x + w, y + h, r)
  g.arcTo(x + w, y + h, x, y + h, r)
  g.arcTo(x, y + h, x, y, r)
  g.arcTo(x, y, x + w, y, r)
  g.closePath()
}
function star(g: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number) {
  g.beginPath()
  for (let i = 0; i < 10; i++) {
    const a = rot + (i * Math.PI) / 5 - Math.PI / 2
    const rad = i % 2 ? r * 0.45 : r
    g.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad)
  }
  g.closePath()
}

useRafLoop((now, dt) => {
  const c = el.value
  const g = c?.getContext('2d')
  if (!c || !g || c.width < 2) return
  backdrop ??= buildBackdrop()

  const r = props.race
  const t = r.startsAt === null ? -1 : Date.now() + props.offset - r.startsAt
  const live = r.status !== 'waiting' && t > 0

  // ---------- 推算每個人的位置 ----------
  for (const s of runners) {
    const done = isDone(s)
    // 太久沒有回報：當作停下來了
    if (now - s.rt > 1200) s.rate *= Math.pow(0.996, dt)
    let target = 0
    if (live) target = done ? TAPS : Math.min(TAPS - 0.6, s.rd + (s.rate * Math.min(now - s.rt, 600)) / 1000)
    if (!live && r.status === 'waiting') target = 0
    const before = s.x
    s.shown += (target - s.shown) * Math.min(1, dt * 0.01)
    let x = START_X + ((FIN_X - START_X) * s.shown) / TAPS
    if (done && s.shown > TAPS - 1) {
      // 衝過終點再往前跑幾步停下
      if (!s.place) {
        s.place = ++places
        s.placeAt = now
        const hue = s.place === 1 ? 46 : s.place === 2 ? 210 : s.place === 3 ? 28 : s.hue
        boom(FIN_X, s.y - 12, hue, s.place <= 3 ? 70 : 34, s.place <= 3 ? 0.11 : 0.07)
        if (s.place <= 3) {
          for (let i = 0; i < 4 - s.place; i++) rockets.push({ x: 90 + Math.random() * 300, y: H, vy: -0.22 - Math.random() * 0.06, ty: 14 + Math.random() * 40, hue: [46, 330, 190, 120][i], big: true })
          shake = s.place === 1 ? 5 : 2.5
        }
        if (s.place === 1) flash = 1
        emit('finish', s.player, s.place)
      }
      x = Math.min(FIN_X + 24, Math.max(before, FIN_X) + 0.06 * dt)
    }
    s.x = x
    const moving = s.x - before > 0.004 * dt
    const mode = moving ? 'run' : 'idle'
    if (s.actor.mode !== mode) s.actor.setMode(mode)
    // 點得越快腳步越快
    s.actor.update(dt * (moving ? Math.min(2.2, 0.7 + s.rate / 7) : 1))
    if (s.place && !moving && now > s.cheerAt) {
      if (s.cheerAt) {
        s.actor.jump()
        s.actor.emote(HAPPY, now)
      }
      s.cheerAt = now + 1400 + Math.random() * 1800
    }
  }

  // ---------- 背景 ----------
  shake *= Math.pow(0.992, dt)
  const sx = shake > 0.05 ? (Math.random() - 0.5) * shake * k : 0
  const sy = shake > 0.05 ? (Math.random() - 0.5) * shake * k : 0
  g.setTransform(1, 0, 0, 1, sx, sy)
  g.drawImage(backdrop, 0, 0)
  g.setTransform(k, 0, 0, k, sx, sy)

  // 星星閃爍
  for (const st of STARS) {
    g.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(st.p + now * st.v))
    g.fillStyle = '#fff'
    g.fillRect(st.x, st.y, st.s, st.s)
  }
  g.globalAlpha = 1

  // 極光：三條會飄動的光帶
  g.globalCompositeOperation = 'lighter'
  const bands = [
    { c: [80, 255, 170], y: 22, a: 0.32, f: 0.016, s: 0.00035 },
    { c: [90, 200, 255], y: 34, a: 0.22, f: 0.021, s: -0.00028 },
    { c: [200, 110, 255], y: 16, a: 0.18, f: 0.012, s: 0.0002 },
  ]
  for (const b of bands) {
    const grad = g.createLinearGradient(0, b.y - 16, 0, b.y + 24)
    grad.addColorStop(0, `rgba(${b.c},0)`)
    grad.addColorStop(0.45, `rgba(${b.c},${b.a})`)
    grad.addColorStop(1, `rgba(${b.c},0)`)
    g.fillStyle = grad
    g.beginPath()
    for (let x = 0; x <= W; x += 8) {
      const y = b.y + Math.sin(x * b.f + now * b.s) * 7 + Math.sin(x * b.f * 2.3 - now * b.s * 1.7) * 3
      if (x === 0) g.moveTo(x, y - 14)
      else g.lineTo(x, y - 14)
    }
    for (let x = W; x >= 0; x -= 8) {
      const y = b.y + Math.sin(x * b.f + now * b.s) * 7 + Math.sin(x * b.f * 2.3 - now * b.s * 1.7) * 3
      g.lineTo(x, y + 22)
    }
    g.fill()
  }
  g.globalCompositeOperation = 'source-over'

  // 終點拱門：金色橫幅與輪流亮的燈泡
  const archTop = TRACK_TOP - 40
  g.fillStyle = '#6b4a1a'
  g.fillRect(FIN_X - 33, archTop, 3, TRACK_TOP - archTop - 2)
  g.fillRect(FIN_X + 30, archTop, 3, TRACK_TOP - archTop - 2)
  const banner = g.createLinearGradient(0, archTop, 0, archTop + 14)
  banner.addColorStop(0, '#e23b4c')
  banner.addColorStop(1, '#8e1626')
  g.fillStyle = banner
  rr(g, FIN_X - 36, archTop - 2, 72, 15, 2)
  g.fill()
  g.strokeStyle = '#f0c44d'
  g.lineWidth = 0.8
  g.stroke()
  g.fillStyle = '#ffe9a8'
  g.font = `bold 9px 'Cubic 11', system-ui, sans-serif`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('FINISH', FIN_X, archTop + 5.5)
  for (let i = 0; i < 12; i++) {
    const on = (Math.floor(now / 160) + i) % 3 === 0
    const bx = FIN_X - 34 + i * 6.2
    g.fillStyle = on ? ['#ffe066', '#ff5d73', '#6dff9e', '#6cd3ff'][i % 4] : 'rgba(255,255,255,.25)'
    g.beginPath()
    g.arc(bx, archTop - 4, on ? 1.3 : 0.9, 0, Math.PI * 2)
    g.fill()
    if (on) {
      g.globalAlpha = 0.35
      g.beginPath()
      g.arc(bx, archTop - 4, 3.2, 0, Math.PI * 2)
      g.fill()
      g.globalAlpha = 1
    }
  }

  // 依跑道由遠到近畫
  const order = [...runners].sort((a, b) => a.y - b.y)
  const n = runners.length
  const gap = n > 1 ? (TRACK_BOT - TRACK_TOP - 30) / (n - 1) : 40

  // ---------- 跑道底色與光軌 ----------
  for (const s of order) {
    // 每條跑道淡淡的色帶
    g.fillStyle = `hsla(${s.hue} 80% 60% / .06)`
    g.fillRect(START_X, s.y - Math.min(gap, 14) / 2 - 2, FIN_X - START_X, Math.min(gap, 14))
    if (!live || s.x <= START_X + 1) continue
    const speed = Math.min(1, s.rate / 11)
    const len = Math.min(s.x - START_X, 14 + speed * 90)
    if (len < 2) continue
    const cy = s.y - 9
    const hot = s.fever && !s.place
    const tr = g.createLinearGradient(s.x - len, 0, s.x, 0)
    tr.addColorStop(0, `hsla(${hot ? 45 : s.hue} 100% 65% / 0)`)
    tr.addColorStop(1, `hsla(${hot ? 45 : s.hue} 100% ${hot ? 70 : 62}% / ${0.25 + speed * 0.55})`)
    g.globalCompositeOperation = 'lighter'
    g.fillStyle = tr
    const th = 3 + speed * 5
    g.beginPath()
    g.moveTo(s.x - len, cy)
    g.quadraticCurveTo(s.x - len * 0.3, cy - th, s.x - 2, cy - th * 0.7)
    g.lineTo(s.x - 2, cy + th * 0.7)
    g.quadraticCurveTo(s.x - len * 0.3, cy + th, s.x - len, cy)
    g.fill()
    g.globalCompositeOperation = 'source-over'
    // 狂熱中：身後噴火花
    if (hot && Math.random() < dt / 22) {
      spark({ x: s.x - 6, y: cy + (Math.random() - 0.5) * 10, vx: -0.04 - Math.random() * 0.08, vy: (Math.random() - 0.6) * 0.05, max: 380 + Math.random() * 300, color: Math.random() < 0.5 ? '#ffd55a' : '#ff8a3d', size: 0.8 + Math.random() * 0.9, g: 0.00008, drag: 0.99 })
    }
  }

  // ---------- 角色（小畫布放大，保持像素） ----------
  const sp = sprites.getContext('2d')!
  sp.clearRect(0, 0, W, H)
  for (const s of order) {
    if (!s.ready) continue
    sp.fillStyle = 'rgba(0,0,0,.35)'
    sp.fillRect(Math.round(s.x) - 7, Math.round(s.y), 14, 2)
    drawAvatar(sp, s.player.avatar, s.actor.pose(now, s.player.avatar.face), s.x, s.y, { shadow: false })
  }
  g.setTransform(1, 0, 0, 1, sx, sy)
  g.imageSmoothingEnabled = false
  g.drawImage(sprites, 0, 0, c.width, c.height)
  g.setTransform(k, 0, 0, k, sx, sy)

  // ---------- 領先者頭上的星星 ----------
  const ranked = [...runners].sort((a, b) => {
    const da = isDone(a)
    const db = isDone(b)
    if (da !== db) return da ? -1 : 1
    if (da) return (a.player.ms ?? Infinity) - (b.player.ms ?? Infinity) || a.place - b.place
    return b.shown - a.shown
  })
  const leader = live ? ranked[0] : undefined
  if (leader && leader.shown > 0.5) {
    const lx = leader.x
    const ly = leader.y - 38 + Math.sin(now / 220) * 1.5
    const glow = g.createRadialGradient(lx, ly, 0, lx, ly, 10)
    glow.addColorStop(0, 'rgba(255,220,90,.8)')
    glow.addColorStop(1, 'rgba(255,220,90,0)')
    g.fillStyle = glow
    g.fillRect(lx - 10, ly - 10, 20, 20)
    g.fillStyle = '#ffd55a'
    star(g, lx, ly, 4.2, now / 600)
    g.fill()
    g.strokeStyle = '#7a4b0c'
    g.lineWidth = 0.5
    g.stroke()
  }

  // ---------- 煙火 ----------
  rockets = rockets.filter((rk) => {
    rk.y += rk.vy * dt
    spark({ x: rk.x + (Math.random() - 0.5), y: rk.y, vx: 0, vy: 0.01, max: 260, color: '#ffe8b0', size: 0.7, g: 0, drag: 1 })
    if (rk.y <= rk.ty) {
      boom(rk.x, rk.y, rk.hue, rk.big ? 110 : 60, 0.12)
      return false
    }
    return true
  })
  g.globalCompositeOperation = 'lighter'
  sparks = sparks.filter((p) => {
    p.life -= dt
    if (p.life <= 0) return false
    p.vx *= Math.pow(p.drag, dt / 16)
    p.vy = p.vy * Math.pow(p.drag, dt / 16) + p.g * dt
    p.x += p.vx * dt
    p.y += p.vy * dt
    const a = Math.min(1, p.life / (p.max * 0.5))
    g.globalAlpha = a
    g.fillStyle = p.color
    g.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size)
    return true
  })
  g.globalAlpha = 1
  g.globalCompositeOperation = 'source-over'

  // ---------- 雪花 ----------
  g.fillStyle = 'rgba(255,255,255,.8)'
  for (const f of SNOW) {
    f.y += f.v * dt
    f.x += Math.sin(now * 0.0008 + f.p) * 0.012 * dt
    if (f.y > H + 2) {
      f.y = -2
      f.x = Math.random() * W
    }
    g.globalAlpha = 0.35 + f.r * 0.45
    g.beginPath()
    g.arc(f.x, f.y, f.r, 0, Math.PI * 2)
    g.fill()
  }
  g.globalAlpha = 1

  // ---------- 名字（跑道左邊）與獎牌（終點右邊） ----------
  g.setTransform(1, 0, 0, 1, sx, sy)
  const fs = Math.max(10, Math.min(7 * k, gap * k * 0.78))
  g.font = `${Math.round(fs)}px 'Cubic 11', 'PingFang TC', system-ui, sans-serif`
  g.textBaseline = 'middle'
  g.lineJoin = 'round'
  g.lineWidth = Math.max(2, fs / 5)
  g.strokeStyle = 'rgba(8,12,24,.9)'
  for (const s of order) {
    const ty = (s.y - 8) * k
    g.textAlign = 'right'
    g.fillStyle = s === leader ? '#ffd55a' : s.place ? '#bdf5a0' : '#f4f7ff'
    let name = s.player.name
    const maxW = (START_X - 6) * k
    while (name.length > 1 && g.measureText(name).width > maxW) name = name.slice(0, -1)
    if (name !== s.player.name) name = name.slice(0, -1) + '…'
    g.strokeText(name, (START_X - 4) * k, ty)
    g.fillText(name, (START_X - 4) * k, ty)
    if (s.place) {
      // 獎牌：彈出來的圓形，前三名金銀銅
      const age = now - s.placeAt
      const pop = Math.min(1, age / 260)
      const scale = pop < 1 ? 0.4 + 1.1 * Math.sin((pop * Math.PI) / 2) : 1 + Math.sin(now / 300) * 0.04
      const mr = Math.max(7, Math.min(9 * k, gap * k * 0.48)) * scale
      const mx = (FIN_X + 46) * k
      const col = RANK_COLOR[s.place - 1] ?? '#7ec8ff'
      if (s.place <= 3) {
        const halo = g.createRadialGradient(mx, ty, 0, mx, ty, mr * 2.2)
        halo.addColorStop(0, col + 'aa')
        halo.addColorStop(1, col + '00')
        g.fillStyle = halo
        g.fillRect(mx - mr * 2.2, ty - mr * 2.2, mr * 4.4, mr * 4.4)
      }
      g.beginPath()
      g.arc(mx, ty, mr, 0, Math.PI * 2)
      g.fillStyle = col
      g.fill()
      g.lineWidth = Math.max(1.5, mr / 6)
      g.strokeStyle = 'rgba(8,12,24,.9)'
      g.stroke()
      g.fillStyle = '#141923'
      g.textAlign = 'center'
      g.font = `${Math.round(mr * 1.15)}px 'Cubic 11', system-ui, sans-serif`
      g.fillText(String(s.place), mx, ty + mr * 0.05)
      g.font = `${Math.round(fs)}px 'Cubic 11', 'PingFang TC', system-ui, sans-serif`
      g.lineWidth = Math.max(2, fs / 5)
    }
  }

  // 第一名衝線的白光
  if (flash > 0.01) {
    g.fillStyle = `rgba(255,250,225,${flash * 0.55})`
    g.fillRect(0, 0, c.width, c.height)
    flash *= Math.pow(0.993, dt)
  }

  if (now - lastEmit > 400) {
    lastEmit = now
    emit('standings', ranked.slice(0, 5).map((s) => ({ id: s.player.id, name: s.player.name, done: isDone(s) })))
  }
})
</script>

<template>
  <div class="arena" :style="{ aspectRatio: `${W} / ${H}` }">
    <canvas ref="el" aria-label="狂點衝刺賽跑道"></canvas>
    <slot />
  </div>
</template>

<style scoped>
.arena {
  position: relative;
  width: 100%;
  overflow: hidden;
  background: #0a1024;
}
.arena canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}
</style>
