import { useState } from 'react'

export { isSuperseded } from '../../../shared/queryChannel.ts'

let seq = 0

/**
 * A name that is unique to this component instance, for `window.sightline.chart(spec, channel)` and friends: a new
 * request on the channel interrupts the previous one in the main process (see src/main/queryChannels.ts).
 */
export function useQueryChannel(prefix: string): string {
  return useState(() => `${prefix}-${++seq}`)[0]
}
