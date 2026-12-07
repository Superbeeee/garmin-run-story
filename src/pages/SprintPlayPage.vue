<script setup lang="ts">
/**
 * 狂點衝刺賽的手機畫面：狂點中間的光球，點滿 TAPS 下就衝線。
 * 點擊在這支手機上計算，約每 0.4 秒回報一次進度給主持畫面。
 * 每一下都有光圈、星星與「+1」；點得夠快進入狂熱模式，整個畫面變金色。
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import AvatarPortrait from '../components/AvatarPortrait.vue'
import ConfettiLayer from '../components/ConfettiLayer.vue'
import CreditsFooter from '../components/CreditsFooter.vue'
import RaceBoard from '../components/RaceBoard.vue'
import { useRafLoop } from '../composables/useRafLoop'
import { useWakeLock } from '../composables/useWakeLock'
import { ApiError, ERROR_TEXT, getApi } from '../lib/api'
import { getGameApi, type GamePlayer } from '../lib/game'
import { formatMs, getRaceApi, type RaceApi, type RaceResult, type RaceState } from '../lib/race'
import { isMuted, setMuted, sfxBeep, sfxChime, sfxFever, sfxPop } from '../lib/sfx'
import { FEVER_RATE, TAPS, TapCounter } from '../lib/sprint'
import { readJson, writeJson } from '../lib/storage'

const props = defineProps<{ id: string }>()

useWakeLock()

/** 回報進度的間隔：40 人每 0.4 秒約每秒 100 則以內 */
const SEND_MS = 400
const HEARTBEAT_MS = 3000
const MILESTONES: Record<number, string> = { 30: '衝啊！', 60: '過半了！', 90: '最後 30 下！', 110: '快到了！！' }

let rapi: RaceApi | null = null
const me = shallowRef<GamePlayer | null>(null)
const race = shallowRef<RaceState | null>(null)
const load = ref<'loading' | 'ready' | 'missing' | 'error'>('loading')
const err = ref('')
const offset = ref(0)
const results = shallowRef<RaceResult[]>([])
const myRow = computed(() => results.value.find((r) => r.id === me.value?.id) ?? null)

const counter = new TapCounter()
const taps = ref(0)
const rate = ref(0)
const fever = ref(false)
const timeText = ref('0:00.0')
const countdown = ref<string | null>(null)
const finishMs = ref<number | null>(null)
/** 跳出來的大字（n 用來重播動画） */
const shout = ref<{ text: string; n: number; warn?: boolean } | null>(null)
const progress = computed(() => Math.min(1, taps.value / TAPS))
const running = computed(() => race.value?.status === 'running' && race.value.startsAt !== null)
const sfxOn = ref(!isMuted())
function toggleSfx() {
  sfxOn.value = !sfxOn.value
  setMuted(!sfxOn.value)
}

// 進度存在 sessionStorage：比賽中重新整理頁面可以接著點
const SAVE_KEY = `xmas-runner:sprint:${props.id}`
const session = () => sessionStorage
let runKey = ''
let savedMs: number | null = null
let lastSentAt = 0

/** 比賽時間：起跑後的毫秒（倒數時為負）；還沒開始時為 null */
function clock(): number | null {
  const r = race.value
  return r?.status === 'running' && r.startsAt !== null ? Date.now() + offset.value - r.startsAt : null
}

/** 場次換狀態（等待 → 起跑）時重新開始 */
function ensureRun(r: RaceState) {
  const key = `${r.startsAt ?? 'waiting'}`
  if (key === runKey) return
  runKey = key
  counter.reset()
  finishMs.value = null
  if (r.status !== 'running') return
  if (savedMs !== null) {
    counter.taps = TAPS
    counter.finishMs = savedMs
    finishMs.value = savedMs
    return
  }
  const saved = readJson<{ key: string; taps: number; ms?: number }>(SAVE_KEY, session)
  if (saved?.key !== key) return
  if (typeof saved.ms === 'number') {
    // 已經衝線但成績沒送出去：用當時量到的時間重送
    counter.taps = TAPS
    counter.finishMs = saved.ms
    finishMs.value = saved.ms
    submit(saved.ms)
    return
  }
  counter.restore(saved.taps)
}
function saveProgress() {
  writeJson(SAVE_KEY, { key: runKey, taps: counter.taps, ms: counter.finishMs ?? undefined }, session)
}

function onState(r: RaceState) {
  const prev = race.value
  race.value = r
  if (r.status !== 'finished') ensureRun(r)
  else if (prev?.status !== 'finished') rapi?.results(props.id).then((rows) => (results.value = rows), () => {})
}

let unwatch: (() => void) | null = null
onMounted(async () => {
  try {
    rapi = await getRaceApi()
    const [mine, off, r] = await Promise.all([(await getApi()).getMine(), (await getGameApi()).clockOffset(), rapi.getRace(props.id)])
    if (!mine || !r) {
      load.value = 'missing'
      return
    }
    me.value = { id: mine.id, name: mine.name, avatar: mine.avatar }
    offset.value = off
    if (r.status !== 'finished') {
      await rapi.join(r.code).catch((e) => {
        if (!(e instanceof ApiError && e.code === 'game_not_found')) throw e
      })
      results.value = await rapi.results(props.id)
      savedMs = myRow.value?.ms ?? null
    }
    load.value = 'ready'
    onState(r)
    unwatch = rapi.watch(props.id, { state: onState })
  } catch (e) {
    err.value = e instanceof ApiError ? ERROR_TEXT[e.code] : ERROR_TEXT.network
    load.value = 'error'
  }
})
onBeforeUnmount(() => {
  unwatch?.()
  clearTimeout(submitTimer)
})

let submitTimer = 0
async function submit(ms: number, tries = 0) {
  if (!rapi) return
  try {
    await rapi.submitResult(props.id, ms)
    results.value = await rapi.results(props.id)
  } catch (e) {
    if (e instanceof ApiError && e.code !== 'network') return
    if (tries < 6) submitTimer = window.setTimeout(() => submit(ms, tries + 1), 1500)
  }
}

// ---------- 點擊 ----------
const orbEl = ref<HTMLElement>()
const confetti = ref<InstanceType<typeof ConfettiLayer>>()
let falseStartAt = 0

function say(text: string, warn = false) {
  shout.value = { text, n: (shout.value?.n ?? 0) + 1, warn }
}

function tap(x: number, y: number) {
  const r = race.value
  if (!r || r.status === 'finished' || counter.finishMs !== null) return
  const t = clock()
  if (t !== null && t < 0) {
    // 倒數中：偷跑不算
    if (performance.now() - falseStartAt > 700) {
      falseStartAt = performance.now()
      say('偷跑！等 GO！', true)
      orbEl.value?.animate([{ transform: 'translateX(-10px)' }, { transform: 'translateX(10px)' }, { transform: 'none' }], { duration: 220 })
      navigator.vibrate?.([40, 40, 40])
    }
    return
  }
  // 等待開始時是練習：點滿就重來
  if (t === null && counter.taps >= TAPS - 1) counter.reset()
  if (!counter.tap(t ?? performance.now())) return
  taps.value = counter.taps
  orbEl.value?.animate([{ transform: 'scale(.9)' }, { transform: 'scale(1.04)' }, { transform: 'scale(1)' }], { duration: 160, easing: 'ease-out' })
  burst(x, y, counter.taps % 10 === 0)
  navigator.vibrate?.(8)
  if (sfxOn.value) sfxPop(counter.taps / TAPS)
  if (t === null) return
  const m = MILESTONES[counter.taps]
  if (m) say(m)
  if (counter.finishMs !== null) {
    finishMs.value = counter.finishMs
    lastSentAt = 0
    saveProgress()
    submit(counter.finishMs)
    confetti.value?.burst(300)
    navigator.vibrate?.([80, 60, 160])
    if (sfxOn.value) sfxChime()
  }
}
function onPointer(e: PointerEvent) {
  tap(e.clientX, e.clientY)
}
function onKey(e: KeyboardEvent) {
  if (e.repeat || (e.key !== ' ' && e.key !== 'Enter')) return
  e.preventDefault()
  const b = orbEl.value?.getBoundingClientRect()
  tap(b ? b.left + b.width / 2 : innerWidth / 2, b ? b.top + b.height / 2 : innerHeight / 2)
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

// ---------- 特效畫布（全螢幕、不擋點擊） ----------
const fxEl = ref<HTMLCanvasElement>()
interface Fx {
  kind: 'ring' | 'star' | 'dot' | 'text'
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
  size: number
  color: string
  rot: number
  text?: string
}
let fx: Fx[] = []
const HUES = ['#ffe066', '#ff7ab8', '#7ad7ff', '#8dffb0', '#ffb36b', '#ffffff']
function add(p: Omit<Fx, 'life'>) {
  if (fx.length < 500) fx.push({ ...p, life: p.max })
}
function burst(x: number, y: number, big: boolean) {
  const hot = fever.value
  add({ kind: 'ring', x, y, vx: 0, vy: 0, max: 420, size: hot ? 70 : 52, color: hot ? '#ffd55a' : '#9fe3ff', rot: 0 })
  const n = (big ? 22 : 7) + (hot ? 6 : 0)
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2
    const v = (big ? 0.35 : 0.22) * (0.5 + Math.random())
    add({
      kind: Math.random() < 0.6 ? 'star' : 'dot',
      x,
      y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v - 0.08,
      max: 500 + Math.random() * 400,
      size: 3 + Math.random() * (big ? 7 : 5),
      color: hot ? (Math.random() < 0.6 ? '#ffd55a' : '#ff8a3d') : HUES[Math.floor(Math.random() * HUES.length)],
      rot: Math.random() * 6,
    })
  }
  add({ kind: 'text', x: x + (Math.random() - 0.5) * 40, y: y - 20, vx: 0, vy: -0.09, max: 650, size: big ? 34 : 22, color: hot ? '#ffd55a' : '#ffffff', rot: 0, text: big ? `${counter.taps}!` : '+1' })
}

let fxK = 1
function syncFx() {
  const c = fxEl.value
  if (!c) return
  fxK = Math.min(2, window.devicePixelRatio || 1)
  c.width = Math.round(innerWidth * fxK)
  c.height = Math.round(innerHeight * fxK)
}
onMounted(() => {
  syncFx()
  window.addEventListener('resize', syncFx)
})
onBeforeUnmount(() => window.removeEventListener('resize', syncFx))

let wasFever = false
useRafLoop((now, dt) => {
  const r = race.value
  const mine = me.value
  const t = clock()

  // ---------- 狀態與數字 ----------
  if (r && r.status !== 'finished') {
    taps.value = counter.taps
    const tt = t ?? now
    rate.value = Math.round(counter.rate(tt) * 10) / 10
    const hot = rate.value >= FEVER_RATE && counter.finishMs === null
    if (hot && !wasFever && t !== null && t > 0) {
      say('FEVER!!')
      if (sfxOn.value) sfxFever()
    }
    wasFever = hot
    fever.value = hot
    const c = t === null ? null : t < 0 ? String(Math.ceil(-t / 1000)) : t < 900 ? 'GO!' : null
    if (c !== countdown.value && c && sfxOn.value && (c === 'GO!' || Number(c) <= 3)) sfxBeep(c === 'GO!')
    countdown.value = c !== null && (c === 'GO!' || Number(c) <= 3) ? c : null
    const shown = counter.finishMs ?? (t !== null ? Math.max(0, t) : 0)
    timeText.value = counter.finishMs !== null ? formatMs(shown) : formatMs(Math.floor(shown / 100) * 100).slice(0, -1)

    if (t !== null && t > 0 && rapi && mine && now - lastSentAt > (counter.finishMs === null ? SEND_MS : HEARTBEAT_MS)) {
      lastSentAt = now
      rapi.sendPos(props.id, mine.id, counter.taps, 0, hot)
      saveProgress()
    }
  }

  // ---------- 特效 ----------
  const c = fxEl.value
  const g = c?.getContext('2d')
  if (!c || !g) return
  g.setTransform(fxK, 0, 0, fxK, 0, 0)
  g.clearRect(0, 0, c.width, c.height)
  // 狂熱中：光球下緣冒火花
  if (fever.value && orbEl.value && Math.random() < dt / 30) {
    const b = orbEl.value.getBoundingClientRect()
    add({ kind: 'dot', x: b.left + Math.random() * b.width, y: b.bottom - b.height * 0.2, vx: (Math.random() - 0.5) * 0.05, vy: -0.12 - Math.random() * 0.12, max: 700, size: 2 + Math.random() * 3, color: Math.random() < 0.5 ? '#ffd55a' : '#ff8a3d', rot: 0 })
  }
  g.globalCompositeOperation = 'lighter'
  fx = fx.filter((p) => {
    p.life -= dt
    if (p.life <= 0) return false
    const u = 1 - p.life / p.max
    p.x += p.vx * dt
    p.y += p.vy * dt
    p.vy += 0.0004 * dt * (p.kind === 'text' ? 0 : 1)
    g.globalAlpha = Math.min(1, (p.life / p.max) * 1.6)
    if (p.kind === 'ring') {
      g.strokeStyle = p.color
      g.lineWidth = 4 * (1 - u) + 1
      g.beginPath()
      g.arc(p.x, p.y, 8 + p.size * Math.sqrt(u), 0, Math.PI * 2)
      g.stroke()
    } else if (p.kind === 'star') {
      p.rot += dt * 0.008
      g.fillStyle = p.color
      g.beginPath()
      for (let i = 0; i < 10; i++) {
        const a = p.rot + (i * Math.PI) / 5
        const rad = i % 2 ? p.size * 0.42 : p.size
        g.lineTo(p.x + Math.cos(a) * rad, p.y + Math.sin(a) * rad)
      }
      g.fill()
    } else if (p.kind === 'dot') {
      g.fillStyle = p.color
      g.beginPath()
      g.arc(p.x, p.y, p.size * (1 - u * 0.5), 0, Math.PI * 2)
      g.fill()
    } else {
      g.globalCompositeOperation = 'source-over'
      g.font = `${Math.round(p.size * (u < 0.15 ? 0.6 + u * 2.7 : 1))}px 'Cubic 11', system-ui, sans-serif`
      g.textAlign = 'center'
      g.lineWidth = 4
      g.strokeStyle = 'rgba(10,14,30,.85)'
      g.strokeText(p.text!, p.x, p.y)
      g.fillStyle = p.color
      g.fillText(p.text!, p.x, p.y)
      g.globalCompositeOperation = 'lighter'
    }
    return true
  })
  g.globalAlpha = 1
  g.globalCompositeOperation = 'source-over'
})
</script>

<template>
  <main class="wrap" :class="{ fever, done: finishMs !== null }">
    <div class="bg" aria-hidden="true"></div>
    <canvas ref="fxEl" class="fx" aria-hidden="true"></canvas>
    <ConfettiLayer ref="confetti" />

    <p v-if="load === 'loading'" class="status-line">讀取中<span class="cursor">…</span></p>
    <section v-else-if="load === 'missing'" class="win notice">
      <p>找不到這場比賽，請回活動專區重新輸入代碼。</p>
      <RouterLink class="btn" to="/play">▶ 輸入代碼</RouterLink>
    </section>
    <section v-else-if="load === 'error'" class="win notice">
      <p>{{ err }}</p>
      <RouterLink class="btn" to="/play">▶ 回活動專區</RouterLink>
    </section>

    <template v-else-if="race">
      <!-- 成績 -->
      <template v-if="race.status === 'finished'">
        <h1 class="title">比賽結束！</h1>
        <div v-if="myRow" class="win mine">
          <template v-if="myRow.ms !== null">
            你是第 <b>{{ myRow.rank }}</b> 名，時間 <b>{{ formatMs(myRow.ms) }}</b>
          </template>
          <template v-else>這次沒有衝到終點，下一場再來！</template>
        </div>
        <RaceBoard :rows="results" :me-id="me?.id" class="board" />
        <RouterLink to="/lobby" class="back">← 回到大廳</RouterLink>
        <CreditsFooter class="credits" />
      </template>

      <template v-else>
        <header class="bar">
          <span class="code">{{ race.code }}</span>
          <span class="mode">{{ running ? '⚡ 衝刺中' : '練習中' }}</span>
          <button class="sfx" type="button" :aria-pressed="sfxOn" :aria-label="sfxOn ? '關掉音效' : '打開音效'" @click="toggleSfx">{{ sfxOn ? '🔊' : '🔇' }}</button>
          <span class="timer">{{ timeText }}</span>
        </header>

        <!-- 進度：角色沿著跑道往終點旗跑 -->
        <div class="track" role="progressbar" :aria-valuenow="taps" aria-valuemin="0" :aria-valuemax="TAPS">
          <div class="fill" :style="{ width: `${progress * 100}%` }"></div>
          <div class="flag" aria-hidden="true"></div>
          <div v-if="me" class="rider" :style="{ left: `${progress * 100}%` }">
            <AvatarPortrait :config="me.avatar" :label="me.name" />
          </div>
        </div>
        <p class="count"><b>{{ taps }}</b> / {{ TAPS }}</p>

        <div class="pad" @pointerdown.prevent="onPointer" @contextmenu.prevent>
          <div ref="orbEl" class="orb" :class="{ finished: finishMs !== null }">
            <i class="halo" aria-hidden="true"></i>
            <i class="spin" aria-hidden="true"></i>
            <span class="orb-label">
              <template v-if="finishMs !== null">FINISH!</template>
              <template v-else-if="countdown">{{ countdown }}</template>
              <template v-else>TAP!</template>
            </span>
          </div>
          <div v-if="shout" :key="shout.n" class="shout" :class="{ warn: shout.warn }">{{ shout.text }}</div>
        </div>

        <div class="meter" aria-live="off">
          <div class="meter-bar"><i :style="{ width: `${Math.min(100, (rate / 12) * 100)}%` }"></i><span class="mark" :style="{ left: `${(FEVER_RATE / 12) * 100}%` }"></span></div>
          <span class="rate">{{ rate.toFixed(1) }} 下/秒</span>
        </div>

        <p class="status-line" aria-live="polite">
          <template v-if="finishMs !== null">
            衝線！時間 <b>{{ formatMs(finishMs) }}</b>
            <template v-if="myRow?.rank">，目前第 <b>{{ myRow.rank }}</b> 名</template>
          </template>
          <template v-else-if="race.status === 'waiting'">等待主持人開始<span class="cursor">…</span>先練習點點看！</template>
          <template v-else-if="fever">狂熱模式！保持下去！</template>
          <template v-else>每秒點 {{ FEVER_RATE }} 下以上進入狂熱模式！</template>
        </p>
      </template>
    </template>
  </main>
</template>

<style scoped>
.wrap {
  position: relative;
  max-width: 560px;
  min-height: 100dvh;
  margin: 0 auto;
  padding: 14px 16px 28px;
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
  touch-action: manipulation;
  /* 讓背景的 z-index: -1 留在這個區塊裡，不會被 body 的底色蓋掉 */
  isolation: isolate;
  /* 光球外圈與跳出來的字超出邊緣時不要產生橫向捲動 */
  overflow-x: clip;
  box-sizing: border-box;
}
/* 背景：深夜藍，狂熱時變成流動的金紅色 */
.bg {
  position: fixed;
  inset: 0;
  z-index: -1;
  background:
    radial-gradient(circle at 50% 58%, rgba(120, 180, 255, 0.35), transparent 55%),
    linear-gradient(180deg, #0a1030 0%, #1a1450 60%, #2b1240 100%);
  transition: filter 0.4s;
}
.bg::after {
  content: '';
  position: absolute;
  inset: -50%;
  opacity: 0;
  background:
    radial-gradient(circle at 50% 50%, rgba(255, 230, 150, 0.9), transparent 30%),
    repeating-conic-gradient(from 0deg at 50% 50%, #ff3d5a 0 15deg, #ff9a2e 15deg 30deg, #ffd23f 30deg 45deg, #ff9a2e 45deg 60deg);
  transition: opacity 0.35s;
  animation: whirl 6s linear infinite;
}
.fever .bg::after {
  opacity: 0.34;
}
@keyframes whirl {
  to {
    transform: rotate(360deg);
  }
}
.fx {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  pointer-events: none;
  z-index: 40;
}
.bar {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  color: var(--title);
  text-shadow: var(--text-outline);
}
.code {
  padding: 3px 12px;
  background: rgba(20, 27, 38, 0.9);
  color: var(--gold);
  border: 1px solid var(--gold-border);
  border-radius: 2px;
  text-shadow: none;
  letter-spacing: 0.12em;
}
.mode {
  flex: 1;
  white-space: nowrap;
  color: #9fe3ff;
}
.fever .mode {
  color: #ffe066;
}
.sfx {
  min-width: 44px;
  min-height: 44px;
  border: 0;
  background: transparent;
  font-size: 20px;
  cursor: pointer;
}
.timer {
  font-size: 26px;
  color: var(--gold);
  font-variant-numeric: tabular-nums;
}
/* 進度跑道 */
.track {
  position: relative;
  height: 18px;
  margin: 40px 18px 0 4px;
  border-radius: 9px;
  background: rgba(10, 16, 40, 0.75);
  box-shadow:
    0 0 0 2px #141923,
    0 0 0 4px rgba(140, 180, 255, 0.5),
    inset 0 2px 6px rgba(0, 0, 0, 0.6);
}
.fill {
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: 9px;
  background: linear-gradient(90deg, #4de0ff, #8d7bff, #ff7ab8);
  box-shadow: 0 0 14px rgba(140, 160, 255, 0.8);
  transition: width 0.12s ease-out;
}
.fever .fill {
  background: linear-gradient(90deg, #ff8a3d, #ffd55a, #fff3c4);
  box-shadow: 0 0 20px rgba(255, 200, 80, 0.95);
}
.flag {
  position: absolute;
  right: -14px;
  top: -26px;
  width: 16px;
  height: 12px;
  background: conic-gradient(#fff 0 25%, #141923 0 50%, #fff 0 75%, #141923 0) 0 0 / 8px 6px;
  box-shadow: 0 0 0 1px #141923;
}
.flag::before {
  content: '';
  position: absolute;
  left: -2px;
  top: 0;
  width: 2px;
  height: 44px;
  background: #e6e6e6;
}
.rider {
  position: absolute;
  bottom: 6px;
  transform: translateX(-50%);
  transition: left 0.12s ease-out;
  pointer-events: none;
}
.rider canvas {
  display: block;
  width: 30px;
  height: auto;
  filter: drop-shadow(0 0 1px #000) drop-shadow(0 3px 4px rgba(0, 0, 0, 0.5));
}
.fever .rider canvas {
  filter: drop-shadow(0 0 1px #000) drop-shadow(0 0 8px rgba(255, 210, 80, 0.95));
}
.count {
  margin: 10px 0 0;
  text-align: center;
  font-size: 18px;
  color: #c9d6ff;
  text-shadow: var(--text-outline);
}
.count b {
  font-weight: normal;
  font-size: 40px;
  color: #fff;
  font-variant-numeric: tabular-nums;
}
.fever .count b {
  color: #ffe066;
  text-shadow:
    var(--text-outline),
    0 0 16px rgba(255, 200, 80, 0.9);
}
/* 光球：整塊區域都可以點 */
.pad {
  position: relative;
  display: grid;
  place-items: center;
  height: clamp(260px, 46vh, 440px);
  margin-top: 4px;
  touch-action: none;
  cursor: pointer;
}
.orb {
  position: relative;
  width: min(62vw, 300px);
  aspect-ratio: 1;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background:
    radial-gradient(circle at 35% 30%, rgba(255, 255, 255, 0.95) 0 6%, transparent 22%),
    radial-gradient(circle at 50% 50%, #8fe9ff 0%, #4f8dff 45%, #3a2aa8 80%, #1d1460 100%);
  box-shadow:
    0 0 0 4px #141923,
    0 0 0 8px rgba(160, 220, 255, 0.85),
    0 0 50px rgba(110, 190, 255, 0.85),
    inset 0 -18px 40px rgba(20, 10, 80, 0.55);
}
.fever .orb {
  background:
    radial-gradient(circle at 35% 30%, rgba(255, 255, 255, 0.95) 0 6%, transparent 22%),
    radial-gradient(circle at 50% 50%, #fff3c4 0%, #ffd55a 40%, #ff8a3d 75%, #b0301c 100%);
  box-shadow:
    0 0 0 4px #141923,
    0 0 0 8px rgba(255, 220, 120, 0.95),
    0 0 80px rgba(255, 170, 60, 0.95),
    inset 0 -18px 40px rgba(120, 20, 0, 0.45);
}
.orb.finished {
  background:
    radial-gradient(circle at 35% 30%, rgba(255, 255, 255, 0.95) 0 6%, transparent 22%),
    radial-gradient(circle at 50% 50%, #d4ffe0 0%, #5ee08a 45%, #1d8a4a 85%, #0f5a2e 100%);
}
.halo {
  position: absolute;
  inset: -16%;
  border-radius: 50%;
  border: 3px solid rgba(160, 220, 255, 0.55);
  animation: breathe 1.6s ease-in-out infinite;
}
.fever .halo {
  border-color: rgba(255, 220, 120, 0.85);
  animation-duration: 0.5s;
}
.spin {
  position: absolute;
  inset: -7%;
  border-radius: 50%;
  background: conic-gradient(from 0deg, transparent 0 70%, rgba(255, 255, 255, 0.85) 85%, transparent 100%);
  mask: radial-gradient(circle, transparent 66%, #000 67%);
  -webkit-mask: radial-gradient(circle, transparent 66%, #000 67%);
  animation: spin 2.4s linear infinite;
}
.fever .spin {
  animation-duration: 0.6s;
}
@keyframes breathe {
  50% {
    transform: scale(1.08);
    opacity: 0.4;
  }
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.orb-label {
  position: relative;
  font-size: clamp(40px, 14vw, 68px);
  color: #fff;
  letter-spacing: 0.04em;
  text-shadow:
    0 0 2px #000,
    0 4px 0 rgba(20, 10, 80, 0.7),
    0 0 20px rgba(255, 255, 255, 0.6);
}
.orb.finished .orb-label {
  font-size: clamp(32px, 11vw, 54px);
}
.shout {
  position: absolute;
  top: 6%;
  left: 50%;
  font-size: clamp(30px, 10vw, 52px);
  white-space: nowrap;
  color: #fff3c4;
  text-shadow:
    0 0 2px #000,
    0 4px 0 #8a5a12,
    0 0 22px rgba(255, 200, 80, 0.9);
  pointer-events: none;
  animation: shout 1.1s cubic-bezier(0.2, 1.5, 0.4, 1) both;
  z-index: 2;
}
.shout.warn {
  color: #ffd0d6;
  text-shadow:
    0 0 2px #000,
    0 4px 0 #7a1020,
    0 0 22px rgba(255, 80, 100, 0.9);
}
@keyframes shout {
  from {
    opacity: 0;
    transform: translateX(-50%) scale(2) rotate(-8deg);
  }
  25% {
    opacity: 1;
    transform: translateX(-50%) scale(1) rotate(-4deg);
  }
  75% {
    opacity: 1;
    transform: translateX(-50%) translateY(-6px) scale(1) rotate(-4deg);
  }
  to {
    opacity: 0;
    transform: translateX(-50%) translateY(-24px) scale(0.9) rotate(-4deg);
  }
}
/* 速度表 */
.meter {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 6px 6px 0;
}
.meter-bar {
  position: relative;
  flex: 1;
  height: 12px;
  border-radius: 6px;
  background: rgba(10, 16, 40, 0.75);
  box-shadow: 0 0 0 2px #141923;
  overflow: hidden;
}
.meter-bar i {
  position: absolute;
  inset: 0 auto 0 0;
  background: linear-gradient(90deg, #4de0ff, #8d7bff);
  transition: width 0.15s;
}
.fever .meter-bar i {
  background: linear-gradient(90deg, #ff8a3d, #ffe066);
  box-shadow: 0 0 12px rgba(255, 210, 80, 0.9);
}
.mark {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: #ffe066;
}
.rate {
  min-width: 6.5em;
  text-align: right;
  color: #c9d6ff;
  font-variant-numeric: tabular-nums;
  text-shadow: var(--text-outline);
}
.fever .rate {
  color: #ffe066;
}
.status-line {
  min-height: 1.6em;
  margin: 14px 0 0;
  text-align: center;
  font-size: 18px;
  color: var(--title);
  text-shadow: var(--text-outline);
}
.status-line b {
  font-weight: normal;
  color: var(--gold);
}
@media (prefers-reduced-motion: reduce) {
  .bg::after,
  .halo,
  .spin {
    animation: none;
  }
  .shout {
    animation-duration: 1.4s;
    animation-timing-function: linear;
  }
}
.notice p {
  margin: 0 0 14px;
}
.mine {
  margin: 16px 0 20px;
  padding: 12px 16px;
  font-size: 18px;
}
.mine b {
  font-weight: normal;
  font-size: 26px;
  color: var(--red);
}
.board {
  margin-top: 8px;
}
.back {
  display: inline-block;
  margin-top: 24px;
  color: var(--title);
  text-shadow: var(--text-outline);
}
.credits {
  margin-top: 32px;
}
</style>
