import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // Vercel SPA deep links (e.g. /v/work-settle/...) need absolute asset URLs.
  // Relative './' resolves to /v/work-settle/assets/... and returns index.html → blank page.
  base: '/',
  plugins: [react()],
  optimizeDeps: {
    include: ['jspdf', 'html2canvas']
  },
  server: {
    port: 8080,
    open: true
  },
  build: {
    // Windows 本機 emptyOutDir 刪 dist 時偶發原生崩潰；Vercel 乾淨環境不受影響
    emptyOutDir: false,
    rollupOptions: {
      // 網頁版建置（如 Vercel）不打包 Capacitor，避免找不到模組；執行時在瀏覽器會 try/catch 略過推播註冊
      external: ['@capacitor/core', '@capacitor/push-notifications']
    }
  }
})
