/**
 * 障礙賽的場景：會捲動的跑道背景、障礙物、起跑線與終點線。
 * 背景沿用 drawCrowdTrack（海拉魯跑道），先畫成一張很寬的圖再依鏡頭位置裁切；遠景捲得比地面慢。
 */
import type { Obstacle } from '../lib/race'
import { drawCrowdTrack } from './track'

/** 天空與遠山每 160 px 重複一次 */
const SKY_PERIOD = 160
/** 欄杆（12）、小花（24）、石板紋（22、28）的最小公倍數 */
const GROUND_PERIOD = 1848
const mod = (v: number, m: number) => ((v % m) + m) % m

/** 回傳畫背景的函式；cam 為畫面左緣在賽道上的位置 */
export function createRaceBackdrop(w: number, h: number, trackTop: number) {
  const src = document.createElement('canvas')
  src.width = w + GROUND_PERIOD
  src.height = h
  drawCrowdTrack(src.getContext('2d')!, src.width, h, trackTop)
  // 欄杆柱頂以上是遠景
  const split = trackTop - 12
  return (ctx: CanvasRenderingContext2D, cam: number) => {
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(src, Math.floor(mod(cam * 0.2, SKY_PERIOD)), 0, w, split, 0, 0, w, split)
    ctx.drawImage(src, Math.floor(mod(cam, GROUND_PERIOD)), split, w, h - split, 0, split, w, h - split)
  }
}

/** 畫一個障礙；(x, y) 為左緣與地面，knocked 表示已被撞倒 */
export function drawObstacle(ctx: CanvasRenderingContext2D, o: Obstacle, x0: number, y0: number, knocked = false): void {
  const x = Math.round(x0)
  const y = Math.round(y0)
  const r = (dx: number, dy: number, w: number, h: number, c: string) => {
    ctx.fillStyle = c
    ctx.fillRect(x + dx, y + dy, w, h)
  }
  if (o.kind === 'cone') {
    if (knocked) {
      // 倒在地上
      r(0, -5, 12, 5, '#141923')
      r(1, -4, 10, 3, '#f08a2c')
      r(5, -4, 2, 3, '#fbf8ef')
      return
    }
    r(-2, -2, 12, 3, '#141923')
    r(-1, -2, 10, 2, '#c8601a')
    r(0, -6, 8, 4, '#141923')
    r(1, -5, 6, 3, '#f08a2c')
    r(1, -9, 6, 4, '#141923')
    r(2, -8, 4, 3, '#fbf8ef')
    r(2, -11, 4, 3, '#141923')
    r(3, -10, 2, 2, '#f08a2c')
  } else if (o.kind === 'hurdle') {
    if (knocked) {
      r(-4, -4, 16, 4, '#141923')
      r(-3, -3, 14, 2, '#fbf8ef')
      r(1, -3, 3, 2, '#c93b4b')
      r(7, -3, 3, 2, '#c93b4b')
      return
    }
    // 底座、立柱、紅白相間的橫桿
    r(-3, -2, 12, 3, '#141923')
    r(-2, -1, 10, 1, '#6b7785')
    r(1, -14, 4, 13, '#141923')
    r(2, -13, 2, 12, '#aeb9c4')
    r(-3, -16, 12, 5, '#141923')
    r(-2, -15, 10, 3, '#fbf8ef')
    r(0, -15, 2, 3, '#c93b4b')
    r(4, -15, 2, 3, '#c93b4b')
  } else {
    // 水坑
    r(2, -1, o.w - 4, 1, '#1b386b')
    r(0, 0, o.w, 2, '#2e67b8')
    r(2, 2, o.w - 4, 1, '#1b386b')
    r(4, 0, 6, 1, '#8fd4ff')
    r(o.w - 9, 1, 4, 1, '#8fd4ff')
    if (knocked) {
      // 踩進去濺起的水花
      r(3, -5, 2, 3, '#8fd4ff')
      r(o.w - 6, -6, 2, 4, '#8fd4ff')
      r(o.w / 2, -8, 2, 3, '#ffffff')
      r(8, -3, 1, 2, '#ffffff')
    }
  }
}

/**
 * 橫越跑道的黑白格線（終點）或白線（起跑）；x0 為線在最下緣的左緣。
 * shear 為每往上 1 px 往右偏幾 px（主持畫面的跑道是斜的）。
 */
export function drawLine(ctx: CanvasRenderingContext2D, x0: number, top: number, bottom: number, checkered: boolean, shear = 0): void {
  for (let y = top, row = 0; y < bottom; y += 4, row++) {
    const x = Math.round(x0 + (bottom - y) * shear)
    const h = Math.min(4, bottom - y)
    if (!checkered) {
      ctx.fillStyle = '#fbf8ef'
      ctx.fillRect(x, y, 3, h)
      continue
    }
    for (let c = 0; c < 3; c++) {
      ctx.fillStyle = (row + c) % 2 ? '#141923' : '#fbf8ef'
      ctx.fillRect(x + c * 4, y, 4, h)
    }
  }
  if (!checkered) return
  const x = Math.round(x0 + (bottom - top) * shear)
  // 終點旗
  ctx.fillStyle = '#141923'
  ctx.fillRect(x + 5, top - 22, 2, 22)
  ctx.fillStyle = '#f0c44d'
  ctx.fillRect(x + 7, top - 22, 12, 8)
  ctx.fillStyle = '#c93b4b'
  ctx.fillRect(x + 7, top - 22, 6, 4)
  ctx.fillRect(x + 13, top - 18, 6, 4)
}
