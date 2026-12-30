const OPEN = /^---[ \t]*$/
const CLOSE = /^(?:---|\.\.\.)[ \t]*$/
/** A key, a quoted key or a comment. Without it, "---" is just a thematic break. */
const LOOKS_LIKE_YAML = /^(?:#|["'\p{L}_][^:]*:(?:\s|$))/u
const KEY = /^([^\s#:-][^:]*):(?:[ \t]+(.*))?$/

export interface FrontMatterEntry {
  key: string
  value: string
}

/** Number of lines taken by the front matter, fences included; 0 when there is none. */
export function frontMatterLines(source: string): number {
  if (!source.startsWith('---')) return 0
  let line = 0
  let start = 0
  let sawContent = false
  while (start <= source.length) {
    const newline = source.indexOf('\n', start)
    const end = newline < 0 ? source.length : newline
    const text = source.slice(start, end)
    if (line === 0) {
      if (!OPEN.test(text)) return 0
    } else if (CLOSE.test(text)) {
      return sawContent ? line + 1 : 0
    } else if (!sawContent && text.trim() !== '') {
      if (!LOOKS_LIKE_YAML.test(text)) return 0
      sawContent = true
    }
    if (newline < 0) return 0
    start = newline + 1
    line++
  }
  return 0
}

/** Reads just enough YAML to show it: top-level keys with their values as text. */
export function parseFrontMatter(yaml: string): FrontMatterEntry[] {
  const entries: { key: string; inline: string; rest: string[] }[] = []
  for (const line of yaml.split('\n')) {
    const match = KEY.exec(line)
    if (match) entries.push({ key: unquote(match[1]!.trim()), inline: (match[2] ?? '').trim(), rest: [] })
    else if (!line.startsWith('#')) entries.at(-1)?.rest.push(line)
  }
  return entries.map(({ key, inline, rest }) => ({ key, value: formatValue(inline, rest) }))
}

function formatValue(inline: string, rest: string[]): string {
  const lines = dedent(rest)
  if (/^[|>][+-]?\d*$/.test(inline)) return lines.join(inline.startsWith('|') ? '\n' : ' ').trim()

  const items = lines.filter((line) => line.trim() !== '')
  if (inline === '' && items.length > 0 && items.every((line) => /^- /.test(line))) {
    return items.map((line) => scalar(line.slice(2))).join(', ')
  }
  const flow = /^\[(.*)\]$/.exec(inline)
  if (flow) return flow[1]!.split(',').map(scalar).filter(Boolean).join(', ')
  return [scalar(inline), ...items].filter(Boolean).join('\n')
}

function dedent(lines: string[]): string[] {
  const indents = lines.filter((line) => line.trim() !== '').map((line) => line.length - line.trimStart().length)
  const indent = indents.length > 0 ? Math.min(...indents) : 0
  return lines.map((line) => line.slice(indent))
}

function scalar(text: string): string {
  const trimmed = text.trim()
  return /^["']/.test(trimmed) ? unquote(trimmed) : trimmed.replace(/\s+#.*$/, '')
}

function unquote(text: string): string {
  const match = /^(["'])(.*)\1$/.exec(text)
  return match ? match[2]! : text
}
