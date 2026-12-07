<script setup lang="ts">
/**
 * 障礙賽的手機畫面：角色自動往前跑，點螢幕（或按「跳」）跳過障礙；越貼近障礙起跳，落地後加速越多。
 * 比賽完全在這支手機上進行，跳躍與碰撞都在本地判定；每 0.5 秒回報一次位置給主持畫面。
 */
import { useRouter } from 'vue-router'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { AvatarActor, drawAvatar, preloadAvatar } from '../avatar'
import CreditsFooter from '../components/CreditsFooter.vue'
import RaceBoard from '../components/RaceBoard.vue'
import { useRafLoop } from '../composables/useRafLoop'
import { useWakeLock } from '../composables/useWakeLock'
import { ApiError, ERROR_TEXT, getApi } from '../lib/api'
import { getGameApi, type GamePlayer } from '../lib/game'
import { LENGTH, RunnerSim, buildCourse, formatMs, getRaceApi, type RaceApi, type RaceResult, type RaceState } from '../lib/race'
import { createRaceBackdrop, drawLine, drawObstacle } from '../scene/race'
import { readJson, writeJson } from '../lib/storage'

const props = defineProps<{ id: string }>()
const router = useRouter()

// 比賽中螢幕不要自動休眠
useWakeLock()

const W = 384
const H = 216
const TRACK_TOP = 64
/** 角色腳底的地面線，與角色在畫面上的左右位置 */
const GROUND = 178
const PLAYER_X = 96
/** 30 人每 0.5 秒回報一次約每秒 60 則，加上跳躍仍在 Realtime 免費方案每秒 100 則的上限內 */
const SEND_MS = 500
/** 跑完後偶爾再送一次，讓後來才打開的主持畫面也知道 */
const HEARTBEAT_MS = 3000
const HAPPY = 0
const SAD = 5

let rapi: RaceApi | null = null
const me = shallowRef<GamePlayer | null>(null)
const race = shallowRef<RaceState | null>(null)
const load = ref<'loading' | 'ready' | 'missing' | 'error'>('loading')
const err = ref('')
const offset = ref(0)
const results = shallowRef<RaceResult[]>([])

// 畫面上的數字（只在變動時更新，不用每幀重繪）
const timeText = ref('0:00.0')
const hits = ref(0)
const countdown = ref<string | null>(null)
const finishMs = ref<number | null>(null)
/** 貼近起跳成功時跳出來的字（n 用來重播動畫） */
const praise = ref<{ text: string; n: number } | null>(null)
const myRow = computed(() => results.value.find((r) => r.id === me.value?.id) ?? null)

// 進度存在 sessionStorage：比賽中重新整理頁面可以接著跑
const SAVE_KEY = `xmas-runner:race:${props.id}`
const session = () => sessionStorage

let sim: RunnerSim | null = null
let simKey = ''
const actor = new AvatarActor()
let ready = false
let lastT: number | null = null
let lastSentAt = 0
/** 載入時伺服器上已經有的成績（跑完後重新整理頁面） */
let savedMs: number | null = null

/** 場次換狀態（等待 → 起跑）時重新開始 */
function ensureSim(r: RaceState) {
  const key = `${r.seed}:${r.startsAt ?? 'waiting'}`
  if (key === simKey) return
  simKey = key
  sim = new RunnerSim(buildCourse(r.seed))
  lastT = null
  if (r.status !== 'running') return
  if (savedMs !== null) {
    sim.d = LENGTH
    sim.finishMs = savedMs
    return
  }
  const saved = readJson<{ key: string; d: number; hits: number; ms?: number }>(SAVE_KEY, session)
  if (saved?.key !== key) return
  if (typeof saved.ms === 'number') {
    // 已經跑完但成績沒送出去（例如斷線後重新整理）：用當時量到的時間重送，不重跑
    sim.d = LENGTH
    sim.hits = saved.hits
    sim.finishMs = saved.ms
    finishMs.value = saved.ms
    submit(saved.ms)
    return
  }
  sim.restore(saved.d, saved.hits)
}
/** 存下目前進度，重新整理頁面後可以接著跑 */
function saveProgress() {
  if (sim) writeJson(SAVE_KEY, { key: simKey, d: sim.d, hits: sim.hits, ms: sim.finishMs ?? undefined }, session)
}

function onState(r: RaceState) {
  const prev = race.value
  race.value = r
  if (r.status !== 'finished') ensureSim(r)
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
    // 狂點衝刺賽共用場次表：導到它自己的畫面
    if (r.kind === 'sprint') {
      router.replace({ name: 'sprint', params: { id: props.id } })
      return
    }
    me.value = { id: mine.id, name: mine.name, avatar: mine.avatar }
    offset.value = off
    preloadAvatar(mine.avatar).then(() => (ready = true), () => {})
    if (r.status !== 'finished') {
      // 直接開網址（例如重新整理）也確保已加入；載入途中比賽剛好結束就略過，接著會收到結束的狀態並顯示成績
      await rapi.join(r.code).catch((e) => {
        if (!(e instanceof ApiError && e.code === 'game_not_found')) throw e
      })
      results.value = await rapi.results(props.id)
      savedMs = myRow.value?.ms ?? null
      finishMs.value = savedMs
    }
    load.value = 'ready'
    // 先用剛讀到的狀態顯示，不必等 Realtime 連上（連不上時也不會一直空白）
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

/** 比賽時間：起跑後的毫秒（倒數時為負）；還沒開始時用本機時間，只能原地練習跳 */
function clock(now: number): number {
  const r = race.value
  return r?.status === 'running' && r.startsAt !== null ? Date.now() + offset.value - r.startsAt : now
}

function jump() {
  const mine = me.value
  if (!sim || !mine || !rapi || race.value?.status === 'finished') return
  if (!sim.jump(clock(performance.now()))) return
  actor.jump()
  // 等待時的練習跳只在自己手機上，不送出：避免大家狂點時塞爆 Realtime 的訊息量
  if (race.value?.status === 'running') rapi.sendJump(props.id, mine.id)
}

// 送出成績；斷線就隔一下重送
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

const canvasEl = ref<HTMLCanvasElement>()
let backdrop: ReturnType<typeof createRaceBackdrop> | null = null

useRafLoop((now, dt) => {
  const ctx = canvasEl.value?.getContext('2d')
  const r = race.value
  const mine = me.value
  if (!ctx || !r || !mine || !sim || r.status === 'finished') return
  backdrop ??= createRaceBackdrop(W, H, TRACK_TOP)

  const running = r.status === 'running' && r.startsAt !== null
  const t = clock(now)
  if (running && sim.finishMs === null) {
    // 切到背景再回來時不補跑中間那段（時間照算，等於停在原地）
    const from = lastT === null || t - lastT > 250 || t < lastT ? t - dt : lastT
    const ev = sim.advance(from, t)
    if (ev.hit) {
      actor.emote(SAD, now)
      navigator.vibrate?.(60)
      lastSentAt = 0
    } else if (ev.boost >= 0.4) {
      praise.value = { text: ev.boost >= 0.8 ? '完美！' : '漂亮！', n: (praise.value?.n ?? 0) + 1 }
    }
    if (sim.finishMs !== null) {
      finishMs.value = sim.finishMs
      actor.emote(HAPPY, now)
      actor.jump()
      lastSentAt = 0
      saveProgress()
      submit(sim.finishMs)
    }
  }
  lastT = t

  const stumbling = running && sim.stumbling(t)
  const mode = running && t > 0 && sim.finishMs === null && !stumbling ? 'run' : 'idle'
  if (actor.mode !== mode) actor.setMode(mode)
  actor.update(dt)

  if (running && t > 0 && rapi && now - lastSentAt > (sim.finishMs === null ? SEND_MS : HEARTBEAT_MS)) {
    lastSentAt = now
    rapi.sendPos(props.id, mine.id, sim.d, sim.hits, stumbling)
    saveProgress()
  }

  // ---------- 畫面上的數字 ----------
  hits.value = sim.hits
  countdown.value = !running ? null : t < 0 ? String(Math.ceil(-t / 1000)) : t < 900 ? 'GO!' : null
  const shown = sim.finishMs ?? (running ? Math.max(0, t) : 0)
  timeText.value = sim.finishMs !== null ? formatMs(shown) : formatMs(Math.floor(shown / 100) * 100).slice(0, -1)

  // ---------- 場景 ----------
  const cam = Math.round(sim.d - PLAYER_X)
  backdrop(ctx, cam)
  drawLine(ctx, 10 - cam, TRACK_TOP + 3, H, false)
  drawLine(ctx, LENGTH - 6 - cam, TRACK_TOP + 3, H, true)
  sim.course.forEach((o, i) => {
    if (o.x + o.w > cam - 16 && o.x < cam + W + 16) drawObstacle(ctx, o, o.x - cam, GROUND, sim!.knocked.has(i))
  })
  ctx.fillStyle = 'rgba(10,20,40,.28)'
  ctx.fillRect(PLAYER_X - 8, GROUND, 16, 2)
  // 加速中：身後的速度線
  if (running && sim.boosting(t)) {
    ctx.fillStyle = 'rgba(255,241,184,.85)'
    for (let i = 0; i < 4; i++) {
      const len = 10 + ((i * 7 + Math.floor(now / 60)) % 3) * 6
      ctx.fillRect(PLAYER_X - 16 - len - ((Math.floor(now / 40) + i * 5) % 8), GROUND - 34 + i * 9 - Math.round(sim.height(t)), len, 1)
    }
  }
  // 跌倒時閃爍
  if (ready && !(stumbling && Math.floor(now / 90) % 2)) {
    drawAvatar(ctx, mine.avatar, actor.pose(now, mine.avatar.face), PLAYER_X, GROUND - sim.height(t), { shadow: false })
  }

  // 進度條：畫在天空的位置
  const bw = W - 48
  ctx.fillStyle = 'rgba(20,25,35,.72)'
  ctx.fillRect(22, 8, bw + 4, 8)
  ctx.fillStyle = '#f0c44d'
  ctx.fillRect(24, 10, Math.round((sim.d / LENGTH) * bw), 4)
  ctx.fillStyle = '#fbf8ef'
  ctx.fillRect(24 + bw - 2, 7, 2, 10)
})

function onKey(e: KeyboardEvent) {
  if (e.repeat || (e.key !== ' ' && e.key !== 'ArrowUp')) return
  e.preventDefault()
  jump()
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <main class="wrap">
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
          <template v-else>這次沒有跑到終點，下一場再來！</template>
        </div>
        <RaceBoard :rows="results" :me-id="me?.id" class="board" />
        <RouterLink to="/lobby" class="back">← 回到大廳</RouterLink>
        <CreditsFooter class="credits" />
      </template>

      <template v-else>
        <header class="bar">
          <span class="code">{{ race.code }}</span>
          <span class="hits">撞到 {{ hits }} 次</span>
          <span class="timer">{{ timeText }}</span>
        </header>

        <div class="course" @pointerdown.prevent="jump" @contextmenu.prevent>
          <canvas ref="canvasEl" class="pixel" :width="W" :height="H" aria-label="障礙賽跑道"></canvas>
          <div v-if="countdown" :key="countdown" class="countdown" aria-live="assertive">{{ countdown }}</div>
          <div v-if="praise" :key="praise.n" class="praise">{{ praise.text }}</div>
        </div>

        <p class="status-line" aria-live="polite">
          <template v-if="finishMs !== null">
            完賽！時間 <b>{{ formatMs(finishMs) }}</b>
            <template v-if="myRow?.rank">，目前第 <b>{{ myRow.rank }}</b> 名</template>
          </template>
          <template v-else-if="race.status === 'waiting'">等待主持人開始<span class="cursor">…</span>先練習跳吧！</template>
          <template v-else>越貼近障礙起跳，落地後加速越多！</template>
        </p>

        <button class="btn jump" type="button" :disabled="finishMs !== null" @pointerdown.prevent="jump" @contextmenu.prevent>跳</button>
      </template>
    </template>
  </main>
</template>

<style scoped>
.wrap {
  max-width: 720px;
  margin: 0 auto;
  padding: 16px 16px 32px;
  /* 連點時不要選取文字、放大畫面或跳出選單 */
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
  touch-action: manipulation;
}
.bar {
  display: flex;
  align-items: center;
  gap: 12px;
  color: var(--title);
  text-shadow: var(--text-outline);
  min-height: 44px;
}
.code {
  padding: 3px 12px;
  background: rgba(20, 27, 38, 0.9);
  color: var(--gold);
  border: 1px solid var(--gold-border);
  border-radius: 2px;
  text-shadow: none;
  letter-spacing: 0.12em;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
}
.hits {
  flex: 1;
}
.timer {
  font-size: 28px;
  color: var(--gold);
  font-variant-numeric: tabular-nums;
}
.course {
  position: relative;
  margin-top: 10px;
  aspect-ratio: 384 / 216;
  overflow: hidden;
  background: var(--track);
  border-radius: 2px;
  touch-action: none;
  box-shadow:
    0 0 0 2px var(--outline),
    0 0 0 4px var(--gold-border),
    0 0 0 6px var(--outline),
    0 12px 28px -6px rgba(10, 16, 26, 0.45);
}
.course canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}
.countdown {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: clamp(72px, 26vw, 180px);
  color: var(--gold);
  text-shadow: var(--text-outline), 0 0 30px var(--gold-glow);
  animation: pop 0.9s ease-out both;
  pointer-events: none;
}
@keyframes pop {
  from {
    transform: scale(1.6);
    opacity: 0;
  }
  25% {
    transform: scale(1);
    opacity: 1;
  }
  to {
    opacity: 0.25;
  }
}
.praise {
  position: absolute;
  left: 25%;
  top: 34%;
  transform: translateX(-50%);
  font-size: clamp(18px, 6vw, 40px);
  color: var(--gold-hi);
  text-shadow: var(--text-outline);
  white-space: nowrap;
  animation: rise 0.8s ease-out both;
  pointer-events: none;
}
@keyframes rise {
  from {
    opacity: 0;
    transform: translate(-50%, 30%) scale(0.7);
  }
  20% {
    opacity: 1;
    transform: translate(-50%, 0) scale(1);
  }
  to {
    opacity: 0;
    transform: translate(-50%, -90%) scale(1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .countdown {
    animation: none;
  }
  .praise {
    animation-name: none;
    opacity: 0;
  }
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
/* 整個下半部都是跳躍鍵，不用看也按得到 */
.jump {
  display: block;
  width: 100%;
  height: clamp(140px, 34vh, 320px);
  margin-top: 16px;
  font-size: 48px;
  touch-action: none;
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
