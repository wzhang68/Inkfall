// Drives the built app the way a user would. Each suite is its own process with a temp copy of the
// fixtures and an isolated profile, so they run side by side. `node e2e/run.mjs <suite>` runs one.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright-core'
import electronPath from 'electron'

const SUITES = ['editing', 'navigation', 'voice', 'writing', 'drawing', 'windows', 'languages']
const suite = process.argv[2]
if (!suite) {
  const results = await Promise.all(SUITES.map((name) => new Promise((done) => {
    execFile(process.execPath, [import.meta.filename, name], (error, stdout, stderr) => {
      console.log(`${name}\n${stdout}${stderr}`)
      done(!error)
    })
  })))
  process.exit(results.every(Boolean) ? 0 : 1)
}

const root = join(import.meta.dirname, '..')
const shots = join(root, 'e2e/artifacts')
const work = await realpath(await mkdtemp(join(tmpdir(), 'mdv-e2e-')))
const notes = join(work, 'notes')
const sample = join(notes, '示例.md')
const second = join(notes, '子目录/第二篇.md')
await cp(join(root, 'e2e/fixtures/notes'), notes, { recursive: true })
await mkdir(shots, { recursive: true })
// Otherwise the language would be that of the computer. Settings without a language are from
// before there was a choice and mean Chinese.
await mkdir(join(work, 'profile'))
await writeFile(join(work, 'profile/settings.json'), '{"theme":"system"}')

const errors = []
let app, page

async function launch(...args) {
  app = await _electron.launch({
    executablePath: electronPath, colorScheme: null, args: [root, ...args],
    env: { ...process.env, MDV_USER_DATA: join(work, 'profile'), MDV_DICTATION_HELPER: join(root, 'e2e/fake-dictation.sh') }
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(10000)
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  // Windows of parallel suites must not steal each other's focus.
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await page.waitForSelector('.titlebar')
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setSize(1280, 820)
    // The real mouse of whoever is at the computer must not take part; simulated input still works.
    win.setIgnoreMouseEvents(true)
  })
}
/** Sends a command the way the native menu does. */
const command = (cmd) => app.evaluate(({ BrowserWindow, Menu }, c) => {
  const find = (menu) => menu.items.flatMap((i) => [i, ...(i.submenu ? find(i.submenu) : [])])
  const item = find(Menu.getApplicationMenu()).find((i) => i.id === c)
  if (!item) throw new Error(`no menu item ${c}`)
  item.click(item, BrowserWindow.getAllWindows()[0], {})
}, cmd)
const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
const until = async (what, fn, ms = 6000) => {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    try { if (await fn()) return } catch (e) { last = e }
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`timed out: ${what}${last ? ` (${last.message})` : ''}`)
}
const step = async (name, fn) => {
  try {
    await fn()
    console.log(`✓ ${name}`)
  } catch (e) {
    await shot(`failure-${suite}`).catch(() => {})
    console.log(`✗ ${name}`)
    throw e
  }
}
const preview = () => page.locator('.pane-preview .host')
const editorText = () => page.locator('.cm-content')
const disk = () => readFile(sample, 'utf8')


const suites = {
  async editing() {
    await step('first launch shows the welcome screen', async () => {
      await launch()
      await page.getByText('把 Markdown 文件或文件夹拖进窗口').waitFor()
      await shot('welcome')
      await app.close()
    })

    await step('opens a folder and a file passed as arguments', async () => {
      await launch(notes, sample)
      await page.locator('.tab', { hasText: '示例.md' }).waitFor()
      await page.locator('.tree-row', { hasText: '子目录' }).waitFor()
      await preview().locator('h1', { hasText: 'Markdown 示例' }).waitFor()
    })

    await step('renders math, diagram, code, table and local image', async () => {
      await preview().locator('.katex').first().waitFor()
      await preview().locator('svg[id^=mdd]').first().waitFor({ timeout: 15000 })
      await preview().locator('pre .hljs-keyword').first().waitFor()
      assert.equal(await preview().locator('table tbody tr').count(), 2)
      await until('image loaded', () => preview().locator('img').first().evaluate((i) => i.naturalWidth === 320))
      await shot('split-light')
    })

    await step('typing updates the preview and saving writes the file', async () => {
      await editorText().click()
      await page.keyboard.press('Meta+ArrowDown')
      await page.keyboard.type('\n\n新增一段 hello')
      await preview().getByText('新增一段 hello').waitFor()
      await page.locator('.tab-close.dirty').waitFor()
      await command('file.save')
      await until('saved', async () => (await disk()).includes('新增一段 hello'))
      await page.locator('.tab-close.dirty').waitFor({ state: 'detached' })
    })

    await step('formatting command and undo', async () => {
      await page.keyboard.press('Shift+Alt+ArrowLeft')
      await command('format.bold')
      await preview().locator('strong', { hasText: 'hello' }).waitFor()
      await command('edit.undo')
      await preview().locator('strong', { hasText: 'hello' }).waitFor({ state: 'detached' })
    })

    await step('clicking a task checkbox edits the source', async () => {
      await preview().locator('input[type=checkbox]').first().click()
      await command('file.save')
      await until('task saved', async () => (await disk()).includes('- [x] 未完成的任务'))
    })

    await step('external edit reloads a clean document', async () => {
      await writeFile(sample, (await disk()).replace('# Markdown 示例', '# 外部修改'))
      await preview().locator('h1', { hasText: '外部修改' }).waitFor()
      assert.equal(await page.locator('.tab-close.dirty').count(), 0)
    })

    await step('external edit never overwrites unsaved text', async () => {
      await editorText().click()
      await page.keyboard.press('Meta+ArrowDown')
      await page.keyboard.type(' 我的改动')
      await writeFile(sample, (await disk()).replace('# 外部修改', '# 再次修改'))
      await page.locator('.banner').waitFor()
      assert.ok(await preview().getByText('我的改动').count())
      await shot('conflict')
      await page.getByText('保留我的版本').click()
      await command('file.save')
      await until('mine saved', async () => (await disk()).includes('我的改动') && (await disk()).includes('# 外部修改'))
    })

    await step('relative link opens the other file at its heading', async () => {
      await preview().getByRole('link', { name: '链接' }).click()
      await page.locator('.tab[aria-selected=true]', { hasText: '第二篇.md' }).waitFor()
      await until('scrolled to heading', () => preview().locator('h2').evaluate((h) => {
        const r = h.getBoundingClientRect()
        return r.top >= 0 && r.bottom <= innerHeight
      }))
    })

    await step('scroll sync, both directions', async () => {
      const top = (sel) => page.locator(sel).evaluate((el) => {
        const s = [el, ...el.querySelectorAll('*')].find((n) => n.scrollHeight > n.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(n).overflowY))
        return s.scrollTop
      })
      await page.locator('.pane-editor .cm-scroller').hover()
      await page.mouse.wheel(0, -20000)
      await until('preview at top', async () => (await top('.pane-preview .host')) < 5)
      await page.mouse.wheel(0, 700)
      await until('preview followed', async () => (await top('.pane-preview .host')) > 200)
      const before = await top('.pane-editor .host')
      await preview().hover()
      await page.mouse.wheel(0, 500)
      await until('editor followed', async () => (await top('.pane-editor .host')) > before + 100)
    })
  },

  async navigation() {
    await launch(notes, second)
    await preview().locator('h1', { hasText: '第二篇' }).waitFor()

    await step('quick open, palette, folder search, outline', async () => {
      await command('nav.quickOpen')
      await page.keyboard.type('示例')
      await page.locator('.picker-item', { hasText: '示例.md' }).waitFor()
      await shot('quick-open')
      await page.keyboard.press('Enter')
      await page.locator('.tab[aria-selected=true]', { hasText: '示例.md' }).waitFor()
      await command('nav.commandPalette')
      await page.keyboard.type('阅读')
      await page.keyboard.press('Enter')
      await until('read mode', () => page.locator('.pane-editor').isHidden())
      await command('nav.searchFolder')
      await page.locator('.side-search input').fill('撑开')
      await page.locator('.hit').first().waitFor()
      await shot('search')
      await page.locator('.side-tabs button', { hasText: '大纲' }).click()
      await page.locator('.tree-row', { hasText: '代码与公式' }).click()
      await until('jumped', () => preview().locator('h2', { hasText: '代码与公式' }).evaluate((h) => {
        const y = h.getBoundingClientRect().top
        return y > 0 && y < 300
      }))
      await shot('read-outline')
    })

    await step('find in reading mode', async () => {
      await command('edit.find')
      await page.locator('.find-bar input').fill('任务')
      await until('has matches', async () => /^1\/\d+/.test(await page.locator('.find-count').innerText()))
      await shot('find-read')
      await page.keyboard.press('Escape')
      await page.locator('.find-bar').waitFor({ state: 'detached' })
    })

    await step('find in the editor', async () => {
      await command('view.split')
      await command('edit.replace')
      await page.locator('.cm-panels').waitFor()
      await page.keyboard.type('文件')
      await shot('find-edit')
      await page.keyboard.press('Escape')
    })

    await step('settings and dark theme', async () => {
      await command('app.settings')
      await page.getByRole('button', { name: '深色' }).click()
      await shot('settings-dark')
      await page.getByRole('button', { name: '完成' }).click()
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark')
      await page.waitForTimeout(800)
      await shot('split-dark')
    })

    await step('exports standalone HTML and PDF', async () => {
      for (const [cmd, file] of [['file.exportHtml', 'out.html'], ['file.exportPdf', 'out.pdf']]) {
        const target = join(work, file)
        await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }) }, target)
        await command(cmd)
        await until(`${file} written`, async () => (await readFile(target)).length > 1000, 20000)
        await cp(target, join(shots, file))
      }
      const html = await readFile(join(work, 'out.html'), 'utf8')
      assert.ok(!/<script/i.test(html), 'no scripts')
      assert.ok(!html.includes('md-asset:'), 'local images are inlined')
      assert.equal((await readFile(join(work, 'out.pdf'))).subarray(0, 5).toString(), '%PDF-')
    })
  },

  async writing() {
    await launch(notes, sample)
    await preview().locator('h1', { hasText: 'Markdown 示例' }).waitFor()

    await step('word count panel, selection and goal', async () => {
      await page.locator('.word-count').click()
      const row = (label) => page.locator('.stats tr', { has: page.locator('th', { hasText: label }) }).locator('td')
      const total = Number(await row('中文字').innerText())
      assert.ok(total > 50, `${total} Chinese characters`)
      await page.getByPlaceholder('不设目标').fill('200')
      await page.keyboard.press('Enter')
      await page.getByText('还差').waitFor()
      await preview().locator('h1').selectText()
      await page.locator('.word-count', { hasText: '已选 3 /' }).waitFor()
      await shot('stats')
      await page.locator('.word-count').click()
      await page.locator('.stats').waitFor({ state: 'detached' })
      await page.evaluate(() => getSelection().removeAllRanges())
      await page.locator('.word-count', { hasText: '/ 200 字' }).waitFor()
    })

    await step('copies the document as rich text', async () => {
      // The real clipboard belongs to whoever runs the tests.
      await page.evaluate(() => {
        navigator.clipboard.write = async ([item]) => { window.copied = await (await item.getType('text/html')).text() }
      })
      await command('file.copyRich')
      await until('copied', () => page.evaluate(() => !!window.copied))
      const html = await page.evaluate(() => window.copied)
      await writeFile(join(shots, 'rich.html'), `<meta charset="utf-8">${html}`)
      assert.ok(!/class=|<svg|katex|md-asset:|<input/.test(html), 'only inline styles and embedded pictures')
      assert.ok(html.includes('$E = mc^2$') && html.includes('☑ 已完成') && html.includes('border-collapse'))
      assert.equal(html.match(/<img[^>]+src="data:image\/png/g)?.length, 2)
    })

    await step('typewriter mode keeps the line in the middle', async () => {
      await command('view.typewriter')
      await editorText().click()
      await page.keyboard.press('Meta+ArrowDown')
      await page.keyboard.type('\n打字')
      await until('centred', () => page.evaluate(() => {
        const box = document.querySelector('.cm-scroller').getBoundingClientRect()
        const caret = document.querySelector('.cm-cursor-primary').getBoundingClientRect()
        return Math.abs((caret.top + caret.bottom) / 2 - (box.top + box.bottom) / 2) < 40
      }))
    })
  },

  async drawing() {
    await launch(notes, sample)
    await preview().locator('svg[id^=mdd]').waitFor({ timeout: 15000 })
    const code = () => page.locator('.dg-result pre').innerText()
    const node = (text) => page.locator('.dg-node', { hasText: text })
    let box
    /** Freehand stroke through points given relative to the canvas. */
    const stroke = async (points) => {
      await page.mouse.move(box.x + points[0][0], box.y + points[0][1])
      await page.mouse.down()
      for (const [x, y] of points.slice(1)) await page.mouse.move(box.x + x, box.y + y, { steps: 12 })
      await page.mouse.up()
    }
    const ring = (cx, cy, rx, ry) => Array.from({ length: 25 }, (_, i) => [cx + rx * Math.cos(i / 4), cy + ry * Math.sin(i / 4)])

    await step('draws by hand: shapes and arrows are recognised', async () => {
      await editorText().click()
      await page.keyboard.press('Meta+ArrowDown')
      await command('insert.diagram')
      box = await page.locator('.dg-canvas').boundingBox()
      await page.getByRole('button', { name: '手绘' }).click()
      await stroke([[60, 150], [190, 154], [187, 212], [58, 208], [61, 152]])
      await page.keyboard.type('写草稿')
      await page.keyboard.press('Enter')
      await stroke([[370, 120], [440, 180], [372, 242], [300, 181], [368, 122]])
      await page.keyboard.type('满意吗?')
      await page.keyboard.press('Enter')
      await stroke(ring(620, 180, 46, 44))
      await page.keyboard.type('发布')
      await page.keyboard.press('Enter')
      await stroke([[170, 180], [240, 176], [320, 181]])
      await stroke([[430, 180], [500, 184], [600, 180]])
      await until('recognised', async () => (await code()) === 'flowchart LR\n  A[写草稿]\n  B{"满意吗?"}\n  C((发布))\n  A --> B\n  B --> C')
    })

    await step('tools: connect by handle, label, restyle, undo', async () => {
      await page.keyboard.press('v')
      await node('满意吗').hover()
      const handle = await node('满意吗').locator('.dg-handle').nth(2).boundingBox()
      await page.mouse.move(handle.x + 5, handle.y + 5)
      await page.mouse.down()
      await page.mouse.move(box.x + 370, box.y + 380, { steps: 8 })
      await page.mouse.up()
      await page.keyboard.type('修改')
      await page.keyboard.press('Enter')
      await until('new node linked', async () => (await code()).includes('B --> D'))
      const line = page.locator('.dg-edge').nth(2)
      const mid = await line.locator('.dg-line').boundingBox()
      await page.mouse.dblclick(mid.x + mid.width / 2, mid.y + mid.height / 2)
      await page.locator('.dg-input').waitFor()
      await page.keyboard.type('否')
      await page.keyboard.press('Enter')
      await until('label', async () => (await code()).includes('B -->|否| D'))
      await node('修改').click({ position: { x: 60, y: 40 } })
      await page.getByRole('button', { name: '改成圆角矩形' }).click()
      await until('reshaped', async () => (await code()).includes('D(修改)'))
      await command('edit.undo')
      await until('undone', async () => (await code()).includes('D[修改]'))
      await command('edit.redo')
      await page.locator('.dg-render svg[id^=mdd]').waitFor()
      await page.waitForTimeout(500)
      await shot('drawing')
    })

    await step('inserts the diagram and saves it as Markdown', async () => {
      await page.getByRole('button', { name: '插入文档' }).click()
      await page.locator('.diagram').waitFor({ state: 'detached' })
      await until('two diagrams', async () => (await preview().locator('svg[id^=mdd]').count()) === 2)
      assert.equal(await preview().locator('.md-diagram-error').count(), 0)
      await command('file.save')
      await until('saved', async () => (await disk()).includes('```mermaid\nflowchart LR\n  A[写草稿]'))
      await shot('drawing-inserted')
    })

    await step('reopens an existing diagram from the preview and updates it', async () => {
      await preview().locator('.md-diagram').first().dblclick()
      await page.getByRole('button', { name: '更新图表' }).waitFor()
      await shot('drawing-reopened')
      await node('阅读').dblclick()
      await page.keyboard.type('关闭')
      await page.keyboard.press('Enter')
      await page.keyboard.press('Meta+Enter')
      await command('file.save')
      await until('updated', async () => /D\[关闭\]/.test(await disk()) && !(await disk()).includes('D[阅读]'))
      assert.equal((await disk()).match(/```mermaid/g).length, 2)
    })

    await step('closing the app while drawing keeps the drawing', async () => {
      await page.keyboard.press('Meta+ArrowDown')
      await command('insert.diagram')
      await page.locator('.dg-canvas').dblclick({ position: { x: 200, y: 200 } })
      await page.keyboard.type('画到一半')
      await page.keyboard.press('Enter')
      await until('drawn', async () => (await code()).includes('画到一半'))
      await app.close()
      await launch()
      await page.locator('.tab-close.dirty').waitFor()
      await until('restored', async () => (await preview().locator('svg[id^=mdd]').count()) === 3)
    })
  },

  /** The page as it is on Windows. The native parts (menu, window buttons, paths) cannot be tried here. */
  async windows() {
    await launch(notes, sample)
    // The page gets its documents back from the session after reloading.
    await until('session saved', async () => (await readFile(join(work, 'profile/session.json'), 'utf8')).includes('示例.md'))
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'Win32' }))
    await page.reload()
    await preview().locator('h1').waitFor()

    await step('shows Windows shortcuts and no voice input', async () => {
      assert.equal(await page.locator('.toolbar-mic').count(), 0)
      await page.getByRole('button', { name: '菜单' }).waitFor()
      await shot('windows')
      await page.keyboard.press('Control+/')
      const sheet = await page.getByRole('dialog').innerText()
      assert.match(sheet, /Ctrl\+Alt\+G/)
      assert.match(sheet, /在资源管理器中显示/)
      assert.doesNotMatch(sheet, /[⌘⌥⇧⌃↩]|语音|说话|Finder/)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Control+,')
      assert.doesNotMatch(await page.getByRole('dialog').innerText(), /语音/)
      await page.keyboard.press('Escape')
      await editorText().click()
      await page.keyboard.press('Control+Shift+D')
      await page.keyboard.down('AltRight')
      await page.waitForTimeout(400)
      await page.keyboard.up('AltRight')
      assert.equal(await page.locator('.dictation').count(), 0)
    })

    await step('Ctrl shortcuts work once each', async () => {
      await page.keyboard.press('Control+End')
      await page.keyboard.press('Enter')
      await page.keyboard.press('Control+b')
      await page.keyboard.type('粗')
      await page.keyboard.press('Control+s')
      await until('bold saved', async () => (await disk()).endsWith('**粗**'))
      await page.keyboard.press('Control+z')
      await page.keyboard.press('Control+z')
      await page.keyboard.press('Control+s')
      await until('undone', async () => !(await disk()).includes('粗'))
      await page.keyboard.press('Control+y')
      await page.keyboard.press('Control+y')
      await page.keyboard.press('Control+s')
      await until('redone', async () => (await disk()).endsWith('**粗**'))
      await page.keyboard.press('Control+Alt+1')
      await page.keyboard.press('Control+s')
      await until('heading', async () => (await disk()).endsWith('\n# **粗**'))
      await page.keyboard.press('Control+3')
      await page.locator('html[data-view=read]').waitFor()
      await page.keyboard.press('Control+2')
    })

    await step('drawing tool: Ctrl shortcuts, room for the window buttons', async () => {
      await page.keyboard.press('Control+Alt+g')
      await page.locator('.dg-canvas').dblclick({ position: { x: 200, y: 200 } })
      await page.keyboard.type('甲')
      await page.keyboard.press('Enter')
      const code = () => page.locator('.dg-result pre').innerText()
      await until('drawn', async () => (await code()).includes('甲'))
      await page.keyboard.press('Control+z')
      await until('undone', async () => !(await code()).includes('甲'))
      await page.keyboard.press('Control+y')
      await until('redone', async () => (await code()).includes('甲'))
      const button = await page.getByRole('button', { name: '插入文档' }).boundingBox()
      assert.ok(button.x + button.width <= 1280 - 138)
      await shot('windows-drawing')
      await page.keyboard.press('Control+Enter')
      await page.locator('.diagram').waitFor({ state: 'detached' })
    })
  },

  async languages() {
    await launch(notes, sample)
    await preview().locator('svg[id^=mdd]').waitFor({ timeout: 15000 })
    const menuLabels = () => app.evaluate(({ Menu }) => {
      const all = (menu) => menu.items.flatMap((i) => [i.id?.startsWith('file.') || i.label ? i.label : '', ...(i.submenu ? all(i.submenu) : [])])
      // The recent files are listed by name.
      return all(Menu.getApplicationMenu()).filter((l) => l && !/\.md$/.test(l))
    })
    /** Everything the interface says, without the document, file names and languages under their own names. */
    const visibleTexts = () => page.evaluate(() => {
      const skip = '.cm-content, .cm-gutters, .md-body, .tab, .recent, .tree, .side-head, option, .ellipsis, .dg-canvas svg, .dg-result pre'
      const out = []
      for (const el of document.querySelectorAll('body *')) {
        if (el.closest(skip) || !el.getClientRects().length) continue
        for (const name of ['title', 'aria-label', 'placeholder']) if (el.getAttribute(name)) out.push(el.getAttribute(name))
        for (const n of el.childNodes) if (n.nodeType === 3 && n.data.trim()) out.push(n.data.trim())
      }
      return out
    })
    /** Texts that are cut off, wrap inside a control, or stick out of the window or their dialog. */
    const misfits = () => page.evaluate(() => {
      const bad = []
      for (const el of document.querySelectorAll('button, .statusbar > *, .dialog *, .stats *, .dg-bar *, .dg-status *, .dg-inspector *, .side-tabs *')) {
        if (!el.getClientRects().length || el.closest('svg, .ellipsis, .tab, .cm-content, .md-body, .tree')) continue
        const r = el.getBoundingClientRect()
        const text = (el.textContent || el.title).trim().slice(0, 50)
        const scrolled = el.closest('.dialog-body, .toolbar, .tabs, .picker-list')
        if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth && !el.matches('input, select')) bad.push(`cut off: ${text}`)
        if (r.left < -1 || r.right > innerWidth + 1 || (!scrolled && r.bottom > innerHeight + 1)) bad.push(`outside: ${text}`)
        if (el.tagName === 'BUTTON' && !el.closest('.sidebar .tree') && el.textContent.trim() && r.height > 0) {
          const range = document.createRange()
          range.selectNodeContents(el)
          if (range.getBoundingClientRect().height > r.height + 2) bad.push(`taller than its button: ${text}`)
        }
      }
      // The items of the status bar and of the drawing tool's bar must not run into each other.
      for (const bar of document.querySelectorAll('.statusbar, .dg-bar')) {
        const items = [...bar.children].filter((c) => c.getClientRects().length).map((c) => [c.textContent.slice(0, 30), c.getBoundingClientRect()])
        items.forEach(([text, r], i) => { if (i && r.left < items[i - 1][1].right - 1) bad.push(`overlaps: ${text}`) })
      }
      return bad
    })
    const choose = async (id) => {
      await command('app.settings')
      await page.locator('.dialog select').first().selectOption(id)
    }
    const problems = []
    const check = async (id, where) => {
      const foreign = { en: /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/, es: /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/, ko: /[\u3040-\u30ff\u4e00-\u9fff]/, ja: /[\uac00-\ud7af]/, zh: /[\u3040-\u30ff\uac00-\ud7af]/ }[id]
      const texts = [...await visibleTexts(), ...await menuLabels()]
      // A key such as side.files means that a text was not looked up.
      problems.push(...texts.filter((t) => foreign.test(t) || /^[a-z]+(\.[\w-]+)+$/i.test(t)).map((t) => `${id} ${where}: ${t}`))
      problems.push(...(await misfits()).map((m) => `${id} ${where}: ${m}`))
      await shot(`lang-${id}-${where}`)
    }

    await step('settings from before the choice stay Chinese', async () => {
      assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-CN')
      assert.ok((await menuLabels()).includes('打开文件…'))
    })

    const sheets = { en: 'Keyboard Shortcuts', ja: 'キーボードショートカット', ko: '키보드 단축키', es: 'Atajos de teclado', zh: '键盘快捷键' }
    for (const [id, title] of Object.entries(sheets)) {
      await step(`${id}: everything is translated at once and fits`, async () => {
        // An open search panel must not keep the old language either.
        await command('edit.replace')
        await choose(id)
        await until('menu translated', async () => (await menuLabels()).includes(title))
        await check(id, 'settings')
        await page.keyboard.press('Escape')
        await command('edit.replace')
        await page.locator('.md-find').waitFor()
        await page.locator('.word-count').click()
        await check(id, 'main')
        await page.locator('.word-count').click()
        await page.keyboard.press('Escape')
        await command('app.shortcuts')
        await page.getByRole('dialog', { name: title }).waitFor()
        await check(id, 'shortcuts')
        await page.keyboard.press('Escape')
        await command('nav.commandPalette')
        await check(id, 'palette')
        await page.keyboard.press('Escape')
        await preview().locator('.md-diagram').first().dblclick()
        await page.locator('.dg-node').first().click()
        // A trial click fails if something covers the button, as the open search panel once did.
        await page.locator('.dg-inspector button').first().click({ trial: true })
        await check(id, 'drawing')
        await page.locator('.dg-edge .dg-hit').first().click({ force: true })
        await check(id, 'drawing-line')
        await page.getByRole('button', { name: { en: 'Cancel', ja: 'キャンセル', ko: '취소', es: 'Cancelar', zh: '取消' }[id], exact: true }).click()
        await page.locator('.diagram').waitFor({ state: 'detached' })
      })
    }
    await step('nothing is untranslated, cut off or overlapping', async () => assert.deepEqual([...new Set(problems)], []))

    await step('the document keeps its place, and the choice survives a restart', async () => {
      await command('view.read')
      await preview().hover()
      await page.mouse.wheel(0, 500)
      const top = () => preview().locator('.md-preview').evaluate((el) => el.scrollTop)
      await until('scrolled', async () => (await top()) > 100)
      await page.waitForTimeout(300)
      const before = await top()
      await choose('ko')
      await page.waitForTimeout(300)
      assert.ok(Math.abs((await top()) - before) < 60, `${before} -> ${await top()}`)
      await page.keyboard.press('Escape')
      await command('edit.find')
      await page.locator('.find-bar input').fill('Markdown')
      const marked = () => page.evaluate(() => [...(CSS.highlights.get('find') ?? [])].filter((r) => r.startContainer.isConnected && !r.collapsed).length)
      await until('found', async () => (await marked()) > 0)
      const found = await marked()
      await choose('es')
      await page.waitForTimeout(400)
      assert.equal(await marked(), found)
      await choose('ko')
      await page.keyboard.press('Escape')
      await app.close()
      await launch()
      assert.equal(await page.evaluate(() => document.documentElement.lang), 'ko')
      await command('file.closeTab')
      await page.getByText('Markdown 파일이나 폴더를 창으로').waitFor()
      await check('ko', 'welcome')
      await command('file.new')
      await page.locator('.tab', { hasText: '무제.md' }).waitFor()
      await command('insert.table')
      await preview().locator('th', { hasText: '제목 1' }).waitFor()
      assert.deepEqual(problems, [])
    })
  },

  async voice() {
    await launch(notes, sample)
    await preview().locator('h1', { hasText: 'Markdown 示例' }).waitFor()

    await step('voice input: hold right Option, and toggle with Esc to cancel', async () => {
      await editorText().click()
      await page.keyboard.press('Meta+ArrowDown')
      await page.keyboard.press('Enter')
      await page.keyboard.down('AltRight')
      await page.locator('.dictation-text', { hasText: '今天用' }).waitFor()
      await shot('dictation')
      await page.keyboard.up('AltRight')
      await preview().getByText('今天用 Markdown 写笔记。').waitFor()
      await page.locator('.dictation').waitFor({ state: 'detached' })
      await command('app.dictate')
      await page.locator('.dictation-text').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.dictation').waitFor({ state: 'detached' })
      await page.waitForTimeout(300)
      assert.equal(await preview().getByText('今天用 Markdown 写笔记。').count(), 1)
      await command('edit.undo')
      await preview().getByText('今天用 Markdown 写笔记。').waitFor({ state: 'detached' })
    })

    await step('unsaved text, tabs and folder survive a restart', async () => {
      await command('file.new')
      await page.locator('.tab', { hasText: '未命名' }).waitFor()
      await page.keyboard.type('# 没保存的草稿')
      await preview().locator('h1', { hasText: '没保存的草稿' }).waitFor()
      await app.close()
      await launch()
      await preview().locator('h1', { hasText: '没保存的草稿' }).waitFor()
      assert.equal(await page.locator('.tab').count(), 2)
      await page.locator('.tab', { hasText: '未命名' }).locator('.tab-close.dirty').waitFor()
    })
  }
}

try {
  await suites[suite]()
  await step('no errors in the console', async () => assert.deepEqual(errors, []))
} finally {
  await app?.close().catch(() => {})
  await rm(work, { recursive: true, force: true })
}
