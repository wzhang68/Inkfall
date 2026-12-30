import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { t } from '@shared/i18n'
import type { DictationError, DictationEvent } from '@shared/types'

export interface Dictation {
  start(language: string): void
  stop(): void
  cancel(): void
}

/** Failures the helper knows come as a code, others with the system's own message. */
interface HelperError {
  type: 'error'
  error: DictationError
  code: 'noMicrophone' | 'microphone' | 'denied' | 'language' | 'offline'
  detail: string
}

function translate(e: DictationEvent | HelperError): DictationEvent {
  return 'code' in e ? { type: 'error', error: e.error, message: t(`speech.${e.code}`, { detail: e.detail }) } : e
}

/** Runs one helper process (native/dictation.swift) per session and turns its output into events. */
export function createDictation(opts: { helperPath: string; onEvent: (e: DictationEvent) => void }): Dictation {
  let current: ChildProcessWithoutNullStreams | null = null

  function cancel(): void {
    const child = current
    current = null
    child?.kill()
  }

  function start(language: string): void {
    cancel()
    const child = spawn(opts.helperPath, [language])
    current = child
    let buffer = ''
    let ended = false

    const send = (e: DictationEvent): void => {
      // Output of a cancelled or replaced session is dropped.
      if (current !== child || ended) return
      ended = e.type === 'final' || e.type === 'error'
      if (ended) current = null
      opts.onEvent(e)
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop()!
      for (const line of lines) {
        try {
          send(translate(JSON.parse(line) as DictationEvent | HelperError))
        } catch {
          // Not ours: system frameworks occasionally print to stdout.
        }
      }
    })
    child.stderr.resume()
    child.stdin.on('error', () => {})
    child.on('error', (e) => send({ type: 'error', error: 'failed', message: t('speech.launch', { error: e.message }) }))
    child.on('close', () => send({ type: 'error', error: 'failed', message: t('speech.quit') }))
  }

  return { start, cancel, stop: () => void current?.stdin.write('stop\n') }
}
