/**
 * Turns raw speech into written text with fixed rules. It only removes or reshapes what is almost
 * certainly not meant literally; it never rewrites sentences.
 */
export function polish(raw: string): string {
  let s = raw.trim()
  if (!s) return ''
  const startedUpper = /^[A-Z]/.test(s)
  s = removeFillers(s)
  s = collapseRepeats(s)
  s = tidyPunctuation(s)
  s = spokenBreaks(s)
  s = s.split('\n').map(spokenList).join('\n').trim()
  return startedUpper ? s.replace(/^[a-z]/, (c) => c.toUpperCase()) : s
}

const CJK = '\\u3400-\\u9fff\\uf900-\\ufaff'
/** start of text, or the punctuation/space before a clause */
const START = '(^|[，。！？；：、,.!?;:\\s])'
const END = '(?=[，。！？；：、,.!?;:\\s]|$)'

function removeFillers(s: string): string {
  return s
    // 呃逆 is a real word
    .replace(/(?:嗯|呃(?!逆)|唔)+[，、,]?\s*/g, '')
    // These are only fillers when they stand alone between pauses.
    .replace(new RegExp(`${START}(?:(?:额|啊|哦|那个|这个|就是说?|怎么说呢)[，、,]\\s*)+`, 'g'), '$1')
    .replace(new RegExp(`${START}(?:额|啊|哦)+${END}`, 'g'), '$1')
    .replace(/\b(?:um+|uh+|erm+|hmm+)\b[,.]?\s*/gi, '')
}

/** Stutters only. Real reduplication (看看, 谢谢, "had had") is left alone. */
function collapseRepeats(s: string): string {
  return s
    .replace(/(这个|那个|就是|然后|因为|所以|但是|我们|你们|他们|如果)(?:[，、\s]?\1)+/g, '$1')
    .replace(/([我你他她它])\1+/g, '$1')
    .replace(/\b(I|the|a|an|to|and|we|it|is|in|of|you|but|so)(?:,?\s+\1\b)+/gi, '$1')
}

function tidyPunctuation(s: string): string {
  const wide: Record<string, string> = { ',': '，', '.': '。', '?': '？', '!': '！', ';': '；', ':': '：' }
  return s
    .replace(new RegExp(`([${CJK}])([,.?!;:])(?!\\d)\\s*`, 'g'), (_, c: string, p: string) => c + wide[p])
    .replace(new RegExp(`([A-Za-z%])([,.?!;:])\\s*(?=[${CJK}])`, 'g'), (_, c: string, p: string) => c + wide[p])
    .replace(/[，、,]\s*(?=[，。！？；：,.!?;:])/g, '')
    .replace(/([。！？])[，。]+/g, '$1')
    .replace(/^[，。、；：,.;:\s]+/, '')
    .replace(new RegExp(`([${CJK}])\\s*([A-Za-z0-9])`, 'g'), '$1 $2')
    .replace(new RegExp(`([A-Za-z0-9%])\\s*([${CJK}])`, 'g'), '$1 $2')
    .replace(new RegExp(`([${CJK}，。！？；：、])\\s+(?=[${CJK}，。！？；：、])`, 'g'), '$1')
    .replace(/ {2,}/g, ' ')
}

function spokenBreaks(s: string): string {
  const say = (words: string, out: string) => (t: string): string =>
    t.replace(new RegExp(`(^|[，。！？；：、,.!?;:\\s])\\s*(?:${words})(?:[，。、,.]\\s*|\\s+|$)`, 'gi'),
      (_, before: string) => before.replace(/[，、,]/, /[，、]/.test(before) ? '。' : '.').trimEnd() + out)
  const paragraph = say('新段落|另起一段|new paragraph', '\n\n')
  const line = say('换行|另起一行|new line', '\n')
  return line(paragraph(s))
}

const ORDINALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
const ENGLISH = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth']

/** "…：第一，A。第二，B。" becomes an ordered list when the numbers count up from one. */
function spokenList(line: string): string {
  // A pause or 点/条/步 must follow, so 第一次 and 第一名 do not count.
  const marker = /(^|[，。；：！？,.;:!?]\s*)(?:第([一二三四五六七八九十])(?:(?:点|条|步)(?:是|呢)?[，、：:,]?|[，、：:,])|\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)(?:ly)?,)\s*/gi
  const marks = [...line.matchAll(marker)]
  const inOrder = marks.every((m, i) => (m[2] ? ORDINALS.indexOf(m[2]) : ENGLISH.indexOf(m[3].toLowerCase())) === i)
  if (marks.length < 2 || !inOrder) return line

  const items = marks.map((m, i) => line.slice(m.index + m[0].length, marks[i + 1]?.index).trim())
  // Whatever follows the last item's first sentence is ordinary text again.
  const [, last, rest] = /^(.*?[。！？]|.*?[.!?](?=\s)|.*$)\s*(.*)$/s.exec(items.at(-1)!)!
  items[items.length - 1] = last
  if (items.some((t) => !t)) return line

  const intro = line.slice(0, marks[0].index).trim()
  const list = items.map((t, i) => `${i + 1}. ${t.replace(/[，。；、,;.]+$/, '')}`).join('\n')
  const lead = intro ? `${intro}${new RegExp(`[${CJK}]$`).test(intro) ? '：' : ':'}\n\n` : ''
  return lead + list + (rest ? `\n\n${rest}` : '')
}
