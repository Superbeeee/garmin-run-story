<script setup lang="ts">
/** 障礙賽成績（手機結算與主持畫面共用）：完賽的依時間排名，沒跑完的排在後面 */
import { formatMs, type RaceResult } from '../lib/race'
import AvatarPortrait from './AvatarPortrait.vue'

/** cols：分幾欄（主持畫面人多時用），名次由上而下、再換下一欄 */
const props = defineProps<{ rows: RaceResult[]; meId?: string; cols?: number }>()
const perCol = () => Math.ceil(props.rows.length / (props.cols ?? 1))
</script>

<template>
  <ol class="board" :class="{ multi: (cols ?? 1) > 1 }" :style="(cols ?? 1) > 1 ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${perCol()}, auto)` } : undefined">
    <li v-for="r in rows" :key="r.id" class="win" :class="[r.rank ? `r${r.rank}` : 'dnf', { me: r.id === meId }]">
      <span class="rank">{{ r.rank ?? '—' }}</span>
      <AvatarPortrait :config="r.avatar" :label="r.name" />
      <b class="name">{{ r.name }}<span v-if="r.id === meId" class="you">（你）</span></b>
      <span class="time">{{ r.ms === null ? '未完賽' : formatMs(r.ms) }}</span>
    </li>
  </ol>
</template>

<style scoped>
.board {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 12px;
}
.board li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 16px;
  min-width: 0;
}
.board.multi {
  grid-auto-flow: column;
  gap: 8px 16px;
}
.board.multi li {
  padding: 3px 12px;
  gap: 10px;
}
.board.multi canvas {
  width: 22px;
  height: 34px;
}
.board.multi .rank {
  font-size: 18px;
}
.board.multi .time {
  font-size: 17px;
}
.board li.me {
  box-shadow:
    0 0 0 2px var(--outline),
    0 0 0 4.5px var(--gold),
    0 0 0 6.5px var(--outline),
    0 0 18px var(--gold-glow),
    0 10px 24px -6px rgba(10, 16, 26, 0.4);
}
.rank {
  flex: none;
  width: 1.9em;
  font-size: 22px;
  text-align: center;
}
.r1 .rank {
  color: #e6a800;
  text-shadow: 0 0 10px rgba(240, 196, 77, 0.55);
}
.r2 .rank {
  color: #7c95ad;
}
.r3 .rank {
  color: #c27229;
}
.board canvas {
  width: 32px;
  height: 50px;
  flex: none;
  filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.22));
}
.name {
  flex: 1;
  min-width: 0;
  font-weight: normal;
  overflow-wrap: anywhere;
}
.you {
  font-size: 13px;
  color: var(--gold-lo);
}
.time {
  flex: none;
  font-size: 20px;
  color: var(--gold-lo);
  font-variant-numeric: tabular-nums;
}
.dnf .time {
  font-size: 15px;
  color: var(--muted);
}
@media (prefers-color-scheme: dark) {
  .r1 .rank,
  .time {
    color: var(--gold);
  }
}
</style>
