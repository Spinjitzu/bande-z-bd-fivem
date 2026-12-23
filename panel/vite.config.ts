import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
	plugins: [react(), tailwindcss()],
	build: {
		sourcemap: false,
		minify: true,
		outDir: 'dist',
		emptyOutDir: true,
	},
	server: {
		port: 3100,
		proxy: {
			'/api': {
				target: 'http://127.0.0.1:3099',
				changeOrigin: true,
			},
			'/socket.io': {
				target: 'http://127.0.0.1:3099',
				ws: true,
			},
			'/health': {
				target: 'http://127.0.0.1:3099',
			},
		},
		headers: {
			'X-Content-Type-Options': 'nosniff',
			'X-Frame-Options': 'DENY',
			'Referrer-Policy': 'no-referrer',
			'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
		},
	},
})
