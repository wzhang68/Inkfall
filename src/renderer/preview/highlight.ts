import hljs from 'highlight.js/lib/common'
import clojure from 'highlight.js/lib/languages/clojure'
import cmake from 'highlight.js/lib/languages/cmake'
import dart from 'highlight.js/lib/languages/dart'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import elixir from 'highlight.js/lib/languages/elixir'
import erlang from 'highlight.js/lib/languages/erlang'
import groovy from 'highlight.js/lib/languages/groovy'
import haskell from 'highlight.js/lib/languages/haskell'
import http from 'highlight.js/lib/languages/http'
import julia from 'highlight.js/lib/languages/julia'
import latex from 'highlight.js/lib/languages/latex'
import matlab from 'highlight.js/lib/languages/matlab'
import nginx from 'highlight.js/lib/languages/nginx'
import ocaml from 'highlight.js/lib/languages/ocaml'
import powershell from 'highlight.js/lib/languages/powershell'
import properties from 'highlight.js/lib/languages/properties'
import protobuf from 'highlight.js/lib/languages/protobuf'
import scala from 'highlight.js/lib/languages/scala'
import vim from 'highlight.js/lib/languages/vim'
import { LruCache } from './lruCache'

const EXTRA = {
  clojure, cmake, dart, dockerfile, elixir, erlang, groovy, haskell, http, julia, latex,
  matlab, nginx, ocaml, powershell, properties, protobuf, scala, vim
}
for (const [name, language] of Object.entries(EXTRA)) hljs.registerLanguage(name, language)

hljs.registerAliases(['vue', 'svelte', 'astro'], { languageName: 'xml' })
hljs.registerAliases(['json5', 'jsonl', 'geojson'], { languageName: 'json' })
hljs.registerAliases(['fish'], { languageName: 'bash' })
hljs.registerAliases(['env', 'dotenv', 'editorconfig'], { languageName: 'ini' })
hljs.registerAliases(['mysql', 'postgresql', 'postgres', 'sqlite'], { languageName: 'sql' })

/** Names that differ from what highlight.js calls the language. */
const LABELS: Record<string, string> = {
  tsx: 'TSX', jsx: 'JSX', vue: 'Vue', svelte: 'Svelte', astro: 'Astro', html: 'HTML', xml: 'XML', svg: 'SVG',
  sh: 'Shell', shell: 'Shell', console: 'Shell', zsh: 'Zsh', bash: 'Bash', fish: 'Fish', toml: 'TOML', ini: 'INI',
  env: 'env', dotenv: 'env', jsonc: 'JSON', json5: 'JSON5', jsonl: 'JSONL', mysql: 'MySQL', postgresql: 'PostgreSQL',
  postgres: 'PostgreSQL', sqlite: 'SQLite', objectivec: 'Objective-C', objc: 'Objective-C'
}
const PLAIN = new Set(['', 'text', 'txt', 'plain', 'plaintext', 'none'])

/** Beyond this, colouring takes long enough to be felt on every keystroke inside the block. */
const MAX_LENGTH = 60_000

const cache = new LruCache<string, string>(500)

/** HTML of the code: escaped text with hljs-* spans. */
export function highlightCode(code: string, lang: string): string {
  const name = lang.toLowerCase()
  if (PLAIN.has(name) || code.length > MAX_LENGTH || !hljs.getLanguage(name)) return escape(code)
  return cache.getOrCreate(`${name}\n${code}`, () => hljs.highlight(code, { language: name, ignoreIllegals: true }).value)
}

export function languageLabel(lang: string): string {
  const name = lang.toLowerCase()
  if (PLAIN.has(name)) return ''
  return LABELS[name] ?? hljs.getLanguage(name)?.name?.split(',')[0] ?? lang
}

function escape(code: string): string {
  return code.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}
