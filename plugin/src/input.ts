// Gesture handling. Maps temple/ring events into app actions.
// Event surface (from SDK reference):
//   sysEvent.eventType:
//     0 (or undefined) = single click
//     1 = scroll/swipe up   (textEvent)
//     2 = scroll/swipe down (textEvent)
//     3 = double click
// Container with isEventCapture=1 receives the events. We use SUGG container.

import type { EvenHubEvent } from '@evenrealities/even_hub_sdk'

export type GestureAction =
  | 'pick_1'
  | 'pick_2'
  | 'pick_3'
  | 'cycle_mode'
  | 'manual_trigger'

// Triple-swipe-up within 800ms = manual trigger. SDK only exposes 4 raw
// gestures, no long-press, so we synthesise this composite gesture in
// userland by tracking recent swipe-up timestamps.
const TRIPLE_WINDOW_MS = 800
const upTimestamps: number[] = []

export function classify(event: EvenHubEvent): GestureAction | null {
  if (event.textEvent) {
    const t = event.textEvent.eventType ?? 0
    if (t === 1) {
      const now = Date.now()
      upTimestamps.push(now)
      // keep only swipes within the window
      while (upTimestamps.length && now - upTimestamps[0] > TRIPLE_WINDOW_MS) {
        upTimestamps.shift()
      }
      if (upTimestamps.length >= 3) {
        upTimestamps.length = 0
        return 'manual_trigger'
      }
      return 'pick_1'   // swipe up = top suggestion (or menu cursor up)
    }
    if (t === 2) return 'pick_3'   // swipe down = bottom suggestion
  }
  if (event.sysEvent) {
    const t = event.sysEvent.eventType ?? 0
    if (t === 0) return 'pick_2'           // single click = middle / select
    if (t === 3) return 'cycle_mode'       // double click = open menu / skip
  }
  return null
}
