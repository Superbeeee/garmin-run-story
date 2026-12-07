/**
 * 主持畫面的聖誕背景音樂：用 Web Audio 即時合成 8-bit 風格的傳統聖誕歌（公有領域曲目），不需要音檔。
 *   - race：Jingle Bells，快節奏加鼓與雪橇鈴鐺，障礙賽用
 *   - quiz：Deck the Halls，比較慢、音量小，搶答時不吵
 *   - draw：播放音檔 public/audio/snowbound-cartridge.mp3（抽禮物用）；讀不到檔案時改播合成的 Silent Night。
 *     拉桿抽籤時會自動調小聲
 * 瀏覽器要求使用者操作後才能出聲：AudioContext 還沒啟動時，等第一次點擊或按鍵再開始。
 */
import { readJson, writeJson } from './storage'

export type BgmTrack = 'race' | 'quiz' | 'draw'

const MUTE_KEY = 'xmas-runner:bgm-muted'
const LOOKAHEAD = 0.4

/** 一個音：起始拍、音名（例如 'E5'）、拍數 */
type Note = [beat: number, note: string, beats: number]
interface Song {
  bpm: number
  beats: number
  lead: Note[]
  bass: Note[]
  leadType: OscillatorType
  leadVol: number
  bassVol: number
  /** 旋律再疊一層高八度（比較亮、比較熱鬧） */
  sparkle?: boolean
  /** 高八度那層的音色，預設 square；sine 比較像音樂盒 */
  sparkleType?: OscillatorType
  sparkleVol?: number
  /** 每個音響的比例（1 為連音），預設 0.85 */
  legato?: number
  /** 鼓與雪橇鈴鐺 */
  drums?: boolean
}

const SEMI: Record<string, number> = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 }
function freq(name: string): number {
  const m = /^([A-G])(#|b)?(\d)$/.exec(name)
  if (!m) return 440
  const n = SEMI[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (Number(m[3]) - 4) * 12
  return 440 * 2 ** (n / 12)
}

/** 把「音名 拍數」的序列排成連續的音 */
function seq(s: string, start = 0): Note[] {
  let t = start
  return s
    .trim()
    .split(/\s+/)
    .map((tok) => {
      const [n, d] = tok.split(':')
      const note: Note = [t, n, Number(d)]
      t += Number(d)
      return note
    })
}
const len = (notes: Note[]) => notes.reduce((s, n) => Math.max(s, n[0] + n[2]), 0)

/** 低音：每小節依和弦彈「根音、五度」交替 */
const ROOT: Record<string, [string, string]> = { C: ['C3', 'G3'], F: ['F3', 'C4'], G: ['G3', 'D3'], D: ['D3', 'A3'], A: ['A3', 'E3'] }
function bass(chords: string, perBar: number, step: number): Note[] {
  const out: Note[] = []
  chords
    .trim()
    .split(/\s+/)
    .forEach((c, bar) => {
      for (let i = 0; i < perBar / step; i++) out.push([bar * perBar + i * step, ROOT[c][i % 2], step])
    })
  return out
}

const JINGLE_VERSE = `
G4:1 E5:1 D5:1 C5:1 G4:3 G4:0.5 G4:0.5
G4:1 E5:1 D5:1 C5:1 A4:4
A4:1 F5:1 E5:1 D5:1 B4:4
G5:1 G5:1 F5:1 D5:1 E5:4
G4:1 E5:1 D5:1 C5:1 G4:4
G4:1 E5:1 D5:1 C5:1 A4:3 A4:1
A4:1 F5:1 E5:1 D5:1 G5:1 G5:1 G5:1 G5:1
A5:1 G5:1 F5:1 D5:1 C5:2 G5:2`
const JINGLE_CHORUS = `
E5:1 E5:1 E5:2 E5:1 E5:1 E5:2 E5:1 G5:1 C5:1.5 D5:0.5 E5:4
F5:1 F5:1 F5:1.5 F5:0.5 F5:1 E5:1 E5:1 E5:0.5 E5:0.5 E5:1 D5:1 D5:1 E5:1 D5:2 G5:2
E5:1 E5:1 E5:2 E5:1 E5:1 E5:2 E5:1 G5:1 C5:1.5 D5:0.5 E5:4
F5:1 F5:1 F5:1.5 F5:0.5 F5:1 E5:1 E5:1 E5:0.5 E5:0.5 G5:1 G5:1 F5:1 D5:1 C5:4`

const jingleLead = [...seq(JINGLE_VERSE), ...seq(JINGLE_CHORUS, 64)]
const JINGLE: Song = {
  bpm: 176,
  beats: 128,
  lead: jingleLead,
  bass: bass('C C C F F G G C C C C F F G G C  C C C C F C D G C C C C F C G C', 4, 1),
  leadType: 'square',
  leadVol: 0.05,
  bassVol: 0.09,
  sparkle: true,
  drums: true,
}

const DECK = `
G5:1.5 F5:0.5 E5:1 D5:1 C5:1 D5:1 E5:1 C5:1 D5:0.5 E5:0.5 F5:0.5 D5:0.5 E5:1.5 D5:0.5 C5:1 B4:1 C5:2
G5:1.5 F5:0.5 E5:1 D5:1 C5:1 D5:1 E5:1 C5:1 D5:0.5 E5:0.5 F5:0.5 D5:0.5 E5:1.5 D5:0.5 C5:1 B4:1 C5:2
D5:1.5 E5:0.5 F5:1 D5:1 E5:1.5 F5:0.5 G5:1 D5:1 E5:0.5 F5:0.5 G5:1 A5:0.5 B5:0.5 C6:1 B5:1 A5:1 G5:2
G5:1.5 F5:0.5 E5:1 D5:1 C5:1 D5:1 E5:1 C5:1 A5:0.5 A5:0.5 A5:0.5 A5:0.5 G5:1.5 F5:0.5 E5:1 D5:1 C5:2`
const deckLead = seq(DECK)
const DECK_SONG: Song = {
  bpm: 104,
  beats: len(deckLead),
  lead: deckLead,
  bass: bass('C C G C C C G C G C C G C C F C', 4, 2),
  leadType: 'triangle',
  leadVol: 0.09,
  bassVol: 0.07,
}

// 6/8 拍：一拍＝八分音符，每小節 6 拍
const SILENT = `
G4:3 A4:1 G4:2 E4:6 G4:3 A4:1 G4:2 E4:6
D5:4 D5:2 B4:6 C5:4 C5:2 G4:6
A4:4 A4:2 C5:3 B4:1 A4:2 G4:3 A4:1 G4:2 E4:6
A4:4 A4:2 C5:3 B4:1 A4:2 G4:3 A4:1 G4:2 E4:6
D5:4 D5:2 F5:3 D5:1 B4:2 C5:6 E5:6
C5:3 G4:1 E4:2 G4:3 F4:1 D4:2 C4:12`
const silentLead = seq(SILENT)
const SILENT_SONG: Song = {
  bpm: 138,
  beats: len(silentLead),
  lead: silentLead,
  bass: bass('C C C C G G C C F F C C F F C C G G C C C G C C', 6, 3),
  leadType: 'triangle',
  leadVol: 0.11,
  bassVol: 0.06,
  sparkle: true,
  sparkleType: 'sine',
  sparkleVol: 0.035,
  legato: 0.95,
}

const SONGS: Record<BgmTrack, Song> = { race: JINGLE, quiz: DECK_SONG, draw: SILENT_SONG }

let ctx: AudioContext | null = null
let master: GainNode | null = null
let muted = readJson<boolean>(MUTE_KEY) === true
let current: BgmTrack | null = null
let timer = 0
/** 這一輪歌曲開始的時間（AudioContext 時間）與下一個要排的音 */
let loopStart = 0
let idx = 0
/** f 為 0 時是打擊樂：kick 低音鼓、snare 小鼓、bell 雪橇鈴鐺 */
type Hit = 'kick' | 'snare' | 'bell'
let events: { beat: number; f: number; beats: number; type: OscillatorType; vol: number; hit?: Hit }[] = []
let legato = 0.85
/** 調小聲用（抽籤音效出來時），接在 master 後面 */
let duck: GainNode | null = null
let noiseBuf: AudioBuffer | null = null

export const isBgmMuted = () => muted

function audio(): AudioContext | null {
  try {
    if (!ctx) {
      ctx = new AudioContext()
      master = ctx.createGain()
      master.gain.value = muted ? 0 : 1
      duck = ctx.createGain()
      master.connect(duck).connect(ctx.destination)
    }
    return ctx
  } catch {
    return null
  }
}

/** 還不能出聲時，等使用者第一次操作再啟動 */
function resumeOnGesture() {
  const go = () => {
    void ctx?.resume()
    window.removeEventListener('pointerdown', go)
    window.removeEventListener('keydown', go)
  }
  window.addEventListener('pointerdown', go)
  window.addEventListener('keydown', go)
}

function play(f: number, t: number, dur: number, type: OscillatorType, vol: number) {
  if (!ctx || !master) return
  const o = ctx.createOscillator()
  const g = ctx.createGain()
  o.type = type
  o.frequency.setValueAtTime(f, t)
  // 預設斷奏：只響 85% 的長度，音與音之間分得開
  const end = t + Math.max(0.06, dur * legato)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012)
  g.gain.setValueAtTime(vol, end - 0.04)
  g.gain.exponentialRampToValueAtTime(0.0001, end)
  o.connect(g).connect(master)
  o.start(t)
  o.stop(end + 0.02)
}

function drum(hit: Hit, t: number) {
  if (!ctx || !master) return
  if (hit === 'kick') {
    // 低音鼓：快速下滑的正弦波
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.frequency.setValueAtTime(150, t)
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12)
    g.gain.setValueAtTime(0.25, t)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15)
    o.connect(g).connect(master)
    o.start(t)
    o.stop(t + 0.17)
    return
  }
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
    const d = noiseBuf.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  }
  const src = ctx.createBufferSource()
  src.buffer = noiseBuf
  const f = ctx.createBiquadFilter()
  const g = ctx.createGain()
  const [type, freq, vol, dur]: [BiquadFilterType, number, number, number] = hit === 'snare' ? ['bandpass', 1800, 0.12, 0.09] : ['highpass', 7000, 0.06, 0.05]
  f.type = type
  f.frequency.value = freq
  g.gain.setValueAtTime(vol, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  src.connect(f).connect(g).connect(master)
  src.start(t, Math.random() * 0.5)
  src.stop(t + dur + 0.02)
}

/** 每 100ms 把接下來 0.4 秒內要響的音排進去；曲子結束就從頭再來 */
function tick() {
  const song = current && SONGS[current]
  if (!ctx || !song || ctx.state !== 'running') return
  const spb = 60 / song.bpm
  while (true) {
    if (idx >= events.length) {
      idx = 0
      loopStart += song.beats * spb
    }
    const e = events[idx]
    const t = loopStart + e.beat * spb
    if (t > ctx.currentTime + LOOKAHEAD) break
    if (t >= ctx.currentTime - 0.05) {
      if (e.hit) drum(e.hit, t)
      else play(e.f, t, e.beats * spb, e.type, e.vol)
    }
    idx++
  }
}

/** 低音鼓在 1、3 拍，小鼓在 2、4 拍，雪橇鈴鐺每半拍搖一下 */
function beatPattern(beats: number) {
  const out: { beat: number; f: number; beats: number; type: OscillatorType; vol: number; hit: Hit }[] = []
  for (let b = 0; b < beats; b++) {
    out.push({ beat: b, f: 0, beats: 1, type: 'sine', vol: 0, hit: b % 2 === 0 ? 'kick' : 'snare' })
    out.push({ beat: b, f: 0, beats: 0.5, type: 'sine', vol: 0, hit: 'bell' }, { beat: b + 0.5, f: 0, beats: 0.5, type: 'sine', vol: 0, hit: 'bell' })
  }
  return out
}

/** 開始播放某首（已在播同一首就不動） */
/** 用音檔播放的曲目與音量（音檔通常很大聲，調到跟合成的曲子差不多） */
const FILES: Partial<Record<BgmTrack, { url: string; vol: number }>> = {
  draw: { url: '/audio/snowbound-cartridge.mp3', vol: 0.35 },
}
const decoded = new Map<string, Promise<AudioBuffer>>()
let fileSrc: AudioBufferSourceNode | null = null
/** 每次開始播放加一，讓還在下載中的舊請求不要開始播 */
let playId = 0

function startFile(c: AudioContext, track: BgmTrack, file: { url: string; vol: number }) {
  const id = ++playId
  current = track
  if (!decoded.has(file.url)) {
    decoded.set(
      file.url,
      fetch(file.url)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((b) => c.decodeAudioData(b)),
    )
  }
  decoded.get(file.url)!.then(
    (buffer) => {
      if (id !== playId || !master) return
      const src = c.createBufferSource()
      const g = c.createGain()
      src.buffer = buffer
      src.loop = true
      g.gain.value = file.vol
      src.connect(g).connect(master)
      // AudioContext 還沒啟動時，start 會等到第一次點擊後才真的出聲
      src.start()
      fileSrc = src
    },
    () => {
      // 音檔讀不到就改播合成的版本
      decoded.delete(file.url)
      if (id === playId) startSynth(c, track)
    },
  )
}

export function startBgm(track: BgmTrack) {
  if (current === track && (timer || fileSrc)) return
  stopBgm()
  const c = audio()
  if (!c) return
  // 上一頁可能還在調小聲的狀態
  if (duck) duck.gain.value = 1
  if (c.state !== 'running') {
    resumeOnGesture()
    void c.resume().catch(() => {})
  }
  const file = FILES[track]
  if (file) startFile(c, track, file)
  else startSynth(c, track)
}

function startSynth(c: AudioContext, track: BgmTrack) {
  const song = SONGS[track]
  current = track
  legato = song.legato ?? 0.85
  events = [
    ...song.lead.map(([beat, n, beats]) => ({ beat, f: freq(n), beats, type: song.leadType, vol: song.leadVol })),
    ...song.bass.map(([beat, n, beats]) => ({ beat, f: freq(n), beats, type: 'triangle' as OscillatorType, vol: song.bassVol })),
    ...(song.sparkle
      ? song.lead.map(([beat, n, beats]) => ({ beat, f: freq(n) * 2, beats, type: song.sparkleType ?? 'square', vol: song.sparkleVol ?? song.leadVol * 0.35 }))
      : []),
    ...(song.drums ? beatPattern(song.beats) : []),
  ].sort((a, b) => a.beat - b.beat)
  idx = 0
  loopStart = -1
  const begin = () => {
    if (loopStart < 0 && c.state === 'running') loopStart = c.currentTime + 0.1
    if (loopStart >= 0) tick()
  }
  timer = window.setInterval(begin, 100)
  begin()
}

export function stopBgm() {
  clearInterval(timer)
  timer = 0
  current = null
  playId++
  try {
    fileSrc?.stop()
  } catch {
    /* 還沒開始播 */
  }
  fileSrc = null
}

/** 靜音：淡出／淡入，設定記在這台電腦上 */
export function setBgmMuted(v: boolean) {
  muted = v
  writeJson(MUTE_KEY, v)
  if (ctx && master) {
    if (!v && ctx.state !== 'running') void ctx.resume()
    master.gain.cancelScheduledValues(ctx.currentTime)
    master.gain.setTargetAtTime(v ? 0 : 1, ctx.currentTime, 0.15)
  }
}

/** 音效要出來時把背景音樂調小（on），結束後慢慢調回來 */
export function duckBgm(on: boolean) {
  if (!ctx || !duck) return
  duck.gain.cancelScheduledValues(ctx.currentTime)
  duck.gain.setTargetAtTime(on ? 0.12 : 1, ctx.currentTime, on ? 0.08 : 0.8)
}
