import './skeleton.css'

/** Heights (percent of the plot) of the placeholder bars, so the skeleton looks like a chart without looking like data. */
const BARS = [38, 62, 48, 80, 56, 70, 44, 66]

/**
 * A grey placeholder shaped like a chart, shown where a chart will be drawn so the card does not change size when the
 * data arrives. It is decoration: the surrounding region announces the loading state (`aria-busy`, a status role).
 */
export function ChartSkeleton(): React.JSX.Element {
  return (
    <div className="chart-skeleton" aria-hidden>
      <div className="skel-plot">
        {BARS.map((h, i) => (
          <span key={i} className="skel skel-bar" style={{ height: `${h}%` }} />
        ))}
      </div>
    </div>
  )
}

/** Placeholder body rows for a table that is still loading its first page: `rows` rows of `columns` cells. */
export function TableSkeletonRows({ rows, columns }: { rows: number; columns: number }): React.JSX.Element {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} className="skel-row" aria-hidden>
          {Array.from({ length: columns + 1 }, (_, c) => (
            <td key={c}>
              <span className="skel skel-cell" style={{ width: `${c === 0 ? 70 : 45 + ((r * 7 + c * 13) % 45)}%` }} />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

/** A few placeholder cards (Profile and Insights while they analyze), laid out like the real ones. */
export function CardSkeletons({ count, className }: { count: number; className: string }): React.JSX.Element {
  return (
    <div className={className} aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skel-card">
          <span className="skel skel-line" style={{ width: '40%' }} />
          <span className="skel skel-line" style={{ width: '85%' }} />
          <span className="skel skel-line" style={{ width: '65%' }} />
        </div>
      ))}
    </div>
  )
}
