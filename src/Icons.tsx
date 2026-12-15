import type { CSSProperties } from "react"

const paths = {
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6",
  folderPlus: "M3 7V5a2 2 0 0 1 2-2h4l3 4h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7h17M12 11v6m-3-3h6",
  archive: "M3 4h18v4H3zM5 8v12h14V8M10 12h4",
  eye: "M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  code: "m8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18",
  swap: "M4 8h16m-4-4 4 4-4 4M20 16H4m4-4-4 4 4 4",
  copy: "M8 7h12v14H8zM16 7V3H4v14h4",
  trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  move: "M3 7V5h6l2 3h10v12H3v-7m-2 0h12m-4-4 4 4-4 4",
  pin: "m14 3 7 7-2 1-2-2-4 6v3l-1 1-7-7 1-1h3l6-4-2-2 1-2ZM8.5 15.5 3 21",
  unpin: "M3 3l18 18M9 11H6l-1 1 7 7 1-1v-3m2-3 2-3 2 2 2-1-7-7-1 2 2 2-3 2M8.5 15.5 3 21",
  plus: "M12 5v14M5 12h14",
  chat: "M20 14a3 3 0 0 1-3 3H9l-5 4v-5a3 3 0 0 1-1-2V6a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3z",
  refresh: "M20 4v6h-6M20 10a8 8 0 1 0 0 5",
  browser: "M3 4h18v16H3zM3 9h18",
  folder: "M3 7V5a2 2 0 0 1 2-2h4l3 4h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7h17",
  settings: "M3 6h5m4 0h9M3 12h10m4 0h4M3 18h3m4 0h11M8 3v6m5 0v6m-7 0v6",
  panel: "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 3v18",
  panelRight: "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM15 3v18",
  tools: "m12 3 9 5-9 5-9-5 9-5zm-9 9 9 5 9-5M3 16l9 5 9-5",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  up: "M12 19V5m-6 6 6-6 6 6",
  save: "M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12l4 4v12a2 2 0 0 1-2 2ZM7 3v6h9V3M7 21v-8h10v8",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  diagonal: "M6 18 18 6M7 6h11v11",
  chevron: "m6 9 6 6 6-6",
  list: "M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1",
  pen: "M14 5 4 15l-1 6 6-1L19 10M14 5l5 5M16 3a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3l-2 2",
  file: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm0 0v6h6M8 13h8m-8 4h6",
  chip: "M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM9 2v3m6-3v3m-6 14v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3M9 9h6v6H9z",
  clip: "m9 14 7-7a2 2 0 0 1 3 3L9 20a4 4 0 0 1-6-6L14 3a5 5 0 0 1 7 7L10 21",
  x: "M6 6l12 12M18 6 6 18",
  stop: "M6 6h12v12H6z",
  check: "m4 12 5 5L20 6",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 7v5l3 2",
  keyboard: "M3 6h18v12H3zM6 10h1m3 0h1m3 0h1m3 0h0M8 14h8",
  terminal: "m4 6 6 6-6 6m9 0h7",
  shield: "m12 2 8 4v5c0 5-3 8-8 11-5-3-8-6-8-11V6l8-4z",
  user: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2",
} as const

export type IconName = keyof typeof paths
export function Icon({ name, size = 18, style }: { name: IconName; size?: number; style?: CSSProperties }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" style={style}>
    <path d={paths[name]} />
  </svg>
}
