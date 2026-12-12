import { useEffect, useState } from 'react'
import type { ColumnProfile, DatasetInfo, DatasetProfile } from '../../../shared/types'
import { compact, dateText, full, kindGlyph, percent } from '../lib/format'
import { CardSkeletons } from './Skeleton'

export function ProfileView({ dataset, onExplore }: { dataset: DatasetInfo; onExplore: (column: ColumnProfile) => void }): React.JSX.Element {
  const [profile, setProfile] = useState<DatasetProfile | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setProfile(null)
    setError(null)
    window.sightline
      .profile(dataset.id)
      .then((p) => !cancelled && setProfile(p))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      cancelled = true
    }
  }, [dataset.id])

  if (error) return <div className="notice error" role="alert">{error}</div>
  if (!profile) {
    return (
      <div className="profile" aria-busy>
        <div className="sr-only" role="status">
          Profiling {dataset.name}…
        </div>
        <CardSkeletons count={4} className="stat-row" />
        <CardSkeletons count={Math.min(6, Math.max(3, dataset.columns.length))} className="col-grid" />
      </div>
    )
  }

  const cells = profile.rowCount * profile.columns.length
  const missing = profile.columns.reduce((s, c) => s + c.nulls, 0)

  return (
    <div className="profile">
      <div className="stat-row">
        <Stat label="Rows" value={full(profile.rowCount)} />
        <Stat label="Columns" value={String(profile.columns.length)} />
        <Stat label="Missing cells" value={cells ? percent(missing / cells, missing / cells < 0.1 ? 1 : 0) : '0%'} />
        <Stat label="Duplicate rows" value={full(profile.duplicateRows)} />
      </div>
      <div className="col-grid">
        {profile.columns.map((c) => (
          <ColumnCard key={c.name} col={c} total={profile.rowCount} onExplore={() => onExplore(c)} />
        ))}
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  )
}

function ColumnCard({ col, total, onExplore }: { col: ColumnProfile; total: number; onExplore: () => void }): React.JSX.Element {
  const complete = total ? col.count / total : 1
  return (
    <article className="col-card">
      <header>
        <span className={`glyph ${col.kind}`} aria-hidden>
          {kindGlyph(col.kind)}
        </span>
        <h3 title={col.name}>{col.name}</h3>
        <span className="type">{col.type.toLowerCase()}</span>
      </header>

      <div className="complete" title={`${full(col.nulls)} missing`}>
        <div className="meter" aria-hidden>
          <span style={{ width: `${complete * 100}%` }} />
        </div>
        <span className="muted small-text">
          {col.nulls === 0 ? 'Complete' : `${percent(1 - complete, 1 - complete < 0.1 ? 1 : 0)} missing`} · {full(col.distinct)} distinct
        </span>
      </div>

      {col.histogram && <Spark counts={col.histogram.counts} label={`Distribution of ${col.name}`} />}
      {col.top && <TopValues col={col} />}

      <dl className="facts">
        {col.kind === 'numeric' && (
          <>
            <Fact k="Min" v={full(col.min as number)} />
            <Fact k="Median" v={full(col.median)} />
            <Fact k="Mean" v={full(col.mean)} />
            <Fact k="Max" v={full(col.max as number)} />
            <Fact k="Std dev" v={full(col.stddev)} />
            <Fact k="Outliers" v={col.outliers ? full(col.outliers) : '0'} />
          </>
        )}
        {col.kind === 'temporal' && (
          <>
            <Fact k="From" v={col.min === null || col.min === undefined ? '–' : dateText(col.min)} />
            <Fact k="To" v={col.max === null || col.max === undefined ? '–' : dateText(col.max)} />
          </>
        )}
      </dl>
      <button className="btn small" aria-label={`Explore ${col.name}`} onClick={onExplore}>
        Explore
      </button>
    </article>
  )
}

function Fact({ k, v }: { k: string; v: string }): React.JSX.Element {
  return (
    <div>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </div>
  )
}

function Spark({ counts, label }: { counts: number[]; label: string }): React.JSX.Element {
  const max = Math.max(...counts, 1)
  const w = 240
  const h = 52
  const gap = 2
  const bw = (w - gap * (counts.length - 1)) / counts.length
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} preserveAspectRatio="none">
      {counts.map((c, i) => {
        const bh = Math.max(c > 0 ? 2 : 0, (c / max) * h)
        return <rect key={i} x={i * (bw + gap)} y={h - bh} width={bw} height={bh} rx={1.5} />
      })}
    </svg>
  )
}

function TopValues({ col }: { col: ColumnProfile }): React.JSX.Element {
  const max = Math.max(...(col.top ?? []).map((t) => t.count), 1)
  return (
    <ul className="top-values">
      {col.top?.slice(0, 5).map((t) => (
        <li key={t.value}>
          <span className="tv-name" title={t.value}>
            {t.value}
          </span>
          <span className="meter" aria-hidden>
            <span style={{ width: `${(t.count / max) * 100}%` }} />
          </span>
          <span className="tv-count">{compact(t.count)}</span>
        </li>
      ))}
    </ul>
  )
}
