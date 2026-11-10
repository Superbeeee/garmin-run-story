<script setup lang="ts">
/**
 * 主持畫面（投影用）：顯示代碼、題目、倒數與所有人的角色；主持人在這裡按下一題。
 * 倒數結束時自動公布答案。
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import LeaderBoard from '../components/LeaderBoard.vue'
import QuizArena from '../components/QuizArena.vue'
import { useCountdown } from '../composables/useCountdown'
import { useBgm } from '../composables/useBgm'
import { useWakeLock } from '../composables/useWakeLock'
import { ApiError, ERROR_TEXT } from '../lib/api'
import { getGameApi, isPractice, questionLabel, type GameApi, type GamePlayer, type GameState, type LeaderRow, type Pos } from '../lib/game'

const props = defineProps<{ id: string }>()

// 投影中螢幕不要自動休眠
useWakeLock()

let gapi: GameApi | null = null
const load = ref<'loading' | 'ready' | 'forbidden' | 'missing' | 'error'>('loading')
const err = ref('')
const game = shallowRef<GameState | null>(null)
const players = shallowRef<GamePlayer[]>([])
const board = shallowRef<LeaderRow[]>([])
const positions = new Map<string, Pos>()
const offset = ref(0)
const busy = ref(false)
const arena = ref<InstanceType<typeof QuizArena>>()

const endsAt = computed(() => (game.value?.status === 'question' ? game.value.endsAt : null))
const left = useCountdown(endsAt, offset)
const seconds = computed(() => Math.ceil(left.value / 1000))

/** 作答時間到了或已公布：位置不再更新 */
const locked = () => {
  const g = game.value
  if (!g) return false
  if (g.status === 'reveal') return true
  return g.status === 'question' && g.endsAt !== null && g.endsAt <= Date.now() + offset.value
}

/** 這一題每個人答對與否（沒作答算答錯） */
const marks = shallowRef(new Map<string, boolean>())
/** 右側排行榜：超過 10 人分兩欄 */
const boardCols = computed(() => (board.value.length > 10 ? 2 : 1))
/** 練習題公布時不排名：答對的排前面 */
const practiceRows = computed(() => [...board.value].sort((a, b) => Number(marks.value.get(b.id) ?? false) - Number(marks.value.get(a.id) ?? false)))
const correctCount = computed(() => [...marks.value.values()].filter(Boolean).length)

const message = (e: unknown) => (e instanceof ApiError ? ERROR_TEXT[e.code] : ERROR_TEXT.network)

async function refreshPlayers() {
  if (!gapi) return
  players.value = await gapi.getPlayers(props.id).catch(() => players.value)
  // 右側排行榜在等待時也列出剛加入的人
  if (game.value?.status === 'waiting') refreshBoard()
}
async function refreshBoard() {
  if (!gapi) return
  board.value = await gapi.leaderboard(props.id).catch(() => board.value)
}

/** 公布時抓排名與這題每個人的對錯；失敗重試一次，再失敗就提示主持人 */
async function loadMarks(qIndex: number, retry = true) {
  if (!gapi) return
  const still = () => game.value?.status === 'reveal' && game.value.qIndex === qIndex
  try {
    const [, results] = await Promise.all([refreshBoard(), gapi.questionResults(props.id, qIndex)])
    if (!still()) return
    marks.value = new Map(board.value.map((r) => [r.id, results.get(r.id) ?? false]))
    err.value = ''
  } catch (e) {
    if (!still()) return
    if (retry) {
      await new Promise((r) => setTimeout(r, 1500))
      if (still()) loadMarks(qIndex, false)
    } else {
      err.value = `讀不到這題的作答結果（${message(e)}），排名與下一題不受影響。`
    }
  }
}

function onState(g: GameState) {
  const prev = game.value
  game.value = g
  if (g.status === 'finished' && prev?.status !== 'finished') refreshBoard()
  if (g.status === 'reveal' && (g.status !== prev?.status || g.qIndex !== prev?.qIndex)) loadMarks(g.qIndex)
  if (g.status !== 'reveal') marks.value = new Map()
}

/** 收到不在名單上的 id 時，最多隔這麼久補抓一次名單 */
const UNKNOWN_REFRESH_MS = 2000
let unknownRefreshAt = -Infinity

let offs: (() => void)[] = []
const bgm = useBgm('quiz')

onMounted(async () => {
  try {
    gapi = await getGameApi()
    if (!(await gapi.isAdmin())) {
      load.value = 'forbidden'
      return
    }
    const [g, off] = await Promise.all([gapi.getGame(props.id), gapi.clockOffset()])
    if (!g) {
      load.value = 'missing'
      return
    }
    offset.value = off
    load.value = 'ready'
    // 先顯示剛抓到的狀態與名單：Realtime 連不上時畫面才不會一片空白
    await refreshPlayers()
    onState(g)
    offs = [
      gapi.watch(props.id, { state: onState, players: refreshPlayers }),
      gapi.watchMoves(props.id, {
        move(p, pos) {
          // 截止後位置就定下來（手機也不能再動）；只補上還不知道位置的人（例如主持畫面剛重新整理）
          if (locked() && positions.has(p)) return
          positions.set(p, { x: pos.x, y: pos.y ?? positions.get(p)?.y })
          // 還不在清單上的人（剛加入）補抓名單。位置頻道任何人都能送，
          // 造型不合法的人也永遠不會出現在清單上，所以要節流，不能每則訊息都查一次資料庫
          const now = performance.now()
          if (!players.value.some((pl) => pl.id === p) && now - unknownRefreshAt > UNKNOWN_REFRESH_MS) {
            unknownRefreshAt = now
            refreshPlayers()
          }
        },
        // 作答中與公布時是純展示，不播跳躍與表情
        action: (p, a) => game.value?.status === 'waiting' && arena.value?.act(p, a),
      }),
    ]
  } catch (e) {
    err.value = message(e)
    load.value = 'error'
  }
})
// 一直保留捲軸的寬度：公布時名單讓頁面變長、出現捲軸，畫面才不會左右跳
onMounted(() => (document.documentElement.style.scrollbarGutter = 'stable'))
onBeforeUnmount(() => {
  offs.forEach((f) => f())
  document.documentElement.style.scrollbarGutter = ''
})

async function run(action: 'next' | 'reveal' | 'finish') {
  if (!gapi || busy.value) return
  busy.value = true
  err.value = ''
  try {
    await gapi[action](props.id)
    // 平常由 Realtime 推送新狀態；連不上時靠這裡補抓，主持人的操作才會反映在畫面上
    const g = await gapi.getGame(props.id).catch(() => null)
    if (g) onState(g)
  } catch (e) {
    err.value = message(e)
  } finally {
    busy.value = false
  }
}

// 時間到自動公布答案（包含打開畫面時就已經超過時間）
watch([left, () => game.value?.status], ([ms, status]) => {
  const end = game.value?.endsAt
  // 再用目前時間確認一次，避免倒數值還沒更新到新題目時誤觸
  if (ms === 0 && status === 'question' && end != null && end <= Date.now() + offset.value) run('reveal')
})

const nextLabel = computed(() => {
  const g = game.value
  if (!g) return ''
  const n = g.qIndex + 1
  if (n >= g.qTotal) return '▶ 看最終排名'
  if (n < g.practiceCount) return '▶ 開始練習題'
  return n === g.practiceCount && n > 0 ? '▶ 正式開始第 1 題' : `▶ 第 ${n - g.practiceCount + 1} 題`
})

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

    <template v-else-if="game">
      <section ref="stageEl" class="screen">
        <header class="top">
          <div class="join">
            <span class="muted-on-dark">手機到活動專區，輸入代碼</span>
            <b class="code">{{ game.code }}</b>
          </div>
          <div class="count"><b>{{ players.length }}</b> 人加入</div>
        </header>

        <!-- 最終排名 -->
        <div v-if="game.status === 'finished'" class="final">
          <h1 class="title">最終排名</h1>
          <LeaderBoard :rows="board" :total="game.totalPoints" :cols="board.length > 30 ? 3 : board.length > 10 ? 2 : 1" class="board" :class="{ wide: board.length > 10 }" />
          <p v-if="!board.length" class="note">沒有人參加。</p>
        </div>

        <template v-else>
          <div class="question">
            <span v-if="game.qIndex >= 0" class="qno" :class="{ practice: isPractice(game) }">{{ questionLabel(game) }}</span>
            <p class="prompt">{{ game.status === 'waiting' ? '等待大家加入…' : game.prompt }}</p>
            <!-- 倒數的位置一直留著，公布時標題列高度不變，畫面才不會跳 -->
            <span class="timer" :class="{ urgent: seconds <= 3, off: game.status !== 'question' }">{{ game.status === 'question' ? seconds : 0 }}</span>
          </div>
          <!-- 左邊場地、右邊排行榜：場地大小只看螢幕高度，公布時右欄內容變多也不會擠到場地 -->
          <div class="stage">
            <QuizArena
              ref="arena"
              class="arena"
              :players="players"
              :positions="positions"
              :choices="game.status === 'waiting' ? null : game.choices"
              :answer="game.status === 'reveal' ? game.answer : null"
              show-names
              :name-size="6.5"
              :hidden="game.status === 'question'"
            />
            <aside class="side">
              <div class="side-inner">
                <!-- 公布答案：正確答案、解析，以及所有人這題答對與否 -->
                <template v-if="game.status === 'reveal' && game.choices && game.answer !== null">
                  <p class="answer">
                    正確答案：<b>{{ 'ABCD'[game.answer] }}. {{ game.choices[game.answer] }}</b>
                  </p>
                  <p v-if="marks.size" class="tally">答對 {{ correctCount }} / {{ marks.size }} 人{{ isPractice(game) ? '・練習題不計分' : '' }}</p>
                  <p v-if="game.explanation" class="explain">{{ game.explanation }}</p>
                </template>
                <p v-else class="side-title">{{ game.status === 'waiting' ? '已加入' : '目前排名' }}</p>
                <LeaderBoard v-if="game.status === 'reveal' && isPractice(game)" :rows="practiceRows" :marks="marks" plain :cols="boardCols" class="mini" />
                <LeaderBoard v-else :rows="board" :marks="game.status === 'reveal' ? marks : undefined" :plain="game.status === 'waiting'" :cols="boardCols" class="mini" />
              </div>
            </aside>
          </div>
        </template>
      </section>

      <nav class="controls" aria-label="主持操作">
        <button v-if="game.status === 'waiting' || game.status === 'reveal'" class="btn" type="button" :disabled="busy" @click="run('next')">{{ nextLabel }}</button>
        <button v-if="game.status === 'question'" class="btn" type="button" :disabled="busy" @click="run('reveal')">提早公布答案</button>
        <button class="btn ghost" type="button" @click="fullscreen">全螢幕</button>
        <button class="btn ghost" type="button" :aria-pressed="bgm.on.value" @click="bgm.toggle">{{ bgm.on.value ? '♪ 音樂：開' : '♪ 音樂：關' }}</button>
        <button v-if="game.status !== 'finished'" class="btn ghost" type="button" :disabled="busy" @click="run('finish')">結束遊戲</button>
        <RouterLink class="back" to="/host">← 主持後台</RouterLink>
      </nav>
      <p v-if="err" class="err" role="alert">{{ err }}</p>
    </template>
  </main>
</template>

<style scoped>
.wrap {
  max-width: 1680px;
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
.question {
  display: flex;
  align-items: center;
  gap: 18px;
  margin: 14px 0;
}
.qno {
  flex: none;
  padding: 4px 12px;
  background: linear-gradient(180deg, #d84856 0%, #9e2432 100%);
  border: 1px solid var(--gold);
  border-radius: 2px;
  font-size: 16px;
}
.qno.practice {
  background: linear-gradient(180deg, #3f9e63 0%, #22663c 100%);
}
.prompt {
  flex: 1;
  margin: 0;
  font-size: clamp(22px, 3vw, 44px);
  overflow-wrap: anywhere;
}
.timer {
  flex: none;
  font-size: clamp(36px, 5vw, 72px);
  color: var(--gold);
  text-shadow: 0 0 18px var(--gold-glow);
}
.timer.off {
  visibility: hidden;
}
.timer.urgent {
  color: var(--red-hi);
}
.stage {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(300px, 31vw, 540px);
  gap: 18px;
  align-items: stretch;
}
.arena {
  /* 寬度只受螢幕高度限制（扣掉代碼列、題目列與主持按鈕），右欄內容多少都不影響 */
  width: min(100%, calc((100vh - 400px) * 384 / 216));
  justify-self: center;
  align-self: start;
  border-radius: 2px;
  box-shadow:
    0 0 0 2px var(--outline),
    0 0 0 4px var(--gold-border),
    0 8px 24px rgba(0, 0, 0, 0.45);
}
.screen:fullscreen .arena {
  width: min(100%, calc((100vh - 230px) * 384 / 216));
}
/* 右欄高度跟著場地，內容太多就在欄內捲動 */
.side {
  position: relative;
  min-height: 240px;
}
.side-inner {
  position: absolute;
  inset: 0;
  overflow-y: auto;
  display: grid;
  align-content: start;
  gap: 8px;
  padding-right: 4px;
}
.side p {
  margin: 0;
}
.side-title {
  font-size: 18px;
  color: #a8becf;
}
.answer {
  font-size: 22px;
}
.answer b {
  font-weight: normal;
  color: #a7f070;
}
.tally {
  font-size: 15px;
  color: #a8becf;
}
.explain {
  font-size: 16px;
  line-height: 1.5;
  color: #d8e2ea;
  padding: 8px 10px;
  border-left: 3px solid var(--gold);
  background: rgba(255, 255, 255, 0.05);
}
.mini {
  color: var(--ink);
}
.final:has(.wide) {
  max-width: 1100px;
}
.final {
  max-width: 720px;
  margin: 12px auto 0;
  color: var(--ink);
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
/* 窄螢幕：排行榜改到場地下方 */
@media (max-width: 900px) {
  .stage {
    grid-template-columns: 1fr;
  }
  .side-inner {
    position: static;
  }
}
</style>
