<script setup lang="ts">
/**
 * 障礙賽的主持畫面：所有跑者在同一條跑道上的橫向卷軸，鏡頭跟著領先的人。
 * 位置來自各手機的回報（約每 0.5 秒一次），兩次回報之間依跑步速度推算，看起來才連續。
 * 每個人一條跑道，各自的跑道上都有同一組障礙。跑道斜著排（越遠的越往右），大家並排時才不會疊成一直線。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AvatarActor, drawAvatar, preloadAvatar } from '../avatar'
import { useRafLoop } from '../composables/useRafLoop'
import { LENGTH, SPEED, buildCourse, jumpHeight, type RaceResult, type RaceState } from '../lib/race'
import { createRaceBackdrop, drawLine, drawObstacle } from '../scene/race'

const props = defineProps<{
  race: RaceState
  players: RaceResult[]
  /** 伺服器時間 − 本機時間（ms） */
  offset: number
}>()
const emit = defineEmits<{
  /** 目前的排名（約每 0.4 秒一次） */
  standings: [rows: { id: string; name: string; done: boolean }[]]
  /** 收到不在名單上的人的回報（剛加入），請父層重新抓名單 */
  unknown: []
}>()

const W = 480
const H = 240
const TRACK_TOP = 70
/** 腳底可以站的範圍 */
const Y_MIN = TRACK_TOP + 40
const Y_MAX = H - 8
/** 每往遠處 1 px，畫面上往右偏移的距離 */
const SHEAR = 0.9
const shift = (y: number) => (Y_MAX - y) * SHEAR
/** 小地圖左右留白 */
const MAP_PAD = 34
const HAPPY = 0
const SAD = 5

const canvasEl = ref<HTMLCanvasElement>()
const labelsEl = ref<HTMLCanvasElement>()

interface Runner {
  player: RaceResult
  actor: AvatarActor
  ready: boolean
  y: number
  /** 畫面上的位置 */
  d: number
  /** 最後一次回報的位置、時間（0 表示還沒收到）與狀態 */
  rd: number
  rt: number
  stumbling: boolean
  hits: number
  knocked: Set<number>
  jumpAt: number
  cheerAt: number
}

let course = buildCourse(props.race.seed)
watch(
  () => props.race.seed,
  (seed) => (course = buildCourse(seed)),
)

let runners: Runner[] = []
watch(
  () => props.players,
  (players) => {
    const old = new Map(runners.map((s) => [s.player.id, s]))
    // 依 id 排序決定跑道，名次變動時不會換道
    const sorted = [...players].sort((a, b) => a.id.localeCompare(b.id))
    runners = sorted.map((p, i) => {
      const y = Y_MIN + (sorted.length === 1 ? 0.5 : i / (sorted.length - 1)) * (Y_MAX - Y_MIN)
      const prev = old.get(p.id)
      if (prev) {
        prev.player = p
        prev.y = y
        return prev
      }
      const s: Runner = { player: p, actor: new AvatarActor(), ready: false, y, d: 0, rd: 0, rt: 0, stumbling: false, hits: 0, knocked: new Set(), jumpAt: -Infinity, cheerAt: 0 }
      preloadAvatar(p.avatar).then(() => (s.ready = true), () => {})
      return s
    })
  },
  { immediate: true },
)

/** 不在名單上的人上次要求重抓名單的時間 */
const askedAt = new Map<string, number>()
/** 手機回報的位置 */
function report(playerId: string, d: number, hits: number, stumbling: boolean) {
  const now = performance.now()
  const s = runners.find((x) => x.player.id === playerId)
  if (!s) {
    // 同一個人每 5 秒最多要求重抓一次名單（不在名單上的人會一直回報，不能每次都重抓）
    if (now - (askedAt.get(playerId) ?? -Infinity) < 5000) return
    askedAt.set(playerId, now)
    return emit('unknown')
  }
  if (hits > s.hits) {
    // 剛撞到：把離他最近的障礙畫成倒下
    let best = -1
    course.forEach((o, i) => {
      if (Math.abs(o.x - d) < 60 && (best < 0 || Math.abs(o.x - d) < Math.abs(course[best].x - d))) best = i
    })
    if (best >= 0) s.knocked.add(best)
    s.actor.emote(SAD, now)
  }
  s.hits = hits
  s.rd = d
  s.rt = now
  s.stumbling = stumbling
}
function jump(playerId: string) {
  const s = runners.find((x) => x.player.id === playerId)
  if (!s) return
  s.actor.jump()
  s.jumpAt = performance.now()
}
defineExpose({ report, jump })

// ---------- 疊加層（名字與小地圖，用螢幕解析度畫） ----------
let ro: ResizeObserver | undefined
let k = 1
function syncLabelSize() {
  const el = labelsEl.value
  if (!el) return
  const dpr = window.devicePixelRatio || 1
  el.width = Math.round(el.clientWidth * dpr)
  el.height = Math.round(el.clientHeight * dpr)
  k = el.width / W
}
onMounted(() => {
  if (!labelsEl.value) return
  ro = new ResizeObserver(syncLabelSize)
  ro.observe(labelsEl.value)
})
onBeforeUnmount(() => ro?.disconnect())

let backdrop: ReturnType<typeof createRaceBackdrop> | null = null
let cam = -W * 0.14
let lastEmit = 0

const isDone = (s: Runner) => s.player.ms !== null || s.rd >= LENGTH

useRafLoop((now, dt) => {
  const ctx = canvasEl.value?.getContext('2d')
  if (!ctx) return
  backdrop ??= createRaceBackdrop(W, H, TRACK_TOP)

  const r = props.race
  const t = r.startsAt === null ? -1 : Date.now() + props.offset - r.startsAt
  const live = r.status !== 'waiting' && t > 0

  // ---------- 推算每個人的位置 ----------
  let focus = 0
  let anyRunning = false
  for (const s of runners) {
    const done = isDone(s)
    let est = 0
    if (live) {
      if (done) est = LENGTH + 22 + (((s.player.rank ?? 1) - 1) % 8) * 16
      else if (s.rt === 0) est = SPEED * Math.min(t, 1000)
      else est = s.stumbling ? s.rd : Math.min(LENGTH, s.rd + SPEED * Math.min(now - s.rt, 1500))
    }
    const before = s.d
    if (est > s.d) s.d += Math.min(est - s.d, SPEED * 2.2 * dt)
    else if (s.d - est > 30) s.d = est
    const mode = s.d - before > 0.01 ? 'run' : 'idle'
    if (s.actor.mode !== mode) s.actor.setMode(mode)
    s.actor.update(dt)
    if (done && mode === 'idle' && now > s.cheerAt) {
      // 完賽的人在終點後面慶祝
      if (s.cheerAt) {
        s.actor.jump()
        s.actor.emote(HAPPY, now)
      }
      s.cheerAt = now + 1500 + Math.random() * 2000
    }
    if (!done) {
      focus = Math.max(focus, s.d)
      anyRunning = true
    }
  }

  // ---------- 鏡頭：領先的人在畫面中間偏右，終點線出現後停住 ----------
  const target = live ? Math.min(Math.max((anyRunning ? focus : LENGTH) - W * 0.58, -W * 0.14), LENGTH - W * 0.5) : -W * 0.14
  cam += (target - cam) * Math.min(1, dt * 0.004)
  const cx = Math.round(cam)

  // ---------- 場景 ----------
  backdrop(ctx, cx)
  drawLine(ctx, 10 - cx + shift(H), TRACK_TOP + 3, H, false, SHEAR)
  drawLine(ctx, LENGTH - 6 - cx + shift(H), TRACK_TOP + 3, H, true, SHEAR)
  const visible = course.flatMap((o, i) => (o.x + o.w > cx - 16 - shift(Y_MIN) && o.x < cx + W + 16 ? [{ o, i }] : []))
  const order = runners.filter((s) => s.ready).sort((a, b) => a.y - b.y)
  for (const s of order) {
    for (const { o, i } of visible) drawObstacle(ctx, o, o.x - cx + shift(s.y), s.y, s.knocked.has(i))
    const sx = s.d - cx + shift(s.y)
    if (sx < -24) continue
    ctx.fillStyle = 'rgba(10,20,40,.28)'
    ctx.fillRect(Math.round(sx) - 8, Math.round(s.y), 16, 2)
    // 跌倒時閃爍
    if (s.stumbling && !isDone(s) && Math.floor(now / 90) % 2) continue
    drawAvatar(ctx, s.player.avatar, s.actor.pose(now, s.player.avatar.face), sx, s.y - jumpHeight(now - s.jumpAt), { shadow: false })
  }

  // ---------- 排名 ----------
  const ranked = [...runners].sort((a, b) => {
    const da = isDone(a)
    const db = isDone(b)
    if (da !== db) return da ? -1 : 1
    if (da) return (a.player.ms ?? Infinity) - (b.player.ms ?? Infinity)
    return b.d - a.d
  })
  if (now - lastEmit > 400) {
    lastEmit = now
    emit('standings', ranked.slice(0, 5).map((s) => ({ id: s.player.id, name: s.player.name, done: isDone(s) })))
  }

  // ---------- 名字與小地圖 ----------
  const lctx = labelsEl.value?.getContext('2d')
  if (!lctx) return
  lctx.clearRect(0, 0, lctx.canvas.width, lctx.canvas.height)
  lctx.lineJoin = 'round'
  lctx.lineWidth = Math.max(2, k)
  lctx.strokeStyle = 'rgba(15,21,28,.85)'
  // 每個人都標名字。人少時寫在腳下；人多時跑道排得很密，改寫在角色右側、腳的高度，
  // 字級也縮到不超過跑道間距，斜排在起跑線時才不會疊在一起
  const dense = runners.length > 12
  const gap = runners.length > 1 ? (Y_MAX - Y_MIN) / (runners.length - 1) : Infinity
  const size = dense ? Math.max(9, Math.min(6 * k, gap * k * 1.05)) : Math.max(12, 6 * k)
  lctx.font = `${Math.round(size)}px 'Cubic 11', 'PingFang TC', system-ui, sans-serif`
  const leader = ranked[0]
  for (const s of order) {
    const sx = s.d - cx + shift(s.y)
    lctx.fillStyle = s === leader && live ? '#ffcd75' : '#fff'
    let text = s.player.name
    let x: number
    let y: number
    if (sx < 6) {
      // 落在畫面外：在左邊標出名字
      text = `◀ ${text}`
      lctx.textAlign = 'left'
      x = 3 * k
      y = dense ? s.y * k : (s.y - 7) * k
    } else if (dense) {
      lctx.textAlign = 'left'
      x = (sx + 7) * k
      y = s.y * k
    } else {
      lctx.textAlign = 'center'
      x = sx * k
      y = (s.y + 3) * k
    }
    lctx.textBaseline = dense ? 'middle' : 'top'
    lctx.strokeText(text, x, y)
    lctx.fillText(text, x, y)
  }

  // 小地圖：整條賽道與每個人的位置
  const mx0 = MAP_PAD * k
  const mw = (W - MAP_PAD * 2) * k
  const my = 12 * k
  lctx.fillStyle = 'rgba(20,25,35,.72)'
  lctx.fillRect(mx0 - 4 * k, my - 4 * k, mw + 8 * k, 8 * k)
  lctx.fillStyle = 'rgba(240,196,77,.75)'
  lctx.fillRect(mx0, my - 0.5 * k, mw, k)
  lctx.fillStyle = '#fbf8ef'
  lctx.fillRect(mx0 + mw - k, my - 3 * k, 2 * k, 6 * k)
  for (const s of [...ranked].reverse()) {
    const x = mx0 + (Math.min(LENGTH, Math.max(0, s.d)) / LENGTH) * mw
    lctx.beginPath()
    lctx.arc(x, my, (s === leader ? 2.6 : 2) * k, 0, Math.PI * 2)
    lctx.fillStyle = s === leader ? '#f0c44d' : '#fbf8ef'
    lctx.fill()
    lctx.stroke()
  }
})
</script>

<template>
  <div class="scroller" :style="{ aspectRatio: `${W} / ${H}` }">
    <canvas ref="canvasEl" class="pixel" :width="W" :height="H" aria-label="障礙賽跑道"></canvas>
    <canvas ref="labelsEl" class="labels" aria-hidden="true"></canvas>
    <slot />
  </div>
</template>

<style scoped>
.scroller {
  position: relative;
  width: 100%;
  overflow: hidden;
  background: var(--track);
}
.scroller canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}
</style>
