# 部署「管理員重設密碼」Edge Function（需先登入 Supabase）
# 用法：在專案根目錄執行  .\scripts\deploy-admin-reset-password.ps1

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

$projectRef = 'modekvhbmdnyskwiutog'

Write-Host '1) supabase login（瀏覽器會開，登入後回來）...'
npx supabase login
if ($LASTEXITCODE -ne 0) { throw 'login 失敗' }

Write-Host "2) link 專案 $projectRef ..."
npx supabase link --project-ref $projectRef
if ($LASTEXITCODE -ne 0) { throw 'link 失敗' }

Write-Host '3) deploy admin-reset-password ...'
npx supabase functions deploy admin-reset-password
if ($LASTEXITCODE -ne 0) { throw 'deploy 失敗' }

Write-Host ''
Write-Host '完成。請回 App → 用戶管理 → 重設密碼 再試一次。'
