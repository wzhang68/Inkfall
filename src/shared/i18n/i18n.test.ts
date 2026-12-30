import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, test } from 'vitest'
import { LANGUAGES, pickLanguage, setLanguage, t, type Key, type Language } from './index'
import { en } from './en'
import { es } from './es'
import { ja } from './ja'
import { ko } from './ko'
import { zh } from './zh'

const TEXTS: Record<Language, Record<string, string>> = { en, zh, ja, ko, es }
const KEYS = Object.keys(en) as Key[]
const slots = (text: string): string[] => [...new Set(text.match(/\{\w+\}|\$/g) ?? [])].sort()

afterEach(() => setLanguage('zh'))

describe.each(LANGUAGES)('%s', (id) => {
  test('has the same placeholders as English', () => {
    for (const key of KEYS) expect([key, slots(TEXTS[id][key])]).toEqual([key, slots(en[key])])
  })
  test('leaves nothing empty or in the wrong script', () => {
    for (const key of KEYS) {
      const text = TEXTS[id][key]
      expect(text.trim(), key).not.toBe('')
      if (id !== 'zh' && id !== 'ja') expect(text, key).not.toMatch(/[\u3040-\u30ff\u4e00-\u9fff]/)
      if (id !== 'ko') expect(text, key).not.toMatch(/[\uac00-\ud7af]/)
      if (id !== 'ja') expect(text, key).not.toMatch(/[\u3040-\u30ff]/)
    }
  })
})

test('plural, numbers and names', () => {
  setLanguage('en')
  expect(t('status.words', { n: 1 })).toBe('1 word')
  expect(t('status.words', { n: 12345 })).toBe('12,345 words')
  expect(t('error.open', { name: '$& {reason}', reason: 'x' })).toBe('Could not open “$& {reason}”: x')
  setLanguage('es')
  expect(t('stats.progress', { percent: 40, n: 1 })).toBe('40 % completado, falta 1 palabra')
  // Contains a literal "|", which must not be taken for a plural.
  expect(t('name.windowsChars')).toContain('| ? *')
})

it('picks the first supported system language', () => {
  expect(pickLanguage(['fr-FR', 'ko-KR', 'en-US'])).toBe('ko')
  expect(pickLanguage(['zh-Hant-TW'])).toBe('zh')
  expect(pickLanguage(['es-419'])).toBe('es')
  expect(pickLanguage(['de-DE'])).toBe('en')
  expect(pickLanguage([])).toBe('en')
})

const files = (dir: string): string[] => readdirSync(dir, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.(tsx?|css|html)$/.test(f) && !f.includes('.test.')).map((f) => join(dir, f))
const sources = files('src').filter((f) => !f.includes('i18n')).map((f) => [f, readFileSync(f, 'utf8')] as const)

it('has no text outside the dictionaries', () => {
  // Rules for spoken Chinese, and languages listed under their own names.
  const allowed = /polish\.ts$|testLanguage\.ts$/
  for (const [file, source] of sources) {
    if (allowed.test(file)) continue
    const lines = source.split('\n').filter((l) => /[\u4e00-\u9fff]/.test(l) && !/^\s*(\*|\/\/|\/\*)|'zh-HK'/.test(l))
    expect([file, lines]).toEqual([file, []])
  }
})

it('has no unused texts', () => {
  const all = sources.map(([, source]) => source).join('\n')
  const built = /^(cmd|group|dg|alert|io|speech|read|change|settings\.theme)\.|^side\.(files|outline|search)$/
  expect(KEYS.filter((key) => !built.test(key) && !all.includes(`'${key}'`))).toEqual([])
})
