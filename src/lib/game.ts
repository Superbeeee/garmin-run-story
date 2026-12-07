/**
 * 活動專區遊戲的後端介面：搶答跑位。
 * 場次狀態存在資料庫、以 Realtime 推送；角色位置只走 broadcast（手機送、主持畫面收）。
 * 沒有設定 Supabase 時使用本機模擬（localStorage + BroadcastChannel，可以開多個分頁當不同玩家）。
 */
import type { AvatarConfig } from '../avatar'

export type GameStatus = 'waiting' | 'question' | 'reveal' | 'finished'

export interface GameState {
  id: string
  code: string
  status: GameStatus
  /** 目前第幾題（0 起算，還沒開始為 -1） */
  qIndex: number
  /** 總題數（含練習題） */
  qTotal: number
  /** 最前面幾題是練習題（不計分） */
  practiceCount: number
  prompt: string | null
  choices: string[] | null
  /** 作答截止時間（伺服器時間，epoch ms） */
  endsAt: number | null
  /** 公布後才有 */
  answer: number | null
  /** 公布後才有：這題的解析 */
  explanation: string | null
  /** 目前這題答對得幾分 */
  qPoints: number | null
  /** 正式題的總分（排名的滿分） */
  totalPoints: number
  createdAt: string
}

export interface Question {
  id: string
  position: number
  prompt: string
  choices: string[]
  answer: number
  seconds: number
  /** 練習題：建立場次時排在最前面，不計分 */
  practice: boolean
  /** 答對得幾分（依難度 1～5） */
  points: number
  /** 公布答案時顯示的解析（選填） */
  explanation: string | null
}
export type QuestionInput = Omit<Question, 'id'> & { id?: string }

/** 目前這題是練習題 */
export const isPractice = (g: GameState) => g.qIndex >= 0 && g.qIndex < g.practiceCount
/** 正式題的題數（排名的分母） */
export const scoredTotal = (g: GameState) => g.qTotal - g.practiceCount
/** 題號標示：練習題不編號，正式題從 1 開始 */
export const questionLabel = (g: GameState) =>
  isPractice(g) ? '練習題・不計分' : `第 ${g.qIndex - g.practiceCount + 1} / ${scoredTotal(g)} 題${g.qPoints ? `・${g.qPoints} 分` : ''}`

export interface GamePlayer {
  id: string
  name: string
  avatar: AvatarConfig
}

/** 角色在場地上的位置：x 左右、y 前後（都是 0～1）；還沒收到 y 時用 defaultLane */
export interface Pos {
  x: number
  y?: number
}

/** 依 id 決定預設的前後位置，讓還沒移動過的角色錯開、不全疊在同一條線上 */
export function defaultLane(id: string): number {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return (h % 1000) / 1000
}

/** 玩家觸發的動作：跳躍，或第幾個表情（對應 EMOTES） */
export type GameAction = 'jump' | number

export const isGameAction = (a: unknown): a is GameAction => a === 'jump' || (Number.isInteger(a) && (a as number) >= 0 && (a as number) < 8)

export interface LeaderRow extends GamePlayer {
  score: number
  rank: number
}

export interface GameApi {
  isAdmin(): Promise<boolean>
  /** 伺服器時間 − 本機時間（ms），倒數用 */
  clockOffset(): Promise<number>

  // 玩家
  join(code: string): Promise<string>
  /** 這個角色已加入、還沒結束的場次（大廳的「繼續遊戲」） */
  activeGameOf(playerId: string): Promise<GameState | null>
  getGame(id: string): Promise<GameState | null>
  getPlayers(id: string): Promise<GamePlayer[]>
  /** 排名（只算正式題） */
  leaderboard(id: string): Promise<LeaderRow[]>
  /** 站在第 choice 個答案區；截止後丟出 too_late */
  setAnswer(id: string, qIndex: number, choice: number): Promise<void>
  myAnswer(id: string, qIndex: number): Promise<number | null>
  /** 訂閱場次狀態（與新加入的參加者，有給 players 才訂閱）；連上（或重連）時也會各觸發一次。回傳取消訂閱 */
  watch(id: string, on: { state(s: GameState): void; players?(): void }): () => void
  /** 玩家送出自己的位置（x、y 為 0～1），呼叫端負責節流 */
  sendMove(id: string, playerId: string, x: number, y: number): void
  /** 玩家送出跳躍或表情，呼叫端負責節流 */
  sendAction(id: string, playerId: string, action: GameAction): void
  /** 主持畫面收所有人的位置與動作 */
  watchMoves(id: string, on: { move(playerId: string, pos: Pos): void; action(playerId: string, a: GameAction): void }): () => void

  // 主持人
  listQuestions(): Promise<Question[]>
  saveQuestion(q: QuestionInput): Promise<void>
  deleteQuestion(id: string): Promise<void>
  listGames(): Promise<GameState[]>
  createGame(code: string): Promise<string>
  next(id: string): Promise<void>
  reveal(id: string): Promise<void>
  finish(id: string): Promise<void>
  /** 已公布的某一題每個人答對與否（沒作答的人不在裡面） */
  questionResults(id: string, qIndex: number): Promise<Map<string, boolean>>
  /** 刪除已結束的場次（連同參加者與作答紀錄）；進行中的丟出 invalid_state */
  deleteGame(id: string): Promise<void>
}

/** 答案區：把 0～1 的位置平均分成 n 區 */
export const zoneOf = (x: number, n: number) => Math.min(n - 1, Math.max(0, Math.floor(x * n)))

let instance: Promise<GameApi> | null = null

export function getGameApi(): Promise<GameApi> {
  if (!instance) {
    const hasSupabase = import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY
    instance = hasSupabase ? import('./game-supabase').then((m) => m.createSupabaseGameApi()) : import('./game-mock').then((m) => m.createMockGameApi())
  }
  return instance
}
