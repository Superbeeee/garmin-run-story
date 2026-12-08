/**
 * 已經印好的實體跑者小卡：編號固定，依報名名字對應。
 * 不用即時排序計算，因為籤池可能有測試帳號或手動加入的名字。
 * 名字比對比照資料庫的規則：去頭尾空白、連續空白合併、不分大小寫。
 */
import { normalizeName } from './name'

/** 第 i 個是編號 i + 1 */
export const CARD_NAMES = [
  'GM_Superbe',
  '雪倫',
  'Banana',
  'Edward',
  '阿哲',
  '黛西',
  '梅',
  '嗡嗡🐝',
  '藥師',
  'Peter',
  '兔',
  'Peter國伭',
  '多多',
  'Tim',
  'Ella',
  'Wi',
  'Hoho',
  '偉柏',
  'Su',
] as const

export const CARD_TOTAL = CARD_NAMES.length

const key = (name: string) => normalizeName(name).toLowerCase()
const NO_BY_NAME = new Map(CARD_NAMES.map((n, i) => [key(n), i + 1]))

/** 這個名字的卡片編號（1 起算）；沒有印卡的人回傳 null */
export function cardNo(name: string): number | null {
  return NO_BY_NAME.get(key(name)) ?? null
}
