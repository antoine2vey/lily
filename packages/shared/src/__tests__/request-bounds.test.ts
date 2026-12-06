import { Exit, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  CARE_NOTE_MAX_LENGTH,
  CareLogCreateRequest,
  CareLogUpdateRequest,
} from '../domains/care-log/schema'
import {
  CARE_FREQUENCY_MAX_DAYS,
  EnhancedPlantCreateRequest,
  PLANT_CATEGORY_MAX_LENGTH,
  PLANT_DESCRIPTION_MAX_LENGTH,
  PLANT_NAME_MAX_LENGTH,
  PlantCareRequest,
  PlantUpdateRequest,
  POT_SIZE_MAX_CM,
} from '../domains/plant/schema'
import {
  ROOM_ICON_MAX_LENGTH,
  ROOM_NAME_MAX_LENGTH,
  RoomCreateRequest,
  RoomUpdateRequest,
} from '../domains/room/schema'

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

const create = (fields: object) =>
  decodes(EnhancedPlantCreateRequest)({ ...fern, ...fields })
const update = decodes(PlantUpdateRequest)
const createRoom = (fields: object) =>
  decodes(RoomCreateRequest)({ name: 'Kitchen', ...fields })
const updateRoom = decodes(RoomUpdateRequest)

describe('the bounds a plant request keeps', () => {
  it.each([
    ['a name at the longest', { name: 'a'.repeat(PLANT_NAME_MAX_LENGTH) }],
    ['a name with spaces around it', { name: ' Fern ' }],
    ['an empty description', { description: '' }],
    [
      'a description at the longest',
      { description: 'd'.repeat(PLANT_DESCRIPTION_MAX_LENGTH) },
    ],
    [
      'a category at the longest',
      { category: 'c'.repeat(PLANT_CATEGORY_MAX_LENGTH) },
    ],
    ['an interval of one day', { wateringFrequencyDays: 1 }],
    [
      'an interval at the longest',
      { repottingFrequencyDays: CARE_FREQUENCY_MAX_DAYS },
    ],
    ['the two years preset', { repottingFrequencyDays: 730 }],
    ['a stopped schedule', { mistingFrequencyDays: null }],
    ['a pot of 0 cm', { potWidthCm: 0 }],
    ['a pot of 12.5 cm', { potHeightCm: 12.5 }],
    ['a pot at the widest', { potWidthCm: POT_SIZE_MAX_CM }],
    ['no pot size', { potWidthCm: null }],
  ])('lets an update through with %s', (_, fields) => {
    expect(update(fields)).toBe(true)
  })

  it.each([
    ['an empty name', { name: '' }],
    ['a name of spaces', { name: '   ' }],
    [
      'a name one past the longest',
      { name: 'a'.repeat(PLANT_NAME_MAX_LENGTH + 1) },
    ],
    ['a name of 200 000 characters', { name: 'a'.repeat(200_000) }],
    [
      'a description one past the longest',
      { description: 'd'.repeat(PLANT_DESCRIPTION_MAX_LENGTH + 1) },
    ],
    [
      'a category one past the longest',
      { category: 'c'.repeat(PLANT_CATEGORY_MAX_LENGTH + 1) },
    ],
    ['an interval of 0 days', { wateringFrequencyDays: 0 }],
    ['a negative interval', { fertilizationFrequencyDays: -7 }],
    ['an interval of half a day', { mistingFrequencyDays: 2.5 }],
    [
      'an interval one past the longest',
      { repottingFrequencyDays: CARE_FREQUENCY_MAX_DAYS + 1 },
    ],
    ['an interval of 100 000 days', { wateringFrequencyDays: 100_000 }],
    ['an interval of 1e12 days', { mistingFrequencyDays: 1e12 }],
    ['a negative pot width', { potWidthCm: -3 }],
    ['a pot one past the widest', { potHeightCm: POT_SIZE_MAX_CM + 1 }],
  ])('refuses an update with %s', (_, fields) => {
    expect(update(fields)).toBe(false)
  })

  it('takes an interval of 0 on a new plant, which has always meant no schedule', () => {
    expect(create({ fertilizationFrequencyDays: 0 })).toBe(true)
    expect(create({ wateringFrequencyDays: 0 })).toBe(false)
  })

  it.each([
    ['an empty name', { name: '' }],
    [
      'a name one past the longest',
      { name: 'a'.repeat(PLANT_NAME_MAX_LENGTH + 1) },
    ],
    [
      'an interval one past the longest',
      { mistingFrequencyDays: CARE_FREQUENCY_MAX_DAYS + 1 },
    ],
    ['a negative pot width', { potWidthCm: -1 }],
  ])('refuses a new plant with %s', (_, fields) => {
    expect(create(fields)).toBe(false)
  })
})

describe('the bounds a room request keeps', () => {
  it.each([
    ['a name at the longest', { name: 'r'.repeat(ROOM_NAME_MAX_LENGTH) }],
    ['the default icon', {}],
    ['an emoji of several code points', { icon: '🛋️' }],
    ['a family emoji', { icon: '👨‍👩‍👧‍👦' }],
  ])('lets a new room through with %s', (_, fields) => {
    expect(createRoom(fields)).toBe(true)
  })

  it.each([
    ['an empty name', { name: '' }],
    ['a name of spaces', { name: '  ' }],
    [
      'a name one past the longest',
      { name: 'r'.repeat(ROOM_NAME_MAX_LENGTH + 1) },
    ],
    ['an empty icon', { icon: '' }],
    [
      'an icon one past the longest',
      { icon: 'i'.repeat(ROOM_ICON_MAX_LENGTH + 1) },
    ],
    ['an icon of 200 000 characters', { icon: 'i'.repeat(200_000) }],
  ])('refuses a new room with %s', (_, fields) => {
    expect(createRoom(fields)).toBe(false)
  })

  it('applies the same name and icon bounds to a room update', () => {
    expect(updateRoom({ name: 'Balcony', icon: '🌿' })).toBe(true)
    expect(updateRoom({ name: ' ' })).toBe(false)
    expect(updateRoom({ icon: 'i'.repeat(ROOM_ICON_MAX_LENGTH + 1) })).toBe(
      false
    )
  })
})

describe('the bounds a care note keeps', () => {
  const longest = 'n'.repeat(CARE_NOTE_MAX_LENGTH)
  const tooLong = `${longest}n`

  it.each([
    ['a care', decodes(PlantCareRequest), { careType: 'watering' }],
    ['a new care log', decodes(CareLogCreateRequest), { type: 'watering' }],
    ['a care log edit', decodes(CareLogUpdateRequest), {}],
  ])('holds on %s', (_, decode, fields) => {
    expect(decode({ ...fields, notes: longest })).toBe(true)
    expect(decode({ ...fields, notes: '' })).toBe(true)
    expect(decode({ ...fields, notes: tooLong })).toBe(false)
  })
})
