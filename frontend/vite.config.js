import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // The backend only accepts http://localhost:5173 (CORS), so stop with an error instead of moving to 5174.
    strictPort: true,
    proxy: {
      '/api': { target: 'http://localhost:4000', changeOrigin: true }
    }
  },
  build: {
    target: 'es2020',
    cssCodeSplit: true,
    // Split the big libraries into their own long-cached files. Before, everything shipped as one 1.7 MB script
    // that had to download and parse before the login screen could appear.
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('cytoscape')) return 'vendor-graph'
          if (id.includes('recharts') || id.includes('d3-') || id.includes('victory')) return 'vendor-charts'
          if (id.includes('@supabase')) return 'vendor-supabase'
          if (id.includes('socket.io') || id.includes('engine.io')) return 'vendor-socket'
          if (id.includes('react-dom') || id.includes('react-router') || id.includes('/react/') || id.includes('scheduler')) return 'vendor-react'
        },
      },
    },
    chunkSizeWarningLimit: 700,
  },
})
