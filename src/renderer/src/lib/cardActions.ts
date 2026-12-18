import type { ClickAction } from '../../../shared/cardActions.ts'
import type { Filter } from '../../../shared/types'
import { isTextBlock } from './dashLayout.ts'
import type { DashItem } from './state.ts'

/** The dashboard list with one card's click action set (or, with `undefined`, cleared so the card follows the dashboard switch again). */
export function setClick(items: DashItem[], id: string, click: ClickAction | undefined): DashItem[] {
  return items.map((x) => {
    if (x.id !== id || isTextBlock(x)) return x
    const { click: _old, ...rest } = x
    return click === undefined ? rest : { ...rest, click }
  })
}

/** The marks a card has been asked to highlight: the filters its clicked mark implies, for the cards of one file. */
export interface Highlight {
  /** `sharedKey` of the file the marks belong to; only that file's cards react. */
  key: string
  /** The card that was clicked. */
  source: string
  filters: Filter[]
}

/** Whether two highlights are the same marks on the same card, so that clicking the mark again takes the highlight off. */
export function sameHighlight(a: Highlight | null, b: Highlight): boolean {
  return a !== null && a.key === b.key && a.source === b.source && JSON.stringify(a.filters) === JSON.stringify(b.filters)
}
