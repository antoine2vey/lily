import { buildExpoMessage } from '@lily/api/services/push/expo-plus-apns.provider'
import { describe, expect, it } from 'vitest'

describe('PushService (mock)', () => {
  describe('buildExpoMessage', () => {
    it('should pass interruptionLevel through to ExpoPushMessage', () => {
      const expo = buildExpoMessage({
        to: 'ExponentPushToken[abc]',
        title: 'Water your Monstera',
        body: 'Tap to mark watered',
        interruptionLevel: 'time-sensitive',
      })
      expect(expo.interruptionLevel).toBe('time-sensitive')
    })

    it('should still include other fields alongside interruptionLevel', () => {
      const expo = buildExpoMessage({
        to: 'ExponentPushToken[abc]',
        title: 'T',
        body: 'B',
        data: { topic: 'watering_reminder' },
        sound: 'default',
        badge: 3,
        interruptionLevel: 'time-sensitive',
      })
      expect(expo.data).toEqual({ topic: 'watering_reminder' })
      expect(expo.sound).toBe('default')
      expect(expo.badge).toBe(3)
      expect(expo.interruptionLevel).toBe('time-sensitive')
    })
  })
})
