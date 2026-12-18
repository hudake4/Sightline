// What clicking a mark on a dashboard card does (#59). Shared so the workspace reader and the dashboard agree on the values.

/**
 * `filter` sets a dashboard filter from the clicked mark, so every other card from the same file follows it; `highlight`
 * marks the matching marks on the cards from the same file without filtering anything; `off` makes the card ignore clicks.
 * A card with none of these follows the dashboard's "Click a mark to filter other charts" switch, which is how every card
 * behaved before cards had a setting of their own.
 */
export type ClickAction = 'filter' | 'highlight' | 'off'

export const CLICK_ACTIONS: readonly ClickAction[] = ['filter', 'highlight', 'off']

/** A saved click action if it is one this version knows, else undefined (so a card falls back to the dashboard switch). */
export function cleanClickAction(raw: unknown): ClickAction | undefined {
  return CLICK_ACTIONS.find((a) => a === raw)
}

/** What a click on a card does now: the card's own setting, else what the dashboard switch says. */
export function effectiveClick(own: ClickAction | undefined, dashboardSwitch: boolean): ClickAction {
  return own ?? (dashboardSwitch ? 'filter' : 'off')
}
