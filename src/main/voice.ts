import { join } from 'node:path'
import { app, shell, systemPreferences } from 'electron'
import { t } from '@shared/i18n'
import type { DictationEvent } from '@shared/types'
import { createDictation } from './dictation'

export interface Voice {
  start(language: string): Promise<void>
  stop(): void
  cancel(): void
}

const PRIVACY_PANES = {
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  speech: 'x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition'
}

export async function openPrivacySettings(pane: string): Promise<void> {
  if (Object.hasOwn(PRIVACY_PANES, pane)) await shell.openExternal(PRIVACY_PANES[pane as keyof typeof PRIVACY_PANES])
}

/** Puts the microphone permission in front of the speech recogniser helper. */
export function createVoice(onEvent: (event: DictationEvent) => void): Voice {
  // End-to-end tests replace the helper, which then needs no microphone.
  const testHelper = app.isPackaged ? undefined : process.env.MDV_DICTATION_HELPER
  const helperPath = app.isPackaged
    ? join(process.resourcesPath, 'mdv-dictation')
    : (testHelper ?? join(app.getAppPath(), 'native/build/mdv-dictation'))
  const dictation = createDictation({ helperPath, onEvent })
  /** the start request whose permission prompt is open; stop, cancel and a newer start replace it */
  let pending: symbol | null = null

  return {
    async start(language) {
      dictation.cancel()
      const request = (pending = Symbol())
      const granted =
        testHelper || process.platform !== 'darwin' || (await systemPreferences.askForMediaAccess('microphone'))
      if (pending !== request) return
      pending = null
      if (granted) dictation.start(language)
      else onEvent({ type: 'error', error: 'mic-denied', message: t('speech.micDenied', { app: t('app.name') }) })
    },
    stop() {
      if (pending) {
        // Nothing was recorded, but the renderer waits for the end of the session.
        pending = null
        onEvent({ type: 'final', text: '' })
      } else dictation.stop()
    },
    cancel() {
      pending = null
      dictation.cancel()
    }
  }
}
