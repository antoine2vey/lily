import { failureOf } from '@lily/shared/testing'
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { UserSettingsUpdateRequest } from '../domains/user/schema'

describe('User Schemas', () => {
  describe('UserSettingsUpdateRequest', () => {
    it('decodes a time zone alias to its canonical zone', () => {
      const result = Schema.decodeSync(UserSettingsUpdateRequest)({
        timezone: 'Eire',
      })

      expect(result.timezone).toBe('Europe/Dublin')
    })

    it('rejects a time zone that does not resolve', () => {
      const result = Schema.decodeExit(UserSettingsUpdateRequest)({
        timezone: 'Not/AZone',
      })

      expect(failureOf(result)._tag).toBe('SchemaError')
    })

    it('should reject a DND time outside HH:mm', () => {
      const decode = Schema.decodeUnknownExit(UserSettingsUpdateRequest)

      expect(
        failureOf(
          decode({ notifications: { doNotDisturbEnd: '9999999999:00' } })
        )._tag
      ).toBe('SchemaError')
      expect(
        failureOf(decode({ notifications: { doNotDisturbStart: '7:00' } }))._tag
      ).toBe('SchemaError')
    })

    it.each([
      ['an hour without its leading zero', '8:30'],
      ['an hour past 23', '24:00'],
      ['seconds', '08:30:00'],
      ['a megabyte of text', 'x'.repeat(1_000_000)],
    ])(
      'refuses a reminder time with %s, as it refuses a do not disturb bound',
      (_, time) => {
        const decode = Schema.decodeUnknownExit(UserSettingsUpdateRequest)

        expect(
          failureOf(decode({ preferredNotificationTime: time }))
        ).toBeInstanceOf(Schema.SchemaError)
        expect(
          failureOf(decode({ notifications: { doNotDisturbStart: time } }))
        ).toBeInstanceOf(Schema.SchemaError)
      }
    )
  })
})
