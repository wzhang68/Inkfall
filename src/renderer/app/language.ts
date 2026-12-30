import { languageTag, setLanguage, t, type Language } from '@shared/i18n'

/** The language of the page: its texts, its fonts (see tokens.css) and the one text that CSS shows. */
export function applyLanguage(language: Language): void {
  setLanguage(language)
  const root = document.documentElement
  root.lang = languageTag()
  root.style.setProperty('--diagram-hint', JSON.stringify(t('preview.diagramHint')))
}
