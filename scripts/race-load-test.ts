/**
 * 障礙賽的正式環境負載測試：模擬 N 支手機同時跑一場，不寫入任何資料。
 *
 *   - 每支手機一條 WebSocket（訂閱場次狀態頻道，和真的手機一樣）
 *   - 跑步中每 500ms 用 REST 送一次位置，約每 1.6 秒跳一次（送 jump），到測試專用頻道
 *   - 一個模擬主持畫面訂閱該頻道，分開統計位置與跳躍的遺失、延遲
 *   - 起跑前 N 人同時加入、終點時 N 人同時送成績的資料庫尖峰（以唯讀查詢代替），
 *     以及主持畫面每有一人完賽就重抓一次名單
 *
 * 執行：pnpm race-load-test [人數=20] [秒數=40]
 */
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'

const env = Object.fromEntries(
  readFileSync('.env.local', 'utf8')
    .split('\n')
    .filter((l) => /^\w+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
)
const N = Number(process.argv[2] ?? 20)
const SECONDS = Number(process.argv[3] ?? 40)
const POS_MS = 500
const TOPIC = `race-moves:loadtest-${Date.now()}`

const make = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((xs.length * p) / 100))]
const stat = (xs: number[]) => (xs.length ? `中位數 ${pct(xs, 50)}ms、95% ${pct(xs, 95)}ms、最慢 ${Math.max(...xs)}ms` : '（無資料）')

function subscribe(ch: RealtimeChannel): Promise<void> {
  return new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error('訂閱逾時')), 15000)
    ch.subscribe((status, err) => {
      if (status === 'SUBSCRIBED') {
        clearTimeout(timer)
        res()
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        clearTimeout(timer)
        rej(err ?? new Error(status))
      }
    })
  })
}

/** 模擬資料庫請求：N 支手機同時送，回傳每支的耗時 */
async function burst(clients: SupabaseClient[], errs: string[]): Promise<{ lat: number[]; all: number }> {
  const t0 = Date.now()
  const lat: number[] = []
  await Promise.all(
    clients.map(async (sb) => {
      const t = Date.now()
      const { error } = await sb.from('players').select('id, name, avatar').limit(30)
      if (error) errs.push(error.message)
      else lat.push(Date.now() - t)
    }),
  )
  return { lat, all: Date.now() - t0 }
}

async function main() {
  console.log(`模擬 ${N} 支手機跑障礙賽 ${SECONDS} 秒（頻道 ${TOPIC}）`)

  // 主持畫面
  const host = make()
  const got = { pos: [] as number[], jump: [] as number[] }
  const notes: string[] = []
  const hostCh = host
    .channel(TOPIC)
    .on('broadcast', { event: 'pos' }, ({ payload }) => got.pos.push(Date.now() - payload.ts))
    .on('broadcast', { event: 'jump' }, ({ payload }) => got.jump.push(Date.now() - payload.ts))
    .on('system', {}, (p) => notes.push(JSON.stringify(p).slice(0, 160)))
  await subscribe(hostCh)

  // 手機連線
  const t0 = Date.now()
  const phones = await Promise.all(
    Array.from({ length: N }, async (_, i) => {
      const sb = make()
      await subscribe(sb.channel(`race-state:loadtest-${t0}-${i}`))
      return { sb, sender: sb.channel(TOPIC) }
    }),
  )
  console.log(`✓ ${N + 1} 條 WebSocket 連線建立（${Date.now() - t0}ms）`)

  const dbErr: string[] = []
  const join = await burst(phones.map((p) => p.sb), dbErr)

  const sent = { pos: 0, jump: 0 }
  const sendLat: number[] = []
  const sendErr: string[] = []
  const send = (ch: RealtimeChannel, event: 'pos' | 'jump', payload: object) => {
    const t = Date.now()
    sent[event]++
    ch.httpSend(event, { ...payload, ts: t })
      .then(() => sendLat.push(Date.now() - t))
      .catch((e: Error) => sendErr.push(e.message.slice(0, 80)))
  }

  // 大家同時起跑
  const end = Date.now() + SECONDS * 1000
  const loops = phones.flatMap(({ sender }, i) => [
    (async () => {
      await sleep(Math.random() * POS_MS)
      while (Date.now() < end) {
        send(sender, 'pos', { p: `phone-${i}`, d: Math.round(Math.random() * 3600), h: 0, s: 0 })
        await sleep(POS_MS)
      }
    })(),
    (async () => {
      while (Date.now() < end) {
        await sleep(1300 + Math.random() * 600)
        send(sender, 'jump', { p: `phone-${i}` })
      }
    })(),
  ])
  await Promise.all(loops)

  // 終點：大家幾乎同時送成績，主持畫面每收到一筆就重抓名單
  const finish = await burst(phones.map((p) => p.sb), dbErr)
  const hostRefresh = await burst(Array.from({ length: N }, () => host), dbErr)
  await sleep(3000)

  const loss = (k: 'pos' | 'jump') => `送 ${sent[k]}、收 ${got[k].length}，遺失 ${(((sent[k] - got[k].length) / sent[k]) * 100).toFixed(1)}%`
  const total = sent.pos + sent.jump
  console.log('\n===== 結果 =====')
  console.log(`流量：每秒約 ${(total / SECONDS).toFixed(1)} 則送出，主持畫面每秒收 ${((got.pos.length + got.jump.length) / SECONDS).toFixed(1)} 則`)
  console.log(`位置：${loss('pos')}；延遲 ${stat(got.pos)}`)
  console.log(`跳躍：${loss('jump')}；延遲 ${stat(got.jump)}`)
  console.log(`REST 送出耗時：${stat(sendLat)}；失敗 ${sendErr.length} 次${sendErr.length ? '：' + [...new Set(sendErr)].slice(0, 3).join(' / ') : ''}`)
  if (notes.length) console.log(`系統訊息：${[...new Set(notes)].slice(0, 3).join(' / ')}`)
  console.log(`加入尖峰（${N} 人同時）：全部完成 ${join.all}ms；${stat(join.lat)}`)
  console.log(`完賽尖峰（${N} 人同時）：全部完成 ${finish.all}ms；${stat(finish.lat)}`)
  console.log(`主持畫面重抓名單 ${N} 次：全部完成 ${hostRefresh.all}ms；${stat(hostRefresh.lat)}`)
  console.log(`資料庫錯誤 ${dbErr.length} 次${dbErr.length ? '：' + [...new Set(dbErr)].slice(0, 3).join(' / ') : ''}`)

  // 順便確認障礙賽的資料表是否已建立
  const { error } = await host.from('races').select('id').limit(1)
  console.log(`races 資料表：${error ? `尚未建立（${error.code}）` : '已建立'}`)

  await Promise.all([host, ...phones.map((p) => p.sb)].map((c) => c.removeAllChannels()))
  process.exit(0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
