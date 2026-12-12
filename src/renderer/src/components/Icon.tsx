// The small shared icon set for buttons (the chart-type icons are in ChartIcon.tsx and follow the same approach). Line icons
// on a 16px grid that take the text color. They are decorative: the button they sit in carries the name (aria-label or text).

const ICONS = {
  plus: <path d="M8 3v10M3 8h10" strokeWidth="1.8" />,
  close: <path d="m3.5 3.5 9 9M12.5 3.5l-9 9" strokeWidth="1.6" />,
  check: <path d="m3.5 8.5 3 3 6-7" strokeWidth="1.8" />,
  refresh: <path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3" strokeWidth="1.5" />,
  'chevron-left': <path d="M9.5 3.5 5 8l4.5 4.5" strokeWidth="1.6" />,
  'chevron-right': <path d="M6.5 3.5 11 8l-4.5 4.5" strokeWidth="1.6" />,
  'chevron-down': <path d="M3.5 6 8 10.5 12.5 6" strokeWidth="1.6" />,
  grip: (
    <g fill="currentColor" stroke="none">
      <circle cx="6" cy="4" r="1.1" />
      <circle cx="10" cy="4" r="1.1" />
      <circle cx="6" cy="8" r="1.1" />
      <circle cx="10" cy="8" r="1.1" />
      <circle cx="6" cy="12" r="1.1" />
      <circle cx="10" cy="12" r="1.1" />
    </g>
  ),
  more: (
    <g fill="currentColor" stroke="none">
      <circle cx="3.5" cy="8" r="1.2" />
      <circle cx="8" cy="8" r="1.2" />
      <circle cx="12.5" cy="8" r="1.2" />
    </g>
  ),
  keyboard: (
    <>
      <rect x="1.5" y="3.5" width="13" height="9" rx="1.5" strokeWidth="1.3" />
      <path d="M4 6.5h.01M6.7 6.5h.01M9.4 6.5h.01M12 6.5h.01M4.5 9.5h7" strokeWidth="1.3" />
    </>
  ),
  command: <path d="M3 4.5h10M3 8h10M3 11.5h6" strokeWidth="1.5" />,
  save: <path d="M3 2.5h8.2L13.5 5v8.5a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5zM5 2.5v3.5h5V2.5M5 14v-4h6v4" strokeWidth="1.3" />,
  join: (
    <>
      <circle cx="6" cy="8" r="3.8" strokeWidth="1.4" />
      <circle cx="10" cy="8" r="3.8" strokeWidth="1.4" />
    </>
  ),
  pin: <path d="M9.8 2.2 13.8 6.2l-1.5.5-2.6 2.6.3 3-1 .9-2.4-2.4L3 14l-.1-.1 3.3-3.3-2.4-2.4.9-1 3 .3 2.6-2.6z" strokeWidth="1.2" />,
  columns: <path d="M2.5 3h11v10h-11zM6.2 3v10M9.9 3v10" strokeWidth="1.3" />,
  rows: <path d="M2.5 3h11v10h-11zM2.5 6.3h11M2.5 9.7h11" strokeWidth="1.3" />,
  fx: <path d="M9.5 3.2c-1.7-.4-2.5.4-2.8 2L6.2 8.5 5.5 12.2c-.3 1.5-1 2-2.5 1.6M4.3 7h4M9 8.3l3.4 4M12.4 8.3 9 12.3" strokeWidth="1.2" />,
  rail: <path d="M2.5 2.5h11v11h-11zM6.2 2.5v11" strokeWidth="1.3" />
} satisfies Record<string, React.JSX.Element>

export type IconName = keyof typeof ICONS

export function Icon({ name, size = 16 }: { name: IconName; size?: number }): React.JSX.Element {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden focusable="false" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      {ICONS[name]}
    </svg>
  )
}
