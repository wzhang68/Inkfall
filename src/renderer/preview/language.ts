/** Decides which regional glyphs, line breaking rules and spell checker the browser uses. */
export function detectLanguage(source: string): string {
  const sample = source.slice(0, 4000)
  if (/[\u3040-\u30ff]/.test(sample)) return 'ja'
  if (/[\uac00-\ud7af]/.test(sample)) return 'ko'
  return /[\u4e00-\u9fff]/.test(sample) ? 'zh-CN' : 'en'
}
