import { expect, it } from 'vitest'
import { parsePosition } from '../src/timeInput'
import { timecode } from '../src/model'

it.each([
  ['5.5', 5.5],
  ['+2', 12],
  ['-3f', 9.9],
  ['+01:04', 74],
  ['1：25', 85],
  ['1:01:04.5', 3664.5],
  ['90:00', 5400],
  ['60f', 2],
  ['01:00:00:01', 3600 + 1 / 30],
] as const)('interprets %s on the 30 fps edit grid', (value, expected) => {
  expect(parsePosition(value, 10, 6000)).toBeCloseTo(expected, 8)
})

it.each([
  '',
  '--2',
  '-12',
  '1:60',
  '01:60:00',
  '1:30:30:30',
  '-',
  '3x',
  'Infinity',
  '+2:00',
  '1.2:03',
  '1e2',
])('rejects invalid or unreachable %s', (value) => {
  expect(parsePosition(value, 10, 80)).toBeUndefined()
})

it('round trips the displayed last frame without seeking past the source', () => {
  expect(parsePosition(timecode(1.99), 0, 1.99)).toBe(1.99)
})
