import { en, type Key } from './en'
import { es } from './es'
import { ja } from './ja'
import { ko } from './ko'
import { zh } from './zh'

const TEXTS = { en, zh, ja, ko, es } satisfies Record<string, Record<Key, string>>

export type { Key }
export type Language = keyof typeof TEXTS

/** In the order of the menu; every language is listed under its own name. */
export const LANGUAGES: [Language, string][] = [
  ['en', 'English'], ['zh', '中文'], ['ja', '日本語'], ['ko', '한국어'], ['es', 'Español']
]

/** BCP 47 tag for <html lang>, number formats and as the default of the speech recogniser. */
const TAGS: Record<Language, { page: string; speech: string }> = {
  en: { page: 'en', speech: 'en-US' },
  zh: { page: 'zh-CN', speech: 'zh-CN' },
  ja: { page: 'ja', speech: 'ja-JP' },
  ko: { page: 'ko', speech: 'ko-KR' },
  es: { page: 'es', speech: 'es-ES' }
}

/** Main and renderer each have their own; both follow the setting. */
let current: Language = 'en'

export const language = (): Language => current
export const languageTag = (): string => TAGS[current].page
export const speechLanguage = (l: Language): string => TAGS[l].speech

export function setLanguage(next: Language): void {
  current = next
}

export const isLanguage = (value: unknown): value is Language => typeof value === 'string' && Object.hasOwn(TEXTS, value)

/** The first supported one of the languages the user has set up in the system. */
export function pickLanguage(preferred: string[]): Language {
  return preferred.map((tag) => tag.toLowerCase().split('-')[0]).find(isLanguage) ?? 'en'
}

export const formatNumber = (n: number): string => n.toLocaleString(languageTag())

/**
 * The text in the current language. {name} is replaced from vars, numbers are formatted.
 * "one¦other" is chosen by vars.n.
 */
export function t(key: Key, vars: Record<string, string | number> = {}): string {
  let text = TEXTS[current][key]
  if (text.includes('¦')) text = text.split('¦')[vars.n === 1 ? 0 : 1]
  return text.replace(/\{(\w+)\}/g, (all, name: string) => {
    const value = vars[name]
    return value === undefined ? all : typeof value === 'number' ? formatNumber(value) : value
  })
}
