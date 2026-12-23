import type { TranscriptCue } from "@/features/transcript/lib/transcript-schema"

export function overlapsCue(cue: TranscriptCue, startSec: number, endSec: number) {
  if (cue.endSec <= cue.startSec || cue.endSec <= startSec) return false
  return startSec === endSec ? cue.startSec <= startSec : cue.startSec < endSec
}

export function getTranscriptBounds(cues: TranscriptCue[]) {
  if (cues.length === 0) return { startSec: 0, endSec: 0 }
  let { startSec, endSec } = cues[0]
  for (const cue of cues) {
    startSec = Math.min(startSec, cue.startSec)
    endSec = Math.max(endSec, cue.endSec)
  }
  return { startSec, endSec }
}
