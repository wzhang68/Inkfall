// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { setLanguage } from '@shared/i18n'
import { createPreview, exportDocument, extractOutline } from './index'
import type { PreviewHandle } from './types'

vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })

const callbacks = { onOpenLink: vi.fn(), onToggleTask: vi.fn(), onScroll: vi.fn(), onEditAt: vi.fn() }
let preview: PreviewHandle
const body = () => document.querySelector('.md-body')!
const find = (selector: string) => body().querySelector(selector) as HTMLElement
const show = (source: string, docPath: string | null = '/docs/a.md') => preview.render(source, docPath)

beforeEach(() => {
  vi.clearAllMocks()
  preview = createPreview(document.body, { previewFontSize: 16, contentWidth: 800 }, callbacks)
})
afterEach(() => preview.destroy())

test('source lines on every kind of block, front matter included', async () => {
  await show('---\na: b\n---\n\n# h\n\npara\n\n- x\n- y\n\n| a |\n|---|\n| b |\n\n```js\n1\n```\n\n$$\nx\n$$\n\n> q\n\n<div>raw</div>')
  const line = (selector: string) => find(selector).getAttribute('data-line')
  expect(['.md-front-matter', 'h1', 'p', 'li + li', 'tbody tr', '.md-code', '.md-math', 'blockquote', 'blockquote ~ div'].map(line)).toEqual(
    ['0', '4', '6', '9', '13', '15', '19', '23', '25']
  )
  expect(find('.md-code').getAttribute('data-line-end')).toBe('18')
})

test('headings carry the outline slugs, also after renumbering', async () => {
  const ids = () => [...body().querySelectorAll('h1,h2')].map(({ id }) => id)
  await show('# 标题\n\n## B')
  const source = '# 标题\n\n# 标题\n\n## B'
  await show(source)
  expect(ids()).toEqual(extractOutline(source).map(({ slug }) => slug))
  expect(ids()).toEqual(['标题', '标题-1', 'b'])
})

test('an edit keeps the nodes around it and updates their lines', async () => {
  await show('![a](a.png)\n\ntext\n\n- one\n- ![b](b.png)\n- three')
  const [first, second] = body().querySelectorAll('img')
  const paragraph = body().querySelectorAll('p')[1]!
  await show('new\n\n![a](a.png)\n\ntext!\n\n- one!\n- ![b](b.png)\n- more\n- three')
  expect([...body().querySelectorAll('img')]).toEqual([first, second])
  expect(body().querySelectorAll('p')[2]).toBe(paragraph)
  expect([...body().children].map((node) => node.getAttribute('data-line'))).toEqual(['0', '2', '4', '6'])
  expect([...body().querySelectorAll('li')].map((node) => node.getAttribute('data-line'))).toEqual(['6', '7', '8', '9'])
  expect(body().textContent!.replace(/\s+/g, ' ').trim()).toBe('newtext! one! more three')
})

test('random edits end in the same DOM as a fresh render', async () => {
  const pieces = ['para', '# h', '- a\n- b', '- [x] t', '```js\nx\n```', '> q', '| a |\n|--|\n| b |', '<b>r</b>', '$x$', 'f[^1]', '[^1]: n', '<!-- c -->', '![i](i.png)']
  let seed = 7
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  let parts: string[] = []
  for (let i = 0; i < 60; i++) {
    parts = parts.toSpliced(random(parts.length + 1), random(3), ...Array.from({ length: random(3) }, () => pieces[random(pieces.length)]!))
    await show(parts.join('\n\n'))
    const incremental = body().innerHTML
    const other = createPreview(document.body, { previewFontSize: 16, contentWidth: 0 }, callbacks)
    await other.render(parts.join('\n\n'), '/docs/a.md')
    expect(incremental).toBe(document.querySelectorAll('.md-body')[1]!.innerHTML)
    other.destroy()
  }
})

test('checkbox reports its line and waits for the new source', async () => {
  await show('text\n\n> - [ ] a\n> - [x] b')
  const [a, b] = body().querySelectorAll<HTMLInputElement>('.md-task')
  a!.click()
  expect(callbacks.onToggleTask).toHaveBeenCalledWith(2, true)
  expect(a!.checked).toBe(false)
  b!.click()
  expect(callbacks.onToggleTask).toHaveBeenLastCalledWith(3, false)
  await show('text\n\n> - [x] a\n> - [x] b')
  expect(body().querySelector<HTMLInputElement>('.md-task')).toBe(a)
  expect(a!.checked).toBe(true)
})

test('links', async () => {
  await show('[a](./x%20y.md#z) [b](#%E4%B8%AD) <https://a.com>\n\n# 中')
  for (const link of body().querySelectorAll('a')) link.click()
  expect(callbacks.onOpenLink.mock.calls).toEqual([['./x%20y.md#z'], ['https://a.com']])
})

test('images', async () => {
  await show('![图](%E5%9B%BE.png) <img src="../b.png" srcset="c.png 2x" width="10">')
  expect([...body().querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual([
    'md-asset://local/docs/%E5%9B%BE.png',
    'md-asset://local/b.png'
  ])
  expect(find('[srcset]')).toBeNull()
  find('img').dispatchEvent(new Event('error'))
  expect(find('.md-image-missing').textContent).toBe('图')
  await show('![图](a.png)', null)
  expect(find('img')).toBeNull()
})

test.each([
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<svg onload=alert(1)><script>alert(1)</script><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
  '<a href="javascript:alert(1)">x</a>',
  '<a href="java&#10;script:alert(1)">x</a>',
  '[x](javascript:alert(1)) [y](<java&#10;script:alert(1)>) [z](data:text/html,x)',
  '<iframe src="https://a.com"></iframe><object data="x"></object><embed src="x">',
  '<form action="x"><input name="api"><button>b</button><textarea></textarea></form>',
  '<style>*{display:none}</style><link rel="stylesheet" href="x"><base href="x"><meta http-equiv="refresh" content="0">',
  '<div style="position:fixed;inset:0;background-image:url(https://a.com)">x</div>',
  '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)></style></mglyph></table></mtext></math>',
  '<details open ontoggle=alert(1)>x</details>',
  '```js\n</code><img src=x onerror=alert(1)>\n```',
  '$\\href{javascript:alert(1)}{x}$',
  '![x](x" onerror="alert(1))',
  '# <img src=x onerror=alert(1)>\n\n[TOC]'
])('is harmless: %s', async (source) => {
  await show(source)
  expect(body().querySelector('script,iframe,object,embed,form,input,textarea,style,link,base,meta')).toBeNull()
  for (const element of body().querySelectorAll('*')) {
    for (const { name, value } of element.attributes) {
      expect(name).not.toMatch(/^on/)
      if (name !== 'aria-label') expect(value).not.toMatch(/javascript:|script:|fixed|url\(/)
    }
  }
})

test('raw HTML cannot pose as part of the app', async () => {
  await show('<div id="root" class="md-copy md-task" data-line="99" data-app="x widget 0 1 0">x</div>\n\n<a name="here"></a>')
  const element = find('div')
  expect(element.id).toBe('user-content-root')
  expect(element.className).toBe('')
  expect(element.getAttribute('data-line')).toBe('0')
  expect(element.hasAttribute('data-app')).toBe(false)
  expect(find('a').getAttribute('name')).toBe('user-content-here')
})

test('unbalanced HTML does not reach the next block', async () => {
  await show('<b>bold</div></div>\n\nplain\n\n<table><tr><td>\n\nlast')
  const last = [...body().querySelectorAll('p')].slice(-2)
  expect(last.map((p) => [p.textContent, p.parentElement === body()])).toEqual([['plain', true], ['last', true]])
})

test('export is standalone', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('missing')) throw new Error('not found')
    return { ok: true, blob: async () => new Blob(['x'], { type: 'image/png' }) }
  }))
  const html = await exportDocument('# a\n\n![i](i.png) ![gone](missing.png)\n\n- [x] t\n\n```js\n1\n```\n\n[l](./b%20c.md) $x$', {
    title: '</title><script>',
    docPath: '/docs/a.md'
  })
  expect(html).toContain('<title>&lt;/title&gt;&lt;script&gt;</title>')
  expect(html).toContain('src="data:image/png;base64,')
  expect(html).toContain('>gone</span>')
  expect(html).toContain('href="./b%20c.md"')
  expect(html).toMatch(/<input[^>]*disabled/)
  expect(html).not.toMatch(/<script|<button|md-asset|data-line|data-heading|data-app|mv[0-9a-f]{32}/)
})

test('another language also reaches what was parsed before the preview was first shown', async () => {
  const source = '> [!NOTE]\n> x'
  const settings = { previewFontSize: 16, contentWidth: 800 }
  extractOutline(source)
  setLanguage('ja')
  preview.updateSettings(settings)
  await show(source)
  expect(body().textContent).toContain('注記')
  setLanguage('zh')
  preview.updateSettings(settings)
  expect(body().textContent).toContain('注意')
})
