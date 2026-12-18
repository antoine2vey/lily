import type { MagicLink } from '@lily/api/repositories/magic-link.repository'

export const mockMagicLink: MagicLink = {
  id: 'magic-link-1',
  email: 'test@example.com',
  token: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
  expiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 minutes from now
  usedAt: null,
  createdAt: new Date(),
}

export const createMockMagicLink = (
  overrides: Partial<MagicLink> = {}
): MagicLink => ({
  id: `magic-link-${crypto.randomUUID()}`,
  email: 'test@example.com',
  token: crypto.randomUUID(),
  expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  usedAt: null,
  createdAt: new Date(),
  ...overrides,
})
