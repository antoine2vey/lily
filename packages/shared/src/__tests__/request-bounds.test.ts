import { Exit, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  CareLogCreateRequest,
  CareLogUpdateRequest,
} from '../domains/care-log/schema'
import {
  CARE_FREQUENCY_MAX_DAYS,
  EnhancedPlantCreateRequest,
  PlantCareRequest,
  PlantDeathRequest,
  PlantUpdateRequest,
} from '../domains/plant/schema'
import { RoomCreateRequest, RoomUpdateRequest } from '../domains/room/schema'

const decodes =
  <S extends Schema.Top>(schema: S) =>
  (input: unknown): boolean =>
    Exit.isSuccess(
      Schema.decodeUnknownExit(
        schema as unknown as Schema.Codec<unknown, unknown>
      )(input)
    )

const fern = {
  name: 'Fern',
  wateringFrequencyDays: 7,
  luxNeeded: 2000,
  petToxicityRating: 0,
}

const ROOM_ID = '7f1d2c3b-4a5e-4f60-8a1b-2c3d4e5f6a7b'

const create = (fields: object) =>
  decodes(EnhancedPlantCreateRequest)({ ...fern, ...fields })
const update = decodes(PlantUpdateRequest)
const createRoom = (fields: object) =>
  decodes(RoomCreateRequest)({ name: 'Kitchen', ...fields })
const updateRoom = decodes(RoomUpdateRequest)

describe('the bounds a plant request keeps for every caller', () => {
  it.each([
    ['a fraction of a day from an AI scan', { wateringFrequencyDays: 3.5 }],
    [
      'an interval of 0, which the API raises to one day',
      { mistingFrequencyDays: 0 },
    ],
    [
      'a negative interval, which the API raises to one day',
      { fertilizationFrequencyDays: -7 },
    ],
    ['an interval the app field took', { repottingFrequencyDays: 9999 }],
    [
      'an interval at the ceiling',
      { wateringFrequencyDays: CARE_FREQUENCY_MAX_DAYS },
    ],
    ['a stopped schedule', { mistingFrequencyDays: null }],
    ['an old name of 300 characters', { name: 'a'.repeat(300) }],
    ['an empty name', { name: '' }],
    [
      'an old description of 6000 characters',
      { description: 'd'.repeat(6000) },
    ],
    ['an old category of 150 characters', { category: 'c'.repeat(150) }],
    ['a negative pot width', { potWidthCm: -3 }],
    ['a pot of 2000 cm', { potHeightCm: 2000 }],
    ['a room', { roomId: ROOM_ID }],
    ['no room', { roomId: null }],
  ])('lets an update through with %s', (_, fields) => {
    expect(update(fields)).toBe(true)
  })

  it.each([
    [
      'an interval one past the ceiling',
      { wateringFrequencyDays: CARE_FREQUENCY_MAX_DAYS + 1 },
    ],
    ['an interval of 1e12 days', { mistingFrequencyDays: 1e12 }],
    [
      'an interval that is not finite',
      { repottingFrequencyDays: Number.POSITIVE_INFINITY },
    ],
    ['a room ID that is not a UUID', { roomId: 'not-a-uuid' }],
  ])('refuses an update with %s', (_, fields) => {
    expect(update(fields)).toBe(false)
  })

  it.each([
    ['a fraction of a day', { wateringFrequencyDays: 3.5 }],
    ['0 for no schedule', { fertilizationFrequencyDays: 0 }],
    ['a negative optional interval', { mistingFrequencyDays: -5 }],
    [
      'an old description of 6000 characters',
      { description: 'd'.repeat(6000) },
    ],
    ['a room', { roomId: ROOM_ID }],
  ])('lets a new plant through with %s', (_, fields) => {
    expect(create(fields)).toBe(true)
  })

  it.each([
    ['an interval of 1e12 days', { wateringFrequencyDays: 1e12 }],
    [
      'an optional interval past the ceiling',
      { repottingFrequencyDays: CARE_FREQUENCY_MAX_DAYS + 1 },
    ],
    ['a room ID that is not a UUID', { roomId: 'kitchen' }],
  ])('refuses a new plant with %s', (_, fields) => {
    expect(create(fields)).toBe(false)
  })

  it.each([
    'wateringFrequencyDays',
    'fertilizationFrequencyDays',
    'mistingFrequencyDays',
    'repottingFrequencyDays',
  ])(
    'keeps %s at most at the ceiling on an update and on a new plant',
    (field) => {
      expect(update({ [field]: CARE_FREQUENCY_MAX_DAYS })).toBe(true)
      expect(create({ [field]: CARE_FREQUENCY_MAX_DAYS })).toBe(true)
      expect(update({ [field]: CARE_FREQUENCY_MAX_DAYS + 1 })).toBe(false)
      expect(create({ [field]: CARE_FREQUENCY_MAX_DAYS + 1 })).toBe(false)
    }
  )
})

describe('the bounds a room request keeps for every caller', () => {
  it.each([
    ['a luminosity the database rounds', { luminosity: 1.5 }],
    ['a negative luminosity', { luminosity: -1e9 }],
    ['bright sun', { luminosity: 120_000 }],
    ['an empty name', { name: '' }],
    ['an old name of 150 characters', { name: 'r'.repeat(150) }],
  ])('lets a new room through with %s', (_, fields) => {
    expect(createRoom(fields)).toBe(true)
  })

  it.each([
    ['a luminosity of 1e12', { luminosity: 1e12 }],
    [
      'a luminosity Postgres would round past its integer',
      { luminosity: 2_147_483_647 },
    ],
  ])('refuses a new room with %s', (_, fields) => {
    expect(createRoom(fields)).toBe(false)
  })

  it('keeps an update inside the integer columns', () => {
    expect(updateRoom({ order: 3, luminosity: null })).toBe(true)
    expect(updateRoom({ order: 1e12 })).toBe(false)
    expect(updateRoom({ luminosity: -1e12 })).toBe(false)
  })
})

const NUL = 'Fern\u0000'

describe('the NUL character, which Postgres text refuses, for every caller', () => {
  it.each([
    ['a new plant name', () => create({ name: NUL })],
    ['a new plant description', () => create({ description: NUL })],
    ['a new plant category', () => create({ category: NUL })],
    ['a new plant image URL', () => create({ imageUrl: NUL })],
    ['an edited plant name', () => update({ name: NUL })],
    ['an edited plant description', () => update({ description: NUL })],
    ['an edited plant category', () => update({ category: NUL })],
    ['a new room name', () => createRoom({ name: NUL })],
    ['a new room icon', () => createRoom({ icon: NUL })],
    ['an edited room name', () => updateRoom({ name: NUL })],
    ['an edited room icon', () => updateRoom({ icon: NUL })],
    [
      'a care note',
      () => decodes(PlantCareRequest)({ careType: 'watering', notes: NUL }),
    ],
    [
      'a care log note',
      () => decodes(CareLogCreateRequest)({ type: 'watering', notes: NUL }),
    ],
    [
      'an edited care log note',
      () => decodes(CareLogUpdateRequest)({ notes: NUL }),
    ],
    [
      'a death note',
      () => decodes(PlantDeathRequest)({ cause: 'unknown', note: NUL }),
    ],
  ])('refuses it in %s', (_, decoded) => {
    expect(decoded()).toBe(false)
  })

  it('lets the same text through without it', () => {
    expect(create({ name: 'Fern', description: 'Line one\nline two' })).toBe(
      true
    )
    expect(createRoom({ name: 'Den', icon: '🌿' })).toBe(true)
    expect(
      decodes(PlantCareRequest)({ careType: 'watering', notes: 'Fine \t' })
    ).toBe(true)
  })
})
