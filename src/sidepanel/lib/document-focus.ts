import type { TranscriptSegment } from "@/features/platform/types"

export function documentCueIndex(
  segments: TranscriptSegment[],
  seconds: number,
  exactIndex?: number,
): number {
  if (!Number.isFinite(seconds) || seconds < 0) return -1
  if (exactIndex !== undefined && Number.isInteger(exactIndex)) {
    const cue = segments[exactIndex]
    if (cue && cue.startSec <= seconds && seconds < cue.endSec) return exactIndex
  }

  // Starts are nondecreasing. The first unexpired cue covers the time or follows a gap.
  return segments.findIndex(cue => cue.endSec > seconds)
}
