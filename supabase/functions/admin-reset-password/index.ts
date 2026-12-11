// 管理員幫他人重設登入密碼（需呼叫者 JWT 對應 profiles.is_admin）
// 部署: supabase functions deploy admin-reset-password
// 前端: supabase.functions.invoke('admin-reset-password', { body: { account, newPassword } })

import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: cors })
  }
  if (req.method !== 'POST') {
    return json(405, { success: false, message: 'Method not allowed' })
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || ''
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
    if (!supabaseUrl || !anonKey || !serviceKey) {
      return json(500, { success: false, message: '伺服器未設定 Supabase 金鑰' })
    }

    const authHeader = req.headers.get('Authorization') || ''
    if (!authHeader.startsWith('Bearer ')) {
      return json(401, { success: false, message: '請先登入' })
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data: userData, error: userErr } = await userClient.auth.getUser()
    if (userErr || !userData?.user?.id) {
      return json(401, { success: false, message: '登入已失效，請重新登入' })
    }

    const adminClient = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })

    const { data: callerProfile, error: callerErr } = await adminClient
      .from('profiles')
      .select('account, is_admin, is_resigned')
      .eq('id', userData.user.id)
      .maybeSingle()
    if (callerErr) {
      return json(500, { success: false, message: callerErr.message || '無法驗證管理員身分' })
    }
    if (!callerProfile?.is_admin || callerProfile?.is_resigned) {
      return json(403, { success: false, message: '僅管理員可重設他人密碼' })
    }

    let body: { account?: string; newPassword?: string } = {}
    try {
      body = await req.json()
    } catch (_) {
      return json(400, { success: false, message: '無效的請求內容' })
    }

    const account = String(body.account || '').trim()
    const newPassword = String(body.newPassword || '')
    if (!account) return json(400, { success: false, message: '缺少帳號' })
    if (account.toLowerCase() === 'guest') {
      return json(400, { success: false, message: '訪客帳號不可重設密碼' })
    }
    if (newPassword.length < 6) {
      return json(400, { success: false, message: '新密碼至少 6 個字元' })
    }
    if (newPassword.length > 72) {
      return json(400, { success: false, message: '新密碼過長' })
    }

    const { data: target, error: targetErr } = await adminClient
      .from('profiles')
      .select('id, account')
      .eq('account', account)
      .maybeSingle()
    if (targetErr) {
      return json(500, { success: false, message: targetErr.message || '查詢用戶失敗' })
    }
    if (!target?.id) {
      return json(404, { success: false, message: `找不到帳號「${account}」` })
    }

    const { error: updErr } = await adminClient.auth.admin.updateUserById(target.id, {
      password: newPassword,
    })
    if (updErr) {
      return json(400, { success: false, message: updErr.message || '重設密碼失敗' })
    }

    return json(200, {
      success: true,
      message: `已重設「${account}」的登入密碼`,
      account,
    })
  } catch (e) {
    console.error('admin-reset-password', e)
    return json(500, { success: false, message: e?.message || '伺服器錯誤' })
  }
})
