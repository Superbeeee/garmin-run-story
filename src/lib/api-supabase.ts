import type { PostgrestError } from '@supabase/supabase-js'
import { parseAvatarConfig } from '../avatar'
import type { Api, ApiErrorCode, Player } from './api'
import { supabase, toApiError as toError } from './supabase'

const KNOWN: ApiErrorCode[] = ['name_taken', 'invalid_name', 'invalid_avatar', 'not_signed_in', 'already_registered', 'not_registered', 'forbidden', 'registration_closed', 'editing_closed']
const toApiError = (e: PostgrestError | Error) => toError(e, KNOWN)

interface PlayerRow {
  id: string
  name: string
  avatar: unknown
  created_at: string
}

/** 造型不合法的資料（例如之後素材改版）直接略過，不讓整頁壞掉 */
function toPlayer(r: PlayerRow): Player | null {
  const avatar = parseAvatarConfig(r.avatar)
  return avatar ? { id: r.id, name: r.name, avatar, createdAt: r.created_at } : null
}

export function createSupabaseApi(): Api {
  const sb = supabase()

  return {
    kind: 'supabase',
    async getUser() {
      const { data } = await sb.auth.getSession()
      const user = data.session?.user
      return user ? { email: user.email ?? '' } : null
    },
    async signIn(path) {
      const redirectTo = new URL(import.meta.env.BASE_URL.replace(/\/$/, '') + path, location.origin).href
      const { error } = await sb.auth.signInWithOAuth({
        provider: 'google',
        // 有多個 Google 帳號時讓使用者選
        options: { redirectTo, queryParams: { prompt: 'select_account' } },
      })
      if (error) throw toApiError(error)
    },
    async signOut() {
      await sb.auth.signOut()
    },
    async register(name, avatar) {
      const { error } = await sb.rpc('register_player', { p_name: name, p_avatar: avatar })
      if (error) throw toApiError(error)
    },
    async getMine() {
      if (!(await this.getUser())) return null
      const { data, error } = await sb.rpc('get_my_player').maybeSingle<PlayerRow>()
      if (error) throw toApiError(error)
      return data ? toPlayer(data) : null
    },
    async update(name, avatar) {
      const { error } = await sb.rpc('update_player', { p_name: name, p_avatar: avatar })
      if (error) throw toApiError(error)
    },
    async adminPlayers() {
      const { data, error } = await sb.rpc('admin_players')
      if (error) throw toApiError(error)
      return (data as (PlayerRow & { email: string | null })[]).flatMap((r) => {
        const p = toPlayer(r)
        return p ? [{ ...p, email: r.email ?? '' }] : []
      })
    },
    async adminRename(id, name) {
      const { error } = await sb.rpc('admin_rename_player', { p_id: id, p_name: name })
      if (error) throw toApiError(error)
    },
    async adminDelete(id) {
      const { error } = await sb.rpc('admin_delete_player', { p_id: id })
      if (error) throw toApiError(error)
    },
    async settings() {
      const { data } = await sb.from('app_settings').select('registration_open, editing_open').eq('id', 1).maybeSingle<{ registration_open: boolean; editing_open: boolean }>()
      return { registrationOpen: data?.registration_open ?? true, editingOpen: data?.editing_open ?? true }
    },
    async adminSetSettings(s) {
      const { error } = await sb.rpc('set_app_settings', { p_registration_open: s.registrationOpen, p_editing_open: s.editingOpen })
      if (error) throw toApiError(error)
    },
    async list() {
      const { data, error } = await sb.from('players').select('id, name, avatar, created_at').order('created_at').returns<PlayerRow[]>()
      if (error) throw toApiError(error)
      return data.map(toPlayer).filter((p): p is Player => p !== null)
    },
  }
}
