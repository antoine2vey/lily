import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { Array } from 'effect'
import { defineConfig } from 'vite'
import { siteUrls } from './src/lib/sitemap'
import { loadPostIndex, postsPlugin } from './vite/posts'

const pages = [
  '/join',
  '/sitemap.xml',
  '/robots.txt',
  ...Array.map(
    siteUrls(loadPostIndex),
    ({ locale, path }) => `/${locale}${path}`
  ),
]

export default defineConfig({
  server: { port: 3001 },
  // The prerender fetches this server by the host named here. With a name, Node
  // tries each address it resolves to for 250 ms, and 16 renders at once can
  // outlast that on the one address the server listens on (#399).
  preview: { host: '127.0.0.1' },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [
    postsPlugin(),
    tailwindcss(),
    tanstackStart({
      prerender: {
        enabled: true,
        autoSubfolderIndex: false,
        crawlLinks: false,
        // Discovery always adds /, which nginx redirects and no route renders. `pages` lists every page.
        autoStaticPathsDiscovery: false,
        failOnError: true,
        concurrency: 16,
      },
      pages: Array.map(pages, (path) => ({ path })),
    }),
    react(),
  ],
})
