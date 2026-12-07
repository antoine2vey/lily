import { isIP } from 'node:net'
import { describe, expect, it } from 'vitest'
import { ipVersion } from '../services/http/ip-address'

// A seeded generator, so a failure names a string that fails again.
const random = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31
  return seed / 2 ** 31
}

const ADDRESSES = [
  '0.0.0.0',
  '203.0.113.7',
  '255.255.255.255',
  '::',
  '::1',
  '2001:db8::7',
  'fe80::1%eth0',
  '::ffff:192.0.2.1',
  '64:ff9b::192.0.2.33',
  '1:2:3:4:5:6:7:8',
  '1:2:3:4:5:6:192.0.2.1',
  '0000:0000:0000:0000:0000:ffff:255.255.255.255',
]

const EDGES = [
  '',
  'unknown',
  'example.com',
  '203.0.113.7:443',
  '01.2.3.4',
  '256.1.1.1',
  '1.2.3',
  '1.2.3.4.5',
  ' 1.2.3.4',
  '1.2.3.4 ',
  ':::',
  '1::2::3',
  '1:2:3:4:5:6:7:8:9',
  '12345::',
  'fe80::1%',
  'fe80::1%a b',
  '::ffff:1.2.3',
  '[::1]',
  'g::1',
]

const ALPHABET = '0123456789abcdefABCDEF:.%-gz '

const mutate = (next: () => number, text: string) => {
  const at = Math.floor(next() * (text.length + 1))
  const char = ALPHABET[Math.floor(next() * ALPHABET.length)]
  switch (Math.floor(next() * 3)) {
    case 0:
      return text.slice(0, at) + char + text.slice(at)
    case 1:
      return text.slice(0, at) + text.slice(at + 1)
    default:
      return text.slice(0, at) + char + text.slice(at + 1)
  }
}

describe('ipVersion', () => {
  it.each([...ADDRESSES, ...EDGES])('answers %j as isIP does', (text) => {
    expect(ipVersion(text)).toBe(isIP(text))
  })

  it('answers 20,000 mutated addresses as isIP does', () => {
    const next = random(7)
    const differing: Array<string> = []
    for (let i = 0; i < 20_000; i++) {
      let text = ADDRESSES[i % ADDRESSES.length] as string
      const edits = 1 + Math.floor(next() * 3)
      for (let e = 0; e < edits; e++) text = mutate(next, text)
      if (ipVersion(text) !== isIP(text)) differing.push(text)
    }
    expect(differing).toEqual([])
  })

  it('answers 20,000 random strings as isIP does', () => {
    const next = random(11)
    const differing: Array<string> = []
    for (let i = 0; i < 20_000; i++) {
      const length = Math.floor(next() * 46)
      let text = ''
      for (let c = 0; c < length; c++) {
        text += ALPHABET[Math.floor(next() * ALPHABET.length)]
      }
      if (ipVersion(text) !== isIP(text)) differing.push(text)
    }
    expect(differing).toEqual([])
  })
})
