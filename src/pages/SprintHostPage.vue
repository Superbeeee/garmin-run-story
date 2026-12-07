<script setup lang="ts">
/**
 * 狂點衝刺賽主持畫面（投影用）：代碼、極光跑道、即時排名、衝線橫幅；結束後是頒獎台。
 * 所有人都衝線時自動結束。
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import ConfettiLayer from '../components/ConfettiLayer.vue'
import SprintArena from '../components/SprintArena.vue'
import SprintPodium from '../components/SprintPodium.vue'
import { useBgm } from '../composables/useBgm'
import { useWakeLock } from '../composables/useWakeLock'
import { ApiError, ERROR_TEXT } from '../lib/api'
import { getGameApi } from '../lib/game'
import { formatMs, getRaceApi, type RaceApi, type RaceResult, type RaceState } from '../lib/race'
import { isMuted, setMuted, sfxBeep, sfxChime, sfxFanfare, sfxFinale, sfxRoll } from '../lib/sfx'
import { TAPS } from '../lib/sprint'

const props = defineProps<{ id: string }>()

useWakeLock()

let rapi: RaceApi | null = null
const load = ref<'loading' | 'ready' | 'forbidden' | 'missing' | 'error'>('loading')
const err = ref('')
const race = shallowRef<RaceState | null>(null)
const players = shallowRef<RaceResult[]>([])
const offset = ref(0)
const busy = ref(false)
const arena = ref<InstanceType<typeof SprintArena>>()
const confetti = ref<InstanceType<typeof ConfettiLayer>>()
const standings = shallowRef<{ id: string; name: string; done: boolean }[]>([])
const doneCount = computed(() => players.value.filter((p) => p.ms !== null).length)

const message = (e: unknown) => (e instanceof ApiError ? ERROR_TEXT[e.code] : ERROR_TEXT.network)

async function refreshPlayers() {
  if (!rapi) return
  players.value = await rapi.results(props.id).catch(() => players.value)
}

// 起跑後經過的時間（倒數時為負）
const elapsed = ref<number | null>(null)
let lastBeep = ''
const tick = () => {
  const r = race.value
  elapsed.value = r?.status === 'running' && r.startsAt !== null ? Date.now() + offset.value - r.startsAt : null
  const c = countdown.value
  if (c && c !== lastBeep && sfxOn.value) sfxBeep(c === 'GO!')
  lastBeep = c ?? ''
}
const timer = window.setInterval(tick, 50)
const countdown = computed(() => {
  const ms = elapsed.value
  if (ms === null || ms < -3000) return null
  if (ms < 0) return String(Math.ceil(-ms / 1000))
  return ms < 900 ? 'GO!' : null
})

let offs: (() => void)[] = []
const bgm = useBgm('race')
const sfxOn = ref(!isMuted())
function toggleSfx() {
  sfxOn.value = !sfxOn.value
  setMuted(!sfxOn.value)
}

onMounted(async () => {
  try {
    const gapi = await getGameApi()
    rapi = await getRaceApi()
    if (!(await gapi.isAdmin())) {
      load.value = 'forbidden'
      return
    }
    const [r, off] = await Promise.all([rapi.getRace(props.id), gapi.clockOffset()])
    if (!r) {
      load.value = 'missing'
      return
    }
    offset.value = off
    race.value = r
    await refreshPlayers()
    load.value = 'ready'
    offs = [
      rapi.watch(props.id, {
        state(s) {
          race.value = s
          tick()
        },
        players: refreshPlayers,
      }),
      rapi.watchRunners(props.id, {
        pos: (p, d, _hits, fever) => arena.value?.report(p, d, fever),
        jump: () => {},
      }),
    ]
  } catch (e) {
    err.value = message(e)
    load.value = 'error'
  }
})
onBeforeUnmount(() => {
  offs.forEach((f) => f())
  clearInterval(timer)
})

async function run(action: 'start' | 'finish') {
  if (!rapi || busy.value) return
  busy.value = true
  err.value = ''
  try {
    await rapi[action](props.id)
  } catch (e) {
    err.value = message(e)
  } finally {
    busy.value = false
  }
}

// ---------- 衝線橫幅 ----------
interface Banner {
  key: number
  name: string
  place: number
  ms: number | null
}
const banners = ref<Banner[]>([])
let bannerKey = 0
function onFinish(p: RaceResult, place: number) {
  const b: Banner = { key: ++bannerKey, name: p.name, place, ms: p.ms }
  // 前三名的橫幅大一點、留久一點；之後的人只留最近三條
  banners.value = [...banners.value.filter((x) => x.place <= 3 || place <= 3).slice(-3), b]
  window.setTimeout(() => (banners.value = banners.value.filter((x) => x.key !== b.key)), place <= 3 ? 4200 : 2400)
  if (!sfxOn.value) return
  if (place === 1) sfxFanfare()
  else sfxChime()
}
const MEDAL = ['🥇', '🥈', '🥉']

// 所有人都衝線：讓大家看一下終點的畫面再頒獎
let endTimer = 0
watch([doneCount, () => race.value?.status], ([done, status]) => {
  clearTimeout(endTimer)
  if (status !== 'running' || players.value.length === 0 || done !== players.value.length) return
  endTimer = window.setTimeout(async () => {
    await refreshPlayers()
    if (race.value?.status === 'running' && players.value.every((p) => p.ms !== null)) run('finish')
  }, 3500)
})
onBeforeUnmount(() => clearTimeout(endTimer))

// 結束時抓一次最終成績（排名由資料庫算）
watch(
  () => race.value?.status,
  (s, prev) => {
    if (s === 'finished' && prev && prev !== 'finished') refreshPlayers()
  },
)

function onReveal(place: number) {
  confetti.value?.burst(place === 1 ? 420 : 160)
  if (!sfxOn.value) return
  if (place === 1) sfxFinale()
  else sfxRoll(0.6)
}

const stageEl = ref<HTMLElement>()
function fullscreen() {
  stageEl.value?.requestFullscreen?.().catch(() => {})
}
</script>

<template>
  <main class="wrap">
    <p v-if="load === 'loading'" class="note">讀取中<span class="cursor">…</span></p>
    <section v-else-if="load !== 'ready'" class="win box">
      <p v-if="load === 'forbidden'">這個帳號不是主持人。</p>
      <p v-else-if="load === 'missing'">找不到這個場次。</p>
      <p v-else>{{ err }}</p>
      <RouterLink class="btn" to="/host">▶ 回主持後台</RouterLink>
    </section>

    <template v-else-if="race">
      <section ref="stageEl" class="screen">
        <header class="top">
          <div class="brand">
            <span class="logo">⚡ 狂點衝刺賽</span>
            <span class="muted-on-dark">手機到活動專區，輸入代碼</span>
            <b class="code">{{ race.code }}</b>
          </div>
          <div class="count"><b>{{ players.length }}</b> 人加入</div>
        </header>

        <SprintPodium v-if="race.status === 'finished'" :rows="players" @reveal="onReveal" />

        <template v-else>
          <div class="status">
            <p v-if="race.status === 'waiting'" class="prompt">
              等待大家加入…點滿 <b>{{ TAPS }}</b> 下就衝線，手機可以先練習！
            </p>
            <template v-else>
              <ol class="ranks" aria-label="目前排名">
                <li v-for="(s, i) in standings.slice(0, 3)" :key="s.id" :class="{ done: s.done }"><b>{{ i + 1 }}</b>{{ s.name }}</li>
              </ol>
              <span class="muted-on-dark">{{ doneCount }} / {{ players.length }} 人衝線</span>
              <span class="timer">{{ formatMs(Math.max(0, elapsed ?? 0)) }}</span>
            </template>
          </div>
          <SprintArena ref="arena" class="arena" :race="race" :players="players" :offset="offset" @standings="standings = $event" @finish="onFinish" @unknown="refreshPlayers">
            <div v-if="countdown" :key="countdown" class="countdown" :class="{ go: countdown === 'GO!' }" aria-live="assertive">
              <i class="ring" aria-hidden="true"></i>{{ countdown }}
            </div>
            <TransitionGroup name="banner" tag="div" class="banners" aria-live="polite">
              <div v-for="b in banners" :key="b.key" class="banner" :class="`b${Math.min(b.place, 4)}`">
                <span class="medal">{{ MEDAL[b.place - 1] ?? `#${b.place}` }}</span>
                <b>{{ b.name }}</b> 衝線！
                <span v-if="b.ms !== null" class="bt">{{ formatMs(b.ms) }}</span>
              </div>
            </TransitionGroup>
          </SprintArena>
        </template>
        <ConfettiLayer ref="confetti" />
      </section>

      <nav class="controls" aria-label="主持操作">
        <button v-if="race.status === 'waiting'" class="btn" type="button" :disabled="busy || !players.length" @click="run('start')">▶ 開始衝刺</button>
        <button class="btn ghost" type="button" @click="fullscreen">全螢幕</button>
        <button class="btn ghost" type="button" :aria-pressed="bgm.on.value" @click="bgm.toggle">{{ bgm.on.value ? '♪ 音樂：開' : '♪ 音樂：關' }}</button>
        <button class="btn ghost" type="button" :aria-pressed="sfxOn" @click="toggleSfx">{{ sfxOn ? '音效：開' : '音效：關' }}</button>
        <button v-if="race.status === 'running'" class="btn ghost" type="button" :disabled="busy" @click="run('finish')">結束比賽</button>
        <RouterLink class="back" to="/host">← 主持後台</RouterLink>
      </nav>
      <p v-if="err" class="err" role="alert">{{ err }}</p>
    </template>
  </main>
</template>

<style scoped>
.wrap {
  max-width: 1440px;
  margin: 0 auto;
  padding: 20px 20px 40px;
}
.note {
  color: var(--title);
  text-shadow: var(--text-outline);
}
.box {
  padding: 16px 18px;
}
.screen {
  position: relative;
  padding: 16px 22px 22px;
  background:
    radial-gradient(ellipse at 15% 0%, rgba(90, 255, 190, 0.12), transparent 50%),
    radial-gradient(ellipse at 85% 0%, rgba(170, 110, 255, 0.14), transparent 50%),
    linear-gradient(180deg, #0b1126 0%, #141b3a 100%);
  color: var(--snow);
  border-radius: 2px;
  box-shadow:
    0 0 0 2px var(--outline),
    0 0 0 4px var(--gold-border),
    0 0 0 6px var(--outline),
    0 0 40px rgba(120, 160, 255, 0.25),
    0 18px 42px -6px rgba(8, 12, 20, 0.55);
}
.screen:fullscreen {
  overflow: auto;
  padding: 2vw 3vw;
}
.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding-bottom: 10px;
  border-bottom: 1px solid rgba(160, 190, 255, 0.25);
}
.brand {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}
.logo {
  font-size: clamp(20px, 2.2vw, 30px);
  background: linear-gradient(90deg, #ffe066, #ff7ab8, #7ad7ff, #8dffb0, #ffe066);
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: shimmer 4s linear infinite;
  filter: drop-shadow(0 0 10px rgba(255, 200, 120, 0.45));
}
@keyframes shimmer {
  to {
    background-position: 200% 0;
  }
}
.muted-on-dark {
  color: #a8becf;
  font-size: 16px;
}
.code {
  font-weight: normal;
  font-size: 40px;
  letter-spacing: 0.12em;
  color: var(--gold);
  text-shadow: 0 0 16px var(--gold-glow);
}
.count {
  font-size: 18px;
}
.count b {
  font-weight: normal;
  font-size: 32px;
  color: var(--gold);
}
.status {
  display: flex;
  align-items: center;
  gap: 18px;
  margin: 12px 0;
  min-height: 56px;
}
.prompt {
  flex: 1;
  margin: 0;
  font-size: clamp(20px, 2.4vw, 34px);
}
.prompt b {
  font-weight: normal;
  color: var(--gold);
}
.ranks {
  flex: 1;
  display: flex;
  gap: 22px;
  flex-wrap: wrap;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: clamp(18px, 2.2vw, 30px);
}
.ranks b {
  font-weight: normal;
  margin-right: 8px;
  color: var(--gold);
}
.ranks .done {
  color: #a7f070;
}
.timer {
  flex: none;
  font-size: clamp(30px, 4vw, 56px);
  color: var(--gold);
  text-shadow: 0 0 18px var(--gold-glow);
  font-variant-numeric: tabular-nums;
}
.arena {
  width: min(100%, calc((100vh - 270px) * 480 / 270));
  margin: 0 auto;
  border-radius: 2px;
  box-shadow:
    0 0 0 2px var(--outline),
    0 0 0 4px rgba(140, 180, 255, 0.55),
    0 0 30px rgba(110, 170, 255, 0.35),
    0 8px 24px rgba(0, 0, 0, 0.45);
}
.screen:fullscreen .arena {
  width: min(100%, calc((100vh - 200px) * 480 / 270));
}
/* 倒數：數字放大落下，外圈光環擴散 */
.countdown {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: clamp(90px, 20vw, 300px);
  color: #fff3c4;
  text-shadow:
    0 0 2px #000,
    0 6px 0 #8a5a12,
    0 0 50px rgba(255, 200, 80, 0.9);
  animation: pop 0.95s cubic-bezier(0.2, 1.5, 0.4, 1) both;
  pointer-events: none;
  background: radial-gradient(circle, rgba(10, 14, 40, 0.35), transparent 60%);
}
.countdown.go {
  color: #b6ffcf;
  text-shadow:
    0 0 2px #000,
    0 6px 0 #146b3a,
    0 0 60px rgba(90, 255, 160, 0.95);
}
.ring {
  position: absolute;
  width: 30%;
  aspect-ratio: 1;
  border-radius: 50%;
  border: 6px solid rgba(255, 230, 150, 0.85);
  box-shadow: 0 0 30px rgba(255, 210, 100, 0.8);
  animation: ring 0.9s ease-out both;
}
@keyframes ring {
  from {
    transform: scale(0.3);
    opacity: 1;
  }
  to {
    transform: scale(2.6);
    opacity: 0;
  }
}
@keyframes pop {
  from {
    transform: scale(2.2);
    opacity: 0;
  }
  30% {
    transform: scale(1);
    opacity: 1;
  }
  to {
    opacity: 0.2;
  }
}
/* 衝線橫幅 */
.banners {
  position: absolute;
  top: 6%;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  pointer-events: none;
  width: 90%;
}
.banner {
  padding: 6px 22px;
  font-size: clamp(16px, 1.8vw, 26px);
  white-space: nowrap;
  color: #fff;
  background: linear-gradient(90deg, rgba(30, 50, 110, 0), rgba(30, 50, 110, 0.92) 15%, rgba(30, 50, 110, 0.92) 85%, rgba(30, 50, 110, 0));
  text-shadow: 0 2px 0 rgba(0, 0, 0, 0.6);
}
.banner b {
  font-weight: normal;
  color: #9fe3ff;
}
.banner.b1,
.banner.b2,
.banner.b3 {
  font-size: clamp(22px, 2.8vw, 42px);
  padding: 8px 40px;
}
.banner.b1 {
  background: linear-gradient(90deg, rgba(150, 90, 10, 0), rgba(190, 120, 20, 0.95) 15%, rgba(190, 120, 20, 0.95) 85%, rgba(150, 90, 10, 0));
  box-shadow: 0 0 40px rgba(255, 200, 80, 0.5);
}
.banner.b1 b {
  color: #fff3c4;
}
.medal {
  margin-right: 8px;
}
.bt {
  margin-left: 12px;
  color: #ffd55a;
  font-variant-numeric: tabular-nums;
}
.banner-enter-active {
  transition:
    transform 0.45s cubic-bezier(0.2, 1.5, 0.4, 1),
    opacity 0.3s;
}
.banner-leave-active {
  transition:
    transform 0.4s ease-in,
    opacity 0.4s;
}
.banner-enter-from {
  transform: translateX(-60%) skewX(-12deg);
  opacity: 0;
}
.banner-leave-to {
  transform: translateX(60%) skewX(12deg);
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .countdown,
  .ring,
  .logo {
    animation: none;
  }
}
.controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 16px;
}
.back {
  margin-left: auto;
  color: var(--title);
  text-shadow: var(--text-outline);
}
.err {
  color: var(--gold);
  text-shadow: var(--text-outline);
}
</style>
