import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { DictationEvent } from '@shared/types'
import { createDictation } from './dictation'

function helper(script: string): string {
  const path = join(mkdtempSync(join(tmpdir(), 'mdv-dict-')), 'helper')
  writeFileSync(path, `#!/bin/sh\n${script}\n`)
  chmodSync(path, 0o755)
  return path
}
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('createDictation', () => {
  it('forwards events and ends once', async () => {
    const events: DictationEvent[] = []
    const d = createDictation({
      helperPath: helper(`echo noise; printf '{"type":"par'; sleep 0.05; echo 'tial","text":"你好"}'; read x; echo '{"type":"final","text":"你好 '$1'"}'`),
      onEvent: (e) => events.push(e)
    })
    d.start('zh-CN')
    await vi.waitFor(() => expect(events).toHaveLength(1), 4000)
    d.stop()
    await vi.waitFor(() => expect(events).toHaveLength(2), 4000)
    expect(events).toEqual([{ type: 'partial', text: '你好' }, { type: 'final', text: '你好 zh-CN' }])
  })
  it('reports a crash and a missing helper, once each', async () => {
    for (const helperPath of [helper('exit 3'), '/nonexistent/helper']) {
      const events: DictationEvent[] = []
      createDictation({ helperPath, onEvent: (e) => events.push(e) }).start('zh-CN')
      await vi.waitFor(() => expect(events).toHaveLength(1), 4000)
      // Exit and stream errors follow each other closely; none may produce a second event.
      await wait(100)
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({ type: 'error', error: 'failed' })
    }
  })
  it('turns the codes of the helper into texts', async () => {
    const events: DictationEvent[] = []
    const line = JSON.stringify({ type: 'error', error: 'failed', code: 'microphone', detail: 'busy' })
    createDictation({ helperPath: helper(`echo '${line}'`), onEvent: (e) => events.push(e) }).start('zh-CN')
    await vi.waitFor(() => expect(events).toEqual([{ type: 'error', error: 'failed', message: '无法启动麦克风：busy' }]), 4000)
  })
  it('is silent after cancel', async () => {
    const events: DictationEvent[] = []
    const d = createDictation({ helperPath: helper(`sleep 0.1; echo '{"type":"final","text":"x"}'`), onEvent: (e) => events.push(e) })
    d.start('zh-CN')
    d.cancel()
    await wait(250)
    expect(events).toEqual([])
  })
})
