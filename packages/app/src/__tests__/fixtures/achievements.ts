import type { AchievementWithProgress } from '@lily/shared/achievement'

export const createTestUserAchievement = (
  overrides: Partial<AchievementWithProgress> = {}
): AchievementWithProgress => ({
  key: 'FIRST_PLANT_ADDED',
  name: 'Test Achievement',
  description: 'Test description',
  icon: 'test-icon',
  category: 'plants',
  rarity: 'common',
  unlocked: false,
  unlockedAt: null,
  progress: 0,
  maxProgress: 1,
  ...overrides,
})
