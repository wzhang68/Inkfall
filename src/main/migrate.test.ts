import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { adoptOldData, isFromBeforeLanguages } from './migrate'

let root: string
let from: string
let to: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'inkfall-migrate-'))
  from = join(root, 'MD Viewer')
  to = join(root, 'Inkfall')
  mkdirSync(from)
})
afterEach(() => rmSync(root, { recursive: true }))

test('copies the old data once and leaves the original alone', () => {
  writeFileSync(join(from, 'session.json'), '草稿')
  writeFileSync(join(from, 'settings.json'), '{}')
  writeFileSync(join(from, 'Cookies'), 'x')
  expect(adoptOldData(from, to)).toBe(true)
  expect(readdirSync(to).sort()).toEqual(['session.json', 'settings.json'])
  expect(readFileSync(join(to, 'session.json'), 'utf8')).toBe('草稿')
  expect(readFileSync(join(from, 'session.json'), 'utf8')).toBe('草稿')

  writeFileSync(join(from, 'session.json'), 'later')
  expect(adoptOldData(from, to)).toBe(false)
  expect(readFileSync(join(to, 'session.json'), 'utf8')).toBe('草稿')
})

test('never mixes old data into a profile that is in use', () => {
  mkdirSync(to)
  writeFileSync(join(to, 'settings.json'), 'new')
  writeFileSync(join(from, 'session.json'), 'old')
  writeFileSync(join(from, 'settings.json'), 'old')
  adoptOldData(from, to)
  expect(readdirSync(to)).toEqual(['settings.json'])
  expect(readFileSync(join(to, 'settings.json'), 'utf8')).toBe('new')
})

test('does nothing without old data', () => {
  adoptOldData(join(root, 'missing'), to)
  expect(readdirSync(root)).toEqual(['MD Viewer'])
})

// Setting an earlier modification time moves the creation time back on APFS only.
test.runIf(process.platform === 'darwin')('tells a folder from before 0.6.0 from a new one', () => {
  utimesSync(from, new Date('2026-12-30T09:20:00Z'), new Date('2026-12-30T09:20:00Z'))
  expect(isFromBeforeLanguages(from)).toBe(true)
  mkdirSync(to)
  expect(isFromBeforeLanguages(to)).toBe(false)
  expect(isFromBeforeLanguages(join(root, 'missing'))).toBe(false)
})
