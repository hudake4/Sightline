import type { ChartType } from '../../../shared/types'

/** 16px line icons for the chart-type picker. Decorative: the button's text names the chart. */
const ICONS: Record<ChartType, React.JSX.Element> = {
  bar: <path d="M3.5 13V8.5M8 13V3M12.5 13V6" strokeWidth="2.6" strokeLinecap="butt" />,
  line: <path d="M2 12l4-5 3 2.5 5-6.5" />,
  area: <path d="M2 13V9.5l4-3.5 3 2 5-4.5V13z" fill="currentColor" fillOpacity="0.22" />,
  scatter: (
    <g fill="currentColor" stroke="none">
      <circle cx="4" cy="11" r="1.3" />
      <circle cx="7" cy="6.5" r="1.3" />
      <circle cx="10" cy="9.5" r="1.3" />
      <circle cx="12.5" cy="4" r="1.3" />
    </g>
  ),
  bubble: (
    <>
      <circle cx="5" cy="10.5" r="3" />
      <circle cx="11" cy="5.5" r="2.2" />
      <circle cx="11.5" cy="12" r="1.2" />
    </>
  ),
  histogram: <path d="M2.5 13V10M5.5 13V5.5M8.5 13V3M11.5 13V7M14 13V11" strokeWidth="2.4" strokeLinecap="butt" />,
  density: <path d="M2 13h12M2 12.5C5 12.5 5.5 3.5 8 3.5s3 9 6 9" />,
  pie: <path d="M8 2a6 6 0 1 0 6 6H8zM9.5 1.8A6 6 0 0 1 14.2 6.5H9.5z" />,
  heatmap: (
    <g stroke="none" fill="currentColor">
      <rect x="2" y="2" width="3.6" height="3.6" rx="0.6" opacity="0.9" />
      <rect x="6.2" y="2" width="3.6" height="3.6" rx="0.6" opacity="0.35" />
      <rect x="10.4" y="2" width="3.6" height="3.6" rx="0.6" opacity="0.6" />
      <rect x="2" y="6.2" width="3.6" height="3.6" rx="0.6" opacity="0.3" />
      <rect x="6.2" y="6.2" width="3.6" height="3.6" rx="0.6" opacity="0.8" />
      <rect x="10.4" y="6.2" width="3.6" height="3.6" rx="0.6" opacity="0.45" />
      <rect x="2" y="10.4" width="3.6" height="3.6" rx="0.6" opacity="0.55" />
      <rect x="6.2" y="10.4" width="3.6" height="3.6" rx="0.6" opacity="0.25" />
      <rect x="10.4" y="10.4" width="3.6" height="3.6" rx="0.6" opacity="0.95" />
    </g>
  ),
  waterfall: <path d="M3.5 13V7.5M8 7.5V4M12.5 4V13" strokeWidth="2.6" strokeLinecap="butt" />,
  funnel: <path d="M2 3h12l-4.2 5v5l-3.6-1.8V8z" />,
  calendar: <path d="M3.5 3h9A1.5 1.5 0 0 1 14 4.5v8a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12.5v-8A1.5 1.5 0 0 1 3.5 3zM2 6.5h12M5.2 1.8v2.4M10.8 1.8v2.4" />,
  sankey: <path d="M2 4h3c4 0 4 7 9 7M2 11h3c3 0 3-4 9-4" strokeWidth="2.2" strokeLinecap="butt" opacity="0.85" />,
  sunburst: (
    <>
      <circle cx="8" cy="8" r="2.2" />
      <circle cx="8" cy="8" r="6" />
      <path d="M8 5.8V2M9.9 9.1l3.3 1.9M6.1 9.1L2.8 11" />
    </>
  ),
  kpi: <path d="M3 2.5h10A1 1 0 0 1 14 3.5v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM4.5 10.5l2-2.2 1.6 1.4 3.4-3.7" />,
  radar: (
    <>
      <path d="M8 2l5.2 3v6L8 14l-5.2-3V5z" opacity="0.6" />
      <path d="M8 4.5l3.6 2.6-1.4 3.9-4.2-.6-1.3-3.6z" fill="currentColor" fillOpacity="0.22" />
    </>
  ),
  candlestick: (
    <>
      <path d="M5 2v12M11 3v10" strokeWidth="1.2" />
      <rect x="3.4" y="5" width="3.2" height="5" rx="0.4" fill="currentColor" fillOpacity="0.25" />
      <rect x="9.4" y="6" width="3.2" height="4" rx="0.4" />
    </>
  ),
  parallel: (
    <>
      <path d="M3 2v12M8 2v12M13 2v12" strokeWidth="1" opacity="0.5" />
      <path d="M3 5.5L8 11l5-7" />
    </>
  ),
  scatterMatrix: (
    <>
      <path d="M2 2h12v12H2zM8 2v12M2 8h12" strokeWidth="1.1" opacity="0.6" />
      <g fill="currentColor" stroke="none">
        <circle cx="4" cy="11.5" r="0.9" />
        <circle cx="5.8" cy="9.5" r="0.9" />
        <circle cx="10" cy="5" r="0.9" />
        <circle cx="12" cy="3.8" r="0.9" />
        <circle cx="10.2" cy="12" r="0.9" />
        <circle cx="12" cy="10" r="0.9" />
      </g>
    </>
  ),
  map: (
    <>
      <path d="M8 14s4.5-4.2 4.5-7.6a4.5 4.5 0 1 0-9 0C3.5 9.8 8 14 8 14z" />
      <circle cx="8" cy="6.4" r="1.6" />
    </>
  )
}

export function ChartIcon({ type }: { type: ChartType }): React.JSX.Element {
  return (
    <svg className="chart-icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {ICONS[type]}
    </svg>
  )
}
