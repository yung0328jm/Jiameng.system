import { useState, useEffect } from 'react'
import { getUsers, updateUserRole, deleteUser, getTotalTransferredByAccount, getPendingCountByAccount, getTransferredCountByAccount, getMonthlyTransferredByAccount } from '../utils/storage'
import { getCurrentUserRole, getCurrentUser, saveCurrentUser } from '../utils/authStorage'
import { getUserAttendanceRecords, getUserPerformanceRecords, getUserLateRecords } from '../utils/performanceStorage'
import { getSchedules } from '../utils/scheduleStorage'
import { useRealtimeKeys } from '../contexts/SyncContext'
import { getRegistrationPassword, setRegistrationPassword } from '../utils/registrationPasswordStorage'
import { isSupabaseEnabled as isAuthSupabase, getAllProfiles, getPublicProfiles, setProfileRole } from '../utils/authSupabase'
import { getDisplayNamesForAccount, listBoundUsersFromDropdown } from '../utils/dropdownStorage'
import { getDisplayNameForAccount } from '../utils/displayName'
import { calculateCompletionRateAdjustment } from '../utils/completionRateConfigStorage'
import { getLatePerformanceConfig, calculateLateCountAdjustment, calculateNoClockInAdjustment } from '../utils/latePerformanceConfigStorage'
import { normalizeWorkItem, getWorkItemCollaborators, getWorkItemTargetForNameForPerformance, getWorkItemActualForNameForPerformance, expandWorkItemsToLogical } from '../utils/workItemCollaboration'
import { getWalletBalance } from '../utils/walletStorage'
import { getUserInventory, removeItemFromInventory } from '../utils/inventoryStorage'
import { getItems, ITEM_TYPES } from '../utils/itemStorage'
import { getFishSpeciesName } from '../utils/fishSkinStorage'
import {
  PET_ADULT_MEALS,
  PET_GROWTH_POTION_MEALS,
  addFishMeals,
  clearShowcaseFish,
  getPetAppearance,
  getTankRoster,
  getUserPets,
  isTankClosed,
  purgeFishItemFromUser,
  setTankClosed
} from '../utils/petStorage'
import { getPerformanceViewerAccount, setPerformanceViewerAccount } from '../utils/performanceViewerStorage'
import { isGuestAccount } from '../utils/guestAuth'

function UserAdvanceCell({ account }) {
  const pending = getPendingCountByAccount(account)
  const transferred = getTransferredCountByAccount(account)
  const total = getTotalTransferredByAccount(account)
  const monthly = getMonthlyTransferredByAccount(account)
  const monthlyEntries = Object.entries(monthly).sort(([a], [b]) => b.localeCompare(a))
  if (pending === 0 && transferred === 0) {
    return <span className="text-gray-500">-</span>
  }
  return (
    <div className="flex flex-col gap-0.5" title={monthlyEntries.length > 0 ? `每月：${monthlyEntries.map(([ym, amt]) => `${ym} ${Number(amt).toLocaleString()}元`).join('、')}` : ''}>
      <div className="flex flex-wrap gap-x-2 gap-y-0 text-xs">
        {pending > 0 && <span className="text-yellow-400">審核中 {pending}</span>}
        {transferred > 0 && <span className="text-green-400">已匯款 {transferred}</span>}
      </div>
      {total > 0 && (
        <div className="text-yellow-400 font-medium text-sm">
          總額 {Number(total).toLocaleString()} 元
        </div>
      )}
      {monthlyEntries.length > 0 && (
        <div className="text-gray-400 text-xs">
          {monthlyEntries.slice(0, 3).map(([ym, amt]) => `${ym} ${Number(amt).toLocaleString()}元`).join(' · ')}
          {monthlyEntries.length > 3 && ` +${monthlyEntries.length - 3}月`}
        </div>
      )}
    </div>
  )
}

function UserManagement() {
  const [users, setUsers] = useState([])
  const [usersLoading, setUsersLoading] = useState(true)
  const [currentUserRole, setCurrentUserRole] = useState(null)
  const [currentUserAccount, setCurrentUserAccount] = useState(null)
  const [userPerformanceData, setUserPerformanceData] = useState({}) // 存儲每個用戶的績效數據
  const [dateRange, setDateRange] = useState('all') // 時間範圍：week, month, year, all
  const [registrationPassword, setRegistrationPasswordInput] = useState('')
  const [registrationPasswordMessage, setRegistrationPasswordMessage] = useState('')
  const [perfRevision, setPerfRevision] = useState(0)
  const [assetsRevision, setAssetsRevision] = useState(0)
  const [advanceRevision, setAdvanceRevision] = useState(0)
  const [viewerPickerSync, setViewerPickerSync] = useState(0)
  const [showUserAssets, setShowUserAssets] = useState(false)
  const [selectedAssetsUser, setSelectedAssetsUser] = useState(null) // { account, name }
  const [selectedAssetsData, setSelectedAssetsData] = useState({ balance: 0, inventory: [] })

  useEffect(() => {
    const role = getCurrentUserRole()
    const account = getCurrentUser()
    setCurrentUserRole(role)
    setCurrentUserAccount(account)
    loadUsers()
    setRegistrationPasswordInput(getRegistrationPassword())
  }, [dateRange])

  useEffect(() => {
    if (users.length > 0) {
      calculateAllUsersPerformance()
    }
  }, [users, dateRange, perfRevision])

  const mergeUserRows = (...lists) => {
    const byAcc = new Map()
    lists.flat().forEach((u) => {
      const acc = String(u?.account || '').trim()
      if (!acc) return
      const name = String(u?.name || u?.display_name || '').trim()
      const role = u.role || (u.is_resigned ? 'resigned' : u.is_admin ? 'admin' : 'user')
      const prev = byAcc.get(acc)
      if (!prev) {
        byAcc.set(acc, {
          id: u.id || acc,
          account: acc,
          name: name || acc,
          role,
          createdAt: u.createdAt || null
        })
        return
      }
      if (name && (prev.name === prev.account || !prev.name)) prev.name = name
      if (role === 'admin' || role === 'resigned') prev.role = role
    })
    return [...byAcc.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hant'))
  }

  const extraCoreRows = () => {
    const rows = [
      { id: 'jiameng.system', account: 'jiameng.system', name: '系統', role: 'admin', createdAt: null }
    ]
    const me = String(getCurrentUser() || '').trim()
    if (me && !isGuestAccount(me)) {
      rows.push({
        id: me,
        account: me,
        name: getDisplayNameForAccount(me) || me,
        role: getCurrentUserRole() === 'admin' ? 'admin' : 'user',
        createdAt: null
      })
    }
    try {
      const wallets = JSON.parse(localStorage.getItem('jiameng_wallets') || '{}') || {}
      Object.keys(wallets).forEach((acc) => {
        const t = String(acc || '').trim()
        if (!t) return
        rows.push({
          id: t,
          account: t,
          name: t === 'jiameng.system' ? '系統' : t,
          role: t === 'jiameng.system' || t === 'admin' ? 'admin' : 'user',
          createdAt: null
        })
      })
    } catch (_) {}
    return rows
  }

  const mapProfiles = (list) =>
    (Array.isArray(list) ? list : []).map((p) => ({
      id: p.id || p.account,
      account: p.account,
      name: p.display_name || p.account,
      role: p.is_resigned ? 'resigned' : p.is_admin ? 'admin' : 'user',
      createdAt: null
    }))

  const loadUsers = async () => {
    const bound = listBoundUsersFromDropdown()
    const local = getUsers() || []
    const core = extraCoreRows()
    setUsers(mergeUserRows(core, bound, local))
    if (!isAuthSupabase()) {
      setUsersLoading(false)
      return
    }
    try {
      const [profiles, pub] = await Promise.all([getAllProfiles(), getPublicProfiles()])
      setUsers(mergeUserRows(mapProfiles(profiles), mapProfiles(pub), core, bound, local))
    } catch (_) {
      setUsers(mergeUserRows(core, bound, local))
    } finally {
      setUsersLoading(false)
    }
  }
  useRealtimeKeys(['jiameng_users', 'jiameng_dropdown_options'], () => { loadUsers() })
  useRealtimeKeys(['jiameng_registration_password'], () => setRegistrationPasswordInput(getRegistrationPassword()))
  // 用戶管理的績效需要跟隨資料變動即時重算（否則可能顯示舊分數 100）
  useRealtimeKeys(
    ['jiameng_engineering_schedules', 'jiameng_personal_performance', 'jiameng_completion_rate_config', 'jiameng_late_performance_config', 'jiameng_dropdown_options'],
    () => setPerfRevision((v) => v + 1)
  )
  // 背包/毓承幣：跟隨資料變動即時更新
  useRealtimeKeys(['jiameng_wallets', 'jiameng_inventories', 'jiameng_items', 'jiameng_pets'], () => setAssetsRevision((v) => v + 1))
  // 預支：審核/匯款後列表即時更新
  useRealtimeKeys(['jiameng_advances'], () => setAdvanceRevision((v) => v + 1))
  useRealtimeKeys(['jiameng_performance_viewer_account'], () => setViewerPickerSync((v) => v + 1))

  const buildUserAssetsData = (account) => {
    const balance = getWalletBalance(account || '')
    const inv = getUserInventory(account || '')
    const items = getItems()
    const inventory = (Array.isArray(inv) ? inv : []).map((row) => {
      const item = items.find((i) => i.id === row.itemId) || null
      return {
        itemId: row.itemId,
        quantity: row.quantity || 0,
        obtainedAt: row.obtainedAt || null,
        name: item?.name || '未知道具',
        icon: item?.icon || '❓',
        description: item?.description || ''
      }
    }).sort((a, b) => (String(a.name).localeCompare(String(b.name), 'zh-Hant')))
    const pets = getUserPets(account || '')
    const sid = String(pets.showcaseSlotId || '')
    const roster = getTankRoster(account || '')
    const shown = sid ? roster.find((f) => f.id === sid) : null
    const fishList = roster.map((f) => {
      const look = getPetAppearance(account, f.id, f.itemId, f.key)
      const nick = String(pets.names?.[f.id] || '').trim()
      return {
        id: f.id,
        label: nick || getFishSpeciesName(f),
        species: getFishSpeciesName(f),
        meals: Number(look.meals) || 0,
        generation: Math.max(Number(look.generation) || 0, Number(f.generation) || 0),
        stage: look.stage?.label || '',
        showcase: f.id === sid
      }
    })
    return {
      balance,
      inventory,
      showcaseLabel: shown ? getFishSpeciesName(shown) : '',
      showcaseSlotId: shown ? sid : '',
      fishList
    }
  }

  const openUserAssets = (user) => {
    const account = user?.account || ''
    setSelectedAssetsUser({ account, name: user?.name || account })
    setSelectedAssetsData(buildUserAssetsData(account))
    setShowUserAssets(true)
  }

  const handleRemoveUserItem = (account, itemId, quantity, itemName) => {
    const qty = Math.max(1, Number(quantity) || 1)
    if (!window.confirm(`確定要從此用戶背包移除「${itemName}」${qty > 1 ? ` x${qty}（全部）` : ' x1'}？`)) return
    const item = getItems().find((i) => i.id === itemId)
    if (item?.type === ITEM_TYPES.FISH_SKIN) purgeFishItemFromUser(account, itemId)
    const res = removeItemFromInventory(account, itemId, qty)
    if (res?.success) {
      setAssetsRevision((v) => v + 1)
      setSelectedAssetsData(buildUserAssetsData(account))
    } else {
      alert(res?.message || '移除失敗')
    }
  }

  useEffect(() => {
    if (!showUserAssets) return
    const account = selectedAssetsUser?.account
    if (!account) return
    setSelectedAssetsData(buildUserAssetsData(account))
  }, [assetsRevision, showUserAssets, selectedAssetsUser?.account])

  const getDateRange = () => {
    const today = new Date()
    const pad2 = (n) => String(n).padStart(2, '0')
    const formatLocalYMD = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
    let endDate = formatLocalYMD(today)
    let startDate

    switch (dateRange) {
      case 'week':
        const weekAgo = new Date(today)
        weekAgo.setDate(weekAgo.getDate() - 7)
        startDate = formatLocalYMD(weekAgo)
        break
      case 'month':
        // 與「個人績效」一致：使用「當月」(月初～月底)，不是最近30天
        startDate = `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-01`
        endDate = (() => {
          const y = today.getFullYear()
          const m = today.getMonth() + 1
          const lastDay = new Date(y, m, 0).getDate()
          return `${y}-${pad2(m)}-${pad2(lastDay)}`
        })()
        break
      case 'year':
        // 與「個人績效」一致：使用「當年」(1/1～12/31)，不是最近365天
        startDate = `${today.getFullYear()}-01-01`
        endDate = `${today.getFullYear()}-12-31`
        break
      default:
        // 全部：不限制起訖（避免「全部」其實只到今天，導致與個人績效不同步）
        startDate = null
        endDate = null
    }
    return { startDate, endDate }
  }

  const calculateAllUsersPerformance = () => {
    const { startDate, endDate } = getDateRange()
    const todayStr = new Date().toISOString().slice(0, 10)
    const effectiveEndDate = endDate > todayStr ? todayStr : endDate // 只計算至當日，不納入未來排程
    const performanceData = {}
    const lateConfig = getLatePerformanceConfig()
    const normalizeYMD = (d) => String(d || '').slice(0, 10)
    const isWeekendYMD = (ymd) => {
      if (!ymd) return false
      const dd = new Date(`${ymd}T00:00:00`)
      if (Number.isNaN(dd.getTime())) return false
      const day = dd.getDay()
      return day === 0 || day === 6
    }

    users.forEach(user => {
      const userName = user.account
      const displayNames = getDisplayNamesForAccount(userName || '')
      
      // 計算績效評分
      const performanceRecords = getUserPerformanceRecords(userName, startDate, endDate)
      let totalAdjustment = 0
      performanceRecords.forEach(record => {
        if (record.adjustment !== undefined && record.adjustment !== null) {
          totalAdjustment += parseFloat(record.adjustment) || 0
        }
      })

      // 計算工作完成情況；每條工項依完成率查表加減分後加總（每天每條都會有加減分）
      const schedules = getSchedules()
      let totalItems = 0
      let completedItems = 0
      let partialItems = 0
      let totalCompletionRate = 0
      let itemsWithRate = 0
      let totalCompletionRateAdjustment = 0

      schedules.forEach(schedule => {
        if (startDate && schedule.date && schedule.date < startDate) return
        if (schedule.date && schedule.date > effectiveEndDate) return

        if (!schedule.workItems || schedule.workItems.length === 0) return
        const logicalItems = expandWorkItemsToLogical(schedule.workItems)
        logicalItems.forEach(item => {
          if (String(item?.changeRequest?.status || '') === 'pending') return
          const it = normalizeWorkItem(item)
          const collabs = it.isCollaborative
            ? getWorkItemCollaborators(it)
            : [{
              name: String(it.responsiblePerson || '').trim(),
              actualQuantity: it.actualQuantity ?? ''
            }].filter((c) => !!c.name)

          collabs.forEach((c) => {
            const resp = String(c?.name || '').trim()
            if (!resp) return
            if (!displayNames.includes(resp)) return

            const target = getWorkItemTargetForNameForPerformance(it, resp)
            const actual = getWorkItemActualForNameForPerformance(it, resp)
            const completionRate = target > 0 ? (actual / target * 100) : 0
            totalItems++
            totalCompletionRate += completionRate
            itemsWithRate++
            totalCompletionRateAdjustment += calculateCompletionRateAdjustment(completionRate)

            if (completionRate >= 100) completedItems++
            else if (completionRate > 0) partialItems++
          })
        })
      })

      const averageCompletionRate = itemsWithRate > 0 ? (totalCompletionRate / itemsWithRate) : 0

      // 施工照片未勾選扣分（與個人績效評分一致）
      const isLeaveSchedule = (s) => {
        const tag = String(s?.tag || '').trim()
        const siteName = String(s?.siteName || '').trim()
        return tag === 'leave' || /^請假(\s|[-—])/u.test(siteName) || siteName === '請假'
      }
      const scheduleDaysWithDocPenalty = new Set()
      schedules.forEach((schedule) => {
        if (startDate && schedule.date && schedule.date < startDate) return
        if (schedule.date && schedule.date > effectiveEndDate) return
        if (isLeaveSchedule(schedule)) return
        if (schedule.constructionPhotos === true) return
        const rawWorkItems = (Array.isArray(schedule.segments) && schedule.segments.length > 0)
          ? schedule.segments.flatMap((s) => s.workItems || [])
          : (schedule.workItems || [])
        if (rawWorkItems.length === 0) {
          const participantsStr = String(schedule.participants || '').trim()
          if (!participantsStr) return
          const participantNames = participantsStr.split(',').map((p) => String(p || '').trim()).filter(Boolean)
          if (participantNames.some((p) => displayNames.includes(p))) scheduleDaysWithDocPenalty.add(schedule.date)
          return
        }
        const logicalItemsDoc = expandWorkItemsToLogical(rawWorkItems)
        let userInGroup = false
        const participantNames = String(schedule.participants || '').split(',').map((p) => String(p || '').trim()).filter(Boolean)
        if (participantNames.some((p) => displayNames.includes(p))) userInGroup = true
        logicalItemsDoc.forEach((item) => {
          if (String(item?.changeRequest?.status || '') === 'pending') return
          const it = normalizeWorkItem(item)
          const collabs = it.isCollaborative
            ? getWorkItemCollaborators(it)
            : [{ name: String(it.responsiblePerson || '').trim() }].filter((c) => !!c.name)
          if (collabs.some((c) => displayNames.includes(String(c?.name || '').trim()))) userInGroup = true
        })
        if (userInGroup) scheduleDaysWithDocPenalty.add(schedule.date)
      })
      const scheduleDocAdjustment = -1 * scheduleDaysWithDocPenalty.size

      // 計算遲到次數
      const lateRecords = getUserLateRecords(userName, startDate, endDate)
      const lateCount = lateRecords.length

      // 計算未打卡次數（排除週末；同日若為請假則不算未打卡）
      const attendanceRecords = getUserAttendanceRecords(userName, startDate, endDate)
      const leaveDates = new Set()
      ;(attendanceRecords || []).forEach((r) => {
        const d = normalizeYMD(r?.date)
        const s = String(r?.details || '').trim()
        const isLeave = r?.type === 'leave' || s === '請假' || s === '特休' || s.includes('請假') || s.includes('特休')
        if (d && isLeave) leaveDates.add(d)
      })
      let noClockInCount = 0
      ;(attendanceRecords || []).forEach((r) => {
        const d = normalizeYMD(r?.date)
        if (!d) return
        if (isWeekendYMD(d)) return
        if (leaveDates.has(d)) return
        const isNoClockIn = r?.type === 'no-clockin' ||
          !r?.clockInTime ||
          r?.details === '缺少打卡時間' ||
          r?.details === '匯入檔案後無記錄' ||
          r?.details === '匯入檔案後無紀錄'
        if (isNoClockIn) noClockInCount++
      })

      // 將達成率/出勤/施工照片扣分計入「實際績效」（與個人績效評分一致）
      const completionRateAdjustment = totalCompletionRateAdjustment
      const lateAdjustment = lateConfig?.enabled ? calculateLateCountAdjustment(lateCount) : 0
      const noClockInAdjustment = lateConfig?.enabled ? calculateNoClockInAdjustment(noClockInCount) : 0
      const totalAdjustmentAll = totalAdjustment + completionRateAdjustment + lateAdjustment + noClockInAdjustment + scheduleDocAdjustment
      const performanceScore = 100 + totalAdjustmentAll
      const performanceScoreRounded = Math.round(performanceScore)

      performanceData[userName] = {
        performanceScore,
        performanceScoreRounded,
        totalAdjustment, // 管理者手動加減分
        totalAdjustmentAll, // 全部調整（含完成率/遲到/未打卡/施工照片）
        averageCompletionRate,
        totalWorkItems: totalItems,
        completedItems,
        partialItems,
        lateCount,
        noClockInCount,
        completionRateAdjustment,
        lateAdjustment,
        noClockInAdjustment,
        scheduleDocAdjustment
      }
    })

    setUserPerformanceData(performanceData)
  }

  const roleLabel = (r) =>
    r === 'admin' ? '管理者' : r === 'resigned' ? '離職人員' : r === 'guest' ? '訪客' : '普通用戶'

  const handleRoleChange = async (account, newRole) => {
    if (isGuestAccount(account)) {
      alert('訪客帳號不可變更角色')
      return
    }
    if (!window.confirm(`確定要將用戶 ${account} 的角色更改為 ${roleLabel(newRole)} 嗎？`)) {
      return
    }

    const row = users.find((u) => String(u?.account || '') === String(account))
    const local = updateUserRole(account, newRole, { name: row?.name || account })
    if (!local.success) {
      alert(local.message || '更新失敗')
      return
    }
    if (isAuthSupabase()) {
      const result = await setProfileRole(account, newRole)
      if (!result.success) {
        const msg = String(result.message || '')
        if (!/not found|User not found|Only admin/i.test(msg)) {
          console.warn('setProfileRole', result.message)
        }
      }
    }
    await loadUsers()
    alert(newRole === 'resigned' ? '已標記離職，不會再出現在每日人員選單' : '角色更新成功')
  }

  const handleDeleteUser = async (account, name) => {
    if (account === currentUserAccount) {
      alert('無法刪除當前登錄的用戶')
      return
    }
    if (isGuestAccount(account)) {
      alert('訪客帳號不可刪除')
      return
    }
    if (isAuthSupabase()) {
      alert('使用 Supabase 時請至 Supabase 後台：Authentication → Users 刪除該用戶。')
      return
    }
    if (!window.confirm(`確定要刪除用戶「${name || account}」(${account}) 嗎？\n此操作無法復原！`)) {
      return
    }
    const result = await deleteUser(account)
    if (result.success) {
      loadUsers()
      alert('用戶刪除成功')
    } else {
      alert(result.message || '刪除失敗')
    }
  }

  const formatDate = (dateString) => {
    if (!dateString) return '未知'
    const date = new Date(dateString)
    return date.toLocaleString('zh-TW')
  }

  if (currentUserRole !== 'admin') {
    return (
      <div className="bg-charcoal rounded-lg p-6">
        <h2 className="text-2xl font-bold text-yellow-400 mb-4">用戶管理</h2>
        <div className="text-red-400 text-center py-12">
          <p className="text-lg mb-2">權限不足</p>
          <p className="text-sm">只有管理者可以查看此頁面</p>
        </div>
      </div>
    )
  }

  const perfViewerAccount = getPerformanceViewerAccount()

  const getPerformanceScoreColor = (score) => {
    if (score >= 120) return 'text-green-400'
    if (score >= 100) return 'text-yellow-400'
    if (score >= 80) return 'text-orange-400'
    return 'text-red-400'
  }

  const getCompletionColor = (rate) => {
    if (rate >= 100) return 'text-green-400'
    if (rate >= 80) return 'text-yellow-400'
    if (rate >= 50) return 'text-orange-400'
    return 'text-red-400'
  }

  const handleSaveRegistrationPassword = () => {
    const result = setRegistrationPassword(registrationPassword)
    if (result.success) {
      setRegistrationPasswordMessage('註冊密碼已儲存。未設置時任何人可註冊；設置後註冊頁須輸入此密碼才能註冊。')
      setTimeout(() => setRegistrationPasswordMessage(''), 3000)
    } else {
      setRegistrationPasswordMessage(result.message || '儲存失敗')
    }
  }

  return (
    <div className="bg-charcoal rounded-lg p-4 sm:p-6 min-h-screen">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <h2 className="text-2xl font-bold text-yellow-400">用戶管理</h2>
        <div className="flex flex-wrap items-end gap-4">
          {/* 註冊密碼設定（僅管理員） */}
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="block text-gray-400 text-sm mb-1">註冊密碼</label>
              <input
                type="password"
                value={registrationPassword}
                onChange={(e) => { setRegistrationPasswordInput(e.target.value); setRegistrationPasswordMessage('') }}
                placeholder="留空＝不需密碼即可註冊"
                className="bg-gray-700 border border-gray-500 rounded px-3 py-2 text-white text-sm focus:outline-none focus:border-yellow-400 w-48"
              />
            </div>
            <button
              type="button"
              onClick={handleSaveRegistrationPassword}
              className="bg-yellow-500 text-gray-900 font-semibold px-3 py-2 rounded text-sm hover:bg-yellow-400"
            >
              儲存
            </button>
          </div>
          <div>
            <label className="block text-gray-400 text-sm mb-2">時間範圍</label>
            <select
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value)}
              className="bg-gray-700 border border-gray-500 rounded px-4 py-2 text-white focus:outline-none focus:border-yellow-400"
            >
              <option value="week">本週</option>
              <option value="month">本月</option>
              <option value="year">本年</option>
              <option value="all">全部</option>
            </select>
          </div>
        </div>
      </div>
      {registrationPasswordMessage && (
        <div className={`mb-4 px-4 py-2 rounded text-sm ${registrationPasswordMessage.includes('已儲存') ? 'bg-green-900/50 text-green-300' : 'bg-red-900/50 text-red-300'}`}>
          {registrationPasswordMessage}
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-end gap-4 p-4 bg-gray-800/80 border border-gray-700 rounded-lg">
        <div>
          <label className="block text-gray-400 text-sm mb-1">全員績效檢視（僅看）</label>
          <select
            data-sync={viewerPickerSync}
            value={perfViewerAccount}
            onChange={(e) => {
              setPerformanceViewerAccount(e.target.value)
              setViewerPickerSync((v) => v + 1)
            }}
            className="bg-gray-700 border border-gray-500 rounded px-3 py-2 text-white text-sm min-w-[220px] focus:outline-none focus:border-yellow-400"
          >
            <option value="">— 不指定 —</option>
            {users.filter((u) => u.role !== 'admin' && u.role !== 'resigned').map((u) => (
              <option key={u.account} value={u.account}>
                {u.name || u.account}（{u.account}）
              </option>
            ))}
          </select>
        </div>
        <p className="text-gray-500 text-xs max-w-xl pb-1">
          指定一名員工後，該帳號在「個人績效」可切換查看其他人資料；無法評分或改設定。
        </p>
      </div>
      
      {users.length === 0 ? (
        <div className="text-gray-400 text-center py-12">
          <p>{usersLoading ? '載入用戶中…' : '目前尚無用戶'}</p>
        </div>
      ) : (
        <div className="bg-gray-800 rounded-lg border border-gray-700 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-900">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-300 uppercase tracking-wider">
                    姓名
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-300 uppercase tracking-wider">
                    帳號
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-300 uppercase tracking-wider">
                    角色
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-300 uppercase tracking-wider">
                    工作項目
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-300 uppercase tracking-wider">
                    遲到次數
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-300 uppercase tracking-wider">
                    註冊時間
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-300 uppercase tracking-wider">
                    預支
                  </th>
                  <th
                    className="px-6 py-3 text-left text-xs font-medium text-gray-300 uppercase tracking-wider"
                    title="角色僅普通用戶／管理者；離職請按「標記離職」"
                  >
                    角色管理
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-300 uppercase tracking-wider">
                    操作
                  </th>
                </tr>
              </thead>
              <tbody className="bg-gray-800 divide-y divide-gray-700">
                {users.map((user) => {
                  const perfData = userPerformanceData[user.account] || {}
                  return (
                    <tr key={user.id} className="hover:bg-gray-750">
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-white">
                        {user.name || '未設定'}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-white">
                        {user.account}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className={`px-2 py-1 text-xs font-semibold rounded-full ${
                          user.role === 'admin'
                            ? 'bg-yellow-400 text-gray-800'
                            : user.role === 'resigned'
                              ? 'bg-gray-600 text-gray-200'
                              : user.role === 'guest'
                                ? 'bg-violet-600 text-white'
                                : 'bg-blue-500 text-white'
                        }`}>
                          {roleLabel(user.role || 'user')}
                        </span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-white">
                        <div className="flex flex-col gap-1">
                          <span>總數: {perfData.totalWorkItems || 0}</span>
                          <div className="flex gap-2 text-xs">
                            <span className="text-green-400">完成: {perfData.completedItems || 0}</span>
                            <span className="text-yellow-400">部分: {perfData.partialItems || 0}</span>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm">
                        <span className="text-red-400 font-semibold">{perfData.lateCount || 0}</span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-400">
                        {formatDate(user.createdAt)}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm">
                        <UserAdvanceCell account={user.account} />
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm">
                        {isGuestAccount(user.account) || user.role === 'guest' ? (
                          <span className="text-gray-400 text-xs">訪客帳號（固定）</span>
                        ) : user.role === 'resigned' ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-gray-400 text-xs">離職中</span>
                            <button
                              type="button"
                              onClick={() => handleRoleChange(user.account, 'user')}
                              className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium"
                            >
                              改為普通用戶
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={user.role || 'user'}
                              onChange={(e) => handleRoleChange(user.account, e.target.value)}
                              className="bg-gray-700 border border-gray-500 rounded px-3 py-1 text-white text-sm min-w-[7.5rem] focus:outline-none focus:border-yellow-400"
                              title="僅能選普通用戶或管理者"
                              aria-label="變更角色"
                            >
                              <option value="user">普通用戶</option>
                              <option value="admin">管理者</option>
                            </select>
                            <button
                              type="button"
                              onClick={() => handleRoleChange(user.account, 'resigned')}
                              className="px-2.5 py-1.5 rounded border border-gray-500 bg-gray-800 hover:bg-gray-700 text-gray-200 text-xs font-medium whitespace-nowrap"
                              title="標記離職後該帳號無法登入"
                            >
                              標記離職
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openUserAssets(user)}
                            className="px-3 py-2 rounded transition-colors text-sm bg-indigo-600 hover:bg-indigo-700 text-white"
                            title="查看背包與毓承幣"
                          >
                            背包/毓承幣
                          </button>
                          {isGuestAccount(user.account) ? null : (
                            <button
                              type="button"
                              onClick={() => {
                                const closed = isTankClosed(user.account)
                                const next = !closed
                                if (!window.confirm(next ? `確定關閉「${user.name || user.account}」的魚缸？關閉後不會出現在參觀名單。` : `確定開放「${user.name || user.account}」的魚缸？`)) return
                                const r = setTankClosed(user.account, next)
                                if (!r.success) {
                                  alert(r.message || '設定失敗')
                                  return
                                }
                                setAssetsRevision((v) => v + 1)
                              }}
                              className={`px-3 py-2 rounded transition-colors text-sm ${
                                isTankClosed(user.account)
                                  ? 'bg-amber-600 hover:bg-amber-500 text-white'
                                  : 'bg-slate-600 hover:bg-slate-500 text-white'
                              }`}
                            >
                              {isTankClosed(user.account) ? '已關魚缸' : '關閉魚缸'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteUser(user.account, user.name)}
                            disabled={user.account === currentUserAccount || isGuestAccount(user.account)}
                            className={`px-4 py-2 rounded transition-colors text-sm ${
                              user.account === currentUserAccount || isGuestAccount(user.account)
                                ? 'bg-gray-600 text-gray-400 cursor-not-allowed'
                                : 'bg-red-500 hover:bg-red-600 text-white'
                            }`}
                            title={user.account === currentUserAccount ? '無法刪除當前登錄的用戶' : '刪除用戶'}
                          >
                            刪除
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 背包/毓承幣 彈窗 */}
      {showUserAssets && selectedAssetsUser && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-3xl bg-gray-900 border border-gray-700 rounded-lg overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-700">
              <div>
                <div className="text-white font-semibold">背包 / 毓承幣</div>
                <div className="text-gray-400 text-xs">
                  {selectedAssetsUser.name}（{selectedAssetsUser.account}）
                </div>
              </div>
              <button
                type="button"
                onClick={() => { setShowUserAssets(false); setSelectedAssetsUser(null) }}
                className="text-gray-400 hover:text-white"
                aria-label="關閉"
              >
                ✕
              </button>
            </div>

            <div className="p-4 space-y-4">
              {selectedAssetsData.showcaseLabel ? (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-cyan-800/50 bg-cyan-950/30 px-4 py-3">
                  <div>
                    <div className="text-gray-400 text-xs mb-0.5">目前展示給全部人</div>
                    <div className="text-cyan-100 text-sm font-semibold">{selectedAssetsData.showcaseLabel}</div>
                  </div>
                  {currentUserRole === 'admin' && (
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const r = addFishMeals(selectedAssetsUser.account, selectedAssetsData.showcaseSlotId, PET_GROWTH_POTION_MEALS)
                          alert(r.message || (r.success ? '已增加餵食次數' : '無法增加'))
                          setAssetsRevision((v) => v + 1)
                          setSelectedAssetsData(buildUserAssetsData(selectedAssetsUser.account))
                        }}
                        className="text-xs px-2.5 py-1.5 rounded border border-lime-500/50 text-lime-200 hover:bg-lime-900/30"
                      >
                        餵食+{PET_GROWTH_POTION_MEALS}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!window.confirm(`取消「${selectedAssetsUser.name}」的展示魚？`)) return
                          clearShowcaseFish(selectedAssetsUser.account)
                          setAssetsRevision((v) => v + 1)
                          setSelectedAssetsData(buildUserAssetsData(selectedAssetsUser.account))
                        }}
                        className="text-xs px-2.5 py-1.5 rounded border border-red-500/50 text-red-300 hover:bg-red-900/30"
                      >
                        取消展示
                      </button>
                    </div>
                  )}
                </div>
              ) : null}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-gray-800 border border-gray-700 rounded-lg p-4">
                  <div className="text-gray-400 text-xs mb-1">毓承幣</div>
                  <div className="text-yellow-400 text-2xl font-bold">
                    {Number(selectedAssetsData.balance || 0).toLocaleString()}
                  </div>
                </div>
                <div className="bg-gray-800 border border-gray-700 rounded-lg p-4">
                  <div className="text-gray-400 text-xs mb-1">道具種類</div>
                  <div className="text-purple-400 text-2xl font-bold">
                    {Array.isArray(selectedAssetsData.inventory) ? selectedAssetsData.inventory.length : 0}
                  </div>
                </div>
                <div className="bg-gray-800 border border-gray-700 rounded-lg p-4">
                  <div className="text-gray-400 text-xs mb-1">道具總數</div>
                  <div className="text-purple-400 text-2xl font-bold">
                    {(Array.isArray(selectedAssetsData.inventory) ? selectedAssetsData.inventory : [])
                      .reduce((sum, x) => sum + (Number(x.quantity) || 0), 0)}
                  </div>
                </div>
              </div>

              {currentUserRole === 'admin' && Array.isArray(selectedAssetsData.fishList) && selectedAssetsData.fishList.length > 0 ? (
                <div className="bg-gray-800 border border-gray-700 rounded-lg overflow-hidden">
                  <div className="px-4 py-2 border-b border-gray-700 text-gray-200 text-sm font-semibold">
                    寵物魚（餵食 {PET_ADULT_MEALS} 次成魚）
                  </div>
                  <div className="max-h-56 overflow-auto divide-y divide-gray-700">
                    {selectedAssetsData.fishList.map((f) => (
                      <div key={f.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-cyan-100 text-sm truncate">
                            {f.label}{f.showcase ? ' · 展示中' : ''}
                          </div>
                          <div className="text-gray-400 text-xs">
                            {f.species}{f.generation > 0 ? ` · 第${f.generation}代` : ''} · {f.stage || '成長中'} · 餵食 {f.meals}/{PET_ADULT_MEALS}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const r = addFishMeals(selectedAssetsUser.account, f.id, PET_GROWTH_POTION_MEALS)
                            alert(r.message || (r.success ? '已增加餵食次數' : '無法增加'))
                            setAssetsRevision((v) => v + 1)
                            setSelectedAssetsData(buildUserAssetsData(selectedAssetsUser.account))
                          }}
                          className="shrink-0 text-xs px-2.5 py-1.5 rounded border border-lime-500/50 text-lime-200 hover:bg-lime-900/30"
                        >
                          餵食+{PET_GROWTH_POTION_MEALS}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="bg-gray-800 border border-gray-700 rounded-lg overflow-hidden">
                <div className="px-4 py-2 border-b border-gray-700 text-gray-200 text-sm font-semibold">
                  道具清單
                </div>
                {(Array.isArray(selectedAssetsData.inventory) ? selectedAssetsData.inventory : []).length === 0 ? (
                  <div className="p-4 text-gray-400 text-sm">此用戶背包為空</div>
                ) : (
                  <div className="max-h-[55vh] overflow-auto divide-y divide-gray-700">
                    {(Array.isArray(selectedAssetsData.inventory) ? selectedAssetsData.inventory : []).map((it) => (
                      <div key={it.itemId} className="px-4 py-3 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-2xl">{it.icon}</span>
                            <div className="min-w-0">
                              <div className="text-white font-semibold truncate">{it.name}</div>
                              {it.description ? (
                                <div className="text-gray-400 text-xs truncate">{it.description}</div>
                              ) : null}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <div className="text-purple-300 font-bold">{Number(it.quantity || 0)}</div>
                            <div className="text-gray-500 text-[11px]">{it.itemId}</div>
                          </div>
                          {currentUserRole === 'admin' && (
                            <div className="flex flex-col gap-1">
                              <button
                                type="button"
                                onClick={() => handleRemoveUserItem(selectedAssetsUser.account, it.itemId, 1, it.name)}
                                className="text-red-400 hover:text-red-300 text-xs px-2 py-1 border border-red-500/50 rounded hover:bg-red-900/30"
                                title="移除 1 個"
                              >
                                移除1
                              </button>
                              {Number(it.quantity || 0) > 1 && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveUserItem(selectedAssetsUser.account, it.itemId, it.quantity, it.name)}
                                  className="text-red-500 hover:text-red-400 text-xs px-2 py-1 border border-red-600 rounded hover:bg-red-900/40"
                                  title="移除全部"
                                >
                                  移除全部
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default UserManagement
