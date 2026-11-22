import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
export default defineConfig(({ mode }) => {
  const { FITBITE_API_PORT = '8787' } = loadEnv(mode, '.', 'FITBITE_API_')
  const proxy = { '/api': 'http://127.0.0.1:' + FITBITE_API_PORT }
  return { plugins: [react(), tailwind()], server: { proxy }, preview: { proxy } }
})