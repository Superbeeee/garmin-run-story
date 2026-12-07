import type { PostgrestError, RealtimeChannel } from '@supabase/supabase-js'
import { parseAvatarConfig } from '../avatar'
import type { ApiErrorCode } from './api'
import type { RaceApi, RaceResult, RaceState } from './race'
import { supabase, toApiError as toError } from './supabase'

const KNOWN: ApiErrorCode[] = ['not_signed_in', 'not_registered', 'forbidden', 'game_not_found', 'not_joined', 'invalid_code', 'code_taken', 'invalid_state']
const toApiError = (e: PostgrestError | Error) => toError(e, KNOWN)

interface RaceRow {
  id: string
  code: string
  status: RaceState['status']
  kind?: RaceState['kind']
  seed: number
  starts_at: string | null
  created_at: string
}
const RACE_COLS = 'id, code, status, kind, seed, starts_at, created_at'

function toRace(r: RaceRow): RaceState {
  return { id: r.id, code: r.code, status: r.status, kind: r.kind ?? 'obstacle', seed: r.seed, startsAt: r.starts_at ? Date.parse(r.starts_at) : null, createdAt: r.created_at }
}

export function createSupabaseRaceApi(): RaceApi {
  const sb = supabase()
  const call = async <T>(fn: string, args?: Record<string, unknown>): Promise<T> => {
    const { data, error } = await sb.rpc(fn, args)
    if (error) throw toApiError(error)
    return data as T
  }
  const getRace = async (id: string) => {
    const { data, error } = await sb.from('races').select(RACE_COLS).eq('id', id).maybeSingle<RaceRow>()
    if (error) throw toApiError(error)
    return data ? toRace(data) : null
  }
  // 手機送位置用 REST，不訂閱位置頻道，避免每支手機都收到所有人的位置
  const senders = new Map<string, RealtimeChannel>()
  const send = (id: string, event: string, payload: object) => {
    let ch = senders.get(id)
    if (!ch) senders.set(id, (ch = sb.channel(`race-moves:${id}`)))
    ch.httpSend(event, payload).catch(() => {})
  }

  return {
    join: (code) => call<string>('join_race', { p_code: code }),
    getRace,
    async results(id) {
      const rows = await call<{ player_id: string; name: string; avatar: unknown; finish_ms: number | null; rank: number | null }[]>('race_results', { p_race: id })
      // 造型不合法的角色略過
      return rows.flatMap((r): RaceResult[] => {
        const avatar = parseAvatarConfig(r.avatar)
        return avatar ? [{ id: r.player_id, name: r.name, avatar, ms: r.finish_ms, rank: r.rank }] : []
      })
    },
    submitResult: (id, ms) => call('submit_race_result', { p_race: id, p_ms: Math.round(ms) }),

    watch(id, on) {
      const refresh = async () => {
        const r = await getRace(id).catch(() => null)
        if (r) on.state(r)
        on.players?.()
      }
      const ch = sb
        .channel(`race-state:${id}`)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'races', filter: `id=eq.${id}` }, (p) => on.state(toRace(p.new as RaceRow)))
      // 手機不需要參加者清單：不訂閱，避免每個人加入或完賽時都通知所有手機
      if (on.players) ch.on('postgres_changes', { event: '*', schema: 'public', table: 'race_players', filter: `race_id=eq.${id}` }, () => on.players?.())
      ch.subscribe((status) => {
        // 連上或斷線重連後補抓一次，避免漏掉期間的變動
        if (status === 'SUBSCRIBED') refresh()
      })
      return () => void sb.removeChannel(ch)
    },
    sendPos(id, playerId, d, hits, stumbling) {
      send(id, 'pos', { p: playerId, d: Math.round(d), h: hits, s: stumbling ? 1 : 0 })
    },
    sendJump(id, playerId) {
      send(id, 'jump', { p: playerId })
    },
    watchRunners(id, on) {
      const ch = sb
        .channel(`race-moves:${id}`)
        .on('broadcast', { event: 'pos' }, ({ payload }) => {
          if (typeof payload?.p === 'string' && typeof payload?.d === 'number') on.pos(payload.p, payload.d, Number(payload.h) || 0, payload.s === 1)
        })
        .on('broadcast', { event: 'jump' }, ({ payload }) => {
          if (typeof payload?.p === 'string') on.jump(payload.p)
        })
        .subscribe()
      return () => void sb.removeChannel(ch)
    },

    async listRaces() {
      const { data, error } = await sb.from('races').select(RACE_COLS).order('created_at', { ascending: false }).limit(20).returns<RaceRow[]>()
      if (error) throw toApiError(error)
      return data.map(toRace)
    },
    createRace: (code, kind = 'obstacle') => call<string>('create_race', { p_code: code, p_kind: kind }),
    start: (id) => call('start_race', { p_race: id }),
    finish: (id) => call('finish_race', { p_race: id }),
    deleteRace: (id) => call('delete_race', { p_race: id }),
  }
}
