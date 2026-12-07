/**
 * 活動專區第二個遊戲：障礙賽跑。
 *
 * 每支手機各自跑自己的比賽：角色自動往前跑，點螢幕跳過障礙，撞到會跌倒停一下。
 * 越貼近障礙才起跳，落地後加速越多（貼太近會撞到），所以完賽時間不會只看撞了幾次。
 * 跳躍與碰撞都在手機本地判定（不受網路延遲影響）；所有人的賽道由同一個種子產生，所以完全相同。
 * 手機只定時回報「跑到哪裡」，主持畫面用這些回報畫出所有人的橫向卷軸。
 * 場次狀態存在資料庫、以 Realtime 推送；位置只走 broadcast。
 */
import type { GamePlayer } from './game'

export type RaceStatus = 'waiting' | 'running' | 'finished'
/** 玩法：障礙賽或狂點衝刺（同一套場次流程） */
export type RaceKind = 'obstacle' | 'sprint'

export interface RaceState {
  id: string
  code: string
  status: RaceStatus
  kind: RaceKind
  /** 產生賽道用的種子 */
  seed: number
  /** 起跑時間（伺服器時間，epoch ms）；按下開始後才有，會落在幾秒之後讓大家倒數 */
  startsAt: number | null
  createdAt: string
}

export interface RaceResult extends GamePlayer {
  /** 完賽時間（ms）；還沒跑完為 null */
  ms: number | null
  /** 名次（只排完賽的人） */
  rank: number | null
}

// ---------- 規則（距離單位為場景像素，時間為毫秒） ----------
/** 跑步速度 */
export const SPEED = 0.096
/** 賽道長度；一次都沒撞到、也沒有加速約 37.5 秒 */
export const LENGTH = 3600
/** 一次跳躍在空中的時間與最高高度 */
export const JUMP_MS = 560
export const JUMP_H = 26
/** 撞到障礙後跌倒停住的時間 */
export const STUMBLE_MS = 900
/** 角色身體的半寬（碰撞用） */
const HALF = 5
/**
 * 貼近起跳的加速：起跳時離障礙 BOOST_NEAR px 以內拿滿分、BOOST_FAR px 以上沒有，
 * 落地後 BOOST_MS 毫秒內速度最多增加 BOOST 倍。
 */
const BOOST_NEAR = 10
const BOOST_FAR = 36
const BOOST = 0.3
const BOOST_MS = 700
/**
 * 合理的最短完賽時間：就算全程都在加速也要這麼久（約 28.8 秒）。
 * 資料庫 submit_race_result 用同一個下限（28000），改規則時兩邊一起改。
 */
export const MIN_FINISH_MS = Math.floor(LENGTH / (SPEED * (1 + BOOST)))

export type ObstacleKind = 'cone' | 'hurdle' | 'puddle'
export interface Obstacle {
  /** 左緣位置 */
  x: number
  kind: ObstacleKind
  w: number
  /** 腳要高過這個高度才算跳過 */
  h: number
}
const SHAPE: Record<ObstacleKind, { w: number; h: number }> = {
  cone: { w: 8, h: 10 },
  hurdle: { w: 6, h: 14 },
  // 水坑很矮但很寬：太早或太晚起跳都會踩到
  puddle: { w: 24, h: 2 },
}
const KINDS: ObstacleKind[] = ['cone', 'hurdle', 'puddle']

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 由種子產生賽道：越後面障礙越密 */
export function buildCourse(seed: number): Obstacle[] {
  const rnd = mulberry32(seed)
  const out: Obstacle[] = []
  let x = 240
  while (x < LENGTH - 160) {
    const kind = KINDS[Math.floor(rnd() * KINDS.length)]
    out.push({ x: Math.round(x), kind, ...SHAPE[kind] })
    x += (130 + rnd() * 90) * (1 - 0.25 * (x / LENGTH))
  }
  return out
}

/** 起跳後 ms 毫秒時腳離地的高度（拋物線） */
export function jumpHeight(ms: number): number {
  const u = ms / JUMP_MS
  return u > 0 && u < 1 ? 4 * JUMP_H * u * (1 - u) : 0
}

/** 一位跑者的比賽狀態；時間 t 為起跑後經過的毫秒 */
export class RunnerSim {
  d = 0
  hits = 0
  /** 下一個還沒通過的障礙 */
  next = 0
  /** 被撞倒的障礙 */
  readonly knocked = new Set<number>()
  finishMs: number | null = null
  private jumpAt = -Infinity
  private stumbleUntil = -Infinity
  /** 這次起跳要跳過哪個障礙、起跳時離它多遠 */
  private jumpFor = -1
  private jumpLead = 0
  private boostUntil = -Infinity
  private boostMul = 1

  constructor(readonly course: Obstacle[]) {}

  height(t: number): number {
    return jumpHeight(t - this.jumpAt)
  }
  stumbling(t: number): boolean {
    return t < this.stumbleUntil
  }
  /** 起跳；在空中、跌倒中或已完賽時無效 */
  jump(t: number): boolean {
    if (this.finishMs !== null || this.stumbling(t) || t - this.jumpAt < JUMP_MS) return false
    this.jumpAt = t
    const o = this.course[this.next]
    this.jumpFor = o ? this.next : -1
    this.jumpLead = o ? o.x - this.d : 0
    return true
  }

  /** 重新整理頁面後接回原本的進度 */
  restore(d: number, hits: number) {
    this.d = Math.min(Math.max(0, d), LENGTH - 1)
    this.hits = hits
    this.next = this.course.findIndex((o) => o.x + o.w >= this.d - HALF)
    if (this.next < 0) this.next = this.course.length
  }

  boosting(t: number): boolean {
    return t < this.boostUntil
  }

  /**
   * 從 t0 推進到 t1。回傳這段時間內有沒有撞到障礙（hit），
   * 以及剛跳過障礙時起跳得多貼近（boost：0～1，沒有跳過為 -1）。
   */
  advance(t0: number, t1: number): { hit: boolean; boost: number } {
    let hit = false
    let boost = -1
    for (let t = Math.max(0, t0); t < t1 && this.finishMs === null; ) {
      const dt = Math.min(16, t1 - t)
      t += dt
      if (this.stumbling(t)) continue
      this.d += SPEED * dt * (this.boosting(t) ? this.boostMul : 1)
      let o = this.course[this.next]
      while (o && this.d - HALF > o.x + o.w) {
        // 跳過了：依起跳時的距離給加速
        if (this.jumpFor === this.next) {
          boost = Math.min(1, Math.max(0, (BOOST_FAR - this.jumpLead) / (BOOST_FAR - BOOST_NEAR)))
          this.boostMul = 1 + BOOST * boost
          this.boostUntil = t + BOOST_MS
        }
        o = this.course[++this.next]
      }
      if (o && this.d + HALF >= o.x && this.height(t) < o.h) {
        hit = true
        this.hits++
        this.knocked.add(this.next++)
        this.stumbleUntil = t + STUMBLE_MS
        this.jumpAt = -Infinity
        this.boostUntil = -Infinity
      }
      if (this.d >= LENGTH) {
        this.finishMs = Math.round(t - (this.d - LENGTH) / SPEED)
        this.d = LENGTH
      }
    }
    return { hit, boost }
  }
}

/** 完賽時間顯示：0:38.42 */
export function formatMs(ms: number): string {
  const s = Math.max(0, ms) / 1000
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`
}

export interface RaceApi {
  // 玩家
  join(code: string): Promise<string>
  getRace(id: string): Promise<RaceState | null>
  /** 所有參加者與成績：完賽的依時間排前面，其餘依加入順序 */
  results(id: string): Promise<RaceResult[]>
  /** 送出自己的完賽時間（只記第一次） */
  submitResult(id: string, ms: number): Promise<void>
  /** 訂閱場次狀態（與參加者、成績的變動，有給 players 才訂閱）；連上或重連時也會各觸發一次。回傳取消訂閱 */
  watch(id: string, on: { state(s: RaceState): void; players?(): void }): () => void
  /** 回報自己跑到哪裡，呼叫端負責節流 */
  sendPos(id: string, playerId: string, d: number, hits: number, stumbling: boolean): void
  sendJump(id: string, playerId: string): void
  /** 主持畫面收所有人的位置與跳躍 */
  watchRunners(id: string, on: { pos(playerId: string, d: number, hits: number, stumbling: boolean): void; jump(playerId: string): void }): () => void

  // 主持人
  listRaces(): Promise<RaceState[]>
  createRace(code: string, kind?: RaceKind): Promise<string>
  /** 開始倒數起跑 */
  start(id: string): Promise<void>
  finish(id: string): Promise<void>
  /** 刪除已結束的場次；進行中的丟出 invalid_state */
  deleteRace(id: string): Promise<void>
}

let instance: Promise<RaceApi> | null = null

export function getRaceApi(): Promise<RaceApi> {
  if (!instance) {
    const hasSupabase = import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY
    instance = hasSupabase ? import('./race-supabase').then((m) => m.createSupabaseRaceApi()) : import('./race-mock').then((m) => m.createMockRaceApi())
  }
  return instance
}
