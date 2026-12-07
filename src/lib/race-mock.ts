/**
 * 本機模擬障礙賽後端：資料存在 localStorage，變動用 BroadcastChannel 通知其他分頁。
 * 規則比照 migration 裡的 function；模擬模式下每個登入者都是主持人。
 *
 * 多個分頁同時寫入：每個 key 只有一種寫入者——場次只有主持分頁寫，
 * 加入紀錄與成績每個玩家各自一個 key。場次帶版本號，收到通知後等讀得到該版本再處理。
 */
import { ApiError } from './api'
import { mockMyPlayer, mockPlayers } from './api-mock'
import { MIN_FINISH_MS, type RaceApi, type RaceResult, type RaceState } from './race'
import { SPRINT_MIN_MS } from './sprint'
import { readJson, removeKey, writeJson } from './storage'

const PREFIX = 'xmas-runner:mock-race:'
const RACES = `${PREFIX}races`
const entryKey = (raceId: string, playerId: string) => `${PREFIX}entry:${raceId}:${playerId}`
const CHANNEL = 'xmas-runner:mock-race'
/** 按下開始到起跑的倒數 */
const COUNTDOWN_MS = 4000

interface Entry {
  joinedAt: string
  ms: number | null
}
type Msg =
  | { type: 'state'; id: string; v: number }
  | { type: 'players'; id: string }
  | { type: 'pos'; id: string; p: string; d: number; h: number; s: boolean }
  | { type: 'jump'; id: string; p: string }

// 舊資料沒有 kind：視為障礙賽
const loadRaces = () => {
  const races = readJson<{ v: number; list: RaceState[] }>(RACES) ?? { v: 0, list: [] }
  for (const r of races.list) r.kind ??= 'obstacle'
  return races
}
const delay = () => new Promise((r) => setTimeout(r, 120))

function entries(raceId: string): (Entry & { playerId: string })[] {
  const pre = `${PREFIX}entry:${raceId}:`
  const out: (Entry & { playerId: string })[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      const e = k?.startsWith(pre) ? readJson<Entry>(k) : null
      if (k && e) out.push({ ...e, playerId: k.slice(pre.length) })
    }
  } catch {
    /* 忽略 */
  }
  return out.sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
}

const sender = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL)
function emit(msg: Msg) {
  sender?.postMessage(msg)
}
function listen(cb: (m: Msg) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {}
  const ch = new BroadcastChannel(CHANNEL)
  ch.onmessage = async (e) => {
    const m = e.data as Msg
    // 其他分頁的 localStorage 寫入可能比通知晚到：等讀得到該版本（最多 1 秒）
    if (m.type === 'state') for (let i = 0; i < 50 && loadRaces().v < m.v; i++) await new Promise((r) => setTimeout(r, 20))
    if (m.type === 'players') await new Promise((r) => setTimeout(r, 40))
    cb(m)
  }
  return () => ch.close()
}

function me() {
  const p = mockMyPlayer()
  if (!p) throw new ApiError('not_registered')
  return p
}
function updateRace(id: string, fn: (r: RaceState) => void) {
  const races = loadRaces()
  const r = races.list.find((x) => x.id === id)
  if (!r) throw new ApiError('game_not_found')
  fn(r)
  races.v++
  writeJson(RACES, races)
  emit({ type: 'state', id, v: races.v })
}

export function createMockRaceApi(): RaceApi {
  const getRace = async (id: string) => loadRaces().list.find((x) => x.id === id) ?? null
  return {
    async join(code) {
      await delay()
      const player = me()
      const r = loadRaces().list.find((x) => x.code === code.trim().toUpperCase() && x.status !== 'finished')
      if (!r) throw new ApiError('game_not_found')
      const key = entryKey(r.id, player.id)
      if (readJson(key) === null) {
        writeJson(key, { joinedAt: new Date().toISOString(), ms: null } satisfies Entry)
        emit({ type: 'players', id: r.id })
      }
      return r.id
    },
    getRace,
    async results(id) {
      const all = new Map(mockPlayers().map((p) => [p.id, p]))
      const rows = entries(id).flatMap((e): RaceResult[] => {
        const p = all.get(e.playerId)
        return p ? [{ id: p.id, name: p.name, avatar: p.avatar, ms: e.ms, rank: null }] : []
      })
      const done = rows.filter((r) => r.ms !== null).sort((a, b) => a.ms! - b.ms!)
      for (const r of done) r.rank = done.findIndex((x) => x.ms === r.ms) + 1
      return [...done, ...rows.filter((r) => r.ms === null)]
    },
    async submitResult(id, ms) {
      const player = me()
      const r = loadRaces().list.find((x) => x.id === id)
      if (!r || r.status !== 'running' || r.startsAt === null) throw new ApiError('invalid_state')
      if (ms < (r.kind === 'sprint' ? SPRINT_MIN_MS : MIN_FINISH_MS) || ms > Date.now() - r.startsAt + 3000) throw new ApiError('invalid_state')
      const key = entryKey(id, player.id)
      const e = readJson<Entry>(key)
      if (!e) throw new ApiError('not_joined')
      if (e.ms === null) {
        writeJson(key, { ...e, ms: Math.round(ms) })
        emit({ type: 'players', id })
      }
    },
    watch(id, on) {
      const off = listen((m) => {
        if (m.id !== id) return
        if (m.type === 'state') getRace(id).then((r) => r && on.state(r))
        if (m.type === 'players') on.players?.()
      })
      getRace(id).then((r) => r && on.state(r))
      on.players?.()
      return off
    },
    sendPos(id, playerId, d, hits, stumbling) {
      emit({ type: 'pos', id, p: playerId, d: Math.round(d), h: hits, s: stumbling })
    },
    sendJump(id, playerId) {
      emit({ type: 'jump', id, p: playerId })
    },
    watchRunners(id, on) {
      return listen((m) => {
        if (m.id !== id) return
        if (m.type === 'pos') on.pos(m.p, m.d, m.h, m.s)
        if (m.type === 'jump') on.jump(m.p)
      })
    },

    async listRaces() {
      return [...loadRaces().list].reverse()
    },
    async createRace(code, kind = 'obstacle') {
      await delay()
      const c = code.trim().toUpperCase()
      if (!/^[A-Z0-9]{2,12}$/.test(c)) throw new ApiError('invalid_code')
      const races = loadRaces()
      if (races.list.some((r) => r.code === c && r.status !== 'finished')) throw new ApiError('code_taken')
      // 玩家用同一個欄位輸入代碼，不能跟進行中的搶答場次撞號
      const games = readJson<{ list: { code: string; status: string }[] }>('xmas-runner:mock-game:games')?.list ?? []
      if (games.some((g) => g.code === c && g.status !== 'finished')) throw new ApiError('code_taken')
      const r: RaceState = { id: crypto.randomUUID(), code: c, status: 'waiting', kind, seed: Math.floor(Math.random() * 2147483647), startsAt: null, createdAt: new Date().toISOString() }
      races.list.push(r)
      races.v++
      writeJson(RACES, races)
      return r.id
    },
    async start(id) {
      updateRace(id, (r) => {
        if (r.status !== 'waiting') throw new ApiError('invalid_state')
        r.status = 'running'
        r.startsAt = Date.now() + COUNTDOWN_MS
      })
    },
    async finish(id) {
      updateRace(id, (r) => {
        r.status = 'finished'
      })
    },
    async deleteRace(id) {
      await delay()
      const races = loadRaces()
      const r = races.list.find((x) => x.id === id)
      if (!r) throw new ApiError('game_not_found')
      if (r.status !== 'finished') throw new ApiError('invalid_state')
      for (const e of entries(id)) removeKey(entryKey(id, e.playerId))
      races.list = races.list.filter((x) => x.id !== id)
      races.v++
      writeJson(RACES, races)
    },
  }
}
