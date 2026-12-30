import type { ReactNode } from 'react'

const PATHS = {
  sidebar: <><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M6 3v10" /></>,
  file: <path d="M4 2h5l3 3v9H4zM9 2v3h3" />,
  folder: <path d="M2 4.5V12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.5 3.5H3a1 1 0 0 0-1 1z" />,
  outline: <path d="M3 4h10M5 8h8M7 12h6" />,
  search: <><circle cx="7" cy="7" r="4" /><path d="m10 10 3.5 3.5" /></>,
  plus: <path d="M8 3v10M3 8h10" />,
  close: <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />,
  chevron: <path d="m6 4 4 4-4 4" />,
  up: <path d="m4 10 4-4 4 4" />,
  down: <path d="m4 6 4 4 4-4" />,
  edit: <path d="M3 13h2.5L13 5.5 10.5 3 3 10.5zM9 4.5 11.5 7" />,
  split: <><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M8 3v10" /></>,
  read: <path d="M8 4.5C6.5 3.3 4.500 3 2 3v9.500c2.500 0 4.500.300 6 1.500 1.500-1.200 3.500-1.500 6-1.500V3c-2.500 0-4.500.300-6 1.500zM8 4.500V14" />,
  settings: <path d="M2 5h6M12 5h2M2 11h2M8 11h6M10 3.200v3.600M6 9.200v3.600" />,
  bullet: <path d="M6 4h8M6 8h8M6 12h8M2.500 4h.01M2.500 8h.01M2.500 12h.01" />,
  ordered: <path d="M7 4h7M7 8h7M7 12h7M2.200 3l1-.600V6M2 9.200c.300-.600 1.800-.700 1.800.200 0 .700-1.800 1.200-1.800 2.200h2" />,
  task: <path d="M8 4h6M8 11.500h6M2 4l1.300 1.300L6 2.700M2 11.500l1.300 1.300L6 10.200" />,
  quote: <path d="M3 3v10M6 5h8M6 8h8M6 11h5" />,
  link: <path d="M7 9a2.500 2.500 0 0 0 3.500 0l2.300-2.300a2.500 2.500 0 0 0-3.500-3.500L8.200 4.300M9 7a2.500 2.500 0 0 0-3.500 0L3.200 9.300a2.500 2.500 0 0 0 3.500 3.500l1.100-1.100" />,
  image: <><rect x="2" y="3" width="12" height="10" rx="1.500" /><circle cx="5.500" cy="6.500" r="1" /><path d="m2.500 12 3.500-3 2 1.500L11 7.500l3 3" /></>,
  table: <><rect x="2" y="3" width="12" height="10" rx="1" /><path d="M2 6.500h12M2 9.700h12M6.500 3v10" /></>,
  menu: <path d="M2.500 4.500h11M2.500 8h11M2.500 11.500h11" />,
  diagram: <><rect x="1.500" y="2.500" width="5" height="4" rx="1" /><rect x="9.500" y="9.500" width="5" height="4" rx="1" /><path d="M4 6.500v5h5M7.500 10 9 11.500 7.500 13" /></>,
  mic: <><rect x="6" y="2" width="4" height="7" rx="2" /><path d="M3.500 7.500a4.500 4.500 0 0 0 9 0M8 12v2" /></>,
  check: <path d="m3.500 8.500 3 3 6-7" />,
  code: <path d="m5.500 5-3 3 3 3M10.500 5l3 3-3 3" />,
  codeBlock: <><rect x="2" y="3" width="12" height="10" rx="1.500" /><path d="m6.500 6-2 2 2 2M9.500 6l2 2-2 2" /></>
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof PATHS

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {PATHS[name]}
    </svg>
  )
}
