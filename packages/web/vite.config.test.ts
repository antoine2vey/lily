import { expect, test } from 'bun:test'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'

// The timeout allows for loading the config on a machine that is also building.
test('the prerender fetches the address its preview server listens on', async () => {
  const server = await preview({
    configFile: fileURLToPath(new URL('./vite.config.ts', import.meta.url)),
    preview: { port: 0, open: false },
  })
  try {
    const fetched = new URL(server.resolvedUrls?.local[0] ?? '').hostname
    const bound = server.httpServer.address()
    expect(typeof bound === 'object' ? bound?.address : bound).toBe(fetched)
  } finally {
    await server.close()
  }
}, 60_000)
