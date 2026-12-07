<script setup lang="ts">
/**
 * 障礙賽主持畫面（投影用）：顯示代碼、所有人的橫向卷軸與即時排名；主持人在這裡按開始。
 * 所有人都跑完時自動結束並顯示成績。
 */
import { useRouter } from 'vue-router'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import RaceBoard from '../components/RaceBoard.vue'
import RaceScroller from '../components/RaceScroller.vue'
import { useBgm } from '../composables/useBgm'
import { useWakeLock } from '../composables/useWakeLock'
import { ApiError, ERROR_TEXT } from '../lib/api'
import { getGameApi } from '../lib/game'
import { formatMs, getRaceApi, type RaceApi, type RaceResult, type RaceState } from '../lib/race'

const props = defineProps<{ id: string }>()
const router = useRouter()

// 投影中螢幕不要自動休眠
useWakeLock()

let rapi: RaceApi | null = null
const load = ref<'loading' | 'ready' | 'forbidden' | 'missing' | 'error'>('loading')
const err = ref('')
const race = shallowRef<RaceState | null>(null)
const players = shallowRef<RaceResult[]>([])
const offset = ref(0)
const busy = ref(false)
const scroller = ref<InstanceType<typeof RaceScroller>>()
const standings = shallowRef<{ id: string; name: string; done: boolean }[]>([])
const doneCount = computed(() => players.value.filter((p) => p.ms !== null).length)

const message = (e: unknown) => (e instanceof ApiError ? ERROR_TEXT[e.code] : ERROR_TEXT.network)

async function refreshPlayers() {
  if (!rapi) return
  players.value = await rapi.results(props.id).catch(() => players.value)
}

// 起跑後經過的時間（倒數時為負）
const elapsed = ref<number | null>(null)
const tick = () => {
  const r = race.value
  elapsed.value = r?.status === 'running' && r.startsAt !== null ? Date.now() + offset.value - r.startsAt : null
}
const timer = window.setInterval(tick, 100)
const countdown = computed(() => {
  const ms = elapsed.value
  if (ms === null) return null
  if (ms < 0) return String(Math.ceil(-ms / 1000))
  return ms < 900 ? 'GO!' : null
})

let offs: (() => void)[] = []
const bgm = useBgm('race')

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
    // 狂點衝刺賽共用場次表：導到它自己的畫面
    if (r.kind === 'sprint') {
      router.replace({ name: 'host-sprint', params: { id: props.id } })
      return
    }
    offset.value = off
    race.value = r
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
        pos: (p, d, hits, stumbling) => scroller.value?.report(p, d, hits, stumbling),
        jump: (p) => scroller.value?.jump(p),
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

// 所有人都跑完：讓大家看一下終點的畫面再顯示成績
let endTimer = 0
watch([doneCount, () => race.value?.status], ([done, status]) => {
  clearTimeout(endTimer)
  if (status !== 'running' || players.value.length === 0 || done !== players.value.length) return
  endTimer = window.setTimeout(async () => {
    // 等待的這幾秒可能有人剛加入：重抓一次名單，確定真的都跑完才結束
    await refreshPlayers()
    if (race.value?.status === 'running' && players.value.every((p) => p.ms !== null)) run('finish')
  }, 3500)
})
onBeforeUnmount(() => clearTimeout(endTimer))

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
          <div class="join">
            <span class="muted-on-dark">手機到活動專區，輸入代碼</span>
            <b class="code">{{ race.code }}</b>
          </div>
          <div class="count"><b>{{ players.length }}</b> 人加入</div>
        </header>

        <!-- 成績 -->
        <div v-if="race.status === 'finished'" class="final">
          <h1 class="title">障礙賽成績</h1>
          <!-- 所有參加者都列出來；超過 10 人分兩欄、超過 30 人分三欄，一個螢幕放得下 -->
          <RaceBoard :rows="players" :cols="players.length > 30 ? 3 : players.length > 10 ? 2 : 1" class="board" :class="{ wide: players.length > 10 }" />
          <p v-if="!players.length" class="note">沒有人參加。</p>
        </div>

        <template v-else>
          <div class="status">
            <p v-if="race.status === 'waiting'" class="prompt">等待大家加入…點螢幕可以先練習跳</p>
            <template v-else>
              <ol class="ranks" aria-label="目前排名">
                <li v-for="(s, i) in standings.slice(0, 3)" :key="s.id" :class="{ done: s.done }"><b>{{ i + 1 }}</b>{{ s.name }}</li>
              </ol>
              <span class="muted-on-dark">{{ doneCount }} / {{ players.length }} 人完賽</span>
              <span class="timer">{{ formatMs(Math.max(0, elapsed ?? 0)) }}</span>
            </template>
          </div>
          <RaceScroller ref="scroller" class="arena" :race="race" :players="players" :offset="offset" @standings="standings = $event" @unknown="refreshPlayers">
            <div v-if="countdown" :key="countdown" class="countdown" aria-live="assertive">{{ countdown }}</div>
          </RaceScroller>
        </template>
      </section>

      <nav class="controls" aria-label="主持操作">
        <button v-if="race.status === 'waiting'" class="btn" type="button" :disabled="busy || !players.length" @click="run('start')">▶ 開始比賽</button>
        <button class="btn ghost" type="button" @click="fullscreen">全螢幕</button>
        <button class="btn ghost" type="button" :aria-pressed="bgm.on.value" @click="bgm.toggle">{{ bgm.on.value ? '♪ 音樂：開' : '♪ 音樂：關' }}</button>
        <button v-if="race.status === 'running'" class="btn ghost" type="button" :disabled="busy" @click="run('finish')">結束比賽</button>
        <RouterLink class="back" to="/host">← 主持後台</RouterLink>
      </nav>
      <p v-if="err" class="err" role="alert">{{ err }}</p>
    </template>
  </main>
</template>

<style scoped>
.wrap {
  max-width: 1280px;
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
  padding: 18px 22px 22px;
  background: linear-gradient(180deg, #131c28 0%, #192638 100%);
  color: var(--snow);
  border-radius: 2px;
  box-shadow:
    0 0 0 2px var(--outline),
    0 0 0 4px var(--gold-border),
    0 0 0 6px var(--outline),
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
  border-bottom: 1px solid rgba(212, 168, 67, 0.35);
}
.join {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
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
  margin: 14px 0;
  min-height: 56px;
}
.prompt {
  flex: 1;
  margin: 0;
  font-size: clamp(20px, 2.6vw, 36px);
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
  /* 依螢幕高度限制寬度，讓排名、跑道與主持按鈕同時在畫面內 */
  width: min(100%, calc((100vh - 290px) * 2));
  margin: 0 auto;
  border-radius: 2px;
  box-shadow:
    0 0 0 2px var(--outline),
    0 0 0 4px var(--gold-border),
    0 8px 24px rgba(0, 0, 0, 0.45);
}
.screen:fullscreen .arena {
  width: min(100%, calc((100vh - 220px) * 2));
}
.countdown {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: clamp(80px, 18vw, 260px);
  color: var(--gold);
  text-shadow: var(--text-outline), 0 0 40px var(--gold-glow);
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
@media (prefers-reduced-motion: reduce) {
  .countdown {
    animation: none;
  }
}
.final {
  max-width: 720px;
  margin: 12px auto 0;
  color: var(--ink);
}
.final:has(.wide) {
  max-width: 1100px;
}
.final .title {
  text-align: center;
  margin-bottom: 18px;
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
