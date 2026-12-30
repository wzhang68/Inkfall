import { describe, expect, test } from 'vitest'
import { countWords, extractOutline, parseDocument } from './document'
import { countSelection } from './words'

/** Block HTML with our per-session marker shortened to "@". */
function html(source: string): string {
  return parseDocument(source)
    .blocks.map(({ block }) => block.html)
    .join('')
    .replace(/mv[0-9a-f]{32}-?/g, '@')
}
const withoutMarkers = (source: string) => html(source).replace(/ data-app="[^"]*"/g, '')
const widgets = (source: string) => parseDocument(source).blocks.flatMap(({ block }) => block.widgets)
const starts = (source: string) => parseDocument(source).blocks.map(({ start }) => start)

describe('inline syntax', () => {
  test('GFM and emoji', () => {
    expect(withoutMarkers('~~a~~ :smile: www.example.com')).toBe('<p><s>a</s> 😄 <a href="http://www.example.com">www.example.com</a></p>\n')
  })
  test('file names are not links and links keep their source text', () => {
    expect(withoutMarkers('README.md')).toBe('<p>README.md</p>\n')
    expect(withoutMarkers('[a](<./中 文.md>)')).toContain('href="./中 文.md"')
    expect(withoutMarkers('见 www.a.com，然后')).toContain('>www.a.com</a>，然后')
  })
  test('emphasis next to Chinese punctuation', () => {
    expect(withoutMarkers('**注意：**请先保存')).toBe('<p><strong>注意：</strong>请先保存</p>\n')
    expect(withoutMarkers('这是**“引用”**吗')).toBe('<p>这是<strong>“引用”</strong>吗</p>\n')
    expect(withoutMarkers('a**"b"**c')).toBe('<p>a**&quot;b&quot;**c</p>\n')
  })
  test('line breaks between Chinese characters add no space', () => {
    expect(withoutMarkers('中文\n中文\nabc')).toBe('<p>中文中文\nabc</p>\n')
  })
})

describe('math', () => {
  test.each(['$5 and $10', '$ 5 和 $ 6', 'cost $5, or $ 6$', '\\$a\\$', '$$ unclosed\n\nmore'])('%s stays text', (source) => {
    expect(widgets(source)).toEqual([])
  })
  test('inline, block and fenced', () => {
    expect(widgets('设$x^2$为')).toEqual([{ kind: 'math', tex: 'x^2', display: false }])
    expect(widgets('$$\na\n\nb\n$$')).toEqual([{ kind: 'math', tex: 'a\n\nb', display: true }])
    expect(widgets('```math\nx\n```')).toEqual([{ kind: 'math', tex: 'x', display: true }])
  })
})

describe('blocks', () => {
  test('alerts', () => {
    const result = withoutMarkers('> [!WARNING]\n> text')
    expect(result).toContain('<div class="@md-alert @md-alert-warning">')
    expect(result).toContain('<p class="@md-alert-title">警告</p>\n<p>text</p>\n</div>')
    expect(withoutMarkers('> [!OTHER]\n> text')).toContain('<blockquote>')
  })
  test('task items only where toggleTask can change them', () => {
    expect(widgets('- [ ] a\n- [x] b\n- [ ]\n\n[ ] c')).toEqual([
      { kind: 'task', checked: false },
      { kind: 'task', checked: true }
    ])
  })
  test('front matter is shown and does not shift lines', () => {
    const source = '---\ntitle: "A <b>"\ntags: [x, y]\nlist:\n  - 1\n  - 2\n---\n# T\n'
    expect(withoutMarkers(source)).toContain('<dt>title</dt><dd>A &lt;b&gt;</dd></div><div><dt>tags</dt><dd>x, y</dd></div><div><dt>list</dt><dd>1, 2</dd>')
    expect(starts(source)).toEqual([0, 7])
  })
  test('"---" without YAML stays a thematic break', () => {
    expect(withoutMarkers('---\n\ntext\n\n---')).toBe('<hr>\n<p>text</p>\n<hr>\n')
  })
  test('table of contents nests by level and survives skipped levels', () => {
    const toc = withoutMarkers('[TOC]\n\n# a\n\n### b\n\n## c\n\n# d').split('</nav>')[0]!
    expect(toc).toBe(
      '<nav class="@md-toc"><ul><li><a href="#a">a</a><ul><li><a href="#b">b</a></li><li><a href="#c">c</a></li></ul></li><li><a href="#d">d</a></li></ul>'
    )
  })
  test('HTML elements spanning several blocks become one block', () => {
    const source = '<details>\n<summary>s</summary>\n\n**md**\n\n</details>\n\nafter'
    expect(starts(source)).toEqual([0, 7])
    expect(starts('<div>\n\na\n\nb')).toEqual([0, 2, 4])
  })
})

describe('footnotes', () => {
  test('numbered by first use, listed at the end, linked both ways', () => {
    const result = withoutMarkers('b[^b] a[^a] b[^b] ^[inline]\n\n[^a]: note a\n[^b]: note b\n[^unused]: x')
    expect(result.match(/<li id="@fn:\d">/g)).toHaveLength(3)
    expect(result.indexOf('note b')).toBeLessThan(result.indexOf('note a'))
    expect(result).toContain('href="#fnref:1:0"')
    expect(result).toContain('href="#fnref:1:1"')
    expect(result).toContain('href="#fnref:3:0"')
    expect(result).not.toContain('undefined')
  })
  test('renumber when the text before changes', () => {
    parseDocument('x[^a]\n\ny[^b]\n\n[^a]: 1\n[^b]: 2')
    expect(html('x\n\ny[^b]\n\n[^a]: 1\n[^b]: 2')).toContain('href="#fn:1"')
  })
})

describe('reuse between parses', () => {
  test('unchanged blocks are the same object, moved', () => {
    const before = parseDocument('one\n\ntwo')
    const after = parseDocument('zero\n\none\n\ntwo')
    expect(after.blocks[2]!.block).toBe(before.blocks[1]!.block)
    expect(after.blocks[2]!.start).toBe(4)
  })
  test('a changed link definition reaches blocks whose text did not change', () => {
    expect(html('[a]\n\n[a]: /1')).toContain('/1')
    expect(html('[a]\n\n[a]: /2')).toContain('/2')
    expect(html('[a]')).not.toContain('href')
  })
})

describe('outline', () => {
  test('plain text, lines and slugs', () => {
    const source = '---\n# no: x\ntitle: y\n---\n\n# **粗** `code` [link](x) $x$\n\n```\n# no\n```\n\nSetext\n---\n\n> ## 引用！\n\n## 引用'
    expect(extractOutline(source)).toEqual([
      { level: 1, text: '粗 code link x', line: 5, slug: '粗-code-link-x' },
      { level: 2, text: 'Setext', line: 11, slug: 'setext' },
      { level: 2, text: '引用！', line: 14, slug: '引用' },
      { level: 2, text: '引用', line: 16, slug: '引用-1' }
    ])
  })
})

describe('word count', () => {
  test('counts characters, words and minutes', () => {
    expect(countWords('')).toEqual({ words: 0, withPunctuation: 0, cjk: 0, latin: 0, chars: 0, paragraphs: 0, minutes: 0 })
    const stats = countWords('---\ntitle: ignored\n---\n\n# 你好 world\n\n**don\'t** stop [链接](https://example.com)，好。\n\n- 一\n- 二\n\n$x+y$ 尾')
    expect(stats).toEqual({ words: 11, withPunctuation: 13, cjk: 8, latin: 3, chars: 24, paragraphs: 2, minutes: 1 })
    expect(countWords('字'.repeat(1200)).minutes).toBe(3)
    expect(countWords('오늘은 날씨가 좋다').words).toBe(3)
  })

  test('counts a selection without disturbing the cached document', () => {
    const doc = parseDocument('正文')
    expect(countSelection('**你好**，it’s “ok”……')).toMatchObject({ words: 4, cjk: 2, latin: 2, withPunctuation: 8 })
    expect(parseDocument('正文')).toBe(doc)
  })
})
