import { defineConfig } from 'vitest/config'
import path from 'node:path'

export default defineConfig({
    test: {
        // JSX/TSX is transformed by Vitest's built-in esbuild; no babel plugin needed.
        environment: 'jsdom',
        globals: true,
        setupFiles: ['./src/test/setup.ts'],
        include: ['src/**/*.test.{ts,tsx}'],
    },
    resolve: {
        alias: {
            '@': path.resolve(__dirname, './src'),
        },
    },
})
