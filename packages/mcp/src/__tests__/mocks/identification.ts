import type { AIIdentifyResponse } from '@lily/shared'

/** What `POST /plants/ai-identify` answers, with a Monstera by default. */
export const identification = (
  overrides: Partial<AIIdentifyResponse> = {}
): AIIdentifyResponse => ({
  name: 'Monstera',
  family: 'Araceae',
  confidence: 0.92,
  alternatives: [
    { name: 'Split-leaf Philodendron', confidence: 0.05 },
    { name: 'Rhaphidophora', confidence: 0.02 },
  ],
  wateringFrequencyDays: 7,
  luxNeeded: 10000,
  humidityRating: 60,
  petToxicityRating: 80,
  fertilizationFrequencyDays: 30,
  mistingFrequencyDays: null,
  repottingFrequencyDays: 540,
  category: 'Tropical',
  description: 'A climbing aroid with split leaves.',
  wateringTips: null,
  potSizeCm: null,
  potSize: null,
  isRareHouseplant: false,
  imageUrl: 'https://storage.example/private/identify/photo.jpg',
  ...overrides,
})
