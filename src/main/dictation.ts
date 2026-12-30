import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import type { DictationEvent } from '@shared/types'

export interface Dictation {
  start(language: string): void
  stop(): void
  cancel(): void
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
          send(JSON.parse(line) as DictationEvent)
        } catch {
          // Not ours: system frameworks occasionally print to stdout.
        }
      }
    })
    child.stderr.resume()
    child.stdin.on('error', () => {})
    child.on('error', (e) => send({ type: 'error', error: 'failed', message: `无法启动语音识别：${e.message}` }))
    child.on('close', () => send({ type: 'error', error: 'failed', message: '语音识别意外退出' }))
  }

  return { start, cancel, stop: () => void current?.stdin.write('stop\n') }
}
