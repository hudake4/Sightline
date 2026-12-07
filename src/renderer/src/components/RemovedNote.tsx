import './refresh.css'

/**
 * Says which of a chart's fields the data no longer has (after Refresh, or a file that changed since the workspace was
 * saved). The chart is drawn from what is left; the names are quoted so one that looks like a sentence reads as a name.
 */
export function RemovedNote({ names, what }: { names: string[]; what: string }): React.JSX.Element {
  const one = names.length === 1
  return (
    <p className="removed-note" role="status">
      <span className="removed-mark">Not in the data anymore</span>
      <span>
        {what} used {one ? 'a column' : 'columns'} the file no longer has: <b>{names.map((n) => `"${n}"`).join(', ')}</b>. {one ? 'It is' : 'They are'} left out; the rest of the chart is unchanged.
      </span>
    </p>
  )
}
