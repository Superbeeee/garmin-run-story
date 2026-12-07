<script setup lang="ts">
/**
 * 頒獎台：聚光燈掃動，第三、二、一名的台座依序升起，角色從天而降。
 * 每揭曉一位就 emit('reveal', 名次)，由父層放彩帶與音效。第四名以後列在下面。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { formatMs, type RaceResult } from '../lib/race'
import AvatarPortrait from './AvatarPortrait.vue'
import RaceBoard from './RaceBoard.vue'

const props = defineProps<{ rows: RaceResult[] }>()
const emit = defineEmits<{ reveal: [rank: number] }>()

const finishers = computed(() => props.rows.filter((r) => r.ms !== null))
/** 台上的位置：左邊第二名、中間第一名、右邊第三名 */
const slots = computed(() =>
  [1, 0, 2].flatMap((i) => {
    const r = finishers.value[i]
    return r ? [{ row: r, place: i + 1 }] : []
  }),
)
const rest = computed(() => props.rows.filter((r) => !finishers.value.slice(0, 3).includes(r)))

/** 已揭曉到第幾名（4 表示還沒開始，1 表示全部揭曉） */
const shown = ref(4)
const timers: number[] = []
const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
onMounted(() => {
  const n = Math.min(3, finishers.value.length)
  const steps = reduce ? [0, 0, 0] : [700, 2100, 3900]
  for (let place = n; place >= 1; place--) {
    timers.push(
      window.setTimeout(() => {
        shown.value = place
        emit('reveal', place)
      }, steps[n - place]),
    )
  }
})
onBeforeUnmount(() => timers.forEach(clearTimeout))
</script>

<template>
  <div class="podium-wrap">
    <div class="beams" aria-hidden="true">
      <i class="beam a"></i>
      <i class="beam b"></i>
      <i class="beam c"></i>
    </div>
    <h1 class="headline"><span>狂點衝刺賽</span>頒獎典禮</h1>

    <div v-if="slots.length" class="podium">
      <div v-for="s in slots" :key="s.row.id" class="slot" :class="[`p${s.place}`, { on: shown <= s.place }]">
        <div class="hero">
          <div v-if="s.place === 1" class="rays" aria-hidden="true"></div>
          <span v-if="s.place === 1" class="crown" aria-hidden="true">♛</span>
          <AvatarPortrait :config="s.row.avatar" :label="s.row.name" class="portrait" />
        </div>
        <div class="plate">
          <b class="name">{{ s.row.name }}</b>
          <span class="time">{{ formatMs(s.row.ms ?? 0) }}</span>
        </div>
        <div class="block">
          <span class="num">{{ s.place }}</span>
        </div>
      </div>
    </div>
    <p v-else class="empty">這一場沒有人衝線。</p>

    <section v-if="rest.length" class="rest" :class="{ on: shown <= 1 || !slots.length }">
      <RaceBoard :rows="rest" :cols="rest.length > 24 ? 3 : rest.length > 8 ? 2 : 1" />
    </section>
  </div>
</template>

<style scoped>
.podium-wrap {
  position: relative;
  overflow: hidden;
  padding: 18px 12px 24px;
  border-radius: 2px;
  background:
    radial-gradient(ellipse at 50% 110%, rgba(255, 200, 90, 0.28), transparent 60%),
    radial-gradient(ellipse at 50% -20%, rgba(120, 90, 255, 0.35), transparent 55%),
    linear-gradient(180deg, #0b0f2a 0%, #1a1440 55%, #2a1336 100%);
}
/* 聚光燈 */
.beams {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.beam {
  position: absolute;
  bottom: -10%;
  width: 26%;
  height: 140%;
  transform-origin: 50% 100%;
  background: linear-gradient(0deg, rgba(255, 240, 190, 0.32), rgba(255, 240, 190, 0) 80%);
  clip-path: polygon(42% 100%, 58% 100%, 100% 0, 0 0);
  mix-blend-mode: screen;
  animation: sweep 5.5s ease-in-out infinite alternate;
}
.beam.a {
  left: 6%;
  animation-delay: -1s;
}
.beam.b {
  left: 37%;
  background: linear-gradient(0deg, rgba(160, 220, 255, 0.28), rgba(160, 220, 255, 0) 80%);
  animation-duration: 4.2s;
}
.beam.c {
  right: 6%;
  background: linear-gradient(0deg, rgba(255, 150, 200, 0.26), rgba(255, 150, 200, 0) 80%);
  animation-delay: -3s;
}
@keyframes sweep {
  from {
    transform: rotate(-24deg);
  }
  to {
    transform: rotate(24deg);
  }
}
.headline {
  position: relative;
  margin: 0 0 12px;
  text-align: center;
  font-weight: normal;
  font-size: clamp(28px, 4.2vw, 60px);
  letter-spacing: 0.08em;
  color: #fff3c4;
  text-shadow:
    0 0 2px #000,
    0 3px 0 #8a5a12,
    0 0 26px rgba(255, 200, 80, 0.75);
}
.headline span {
  display: block;
  font-size: 0.42em;
  letter-spacing: 0.3em;
  color: #9fd8ff;
  text-shadow: 0 0 12px rgba(120, 200, 255, 0.8);
}
.podium {
  position: relative;
  display: flex;
  justify-content: center;
  align-items: flex-end;
  gap: clamp(8px, 2vw, 28px);
  min-height: clamp(300px, 48vh, 520px);
}
.slot {
  position: relative;
  width: clamp(120px, 20vw, 260px);
  display: flex;
  flex-direction: column;
  align-items: center;
}
.hero {
  position: relative;
  display: grid;
  place-items: center;
  opacity: 0;
  transform: translateY(-140%);
}
.slot.on .hero {
  animation: drop 0.9s cubic-bezier(0.25, 1.6, 0.45, 1) 0.45s both;
}
.portrait {
  position: relative;
  width: clamp(64px, 8vw, 120px);
  height: auto;
  filter: drop-shadow(0 0 2px #000) drop-shadow(0 10px 16px rgba(0, 0, 0, 0.55));
}
.p1 .portrait {
  width: clamp(84px, 10.5vw, 160px);
}
.rays {
  position: absolute;
  width: 260%;
  aspect-ratio: 1;
  border-radius: 50%;
  background: repeating-conic-gradient(rgba(255, 220, 110, 0.55) 0 8deg, rgba(255, 220, 110, 0) 8deg 20deg);
  mask: radial-gradient(circle, #000 20%, transparent 68%);
  -webkit-mask: radial-gradient(circle, #000 20%, transparent 68%);
  animation: spin 9s linear infinite;
}
.crown {
  position: absolute;
  top: -0.9em;
  font-size: clamp(30px, 4vw, 58px);
  color: #ffd55a;
  text-shadow:
    0 0 2px #000,
    0 0 18px rgba(255, 210, 80, 0.9);
  animation: bob 1.4s ease-in-out infinite;
  z-index: 1;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@keyframes bob {
  50% {
    transform: translateY(-6px) rotate(-6deg);
  }
}
@keyframes drop {
  from {
    opacity: 0;
    transform: translateY(-140%);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
.plate {
  margin: 8px 0 6px;
  padding: 4px 12px;
  max-width: 100%;
  text-align: center;
  background: rgba(8, 10, 24, 0.75);
  border: 1px solid rgba(255, 215, 120, 0.6);
  border-radius: 2px;
  opacity: 0;
}
.slot.on .plate {
  animation: fade 0.5s ease-out 1s both;
}
@keyframes fade {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
.name {
  display: block;
  font-weight: normal;
  font-size: clamp(16px, 1.9vw, 28px);
  color: #fff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.time {
  font-size: clamp(14px, 1.5vw, 22px);
  color: #ffd55a;
  font-variant-numeric: tabular-nums;
}
.block {
  position: relative;
  width: 100%;
  display: grid;
  place-items: center;
  transform: scaleY(0);
  transform-origin: 50% 100%;
  border-radius: 2px 2px 0 0;
  box-shadow:
    inset 0 3px 0 rgba(255, 255, 255, 0.55),
    inset 0 -6px 0 rgba(0, 0, 0, 0.25),
    0 0 0 2px #141923,
    0 0 28px var(--glow);
}
.slot.on .block {
  animation: rise 0.7s cubic-bezier(0.2, 1.4, 0.4, 1) both;
}
@keyframes rise {
  to {
    transform: none;
  }
}
.p1 .block {
  --glow: rgba(255, 210, 80, 0.7);
  height: clamp(130px, 22vh, 230px);
  background: linear-gradient(180deg, #ffe58a 0%, #f0b52e 55%, #b57a12 100%);
}
.p2 .block {
  --glow: rgba(200, 220, 255, 0.5);
  height: clamp(95px, 16vh, 170px);
  background: linear-gradient(180deg, #ffffff 0%, #c6d0de 55%, #8692a6 100%);
}
.p3 .block {
  --glow: rgba(240, 160, 90, 0.5);
  height: clamp(70px, 11vh, 125px);
  background: linear-gradient(180deg, #ffd0a0 0%, #db8a48 55%, #9a5422 100%);
}
.block {
  container-type: size;
}
.num {
  font-size: min(72cqh, clamp(44px, 6vw, 96px));
  color: rgba(20, 25, 35, 0.82);
  text-shadow: 0 2px 0 rgba(255, 255, 255, 0.45);
}
.empty {
  position: relative;
  text-align: center;
  color: #dbe6ff;
  font-size: 22px;
}
.rest {
  position: relative;
  max-width: 1100px;
  margin: 22px auto 0;
  opacity: 0;
  transition: opacity 0.8s 1.4s;
}
.rest.on {
  opacity: 1;
}
@media (prefers-reduced-motion: reduce) {
  .beam,
  .rays,
  .crown {
    animation: none;
  }
  .slot.on .hero,
  .slot.on .plate,
  .slot.on .block {
    animation-duration: 0.01s;
    animation-delay: 0s;
  }
}
</style>
