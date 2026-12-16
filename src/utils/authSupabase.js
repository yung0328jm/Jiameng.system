/**
 * 帳號管理邏輯：Supabase Auth + profiles 表
 * - 登入：支援 email 或 account（用 account 時查 profiles 取得 email 再驗證）
 * - 用戶資料：profiles 表存 account、display_name、is_admin
 * - 管理員：profiles.is_admin，在資料庫手動設定
 */
import { getSupabaseClient, isSupabaseEnabled } from './supabaseClient'
import { saveCurrentUser, clearAuthStatus, saveAuthStatus, getAuthStatus } from './authStorage'
import { isGuestSession } from './guestAuth'

/** 閒置分頁 token 失效時廣播，App 可強制回登入頁 */
export const AUTH_SESSION_EXPIRED_EVENT = 'jiameng_auth_session_expired'

const REFRESH_SKEW_SEC = 90
let _ensureInFlight = null
let _lastExpireNotifyAt = 0

function notifyAuthExpired(reason) {
  try {
    clearAuthStatus()
  } catch (_) {}
  const now = Date.now()
  // 避免短時間連彈多次
  if (now - _lastExpireNotifyAt < 8000) return
  _lastExpireNotifyAt = now
  try {
    window.dispatchEvent(new CustomEvent(AUTH_SESSION_EXPIRED_EVENT, {
      detail: { reason: String(reason || 'session_expired') }
    }))
  } catch (_) {}
}

export function isAuthFailureError(err) {
  const msg = String(err?.message || err?.error_description || err || '').toLowerCase()
  const status = Number(err?.status || err?.statusCode || 0)
  if (status === 401 || status === 403) return true
  return /jwt expired|invalid jwt|invalid refresh|refresh token|not authenticated|auth session missing|session.*expired|token.*expired|憑證/.test(msg)
}

/**
 * iPhone Safari 掛背景後 access token 常過期：回前景／寫雲端前先刷新。
 * @returns {{ ok: boolean, session?: object|null, needLogin?: boolean, reason?: string }}
 */
export async function ensureFreshAuthSession() {
  if (isGuestSession()) return { ok: true, session: null }
  const sb = getSupabaseClient()
  if (!sb) return { ok: true, session: null }

  if (_ensureInFlight) return _ensureInFlight
  _ensureInFlight = (async () => {
    try {
      const { data: { session }, error: getErr } = await sb.auth.getSession()
      if (getErr) {
        if (isAuthFailureError(getErr) && getAuthStatus()) {
          notifyAuthExpired(getErr.message || 'get_session_failed')
          return { ok: false, needLogin: true, reason: getErr.message }
        }
      }
      if (!session?.access_token) {
        if (getAuthStatus()) {
          notifyAuthExpired('no_session')
          return { ok: false, needLogin: true, reason: 'no_session' }
        }
        return { ok: false, needLogin: true, reason: 'no_session' }
      }

      const exp = Number(session.expires_at) || 0
      const nowSec = Math.floor(Date.now() / 1000)
      const needRefresh = !exp || exp <= nowSec + REFRESH_SKEW_SEC
      if (!needRefresh) return { ok: true, session }

      const { data, error } = await sb.auth.refreshSession()
      if (error || !data?.session?.access_token) {
        notifyAuthExpired(error?.message || 'refresh_failed')
        return { ok: false, needLogin: true, reason: error?.message || 'refresh_failed' }
      }
      return { ok: true, session: data.session }
    } catch (e) {
      if (isAuthFailureError(e) && getAuthStatus()) {
        notifyAuthExpired(e?.message || 'ensure_failed')
        return { ok: false, needLogin: true, reason: e?.message }
      }
      // 暫時網路錯誤：不強制登出，讓 outbox 稍後重試
      return { ok: false, needLogin: false, reason: e?.message || 'ensure_failed' }
    } finally {
      _ensureInFlight = null
    }
  })()
  return _ensureInFlight
}

/** 用 email 或 account + 密碼登入；account 時會查 profiles 取得對應 email 再驗證 */
export async function loginWithAccountOrEmail(accountOrEmail, password) {
  const sb = getSupabaseClient()
  if (!sb) return { success: false, message: '未設定 Supabase' }

  try {
    let email = accountOrEmail
    if (!accountOrEmail.includes('@')) {
      const { data: emailData, error: rpcError } = await sb.rpc('get_email_by_account', {
        acc: accountOrEmail
      })
      if (rpcError || !emailData) {
        return { success: false, message: '帳號或密碼錯誤' }
      }
      email = emailData
    }

    const { data, error } = await sb.auth.signInWithPassword({ email, password })
    if (error) {
      return { success: false, message: error.message || '帳號或密碼錯誤' }
    }

    const profile = await fetchProfileByUserId(data.user.id)
    if (profile?.is_resigned) {
      await logout()
      return { success: false, message: '謝謝你曾經付出，祝您一帆風順、事事如意' }
    }
    if (profile) {
      saveCurrentUser(profile.account, profile.is_admin ? 'admin' : 'user')
    } else {
      saveCurrentUser(data.user.email?.split('@')[0] || accountOrEmail, 'user')
    }
    saveAuthStatus(true)
    return { success: true, user: data.user, profile }
  } catch (e) {
    console.warn('loginWithAccountOrEmail', e)
    return { success: false, message: e.message || '登入失敗' }
  }
}

/** 取得當前使用者的 profile（account, display_name, is_admin） */
export async function getProfile() {
  const sb = getSupabaseClient()
  if (!sb) return null
  const { data: { session } } = await sb.auth.getSession()
  if (!session?.user?.id) return null
  return fetchProfileByUserId(session.user.id)
}

async function fetchProfileByUserId(userId) {
  const sb = getSupabaseClient()
  if (!sb || !userId) return null
  const { data, error } = await sb.from('profiles').select('id, account, display_name, is_admin, is_resigned, email').eq('id', userId).single()
  if (error || !data) return null
  return data
}

/** 取得當前 session（要登入的路由用） */
export async function getSession() {
  const sb = getSupabaseClient()
  if (!sb) return null
  const { data: { session } } = await sb.auth.getSession()
  return session
}

/** 註冊：建立 Auth 用戶並寫入 profiles，確保用戶資料正確儲存 */
export async function signUpWithProfile({ email, password, account, display_name }) {
  const sb = getSupabaseClient()
  if (!sb) return { success: false, message: '未設定 Supabase' }

  try {
    const { data: authData, error: signUpError } = await sb.auth.signUp({
      email: email || `${account}@jiameng.local`,
      password,
      options: { emailRedirectTo: undefined }
    })
    if (signUpError) {
      return { success: false, message: signUpError.message || '註冊失敗' }
    }
    if (!authData.user?.id) {
      return { success: false, message: '註冊失敗，未取得使用者 id' }
    }

    const { error: insertError } = await sb.from('profiles').insert({
      id: authData.user.id,
      account,
      display_name: display_name || account,
      is_admin: false,
      email: authData.user.email || email || `${account}@jiameng.local`
    })
    if (insertError) {
      console.error('profiles insert error', insertError)
      return { success: false, message: '建立用戶資料失敗：' + (insertError.message || '') }
    }

    const profile = await fetchProfileByUserId(authData.user.id)
    if (authData.session && profile) {
      saveCurrentUser(profile.account, profile.is_admin ? 'admin' : 'user')
      saveAuthStatus(true)
    }
    return { success: true, user: authData.user, profile }
  } catch (e) {
    console.warn('signUpWithProfile', e)
    return { success: false, message: e.message || '註冊失敗' }
  }
}

/** 登出 */
export async function logout() {
  const sb = getSupabaseClient()
  if (sb) await sb.auth.signOut()
  clearAuthStatus()
}

/** 取得所有 profiles（用戶管理用）：先管理員 RPC，沒抓到再改拉已註冊公開名單 */
export async function getAllProfiles() {
  const sb = getSupabaseClient()
  if (!sb) return []
  const { data, error } = await sb.rpc('get_all_profiles')
  if (error) console.warn('getAllProfiles', error)
  if (!error && Array.isArray(data) && data.length > 0) return data

  const { data: pub, error: pubErr } = await sb.rpc('get_public_profiles')
  if (pubErr) console.warn('getPublicProfiles fallback', pubErr)
  if (Array.isArray(pub) && pub.length > 0) {
    return pub.map((p) => ({
      id: p.account,
      account: p.account,
      display_name: p.display_name,
      is_admin: !!p.is_admin,
      is_resigned: false,
      email: ''
    }))
  }
  return Array.isArray(data) ? data : []
}

/**
 * 取得公開 profiles 清單（供全站功能使用）
 * - 讓所有已登入用戶都能取得 account / display_name / is_admin
 * - 不回傳 email，避免暴露敏感資料
 */
export async function getPublicProfiles() {
  const sb = getSupabaseClient()
  if (!sb) return []
  const { data, error } = await sb.rpc('get_public_profiles')
  if (error) {
    console.warn('getPublicProfiles', error)
    return []
  }
  return Array.isArray(data) ? data : []
}

/**
 * 離職者帳號／顯示名（僅兩欄，供出工回報等過濾勾選名單）。
 * 須在 Supabase 執行 docs/supabase-get-resigned-identifiers.sql 建立 RPC；未建立時回傳空陣列。
 */
export async function getResignedProfileIdentifiers() {
  const sb = getSupabaseClient()
  if (!sb) return []
  const { data, error } = await sb.rpc('get_resigned_profile_identifiers')
  if (error) {
    console.warn('getResignedProfileIdentifiers', error)
    return []
  }
  return Array.isArray(data) ? data : []
}

/** 設定某帳號的 is_admin（僅管理員可呼叫） */
export async function setProfileAdmin(account, isAdmin) {
  const sb = getSupabaseClient()
  if (!sb) return { success: false, message: '未設定 Supabase' }
  const { error } = await sb.rpc('set_profile_admin', { acc: account, new_is_admin: !!isAdmin })
  if (error) return { success: false, message: error.message || '更新失敗' }
  return { success: true }
}

/** 設定角色：admin / user / resigned（離職者無法登入）；僅管理員可呼叫 */
export async function setProfileRole(account, newRole) {
  const sb = getSupabaseClient()
  if (!sb) return { success: false, message: '未設定 Supabase' }
  const r = String(newRole || '').trim()
  if (!['admin', 'user', 'resigned'].includes(r)) return { success: false, message: '無效角色' }
  const { error } = await sb.rpc('set_profile_role', { acc: account, new_role: r })
  if (error) return { success: false, message: error.message || '更新失敗' }
  return { success: true }
}

/** 訂閱 Auth 狀態：登出時清除本地 session 顯示 */
export function subscribeAuthStateChange(callback) {
  const sb = getSupabaseClient()
  if (!sb) return () => {}
  const { data: { subscription } } = sb.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') clearAuthStatus()
    if (callback) callback(event, session)
  })
  return () => subscription?.unsubscribe?.()
}

/**
 * 管理員幫指定帳號重設登入密碼（Edge Function + service role；前端不帶 service key）
 */
export async function adminResetPassword(account, newPassword) {
  const sb = getSupabaseClient()
  if (!sb) return { success: false, message: '未設定 Supabase' }
  const acc = String(account || '').trim()
  const pwd = String(newPassword || '')
  if (!acc) return { success: false, message: '缺少帳號' }
  if (pwd.length < 6) return { success: false, message: '新密碼至少 6 個字元' }
  try {
    const fresh = await ensureFreshAuthSession()
    const session = fresh?.session
    if (!fresh?.ok || !session?.access_token) {
      return { success: false, message: '請先登入（或重新登入後再試）' }
    }

    const { data, error } = await sb.functions.invoke('admin-reset-password', {
      body: { account: acc, newPassword: pwd },
      headers: { Authorization: `Bearer ${session.access_token}` },
    })
    // supabase-js 對非 2xx 常已把 JSON 放進 data，context body 可能讀不到
    const fromData = data && typeof data === 'object'
      ? String(data.message || data.error || data.msg || '')
      : ''
    if (error) {
      if (fromData) return { success: false, message: fromData }
      const raw = String(error.message || '重設失敗')
      let bodyMsg = ''
      let status = 0
      try {
        const ctx = error.context
        if (ctx) {
          status = Number(ctx.status) || 0
          if (typeof ctx.json === 'function') {
            const body = await ctx.json()
            bodyMsg = String(body?.message || body?.error || body?.msg || '')
          } else if (typeof ctx.text === 'function') {
            bodyMsg = String(await ctx.text() || '').slice(0, 200)
          }
        }
      } catch (_) {}
      if (bodyMsg) return { success: false, message: bodyMsg }
      // 僅「真的連不到」才提示未部署；勿把 Edge Function non-2xx 誤判成未部署
      if (/failed to send a request to the edge function/i.test(raw) || status === 404) {
        return {
          success: false,
          message: '重設密碼後端無法連線，請稍後再試或確認 Edge Function 狀態',
        }
      }
      if (/invalid jwt|jwt expired|unauthorized/i.test(raw) || status === 401) {
        return { success: false, message: '登入已失效，請重新登入後再重設密碼' }
      }
      return { success: false, message: raw }
    }
    if (data && data.success === false) {
      return { success: false, message: fromData || '重設失敗' }
    }
    return { success: true, message: data?.message || '已重設密碼' }
  } catch (e) {
    console.warn('adminResetPassword', e)
    return { success: false, message: e.message || '重設失敗' }
  }
}

/**
 * 已登入使用者直接設定新登入密碼（不需舊密碼；依目前 Auth session）
 * 適用忘記密碼但仍在本裝置保持登入時；若已登出請洽管理員或使用信箱重設。
 */
export async function changePassword(newPassword) {
  const sb = getSupabaseClient()
  if (!sb) return { success: false, message: '未設定 Supabase' }
  try {
    const { data: { session } } = await sb.auth.getSession()
    if (!session?.user) return { success: false, message: '請先登入' }

    const { error: updateErr } = await sb.auth.updateUser({
      password: String(newPassword || '')
    })
    if (updateErr) {
      return { success: false, message: updateErr.message || '更新密碼失敗' }
    }
    return { success: true }
  } catch (e) {
    console.warn('changePassword', e)
    return { success: false, message: e.message || '更新失敗' }
  }
}

export { isSupabaseEnabled }
