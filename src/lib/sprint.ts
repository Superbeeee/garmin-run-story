/**
 * 第三個遊戲：狂點衝刺賽。
 *
 * 場次、加入、倒數起跑、送成績、排名都沿用障礙賽（races 表，kind = 'sprint'）。
 * 每支手機自己數點了幾下，點滿 TAPS 下就衝線，完賽時間 = 第 TAPS 下的時間。
 * 位置回報沿用障礙賽的 sendPos：d = 點了幾下，stumbling 欄位拿來表示「狂熱中」。
 */

/** 點滿幾下衝線；平均每秒 8 下約 15 秒 */
export const TAPS = 120
/** 兩下之間至少要隔這麼久才算（避免連點器或手掌一次拍很多下）；每秒最多約 22 下 */
export const MIN_GAP_MS = 45
/** 合理的最短完賽時間；資料庫 submit_race_result 的衝刺賽下限取 5000，改規則時兩邊一起改 */
export const SPRINT_MIN_MS = 5000
/** 每秒點這麼多下以上進入狂熱模式（畫面更華麗） */
export const FEVER_RATE = 7
/** 計算點擊速度的時間窗 */
const RATE_WINDOW_MS = 1000

/** 一位玩家的點擊紀錄；t 為起跑後經過的毫秒 */
export class TapCounter {
  taps = 0
  finishMs: number | null = null
  private lastAt = -Infinity
  private recent: number[] = []

  /** 點一下；回傳有沒有算進去 */
  tap(t: number): boolean {
    if (this.finishMs !== null || t - this.lastAt < MIN_GAP_MS) return false
    this.lastAt = t
    this.taps++
    this.recent.push(t)
    if (this.recent.length > 40) this.recent.shift()
    if (this.taps >= TAPS) this.finishMs = Math.round(t)
    return true
  }

  /** 目前每秒幾下（最近 1 秒內） */
  rate(t: number): number {
    const from = t - RATE_WINDOW_MS
    let n = 0
    for (let i = this.recent.length - 1; i >= 0 && this.recent[i] > from; i--) n++
    return n * (1000 / RATE_WINDOW_MS)
  }

  /** 重新整理頁面後接回原本的進度 */
  restore(taps: number) {
    this.taps = Math.min(Math.max(0, Math.floor(taps)), TAPS - 1)
  }

  reset() {
    this.taps = 0
    this.finishMs = null
    this.lastAt = -Infinity
    this.recent = []
  }
}
