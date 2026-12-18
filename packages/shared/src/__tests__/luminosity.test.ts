import { Option } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  isRoomCompatibleWithPlant,
  luxToLuminosityLevel,
} from '../domains/common/luminosity'

describe('luxToLuminosityLevel', () => {
  it('should return 1 for lux below 250', () => {
    expect(luxToLuminosityLevel(0)).toBe(1)
    expect(luxToLuminosityLevel(100)).toBe(1)
    expect(luxToLuminosityLevel(249)).toBe(1)
  })

  it('should return 2 for lux between 250 and 999', () => {
    expect(luxToLuminosityLevel(250)).toBe(2)
    expect(luxToLuminosityLevel(500)).toBe(2)
    expect(luxToLuminosityLevel(999)).toBe(2)
  })

  it('should return 3 for lux between 1000 and 4999', () => {
    expect(luxToLuminosityLevel(1000)).toBe(3)
    expect(luxToLuminosityLevel(2500)).toBe(3)
    expect(luxToLuminosityLevel(4999)).toBe(3)
  })

  it('should return 4 for lux between 5000 and 24999', () => {
    expect(luxToLuminosityLevel(5000)).toBe(4)
    expect(luxToLuminosityLevel(15000)).toBe(4)
    expect(luxToLuminosityLevel(24999)).toBe(4)
  })

  it('should return 5 for lux 25000 and above', () => {
    expect(luxToLuminosityLevel(25000)).toBe(5)
    expect(luxToLuminosityLevel(50000)).toBe(5)
    expect(luxToLuminosityLevel(100000)).toBe(5)
  })
})

describe('isRoomCompatibleWithPlant', () => {
  it('should return None when room has no luminosity', () => {
    expect(Option.isNone(isRoomCompatibleWithPlant(null, 500))).toBe(true)
  })

  it('should return Some(true) when room and plant are same level', () => {
    // Room: 500 lux (level 2), Plant: 500 lux (level 2)
    expect(isRoomCompatibleWithPlant(500, 500)).toEqual(Option.some(true))
    // Room: 40000 lux (level 5), Plant: 40000 lux (level 5)
    expect(isRoomCompatibleWithPlant(40000, 40000)).toEqual(Option.some(true))
  })

  it('should return Some(false) when room level differs from plant level', () => {
    // Room: 100 lux (level 1), Plant: 10000 lux (level 4) — too little light
    expect(isRoomCompatibleWithPlant(100, 10000)).toEqual(Option.some(false))
    // Room: 40000 lux (level 5), Plant: 10000 lux (level 4) — too much light
    expect(isRoomCompatibleWithPlant(40000, 10000)).toEqual(Option.some(false))
  })
})
