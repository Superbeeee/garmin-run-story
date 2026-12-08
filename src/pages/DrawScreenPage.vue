<script setup lang="ts">
/**
 * 接力抽禮物的主持畫面（投影用）：拉霸機。
 * 按下拉桿時伺服器先決定抽中的人，畫面再用滾輪動畫慢慢停到那個人身上。
 * 抽中的人上台拿禮物後，按「抽下一位」接力，直到籤池抽完。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { DEFAULT_CONFIG, preloadAvatar } from '../avatar'
import AvatarPortrait from '../components/AvatarPortrait.vue'
import ConfettiLayer from '../components/ConfettiLayer.vue'
import JumpingAvatar from '../components/JumpingAvatar.vue'
import RunnerCard, { type RosterEntry } from '../components/RunnerCard.vue'
import { useBgm } from '../composables/useBgm'
import { useRafLoop } from '../composables/useRafLoop'
import { useWakeLock } from '../composables/useWakeLock'
import { ApiError, ERROR_TEXT, getApi, type Player } from '../lib/api'
import { getDrawApi, type DrawApi, type DrawEntry, type DrawResult } from '../lib/draw'
import { getGameApi } from '../lib/game'
import { duckBgm } from '../lib/bgm'
import { CARD_NAMES, CARD_TOTAL, cardNo } from '../lib/runner-cards'
import { isMuted, setMuted, sfxDrum, sfxFanfare, sfxFinale, sfxLever, sfxTick } from '../lib/sfx'

// 投影中螢幕不要自動休眠
useWakeLock()

/** 滾輪動畫總長（含最後回彈） */
const SPIN_MS = 6500
const SETTLE_MS = 500
/** 最後停下前多轉過頭的格數，回彈到正確位置 */
const OVERSHOOT = 0.35
/** 至少轉過幾格 */
const MIN_ITEMS = 42

let api: DrawApi | null = null
const load = ref<'loading' | 'ready' | 'forbidden' | 'error'>('loading')
const err = ref('')
const pool = shallowRef<DrawEntry[]>([])
const phase = ref<'idle' | 'spinning' | 'win'>('idle')
const winner = shallowRef<DrawResult | null>(null)
const muted = ref(isMuted())
const bgm = useBgm('draw')
let unduckTimer = 0

const history = computed(() => pool.value.filter((e) => e.order !== null).sort((a, b) => a.order! - b.order!))
const remaining = computed(() => pool.value.filter((e) => !e.excluded && e.order === null))
const last = computed(() => winner.value ?? (history.value.length ? toResult(history.value.at(-1)!) : null))
const finished = computed(() => phase.value !== 'spinning' && remaining.value.length === 0 && history.value.length > 0)

function toResult(e: DrawEntry): DrawResult {
  return { id: e.id, playerId: e.playerId, name: e.name, avatar: e.avatar, order: e.order ?? 0, revealAt: 0 }
}
const message = (e: unknown) => (e instanceof ApiError ? ERROR_TEXT[e.code] : ERROR_TEXT.network)

async function refresh() {
  if (!api) return
  const [p] = await Promise.all([api.pool(), loadPlayers()])
  pool.value = p
}

// ---------- 跑者小卡 ----------
/** 報名名單（卡背大頭貼牆用最新的造型） */
const players = shallowRef<Player[]>([])
async function loadPlayers() {
  try {
    players.value = await (await getApi()).list()
    // 先把圖載好，抽中時小卡馬上畫得出來
    for (const p of players.value) preloadAvatar(p.avatar).catch(() => {})
  } catch {
    /* 讀不到名單只影響小卡，抽籤照常 */
  }
}
/** 有印卡的 19 人，依編號排 */
const roster = computed<RosterEntry[]>(() =>
  CARD_NAMES.flatMap((_, i) => {
    const p = players.value.find((pl) => cardNo(pl.name) === i + 1)
    return p ? [{ name: p.name, config: p.avatar }] : []
  }),
)
/** 抽中的人有沒有印好的小卡（手動加入的名字沒有造型，或沒印卡的人都沒有） */
const winnerCardNo = computed(() => {
  const w = winner.value
  return phase.value === 'win' && w?.avatar ? cardNo(w.name) : null
})
/** 先讓名字單獨亮相，時間到（或按空白鍵）才跳出小卡 */
const cardReady = ref(false)
/** 抽中有印卡的人才顯示；手動加入的名字（沒有造型）或沒印卡的人維持原本畫面 */
const card = computed(() => {
  const w = winner.value
  const no = winnerCardNo.value
  if (!w?.avatar || !no || !cardReady.value) return null
  const own = roster.value.find((r) => cardNo(r.name) === no)
  return { key: w.id, no, name: own?.name ?? w.name, config: own?.config ?? w.avatar }
})
/** 抽中後名字單獨亮相多久才跳出小卡 */
const NAME_MS = 2800
/** 卡片放大進場後，正面停多久再翻到背面 */
/** 進場：放大的同時高速旋轉，越轉越慢停在正面（與 CSS 的 card-spin 一致） */
const CARD_IN_MS = 2200
const CARD_FRONT_MS = 2500
/** 之後每隔多久自動翻面一次（正反面輪流展示） */
const CARD_FLIP_EVERY_MS = 4500
/** 手動翻面後，停多久才恢復自動翻面 */
const CARD_MANUAL_PAUSE_MS = 8000
/** 卡片目前的旋轉角度：每次翻面都往同一個方向多轉半圈 */
const angle = ref(0)
/** 現在是不是背面朝前 */
const flipped = computed(() => Math.round(angle.value / 180) % 2 === 1)
let flipTimer = 0
let cardTimer = 0
/** 跳出小卡，正面停一下後自動翻面 */
function showCard() {
  clearTimeout(cardTimer)
  if (cardReady.value) return
  cardReady.value = true
  autoFlip(CARD_IN_MS + CARD_FRONT_MS)
}
/** delay 毫秒後翻面，之後每隔 CARD_FLIP_EVERY_MS 再翻一次 */
function autoFlip(delay: number) {
  clearTimeout(flipTimer)
  flipTimer = window.setTimeout(() => {
    angle.value += 180
    autoFlip(CARD_FLIP_EVERY_MS)
  }, delay)
}
/**
 * 小卡與抽中資訊的位置，依舞台大小計算（全螢幕時舞台就是整個畫面）：
 * 卡片（設計尺寸 600×927）高度約佔 70%；抽中資訊往左移、小卡在右，兩塊一起置中。
 * 不用 position: fixed：舞台在抽中時套到全站 .win 樣式（有 backdrop-filter），fixed 會改以舞台為準。
 */
const stageEl = ref<HTMLElement>()
const layout = ref({ s: 1, cx: 0, from: 0, wx: 0, ww: 820 })
function fitCard() {
  const el = stageEl.value
  if (!el) return
  const W = el.clientWidth
  const cardH = el.clientHeight * 0.7
  const cardW = (cardH * 600) / 927
  const gap = 40
  const ww = Math.max(320, Math.min(820, W - cardW - gap - 48))
  let left = (W - (ww + gap + cardW)) / 2
  // 卡片不要蓋到上方的招牌：放得下的話整組右移，讓卡片從招牌右邊開始
  const sign = el.querySelector<HTMLElement>('.marquee')
  if (sign) left = Math.max(left, Math.min(W / 2 + sign.offsetWidth / 2 + 16 - ww - gap, W - 24 - cardW - ww - gap))
  const xw = left + ww / 2
  const xc = left + ww + gap + cardW / 2
  layout.value = { s: cardH / 927, cx: xc, from: W / 2 - xc, wx: xw - W / 2, ww }
}
let stageObserver: ResizeObserver | null = null
// 舞台在讀取完才出現；出現後跟著大小（含切換全螢幕）重新計算
watch(
  () => stageEl.value,
  (el) => {
    stageObserver?.disconnect()
    if (el) (stageObserver = new ResizeObserver(fitCard)).observe(el)
  },
)
onBeforeUnmount(() => {
  stageObserver?.disconnect()
  clearTimeout(flipTimer)
  clearTimeout(cardTimer)
})

onMounted(async () => {
  try {
    if (!(await (await getGameApi()).isAdmin())) {
      load.value = 'forbidden'
      return
    }
    api = await getDrawApi()
    await refresh()
    load.value = 'ready'
  } catch (e) {
    err.value = message(e)
    load.value = 'error'
  }
})

// ---------- 滾輪 ----------
interface ReelItem {
  key: string
  name: string
  avatar: DrawEntry['avatar']
}
const strip = shallowRef<ReelItem[]>([])
const reelEl = ref<HTMLElement>()
/** 目前最上面那格的位置（格數，可為小數）；窗格顯示 3 格，中間那格為結果 */
const pos = ref(0)
const blur = ref(0)
let itemH = 0
let spin: { start: number; distance: number; lastIndex: number; lastDrum: number } | null = null

const shuffle = <T,>(a: T[]) => {
  const b = [...a]
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[b[i], b[j]] = [b[j], b[i]]
  }
  return b
}

/** 滾輪內容：候選人隨機排好幾輪，最後一格前後放別人、中間是抽中的人 */
function buildStrip(candidates: DrawEntry[], win: DrawResult): { items: ReelItem[]; target: number } {
  const base = candidates.length ? candidates : [{ ...win, excluded: false, order: null, firstPick: false } as DrawEntry]
  const items: ReelItem[] = []
  let n = 0
  const push = (e: { id: string; name: string; avatar: DrawEntry['avatar'] }) => items.push({ key: `${n++}-${e.id}`, name: e.name, avatar: e.avatar })
  while (items.length < MIN_ITEMS) for (const e of shuffle(base)) push(e)
  const others = base.filter((e) => e.id !== win.id)
  const filler = () => (others.length ? others[Math.floor(Math.random() * others.length)] : base[0])
  push(filler())
  const target = items.length
  push(win)
  push(filler())
  push(filler())
  return { items, target }
}

const easeOutQuart = (u: number) => 1 - Math.pow(1 - u, 4)

useRafLoop((now) => {
  if (!spin) return
  const t = now - spin.start
  const main = SPIN_MS - SETTLE_MS
  let p: number
  if (t < main) {
    p = (spin.distance + OVERSHOOT) * easeOutQuart(t / main)
  } else {
    const v = Math.min(1, (t - main) / SETTLE_MS)
    p = spin.distance + OVERSHOOT * Math.pow(1 - v, 2) * Math.cos(v * Math.PI * 1.5)
  }
  const speed = Math.abs(p - pos.value)
  pos.value = p
  blur.value = Math.min(5, speed * 6)
  // 每經過一格「喀」一聲；最後兩秒小鼓越打越快
  const idx = Math.floor(p + 0.5)
  if (idx !== spin.lastIndex) {
    sfxTick(1 + Math.min(1, speed))
    spin.lastIndex = idx
  }
  const left = SPIN_MS - t
  if (left < 2200 && now - spin.lastDrum > Math.max(45, left / 18)) {
    sfxDrum(1 - left / 2200)
    spin.lastDrum = now
  }
  if (t >= SPIN_MS) {
    pos.value = spin.distance
    blur.value = 0
    spin = null
    win()
  }
})

// ---------- 操作 ----------
const lever = ref(false)
const busy = ref(false)
const confetti = ref<InstanceType<typeof ConfettiLayer>>()

async function pull() {
  if (!api || busy.value || phase.value === 'spinning') return
  busy.value = true
  err.value = ''
  clearTimeout(flipTimer)
  clearTimeout(cardTimer)
  cardReady.value = false
  lever.value = true
  sfxLever()
  // 抽籤時背景音樂調小，讓滾輪與鼓聲聽得清楚
  clearTimeout(unduckTimer)
  duckBgm(true)
  setTimeout(() => (lever.value = false), 450)
  try {
    const before = await api.pool()
    const candidates = before.filter((e) => !e.excluded && e.order === null)
    if (!candidates.length) {
      pool.value = before
      throw new ApiError('pool_empty')
    }
    const r = await api.next(SPIN_MS)
    const { items, target } = buildStrip(candidates, r)
    winner.value = r
    strip.value = items
    pos.value = 0
    phase.value = 'spinning'
    await nextTick()
    itemH = reelEl.value?.querySelector<HTMLElement>('.item')?.offsetHeight ?? 1
    spin = { start: performance.now(), distance: target - 1, lastIndex: 0, lastDrum: 0 }
  } catch (e) {
    err.value = message(e)
    busy.value = false
    duckBgm(false)
  }
}

async function win() {
  phase.value = 'win'
  busy.value = false
  angle.value = 0
  cardReady.value = false
  clearTimeout(flipTimer)
  clearTimeout(cardTimer)
  cardTimer = window.setTimeout(showCard, NAME_MS)
  await refresh().catch(() => {})
  confetti.value?.burst()
  setTimeout(() => confetti.value?.burst(160), 700)
  // 號角響完再把背景音樂慢慢調回來
  unduckTimer = window.setTimeout(() => duckBgm(false), 2500)
  if (remaining.value.length === 0) {
    sfxFinale()
    setTimeout(() => confetti.value?.burst(300), 1500)
  } else {
    sfxFanfare()
  }
}

const reelStyle = computed(() => ({
  transform: `translateY(${-pos.value * itemH}px)`,
  filter: blur.value > 0.3 ? `blur(${blur.value.toFixed(1)}px)` : 'none',
}))

const buttonLabel = computed(() => {
  if (phase.value === 'spinning') return '抽籤中…'
  if (!history.value.length) return '▶ 拉下拉桿，抽出第一位！'
  return `▶ ${last.value?.name} 抽下一位`
})

function toggleMute() {
  muted.value = !muted.value
  setMuted(muted.value)
}
function fullscreen() {
  stageEl.value?.requestFullscreen?.().catch(() => {})
}
const FLIP_KEYS = [' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']
// 空白鍵或 Enter 也能拉桿（方便主持人用簡報筆）；名字亮相時按下去直接跳出小卡，小卡出來後改成翻面
function onKey(e: KeyboardEvent) {
  if (e.target instanceof HTMLInputElement) return
  if (winnerCardNo.value && !cardReady.value && [...FLIP_KEYS, 'Enter', 'PageDown'].includes(e.key)) {
    e.preventDefault()
    showCard()
    return
  }
  if (card.value && FLIP_KEYS.includes(e.key)) {
    e.preventDefault()
    angle.value += 180
    autoFlip(CARD_MANUAL_PAUSE_MS)
    return
  }
  if (e.key === ' ' || e.key === 'Enter' || e.key === 'PageDown') {
    e.preventDefault()
    if (!finished.value) pull()
  }
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  clearTimeout(unduckTimer)
})
</script>

<template>
  <main class="wrap">
    <p v-if="load === 'loading'" class="note">讀取中<span class="cursor">…</span></p>
    <section v-else-if="load !== 'ready'" class="win box">
      <p>{{ load === 'forbidden' ? '這個帳號不是主持人。' : err }}</p>
      <RouterLink class="btn" to="/host">▶ 回主持後台</RouterLink>
    </section>

    <template v-else>
      <section ref="stageEl" class="stage" :class="phase">
        <div class="rays" aria-hidden="true"></div>
        <div class="flash" aria-hidden="true"></div>

        <header class="marquee">
          <span class="star">★</span> 聖誕交換禮物 <span class="star">★</span> 接力抽籤機 <span class="star">★</span>
        </header>

        <div class="machine">
          <div class="cabinet">
            <div class="bulbs" aria-hidden="true">
              <i v-for="n in 36" :key="n" :style="{ '--i': n }"></i>
            </div>

            <div class="window" aria-live="polite">
              <div class="payline" aria-hidden="true"><span>▶</span><span>◀</span></div>
              <!-- 還沒抽：三個禮物盒 -->
              <div v-if="phase === 'idle'" class="reel idle">
                <div v-for="n in 3" :key="n" class="item">
                  <span class="gift">?</span>
                  <span class="name">{{ n === 2 ? (finished ? '全部抽完了！' : last ? `上一位：${last.name}` : '誰會是第一位？') : '？？？' }}</span>
                </div>
              </div>
              <div v-else ref="reelEl" class="reel" :style="reelStyle">
                <div v-for="it in strip" :key="it.key" class="item">
                  <AvatarPortrait :config="it.avatar ?? DEFAULT_CONFIG" :label="it.name" />
                  <span class="name">{{ it.name }}</span>
                </div>
              </div>
            </div>

            <button class="lever" :class="{ pulled: lever }" type="button" aria-label="拉桿" :disabled="busy || finished" @click="pull">
              <span class="stick"></span><span class="knob"></span>
            </button>
          </div>

          <!-- 抽中 -->
          <div v-if="phase === 'win' && winner" class="winner" :style="card ? { translate: `${layout.wx}px 0`, width: `${layout.ww}px` } : undefined">
            <p class="order">第 {{ winner.order }} 位</p>
            <JumpingAvatar class="hero" :config="winner.avatar" celebrate />
            <h1 class="wname">{{ winner.name }}</h1>
            <p class="call">{{ finished ? '最後一位！全部抽完了，聖誕快樂！' : '請上台抽禮物！' }}</p>
          </div>
        </div>

        <!-- 抽中有印卡的人：名字先亮相，再讓小卡從中央放大到右側，先秀正面，之後正反面輪流翻 -->
        <div v-if="card" :key="card.key" class="reveal" :style="{ '--s': layout.s, '--from': `${layout.from}px`, left: `${layout.cx}px` }" aria-hidden="true">
          <div class="flipper" :style="{ transform: `rotateY(${angle}deg)` }" :data-side="flipped ? 'back' : 'front'">
            <RunnerCard class="face" :name="card.name" :config="card.config" :no="card.no" :total="CARD_TOTAL" side="front" :roster="roster" />
            <RunnerCard class="face rear" :name="card.name" :config="card.config" :no="card.no" :total="CARD_TOTAL" side="back" :roster="roster" />
          </div>
        </div>

        <div class="controls">
          <button v-if="!finished" class="btn pull" type="button" :disabled="busy" @click="pull">{{ buttonLabel }}</button>
          <p class="left">籤池還有 <b>{{ remaining.length }}</b> 人 · 已抽 {{ history.length }} 人</p>
        </div>
        <p v-if="err" class="err" role="alert">{{ err }}</p>

        <ol v-if="history.length" class="history">
          <li v-for="h in history" :key="h.id" :class="{ now: phase !== 'spinning' && h.id === last?.id }">
            <span class="no">{{ h.order }}</span>{{ h.name }}
          </li>
        </ol>
      </section>

      <nav class="tools">
        <button class="btn ghost" type="button" @click="toggleMute">{{ muted ? '🔇 音效關' : '🔊 音效開' }}</button>
        <button class="btn ghost" type="button" :aria-pressed="bgm.on.value" @click="bgm.toggle">{{ bgm.on.value ? '♪ 音樂：開' : '♪ 音樂：關' }}</button>
        <button class="btn ghost" type="button" @click="fullscreen">全螢幕</button>
        <button class="btn ghost" type="button" :disabled="busy" @click="refresh">重新整理籤池</button>
        <RouterLink class="back" to="/host">← 主持後台</RouterLink>
      </nav>
      <ConfettiLayer ref="confetti" />
    </template>
  </main>
</template>

<style scoped>
.wrap {
  max-width: 1280px;
  margin: 0 auto;
  padding: 16px 20px 32px;
}
.note {
  color: var(--title);
  text-shadow: var(--text-outline);
}
.box {
  padding: 16px 18px;
}

/* ---------- 舞台：海拉魯聖殿與希卡神廟祭壇 ---------- */
.stage {
  --gold: #f0c44d;
  --bulb-speed: 1.2s;
  position: relative;
  overflow: hidden;
  padding: 20px 24px 24px;
  background:
    radial-gradient(circle at 50% 28%, rgba(77, 238, 234, 0.14) 0%, transparent 48%),
    radial-gradient(ellipse at 50% 32%, #1d3347 0%, #0d1520 72%);
  color: var(--snow);
  min-height: min(86vh, 900px);
  display: flex;
  flex-direction: column;
  align-items: center;
  border-radius: 2px;
  box-shadow:
    0 0 0 2px var(--outline),
    0 0 0 4px var(--gold-border),
    0 0 0 6px var(--outline),
    0 18px 44px -6px rgba(8, 12, 20, 0.6);
}
.stage.spinning {
  --bulb-speed: 0.25s;
}
.stage:fullscreen {
  min-height: 100vh;
  justify-content: center;
}
/* 抽中時背後旋轉的光束 */
.rays {
  position: absolute;
  left: 50%;
  top: 45%;
  width: 220vmax;
  height: 220vmax;
  margin: -110vmax 0 0 -110vmax;
  background: repeating-conic-gradient(from 0deg, rgba(255, 205, 117, 0.16) 0deg 8deg, transparent 8deg 20deg);
  opacity: 0;
  transition: opacity 0.6s;
  animation: spin 14s linear infinite;
  pointer-events: none;
}
.win .rays {
  opacity: 1;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.flash {
  position: absolute;
  inset: 0;
  background: #fff;
  opacity: 0;
  pointer-events: none;
}
.win .flash {
  animation: flash 0.7s ease-out;
}
@keyframes flash {
  from {
    opacity: 0.9;
  }
  to {
    opacity: 0;
  }
}

.marquee {
  position: relative;
  padding: 8px 26px 10px;
  font-size: clamp(20px, 2.6vw, 34px);
  color: var(--outline);
  background: linear-gradient(#ffe2a3, var(--gold));
  box-shadow:
    0 0 0 4px var(--outline),
    0 0 0 8px #b13e53,
    0 0 0 12px var(--outline),
    0 0 30px 10px rgba(255, 205, 117, 0.35);
  z-index: 1;
}
.star {
  color: #b13e53;
  display: inline-block;
  animation: twinkle 0.9s steps(2) infinite;
}
@keyframes twinkle {
  50% {
    color: #38b764;
  }
}

/* ---------- 拉霸機 ---------- */
/* 抽中卡片疊在拉霸機上，不蓋住下方按鈕 */
.machine {
  position: relative;
  z-index: 1;
  margin-top: 30px;
}
.cabinet {
  position: relative;
  padding: 26px 30px;
  display: flex;
  align-items: center;
  gap: 26px;
  background: linear-gradient(180deg, #26384d 0%, #162231 100%);
  border-radius: 3px;
  box-shadow:
    0 0 0 3px var(--outline),
    0 0 0 6px var(--gold),
    0 0 0 9px var(--outline),
    inset 0 4px 0 0 rgba(255, 241, 184, 0.35),
    inset 0 -8px 0 0 #0e1620,
    0 18px 36px rgba(0, 0, 0, 0.55);
}
.bulbs {
  position: absolute;
  inset: 8px;
  pointer-events: none;
}
.bulbs i {
  --n: 36;
  position: absolute;
  width: 10px;
  height: 10px;
  background: #fff3c4;
  box-shadow: 0 0 0 2px var(--outline);
  animation: chase var(--bulb-speed) steps(1) infinite;
  animation-delay: calc(var(--bulb-speed) * var(--i) / 6 * -1);
}
/* 燈泡沿著外框排：上 12、右 6、下 12、左 6 */
.bulbs i:nth-child(-n + 12) {
  top: 0;
  left: calc((var(--i) - 1) / 11 * (100% - 10px));
}
.bulbs i:nth-child(n + 13):nth-child(-n + 18) {
  right: 0;
  top: calc((var(--i) - 12) / 7 * (100% - 10px));
}
.bulbs i:nth-child(n + 19):nth-child(-n + 30) {
  bottom: 0;
  right: calc((var(--i) - 19) / 11 * (100% - 10px));
}
.bulbs i:nth-child(n + 31) {
  left: 0;
  bottom: calc((var(--i) - 30) / 7 * (100% - 10px));
}
@keyframes chase {
  0% {
    background: #fff3c4;
    box-shadow:
      0 0 0 2px var(--outline),
      0 0 12px 4px rgba(255, 243, 196, 0.9);
  }
  33% {
    background: #7a5a2a;
    box-shadow: 0 0 0 2px var(--outline);
  }
}
.win .bulbs i {
  animation: party 0.3s steps(1) infinite;
  animation-delay: calc(var(--i) * -0.1s);
}
@keyframes party {
  0% {
    background: #ffcd75;
    box-shadow:
      0 0 0 2px var(--outline),
      0 0 14px 5px #ffcd75;
  }
  33% {
    background: #73eff7;
    box-shadow:
      0 0 0 2px var(--outline),
      0 0 14px 5px #73eff7;
  }
  66% {
    background: #a7f070;
    box-shadow:
      0 0 0 2px var(--outline),
      0 0 14px 5px #a7f070;
  }
}

.window {
  --item-h: clamp(96px, 13vh, 150px);
  position: relative;
  width: min(62vw, 640px);
  height: calc(var(--item-h) * 3);
  overflow: hidden;
  background: linear-gradient(#e9eef3, #fff 45%, #fff 55%, #e9eef3);
  box-shadow:
    0 0 0 6px var(--outline),
    inset 0 18px 18px -8px rgba(0, 0, 0, 0.45),
    inset 0 -18px 18px -8px rgba(0, 0, 0, 0.45);
}
.payline {
  position: absolute;
  left: 0;
  right: 0;
  top: var(--item-h);
  height: var(--item-h);
  border-top: 4px solid #b13e53;
  border-bottom: 4px solid #b13e53;
  background: rgba(255, 205, 117, 0.18);
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: #b13e53;
  font-size: 28px;
  z-index: 2;
  pointer-events: none;
}
.win .payline {
  animation: glow 0.5s steps(2) infinite;
}
@keyframes glow {
  50% {
    background: rgba(255, 205, 117, 0.55);
  }
}
.reel {
  will-change: transform;
}
.item {
  height: var(--item-h);
  display: flex;
  align-items: center;
  gap: 24px;
  padding: 0 60px;
  color: var(--outline);
}
.item canvas {
  height: 88%;
  width: auto;
  aspect-ratio: 40 / 62;
  flex: none;
}
.item .name {
  font-size: clamp(28px, 4.2vw, 54px);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gift {
  flex: none;
  display: grid;
  place-items: center;
  width: calc(var(--item-h) * 0.62);
  height: calc(var(--item-h) * 0.62);
  font-size: calc(var(--item-h) * 0.38);
  color: #fff;
  background: linear-gradient(90deg, #38b764 0 42%, #ffcd75 42% 58%, #38b764 58%);
  box-shadow: 0 0 0 4px var(--outline);
}
.reel.idle .item:not(:nth-child(2)) {
  opacity: 0.35;
}

/* 拉桿 */
.lever {
  position: relative;
  width: 60px;
  height: 240px;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
  flex: none;
}
.lever:disabled {
  cursor: default;
}
.stick {
  position: absolute;
  left: 50%;
  bottom: 20px;
  width: 14px;
  height: 180px;
  margin-left: -7px;
  background: linear-gradient(90deg, #8b9bb4, #f4f4f4, #8b9bb4);
  box-shadow: 0 0 0 3px var(--outline);
  transform-origin: 50% 100%;
  transition: transform 0.2s cubic-bezier(0.5, 1.8, 0.5, 1);
}
.knob {
  position: absolute;
  left: 50%;
  top: 0;
  width: 48px;
  height: 48px;
  margin-left: -24px;
  background: radial-gradient(circle at 35% 35%, #ff8f8f, #b13e53 60%);
  box-shadow: 0 0 0 4px var(--outline);
  transition: transform 0.2s cubic-bezier(0.5, 1.8, 0.5, 1);
}
.lever::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: 0;
  width: 44px;
  height: 30px;
  margin-left: -22px;
  background: #3d1530;
  box-shadow: 0 0 0 4px var(--outline);
}
.lever.pulled .stick {
  transform: scaleY(0.35);
}
.lever.pulled .knob {
  transform: translateY(117px);
}
.lever:not(:disabled):hover .knob {
  filter: brightness(1.15);
}

/* ---------- 抽中 ---------- */
.winner {
  position: absolute;
  z-index: 3;
  left: 50%;
  top: 50%;
  width: min(92vw, 820px);
  /* 小卡跳出時，名字框滑到左邊讓位 */
  transition:
    translate 0.7s cubic-bezier(0.2, 1, 0.3, 1),
    width 0.7s cubic-bezier(0.2, 1, 0.3, 1);
  padding: 18px 24px 22px;
  transform: translate(-50%, -50%);
  text-align: center;
  background: rgba(26, 28, 44, 0.9);
  box-shadow:
    0 0 0 6px var(--gold),
    0 0 0 10px var(--outline),
    0 0 80px 20px rgba(255, 205, 117, 0.45);
  animation: zoom 0.7s cubic-bezier(0.2, 1.6, 0.4, 1) both;
}
@keyframes zoom {
  from {
    transform: translate(-50%, -50%) scale(0.2) rotate(-8deg);
    opacity: 0;
  }
  to {
    transform: translate(-50%, -50%) scale(1);
    opacity: 1;
  }
}
.order {
  display: inline-block;
  margin: 0;
  padding: 4px 16px;
  font-size: clamp(18px, 2vw, 26px);
  background: #b13e53;
}
.hero {
  display: block;
  height: clamp(120px, 18vh, 220px);
  width: auto;
  margin: 6px auto 0;
}
.wname {
  margin: 0;
  font-size: clamp(44px, 6vw, 96px);
  line-height: 1.1;
  color: var(--gold);
  text-shadow:
    4px 4px 0 #b13e53,
    8px 8px 0 var(--outline);
  overflow-wrap: anywhere;
  animation: shimmer 1.2s steps(2) infinite;
}
@keyframes shimmer {
  50% {
    color: #fff3c4;
  }
}
.call {
  margin: 12px 0 0;
  font-size: clamp(20px, 2.4vw, 32px);
}
/* ---------- 跑者小卡（位置由 fitCard 計算） ---------- */
.reveal {
  position: absolute;
  z-index: 3;
  top: 50%;
  width: 600px;
  height: 927px;
  margin: -463.5px 0 0 -300px;
  transform: scale(var(--s));
  perspective: 2400px;
  pointer-events: none;
  animation: card-in 0.9s cubic-bezier(0.2, 1.25, 0.4, 1) both;
}
/* 從舞台正中央小小的放大淡入，再滑到右側定位 */
@keyframes card-in {
  from {
    transform: translateX(var(--from)) scale(calc(var(--s) * 0.15));
    opacity: 0;
  }
  to {
    transform: scale(var(--s));
    opacity: 1;
  }
}
.flipper {
  position: relative;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
  transition: transform 0.9s cubic-bezier(0.45, 0.05, 0.25, 1);
  /* 只用 backwards：動畫結束後交回 inline 的 rotateY(angle)，翻面才轉得動 */
  animation: card-spin 2.2s cubic-bezier(0.12, 0.7, 0.18, 1) backwards;
}
/* 進場高速旋轉五圈，越轉越慢，最後停在正面（方向與之後的翻面相同） */
@keyframes card-spin {
  from {
    transform: rotateY(-1800deg);
  }
  to {
    transform: rotateY(0deg);
  }
}
.flipper > .face {
  position: absolute;
  inset: 0;
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}
.flipper > .rear {
  transform: rotateY(180deg);
}

/* ---------- 下方 ---------- */
.controls {
  position: relative;
  z-index: 4;
  margin-top: 34px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}
.pull {
  font-size: clamp(20px, 2.4vw, 30px);
  padding: 12px 28px;
}
.left {
  margin: 0;
  color: #94b0c2;
}
.left b {
  font-weight: normal;
  color: var(--gold);
  font-size: 1.4em;
}
.err {
  position: relative;
  z-index: 4;
  color: var(--gold);
}
.history {
  position: relative;
  z-index: 1;
  list-style: none;
  margin: 18px 0 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  max-width: 100%;
}
.history li {
  padding: 3px 10px 4px 4px;
  background: #333c57;
  box-shadow: 0 0 0 2px var(--outline);
  font-size: 15px;
}
.history li.now {
  background: #b13e53;
}
.no {
  display: inline-block;
  min-width: 1.6em;
  margin-right: 6px;
  text-align: center;
  background: var(--outline);
  color: var(--gold);
}
.tools {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  align-items: center;
  margin-top: 14px;
}
.back {
  margin-left: auto;
  color: var(--title);
  text-shadow: var(--text-outline);
}
@media (max-width: 720px) {
  .cabinet {
    padding: 18px;
    gap: 12px;
  }
  .lever {
    width: 44px;
    height: 180px;
  }
  .stick {
    height: 130px;
  }
  .lever.pulled .knob {
    transform: translateY(80px);
  }
  .item {
    padding: 0 20px;
    gap: 12px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .rays,
  .bulbs i,
  .star,
  .wname,
  .reveal {
    animation: none;
  }
  .flipper {
    transition: none;
    animation: none;
  }
}
</style>
