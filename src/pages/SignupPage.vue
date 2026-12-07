<script setup lang="ts">
/**
 * 報名頁（mode = new）與修改造型頁（mode = edit）。
 * 進到這頁時已經登入（見 router 的 stage）；一個帳號只能報名一次。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  BANDS,
  BUILD_BY,
  CLOTH_COLORS,
  DEFAULT_CONFIG,
  EYE_OPTIONS,
  FACES,
  GENDERS,
  GLASSES,
  HAIR_BY,
  HAIR_COLORS,
  HATS,
  HATS_FIXED_COLOR,
  HEAD_BY,
  LEGS,
  SKINS,
  TOP_BY,
  withGender,
  type AvatarConfig,
  type Gender,
} from '../avatar'
import AvatarStage from '../components/AvatarStage.vue'
import ColorSwatches from '../components/ColorSwatches.vue'
import CreditsFooter from '../components/CreditsFooter.vue'
import OptionChips from '../components/OptionChips.vue'
import { ApiError, ERROR_TEXT, getApi, type AppSettings, type User } from '../lib/api'
import { NAME_MAX, nameError, normalizeName } from '../lib/name'
import { clearDraft, getDraft, saveDraft } from '../lib/registration'

const props = defineProps<{ mode: 'new' | 'edit' }>()
const route = useRoute()
const router = useRouter()
const debug = computed(() => 'debug' in route.query)
const isEdit = computed(() => props.mode === 'edit')

const draft = isEdit.value ? null : getDraft()
const config = ref<AvatarConfig>(draft?.config ?? { ...DEFAULT_CONFIG })
const name = ref(draft?.name ?? '')
const err = ref('')
const busy = ref(false)
const user = ref<User | null>(null)
/** 主持人關閉報名（新報名）或鎖定造型（修改）時不顯示表單 */
const settings = ref<AppSettings>({ registrationOpen: true, editingOpen: true })
const closed = computed(() => (isEdit.value ? !settings.value.editingOpen : !settings.value.registrationOpen))
/** 修改模式：先向後端取回原本的資料 */
const loadState = ref<'loading' | 'ready' | 'error'>(isEdit.value ? 'loading' : 'ready')

const gender = computed({
  get: () => config.value.gender,
  set: (g: Gender) => (config.value = withGender(config.value, g)),
})

onMounted(async () => {
  const api = await getApi()
  user.value = await api.getUser()
  settings.value = await api.settings().catch(() => settings.value)
  if (!isEdit.value) return
  try {
    const me = await api.getMine()
    if (!me) return router.replace('/')
    config.value = { ...me.avatar }
    name.value = me.name
    loadState.value = 'ready'
  } catch (e) {
    err.value = e instanceof ApiError ? ERROR_TEXT[e.code] : ERROR_TEXT.network
    loadState.value = 'error'
  }
})

// 報名前的草稿存在這台裝置，重新整理不會不見
watch(
  [config, name],
  () => {
    if (!isEdit.value) saveDraft(name.value, config.value)
  },
  { deep: true },
)

const nameInput = ref<HTMLInputElement>()

async function submit() {
  const n = normalizeName(name.value)
  const e = nameError(n)
  if (e) {
    err.value = e
    nameInput.value?.focus()
    return
  }
  err.value = ''
  busy.value = true
  try {
    const api = await getApi()
    const avatar = { ...config.value }
    if (isEdit.value) {
      await api.update(n, avatar)
      return router.push('/lobby')
    }
    await api.register(n, avatar)
    clearDraft()
    return router.push({ name: 'lobby', query: { joined: '1' } })
  } catch (e) {
    if (e instanceof ApiError && e.code === 'already_registered') return router.push('/lobby')
    if (e instanceof ApiError && e.code === 'not_signed_in') return router.replace('/login')
    // 填表時主持人剛好關閉：改顯示截止畫面
    if (e instanceof ApiError && (e.code === 'registration_closed' || e.code === 'editing_closed')) {
      settings.value = isEdit.value ? { ...settings.value, editingOpen: false } : { ...settings.value, registrationOpen: false }
    }
    err.value = e instanceof ApiError ? ERROR_TEXT[e.code] : ERROR_TEXT.network
  }
  busy.value = false
}

async function signOut() {
  await (await getApi()).signOut()
  router.replace('/login')
}
</script>

<template>
  <div class="wrap">
    <header>
      <p class="kicker">★ 聖誕交換禮物 ★ 跑者報名 ★</p>
      <h1 class="title">{{ closed ? (isEdit ? '造型已鎖定' : '報名已截止') : isEdit ? '修改你的跑者' : '捏一個你的跑者' }}</h1>
      <div v-if="closed" class="win dialog">
        <template v-if="isEdit">
          <p>活動要開始了，造型已經鎖定，不能再修改囉！</p>
          <RouterLink to="/lobby" class="btn">▶ 回到大廳</RouterLink>
        </template>
        <template v-else>
          <p>報名已經截止了，謝謝你的關注！<template v-if="user">（目前登入：{{ user.email }}）</template></p>
          <p class="muted">如果你已經報名過，可能是用了另一個 Google 帳號，請換回當初報名的帳號。</p>
          <button type="button" class="btn" @click="signOut">▶ 換帳號登入</button>
        </template>
      </div>
      <div v-else class="win dialog">
        <p v-if="isEdit">改好之後按「儲存修改」，活動當天就會用新的造型登場。</p>
        <p v-else>選好造型、填上名字，按下「完成報名」就報名成功了！活動當天會用這個角色一起玩遊戲，之後用同一個帳號登入就能修改。</p>
        <span class="next cursor" aria-hidden="true">▼</span>
      </div>
    </header>

    <template v-if="!closed">
    <AvatarStage class="stage" :config="config" :debug="debug" sticky-on-mobile />

    <section class="win panel" aria-label="造型設定">
      <span class="win-tag">造型設定</span>
      <p v-if="loadState === 'loading'" class="muted loading">讀取你的造型中<span class="cursor">…</span></p>
      <fieldset>
        <legend>性別</legend>
        <OptionChips v-model="gender" :options="GENDERS" label="性別" />
      </fieldset>
      <fieldset>
        <legend>體型與臉型</legend>
        <OptionChips v-model="config.build" :options="BUILD_BY[config.gender]" label="體型" />
        <OptionChips v-model="config.head" :options="HEAD_BY[config.gender]" label="臉型" />
      </fieldset>
      <fieldset>
        <legend>膚色</legend>
        <ColorSwatches v-model="config.skin" :options="SKINS" material="body" label="膚色" />
      </fieldset>
      <fieldset>
        <legend>預設表情與眼睛</legend>
        <OptionChips v-model="config.face" :options="FACES" label="預設表情" />
        <ColorSwatches v-model="config.eye" :options="EYE_OPTIONS" material="eye" label="眼睛顏色" />
      </fieldset>
      <fieldset>
        <legend>髮型</legend>
        <OptionChips v-model="config.hair" :options="HAIR_BY[config.gender]" label="髮型" />
        <ColorSwatches v-model="config.hairColor" :options="HAIR_COLORS" material="hair" label="髮色" />
      </fieldset>
      <fieldset>
        <legend>上衣</legend>
        <OptionChips v-model="config.top" :options="TOP_BY[config.gender]" label="上衣款式" />
        <ColorSwatches v-model="config.topColor" :options="CLOTH_COLORS" material="cloth" label="上衣顏色" />
      </fieldset>
      <fieldset>
        <legend>褲子</legend>
        <OptionChips v-model="config.legs" :options="LEGS" label="褲子款式" />
        <ColorSwatches v-model="config.legsColor" :options="CLOTH_COLORS" material="cloth" label="褲子顏色" />
      </fieldset>
      <fieldset>
        <legend>鞋子</legend>
        <ColorSwatches v-model="config.shoesColor" :options="CLOTH_COLORS" material="cloth" label="鞋子顏色" />
      </fieldset>
      <fieldset>
        <legend>帽子</legend>
        <OptionChips v-model="config.hat" :options="HATS" label="帽子" />
        <ColorSwatches
          v-if="config.hat !== 'none' && !HATS_FIXED_COLOR.has(config.hat)"
          v-model="config.hatColor"
          :options="CLOTH_COLORS"
          material="cloth"
          label="帽子顏色"
        />
      </fieldset>
      <fieldset>
        <legend>眼鏡</legend>
        <OptionChips v-model="config.glasses" :options="GLASSES" label="眼鏡" />
        <ColorSwatches v-if="config.glasses !== 'none'" v-model="config.glassesColor" :options="CLOTH_COLORS" material="cloth" label="鏡框顏色" />
      </fieldset>
      <fieldset>
        <legend>髮帶</legend>
        <OptionChips v-model="config.band" :options="BANDS" label="髮帶" />
        <ColorSwatches v-if="config.band !== 'none'" v-model="config.bandColor" :options="CLOTH_COLORS" material="cloth" label="髮帶顏色" />
      </fieldset>

      <form class="signup" novalidate @submit.prevent="submit">
        <label for="name">▶ 你的名字</label>
        <div class="row">
          <input
            id="name"
            ref="nameInput"
            v-model="name"
            @input="err = ''"
            autocomplete="off"
            enterkeyhint="done"
            :maxlength="NAME_MAX + 10"
            placeholder="例如：Eason"
            :disabled="loadState !== 'ready'"
          />
          <button class="btn submit" type="submit" :disabled="busy || loadState !== 'ready'">
            {{ busy ? '送出中…' : isEdit ? '儲存修改' : '完成報名' }}
          </button>
        </div>
        <div class="err" role="alert">{{ err }}</div>
        <p v-if="user" class="account muted">
          已用 {{ user.email }} 登入<template v-if="!isEdit"> · <button type="button" class="linklike" @click="signOut">換帳號</button></template>
        </p>
        <RouterLink v-if="isEdit" to="/lobby" class="cancel muted">取消，回到大廳</RouterLink>
      </form>
    </section>
    </template>

    <CreditsFooter class="full" />
  </div>
</template>

<style scoped>
.wrap {
  max-width: 1100px;
  margin: 0 auto;
  padding: 28px 20px 48px;
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 28px;
  align-items: start;
}
header,
.full {
  grid-column: 1 / -1;
}
.kicker {
  display: inline-block;
  margin: 0 0 8px;
  padding: 3px 12px;
  font-size: 14px;
  letter-spacing: 0.12em;
  color: var(--gold-hi);
  background: rgba(20, 27, 38, 0.72);
  border: 1px solid var(--gold-border);
  border-radius: 2px;
  text-shadow: 0 2px 4px rgba(0, 0, 0, 0.6);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
}
/* 薩爾達 NPC 對話框 */
.dialog {
  margin-top: 18px;
  max-width: 62ch;
  padding: 14px 36px 14px 18px;
}
.dialog p {
  margin: 0;
}
.dialog .next {
  position: absolute;
  right: 14px;
  bottom: 10px;
  font-size: 12px;
  color: var(--gold);
}
.stage {
  position: sticky;
  top: 20px;
}
.panel {
  padding: 18px 20px 20px;
}
.loading {
  margin: 8px 0 0;
}
fieldset {
  border: 0;
  margin: 0;
  padding: 14px 0 15px;
  border-bottom: 1px solid var(--gold-border);
  min-width: 0;
}
legend {
  font-size: 16px;
  padding: 0;
  margin-bottom: 8px;
  letter-spacing: 0.04em;
}
legend::before {
  content: '◆ ';
  color: var(--gold-lo);
  font-size: 12px;
  vertical-align: 1px;
}
fieldset > :not(legend) + :not(legend) {
  margin-top: 10px;
}
.signup {
  padding-top: 18px;
}
.signup label {
  display: block;
  font-size: 16px;
  margin-bottom: 8px;
}
.row {
  display: flex;
  gap: 12px;
  align-items: center;
}
/* 輸入框：鑲金邊框與內凹石板質感 */
.row input {
  flex: 1;
  min-width: 0;
  margin: 4px;
  font: inherit;
  /* iOS 小於 16px 會自動放大畫面 */
  font-size: 18px;
  color: var(--ink);
  background: var(--panel-2);
  border: 0;
  border-radius: 2px;
  padding: 10px 14px;
  box-shadow:
    0 0 0 2px var(--outline),
    0 0 0 3.5px var(--gold-border),
    inset 0 2px 5px rgba(0, 0, 0, 0.18);
  transition:
    box-shadow 150ms ease,
    background-color 150ms ease;
}
.row input:focus {
  outline: none;
  background: var(--panel-solid);
  box-shadow:
    0 0 0 2px var(--outline),
    0 0 0 4px var(--gold),
    0 0 16px var(--gold-glow),
    inset 0 2px 4px rgba(0, 0, 0, 0.12);
}
.row input::placeholder {
  color: var(--muted);
}
.submit {
  flex: none;
}
.submit::before {
  content: '▶ ';
  font-size: 13px;
  vertical-align: 2px;
}
.err {
  color: var(--danger);
  font-size: 14px;
  margin-top: 8px;
  min-height: 1em;
}
.account {
  margin: 6px 0 0;
  font-size: 14px;
  overflow-wrap: anywhere;
}
.cancel {
  display: inline-block;
  margin-top: 8px;
  font-size: 14px;
}
@media (max-width: 820px) {
  .wrap {
    grid-template-columns: 1fr;
    gap: 22px;
    padding: 20px 16px 40px;
  }
  .stage {
    position: static;
  }
  .title {
    font-size: 26px;
  }
}
@media (max-width: 420px) {
  .row {
    flex-wrap: wrap;
  }
  .submit {
    flex: 1 1 100%;
  }
}
</style>
