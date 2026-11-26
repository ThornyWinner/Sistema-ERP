import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return

          if (/node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react'
          if (id.includes('@radix-ui')) return 'radix'
          // recharts y sus dependencias van juntas en un paquete que solo se descarga
          // al mostrar una gráfica (si quedaran en 'vendor' se cargarían en cada visita).
          if (/node_modules[\\/](recharts|recharts-scale|react-smooth|victory-vendor|d3-[^\\/]+|internmap|lodash|decimal\.js-light|eventemitter3|fast-equals|react-transition-group|tiny-invariant)[\\/]/.test(id)) return 'charts'
          if (id.includes('lucide-react')) return 'icons'
          if (id.includes('@supabase')) return 'supabase'
          if (/node_modules[\\/](react-router|@remix-run)[\\/]/.test(id)) return 'router'
          if (/node_modules[\\/](qrcode|dijkstrajs|pngjs)[\\/]/.test(id)) return 'qrcode'

          return 'vendor'
        },
      },
    },
  },
})
