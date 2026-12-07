<script setup lang="ts">
/** 得分排名（手機結算與主持畫面共用） */
import type { LeaderRow } from '../lib/game'
import AvatarPortrait from './AvatarPortrait.vue'

/**
 * marks：這一題每個人答對（true）或答錯（false），主持畫面公布答案時顯示
 * cols：分幾欄（主持畫面人多時用），名次由上而下、再換下一欄
 * plain：不顯示名次與分數（練習題公布時用）
 */
const props = defineProps<{ rows: LeaderRow[]; meId?: string; total?: number; marks?: Map<string, boolean>; cols?: number; plain?: boolean }>()
const multi = () => (props.cols ?? 1) > 1
</script>

<template>
  <ol
    class="board"
    :class="{ multi: multi() }"
    :style="multi() ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${Math.ceil(rows.length / cols!)}, auto)` } : undefined"
  >
    <li v-for="r in rows" :key="r.id" class="win" :class="[plain ? '' : `r${r.rank}`, { me: r.id === meId }]">
      <span v-if="!plain" class="rank">{{ r.rank }}</span>
      <AvatarPortrait :config="r.avatar" :label="r.name" />
      <b class="name">{{ r.name }}<span v-if="r.id === meId" class="you">（你）</span></b>
      <span v-if="marks?.has(r.id)" class="mark" :class="marks.get(r.id) ? 'ok' : 'ng'" :aria-label="marks.get(r.id) ? '這題答對' : '這題答錯'">{{ marks.get(r.id) ? '○' : '✕' }}</span>
      <span v-if="!plain" class="score">{{ r.score }}<small v-if="total"> / {{ total }}</small></span>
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
  gap: 6px 12px;
}
.board.multi li {
  /* 右邊多留空間，分數不會被框角擋到 */
  padding: 2px 20px 2px 10px;
  gap: 8px;
}
.board.multi canvas {
  width: 20px;
  height: 31px;
}
.board.multi .rank {
  font-size: 16px;
}
.board.multi .name {
  font-size: 14px;
}
.board.multi .score {
  font-size: 16px;
}
.mark {
  flex: none;
  font-size: 18px;
  line-height: 1;
}
.mark.ok {
  color: #2f9e5b;
}
.mark.ng {
  color: #c93b4b;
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
  text-shadow: 0 2px 0 rgba(0, 0, 0, 0.18);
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
.score {
  flex: none;
  font-size: 22px;
  color: var(--gold-lo);
}
@media (prefers-color-scheme: dark) {
  .r1 .rank,
  .score {
    color: var(--gold);
  }
}
.score small {
  font-size: 13px;
  color: var(--muted);
}
</style>
