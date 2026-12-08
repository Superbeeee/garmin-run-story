<script setup lang="ts">
/**
 * 跑者小卡（600×927，55×85mm 比例）：實體卡的卡面，/card 輸出頁與抽禮物拉霸機共用。
 * 正面 front：emote＝下方四格表情（印刷版）、run＝下方跑步四格、group＝下方大頭貼牆。
 * 背面 back：標題＋「跑者集合」＋兩排大頭貼牆（卡片主人在第一排中間、金框）＋編號。
 * 改這裡的畫法會讓畫面跟已經印好的卡不一樣，請先確認。
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { EMOTES, drawAvatar, drawPortrait, preloadAvatar, type AvatarConfig } from '../avatar'

export interface RosterEntry {
  name: string
  config: AvatarConfig
}

const props = withDefaults(
  defineProps<{
    name: string
    config: AvatarConfig
    /** 卡片編號與總數，顯示為三位數（002 / 019） */
    no: number | string
    total: number | string
    side?: 'front' | 'back'
    front?: 'emote' | 'run' | 'group'
    /** 大頭貼牆的成員（可以包含卡片主人，會依名字排除後放到中間） */
    roster?: RosterEntry[]
  }>(),
  { side: 'front', front: 'emote', roster: () => [] },
)
const emit = defineEmits<{ ready: [] }>()

const variant = computed(() => (props.side === 'back' ? 'back' : props.front))
const noText = computed(() => String(props.no).padStart(3, '0'))
const ofText = computed(() => String(props.total).padStart(3, '0'))
const SLOT_EMOTES = ['happy', 'blush', 'shock', 'neutral'].map((f) => EMOTES.find((e) => e.face === f)!)
const slots = ref<HTMLCanvasElement[]>([])
const crew = ref<HTMLCanvasElement>()
const wall = ref<HTMLCanvasElement>()
const CW = 240
const CH = 92
/** 卡背大頭貼牆：沿用兩排版 */
const BW = CW
const BH = CH
/** 合照成員：自己站前排中間，其他人照名單順序 */
const members = computed(() => props.roster.filter((p) => p.name !== props.name).map((p) => ({ name: p.name, cfg: p.config })))

const art = ref<HTMLCanvasElement>()
const strip = ref<HTMLCanvasElement>()
const ready = ref(false)

/** 畫面邏輯尺寸（像素畫） */
const AW = 96
const AH = 88
const SW = 240
const SH = 52

function px(ctx: CanvasRenderingContext2D, c: string, x: number, y: number, w = 1, h = 1) {
  ctx.fillStyle = c
  ctx.fillRect(x, y, w, h)
}

function drawArt(ctx: CanvasRenderingContext2D, cfg: AvatarConfig) {
  // 海拉魯天空：分段色帶 + 交界處棋盤格抖色
  const bands = ['#2f6ca0', '#3c7fb0', '#5d9ec4', '#7fb6c9', '#a3cbb8', '#dce5c6']
  const bh = 11
  bands.forEach((c, i) => {
    px(ctx, c, 0, i * bh, AW, bh)
    if (i > 0) for (let x = 0; x < AW; x++) if (x % 2 === 0) px(ctx, bands[i - 1], x, i * bh)
  })
  // 星點
  const stars: [number, number][] = [[8, 6], [22, 14], [71, 5], [86, 17], [52, 9], [14, 28], [90, 33], [40, 3]]
  for (const [x, y] of stars) {
    px(ctx, '#fff1b8', x, y)
    px(ctx, 'rgba(255,241,184,.45)', x - 1, y)
    px(ctx, 'rgba(255,241,184,.45)', x + 1, y)
    px(ctx, 'rgba(255,241,184,.45)', x, y - 1)
    px(ctx, 'rgba(255,241,184,.45)', x, y + 1)
  }
  // 遠山（兩層）
  const ridge = (base: number, amp: number, period: number, phase: number, color: string) => {
    for (let x = 0; x < AW; x++) {
      const h = Math.round(base - amp * Math.abs(Math.sin((x + phase) / period)) - (amp / 3) * Math.sin((x + phase) / (period / 2.7)))
      px(ctx, color, x, h, 1, AH - h)
    }
  }
  ridge(58, 14, 15, 4, '#6e9fb0')
  // 遠方城堡剪影：主堡＋兩側尖塔＋城垛，畫在兩層山之間，底部被前山蓋住
  const C = '#5b8d98'
  const cx = 70
  px(ctx, C, cx - 8, 52, 22, 20) // 城牆（往下延伸，底部由前面的山擋住）
  for (let x = cx - 8; x < cx + 14; x += 3) px(ctx, C, x, 51, 2, 1) // 城垛
  px(ctx, C, cx - 1, 42, 8, 10) // 主堡
  for (let x = cx - 1; x < cx + 7; x += 3) px(ctx, C, x, 41, 2, 1)
  px(ctx, C, cx + 2, 35, 2, 6) // 主塔
  px(ctx, C, cx + 2, 33, 1, 2)
  px(ctx, C, cx - 8, 46, 3, 6) // 左尖塔
  px(ctx, C, cx - 7, 44, 1, 2)
  px(ctx, C, cx + 11, 46, 3, 6) // 右尖塔
  px(ctx, C, cx + 12, 44, 1, 2)
  px(ctx, '#fff1b8', cx + 2, 45, 1, 1) // 窗光
  px(ctx, '#fff1b8', cx + 5, 47, 1, 1)
  ridge(66, 9, 11, 21, '#4f7f86')
  // 草地與跑道
  px(ctx, '#32a862', 0, 74, AW, AH - 74)
  px(ctx, '#1b633c', 0, 74, AW, 1)
  for (let x = 0; x < AW; x += 3) px(ctx, '#5fcf86', x + ((x / 3) % 2), 76)
  px(ctx, '#3b4b59', 0, 80, AW, 8)
  px(ctx, '#fbf8ef', 0, 83, AW, 1)
  for (let x = 2; x < AW; x += 8) px(ctx, '#3b4b59', x, 83, 3, 1)
  px(ctx, '#1b633c', 0, 88, AW, AH - 88)
  // 角色腳下：橢圓陰影
  for (const [w, y, a] of [[20, 80, 0.18], [28, 81, 0.22], [20, 82, 0.18]] as const) px(ctx, `rgba(10,20,40,${a})`, 48 - w / 2, y, w, 1)
  // 正面大圖
  drawPortrait(ctx, cfg, { anim: 'idle', frame: 0, lift: 0, face: cfg.face, emote: null, now: 0 }, 28, 20)
}

function drawStrip(ctx: CanvasRenderingContext2D, cfg: AvatarConfig) {
  px(ctx, '#151e2b', 0, 0, SW, SH)
  for (let i = 0; i < 18; i++) px(ctx, '#1d293a', (i * 37) % SW, (i * 13) % 34, 1, 1)
  px(ctx, '#32a862', 0, 44, SW, 2)
  px(ctx, '#3b4b59', 0, 46, SW, 6)
  px(ctx, '#fbf8ef', 0, 48, SW, 1)
  for (let x = 1; x < SW; x += 8) px(ctx, '#3b4b59', x, 48, 3, 1)
  // 跑步動作的四格：側面剪影排成一列
  const frames = [0, 2, 4, 6]
  frames.forEach((f, i) => {
    drawAvatar(ctx, cfg, { anim: 'run', frame: f, lift: 0, face: cfg.face, emote: null, now: 0 }, 36 + i * 56, 46, { shadow: true })
  })
}

async function drawCrew(ctx: CanvasRenderingContext2D, cfg: AvatarConfig, W = CW, H = CH, cols?: number, cellH = 42, dy = -7) {
  ctx.imageSmoothingEnabled = false
  const list = members.value
  await Promise.all(list.map((m) => preloadAvatar(m.cfg).catch(() => {})))
  // 大頭貼牆：每人一格頭像，主角放中間那格並加金框
  px(ctx, '#141923', 0, 0, W, H)
  // 固定兩排，欄數跟著人數變；格寬自動縮放
  const total = list.length + 1
  const COLS = cols ?? Math.max(1, Math.ceil(total / 2))
  const GAP = cols ? 4 : 2
  const CELL_W = Math.min(cols ? 44 : 32, Math.floor((W - 4 - (COLS - 1) * GAP) / COLS))
  const CELL_H = cellH
  const all = [...list.map((m) => ({ cfg: m.cfg, hero: false }))]
  all.splice(Math.min(Math.floor(COLS / 2), all.length), 0, { cfg, hero: true })
  const rowsN = Math.ceil(all.length / COLS)
  const gridW = COLS * CELL_W + (COLS - 1) * GAP
  const gridH = rowsN * CELL_H + (rowsN - 1) * (GAP + 2)
  const ox = Math.round((W - gridW) / 2)
  const oy = Math.round((H - gridH) / 2)
  const sky = ['#2f6ca0', '#3c7fb0', '#5d9ec4', '#7fb6c9', '#a3cbb8', '#dce5c6']
  all.forEach((p, i) => {
    const row = Math.floor(i / COLS)
    // 最後一排人數不滿時置中
    const inRow = Math.min(COLS, all.length - row * COLS)
    const col = i % COLS
    const rowOx = ox + Math.round(((COLS - inRow) * (CELL_W + GAP)) / 2)
    const x = rowOx + col * (CELL_W + GAP)
    const y = oy + row * (CELL_H + GAP + 2)
    // 格子底：跟主圖同色系的天空色帶
    const bh = Math.ceil(CELL_H / sky.length)
    sky.forEach((c, k) => px(ctx, c, x, y + k * bh, CELL_W, Math.min(bh, CELL_H - k * bh)))
    // 頭像：從正面圖裁上半身
    const cell = document.createElement('canvas')
    cell.width = CELL_W
    cell.height = CELL_H
    const g = cell.getContext('2d')!
    g.imageSmoothingEnabled = false
    drawPortrait(g, p.cfg, { anim: 'idle', frame: 0, lift: 0, face: p.cfg.face, emote: null, now: 0 }, -Math.round((40 - CELL_W) / 2), dy)
    ctx.drawImage(cell, x, y)
    // 外框：主角金框，其他人深色框
    const frame = p.hero ? '#ffd98a' : '#3b4b59'
    px(ctx, frame, x - 1, y - 1, CELL_W + 2, 1)
    px(ctx, frame, x - 1, y + CELL_H, CELL_W + 2, 1)
    px(ctx, frame, x - 1, y, 1, CELL_H)
    px(ctx, frame, x + CELL_W, y, 1, CELL_H)
    if (p.hero) {
      px(ctx, 'rgba(255,217,138,.45)', x - 2, y - 2, CELL_W + 4, 1)
      px(ctx, 'rgba(255,217,138,.45)', x - 2, y + CELL_H + 1, CELL_W + 4, 1)
      px(ctx, 'rgba(255,217,138,.45)', x - 2, y - 1, 1, CELL_H + 2)
      px(ctx, 'rgba(255,217,138,.45)', x + CELL_W + 1, y - 1, 1, CELL_H + 2)
    }
  })
}

/** 每次重畫遞增；較早開始、較晚載完的那次不要蓋掉新的 */
let drawSeq = 0
async function draw() {
  const seq = ++drawSeq
  ready.value = false
  const cfg = props.config
  await preloadAvatar(cfg).catch(() => {})
  await document.fonts.ready
  await nextTick()
  if (seq !== drawSeq) return
  const a = art.value?.getContext('2d')
  const s = strip.value?.getContext('2d')
  if (a) drawArt(a, cfg)
  if (s) drawStrip(s, cfg)
  const g = crew.value?.getContext('2d')
  if (g) await drawCrew(g, cfg)
  const wctx = wall.value?.getContext('2d')
  if (wctx) await drawCrew(wctx, cfg) // 跟正面 group 版同一款：兩排、欄數跟人數
  if (seq !== drawSeq) return
  slots.value.forEach((c, i) => {
    const ctx = c.getContext('2d')
    const e = SLOT_EMOTES[i]
    if (!ctx || !e) return
    px(ctx, '#1d293a', 0, 0, 40, 40)
    for (let y = 0; y < 40; y += 4) for (let x = (y / 4) % 2 ? 2 : 0; x < 40; x += 4) px(ctx, '#223047', x, y)
    drawPortrait(ctx, cfg, { anim: 'idle', frame: 0, lift: 0, face: e.face, emote: { face: e.face, icon: e.icon, start: 0, until: 4000 }, now: 800 }, 0, -7)
  })
  ready.value = true
  emit('ready')
}

onMounted(draw)
watch(() => [props.config, props.name, props.roster, variant.value], draw)
</script>

<template>
  <article class="card" :class="{ tall: variant === 'group', back: variant === 'back' }" :data-ready="ready">
    <header class="top">
      <span class="gem" aria-hidden="true"></span>
      <h1 class="brand">GARMIN RUN STORY</h1>
      <span class="gem" aria-hidden="true"></span>
    </header>
    <p class="sub">GRC · 2026</p>

    <template v-if="variant !== 'back'">
      <div class="art">
        <canvas ref="art" class="pixel" :width="AW" :height="AH"></canvas>
      </div>

      <div class="plate">
        <p class="label">跑者</p>
        <p class="name">{{ name }}</p>
      </div>

      <div v-if="variant === 'run'" class="strip">
        <canvas ref="strip" class="pixel" :width="SW" :height="SH"></canvas>
      </div>
      <div v-else-if="variant === 'group'" class="crew">
        <canvas ref="crew" class="pixel" :width="CW" :height="CH"></canvas>
      </div>
      <ul v-else class="slots">
        <li v-for="(e, i) in SLOT_EMOTES" :key="e.face" class="slot">
          <canvas :ref="(el) => { if (el) slots[i] = el as HTMLCanvasElement }" class="pixel" width="40" height="40"></canvas>
        </li>
      </ul>
    </template>
    <template v-else>
      <p class="roster-title">跑者集合</p>
      <div class="wall">
        <canvas ref="wall" class="pixel" :width="BW" :height="BH"></canvas>
      </div>
      <p class="roster-count serial"><b>{{ noText }}</b> / {{ ofText }}</p>
    </template>

    <footer v-if="variant !== 'back'" class="foot">
      <span class="serial"><b>{{ noText }}</b> / {{ ofText }}</span>
    </footer>
  </article>
</template>

<style scoped>
.card {
  --edge: #141923;
  position: relative;
  width: 600px;
  /* 5.5 × 8.5 cm（600 × 927 ≈ 55:85） */
  height: 927px;
  padding: 26px 30px 22px;
  border-radius: 18px;
  background:
    radial-gradient(ellipse at 50% 0%, rgba(77, 238, 234, 0.16), transparent 60%),
    linear-gradient(180deg, #1d293a 0%, #121a26 100%);
  box-shadow:
    inset 0 0 0 4px var(--edge),
    inset 0 0 0 8px #d4a843,
    inset 0 0 0 10px var(--edge),
    inset 0 0 0 12px #7a5310,
    0 14px 40px rgba(0, 0, 0, 0.45);
  font-family: var(--font-pixel);
  color: var(--snow);
  display: flex;
  flex-direction: column;
  gap: 22px;
  background-image:
    var(--corner-tl), var(--corner-tr), var(--corner-bl), var(--corner-br),
    radial-gradient(ellipse at 50% 0%, rgba(77, 238, 234, 0.16), transparent 60%),
    linear-gradient(180deg, #1d293a 0%, #121a26 100%);
  background-repeat: no-repeat;
  background-size: 28px 28px, 28px 28px, 28px 28px, 28px 28px, 100% 100%, 100% 100%;
  background-position:
    top 18px left 18px,
    top 18px right 18px,
    bottom 18px left 18px,
    bottom 18px right 18px,
    0 0,
    0 0;
}
.top {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  margin-top: 10px;
}
.brand {
  margin: 0;
  font-size: 34px;
  line-height: 1.1;
  letter-spacing: 0.06em;
  color: #fff1b8;
  text-shadow:
    0 2px 0 var(--edge), 2px 0 0 var(--edge), -2px 0 0 var(--edge), 0 -2px 0 var(--edge),
    2px 2px 0 var(--edge), -2px -2px 0 var(--edge), 2px -2px 0 var(--edge), -2px 2px 0 var(--edge),
    0 4px 0 #7a5310, 0 0 18px rgba(240, 196, 77, 0.45);
}
.gem {
  width: 12px;
  height: 12px;
  background: var(--sheikah);
  transform: rotate(45deg);
  box-shadow: 0 0 0 2px var(--edge), 0 0 10px var(--sheikah-glow);
}
.sub {
  margin: -6px 0 0;
  text-align: center;
  font-size: 15px;
  letter-spacing: 0.32em;
  color: var(--sheikah);
  text-shadow: 0 0 8px var(--sheikah-glow);
}
.art {
  flex-shrink: 0;
  position: relative;
  align-self: center;
  width: 480px;
  height: 440px;
  box-shadow:
    0 0 0 4px var(--edge),
    0 0 0 7px var(--gold),
    0 0 0 9px var(--edge),
    0 0 22px rgba(240, 196, 77, 0.3);
  margin-top: 6px;
}
.art canvas {
  display: block;
  width: 480px;
  height: 440px;
}
.plate {
  align-self: center;
  width: 480px;
  margin-top: 10px;
  padding: 10px 18px 12px;
  text-align: center;
  background: rgba(20, 27, 38, 0.92);
  box-shadow:
    0 0 0 2px var(--edge),
    0 0 0 4px var(--gold-border),
    inset 0 0 18px rgba(77, 238, 234, 0.08);
}
.label {
  margin: 0;
  font-size: 13px;
  letter-spacing: 0.4em;
  color: var(--gold);
}
.name {
  margin: 2px 0 0;
  font-size: 40px;
  line-height: 1.15;
  color: var(--snow);
  word-break: break-all;
  text-shadow: 0 3px 0 var(--edge), 0 0 14px rgba(77, 238, 234, 0.35);
}
.strip {
  flex-shrink: 0;
  align-self: center;
  width: 480px;
  height: 104px;
  overflow: hidden;
  box-shadow: 0 0 0 2px var(--edge), 0 0 0 3px rgba(212, 168, 67, 0.45);
}
.strip canvas {
  display: block;
  width: 480px;
  height: 104px;
}
.slots {
  flex-shrink: 0;
  align-self: center;
  width: 480px;
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 16px;
}
.slot {
  display: flex;
  flex-direction: column;
  align-items: center;
}
.slot canvas {
  display: block;
  width: 96px;
  height: 96px;
  box-shadow:
    0 0 0 3px var(--edge),
    0 0 0 5px var(--gold),
    0 0 0 7px var(--edge),
    0 0 12px rgba(240, 196, 77, 0.25);
}
.card.tall {
  height: 962px;
}
.crew {
  flex-shrink: 0;
  align-self: center;
  width: 480px;
  height: 184px;
  overflow: hidden;
  box-shadow:
    0 0 0 3px var(--edge),
    0 0 0 5px var(--gold),
    0 0 0 7px var(--edge),
    0 0 12px rgba(240, 196, 77, 0.25);
}
.crew canvas {
  display: block;
  width: 480px;
  height: 184px;
}
.roster-title {
  margin: 22px 0 0;
  text-align: center;
  font-size: 26px;
  letter-spacing: 0.5em;
  text-indent: 0.5em;
  color: #fff1b8;
  text-shadow: 0 3px 0 var(--edge), 0 0 14px rgba(240, 196, 77, 0.4);
}
.wall {
  flex-shrink: 0;
  align-self: center;
  width: 480px;
  box-shadow:
    0 0 0 4px var(--edge),
    0 0 0 7px var(--gold),
    0 0 0 9px var(--edge),
    0 0 22px rgba(240, 196, 77, 0.3);
}
.wall canvas {
  display: block;
  width: 480px;
  height: auto;
}
.roster-count {
  margin: 10px 0 auto;
  text-align: center;
  font-size: 18px;
  letter-spacing: 0.1em;
  color: #98aebc;
}
.card.back .top {
  margin-top: auto;
}
.serial b {
  color: var(--gold);
  font-weight: normal;
}
.foot {
  margin-top: auto;
  display: flex;
  justify-content: flex-end;
  padding: 0 26px 4px;
  font-size: 14px;
  color: #98aebc;
  letter-spacing: 0.1em;
}
</style>
