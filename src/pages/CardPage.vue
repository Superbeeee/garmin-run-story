<script setup lang="ts">
/**
 * 跑者小卡（開發用輸出頁）：/card?player=…&no=…&of=…&v=…&cfg=<AvatarConfig JSON>
 * 用無頭瀏覽器截圖 #card 輸出 PNG。卡面本身在 RunnerCard.vue。
 * 名單來自 src/dev-players.json（[{ name, avatar }]，不進版控）；沒有這個檔案時只有預設角色。
 */
import { onMounted } from 'vue'
import { useRoute } from 'vue-router'
import RunnerCard, { type RosterEntry } from '../components/RunnerCard.vue'
import { DEFAULT_CONFIG, parseAvatarConfig, type AvatarConfig } from '../avatar'

type RawPlayer = { name: string; avatar: unknown }
const found = import.meta.glob<RawPlayer[]>('../dev-players.json', { eager: true, import: 'default' })
const players: RawPlayer[] = Object.values(found)[0] ?? []

const route = useRoute()
const picked = players.find((p) => p.name === route.query.player)
const name = String(route.query.name ?? picked?.name ?? 'gm_superbe')
const no = String(route.query.no ?? '001')
/** 卡片總數（右下角收藏編號用），預設為報名人數 */
const of = String(route.query.of ?? players.length)
/** 印刷模式：設計尺寸 58×88mm、成品 55×85mm → 四邊各 1.5mm 出血（約 16.4px）、直角 */
const print = route.query.print === '1'
/** 版本：run＝下方跑步（預設）、emote＝下方表情、group＝下方大頭貼牆、back＝卡背（全員大頭貼牆） */
const variant = (['emote', 'group', 'back'] as const).find((v) => v === route.query.v) ?? 'run'
const roster: RosterEntry[] = players.flatMap((p) => {
  const c = parseAvatarConfig(p.avatar)
  return c ? [{ name: p.name, config: c }] : []
})
let cfg: AvatarConfig = (picked && parseAvatarConfig(picked.avatar)) || DEFAULT_CONFIG
try {
  if (route.query.cfg) cfg = parseAvatarConfig(JSON.parse(String(route.query.cfg))) ?? DEFAULT_CONFIG
} catch {
  /* 用預設 */
}

onMounted(() => {
  document.body.style.background = 'transparent'
})
</script>

<template>
  <div class="stage" :class="{ print }">
    <RunnerCard
      id="card"
      :name="name"
      :config="cfg"
      :no="no"
      :total="of"
      :side="variant === 'back' ? 'back' : 'front'"
      :front="variant === 'back' ? undefined : variant"
      :roster="roster"
    />
  </div>
</template>

<style scoped>
.stage {
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 0;
  background: transparent;
}
.stage.print {
  min-height: 0;
  width: 633px;
  height: 960px;
  padding: 16.5px;
  background: linear-gradient(180deg, #1d293a 0%, #121a26 100%);
}
/* RunnerCard 的最外層 .card 也帶著這頁的 scope，可以在這裡蓋掉 */
.stage.print .card {
  border-radius: 0;
  box-shadow:
    inset 0 0 0 4px var(--edge),
    inset 0 0 0 8px #d4a843,
    inset 0 0 0 10px var(--edge),
    inset 0 0 0 12px #7a5310;
}
</style>
