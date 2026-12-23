import {
  parseVideoAnalysis,
  type VideoAnalysis,
  type VideoAnalysisChapter,
  type VideoAnalysisKeyPoint
} from "@/features/analysis/lib/analysis-schema"
import { StructuredOutputError, type StructuredParseIssue } from "@/features/analysis/lib/parse-video-analysis"
import type { TranscriptCue } from "@/features/transcript/lib/transcript-schema"
import { getTranscriptBounds, overlapsCue } from "./transcript-time"

export { getTranscriptBounds }

export type VideoAnalysisNormalizationOptions = {
  transcriptCues: TranscriptCue[]
  durationSec?: number | null
}

type Bounds = {
  startSec: number
  endSec: number
}

// IndexedDB can return tied chapters in random UUID order. Use the same
// locale-independent order before generation is published and after reopen.
export function compareChapters(left: Bounds & { title: string }, right: Bounds & { title: string }) {
  return left.startSec - right.startSec || left.endSec - right.endSec ||
    (left.title < right.title ? -1 : left.title > right.title ? 1 : 0)
}

/**
 * Deterministic, semantic-preserving normalization after schema validation.
 * It never invents text, chapters, or timestamps for an untimed key point.
 */
export function normalizeVideoAnalysis(
  analysis: VideoAnalysis,
  options: VideoAnalysisNormalizationOptions
): VideoAnalysis {
  const bounds = getBounds(options.transcriptCues, options.durationSec)
  const evidenceCues = getEvidenceCues(options.transcriptCues, bounds)
  const chapters = dedupeChapters(
    analysis.chapters
      .map((chapter, index) => normalizeChapter(chapter, evidenceCues, `chapters.${index}`))
      .sort(compareChapters)
  )
  const keyPoints = dedupeKeyPoints(
    analysis.keyPoints.map((point, index) => normalizeKeyPoint(point, evidenceCues, `keyPoints.${index}`))
  )

  // The input schema guarantees non-empty arrays. Keep that invariant explicit
  // rather than silently synthesizing fallback content.
  return parseVideoAnalysis({
    summary: analysis.summary.trim(),
    keyPoints,
    chapters
  })
}

function getBounds(transcriptCues: TranscriptCue[], durationSec?: number | null): Bounds {
  const transcript = getTranscriptBounds(transcriptCues)
  const hasDuration = typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec >= 0
  const endSec = hasDuration ? Math.min(transcript.endSec, durationSec as number) : transcript.endSec
  return {
    startSec: Math.min(transcript.startSec, endSec),
    endSec: Math.max(0, endSec)
  }
}

function getEvidenceCues(transcriptCues: TranscriptCue[], bounds: Bounds): TranscriptCue[] {
  return transcriptCues
    .map((cue) => ({
      ...cue,
      startSec: Math.max(bounds.startSec, cue.startSec),
      endSec: Math.min(bounds.endSec, cue.endSec)
    }))
    .filter((cue) => cue.endSec > cue.startSec)
}

function normalizeChapter(
  chapter: VideoAnalysisChapter,
  transcriptCues: TranscriptCue[],
  path: string
): VideoAnalysisChapter {
  return {
    title: chapter.title.trim(),
    summary: chapter.summary.trim(),
    detail: chapter.detail.trim(),
    ...snapRangeToEvidence(chapter.startSec, chapter.endSec, transcriptCues, path)
  }
}

function normalizeKeyPoint(
  point: VideoAnalysisKeyPoint,
  transcriptCues: TranscriptCue[],
  path: string
): VideoAnalysisKeyPoint {
  if (point.startSec === undefined || point.endSec === undefined) {
    return { text: point.text.trim() }
  }
  return {
    text: point.text.trim(),
    ...snapRangeToEvidence(point.startSec, point.endSec, transcriptCues, path)
  }
}

function snapRangeToEvidence(
  startSec: number,
  endSec: number,
  transcriptCues: TranscriptCue[],
  path: string
) {
  const matches = transcriptCues.filter(cue => overlapsCue(cue, startSec, endSec))
  if (matches.length) {
    const snapped = getTranscriptBounds(matches)
    // Prefer boundaries covering each endpoint. For a partial overlap,
    // stop at the first or last matching cue inside the requested range.
    for (const cue of matches) {
      if (cue.startSec <= startSec) snapped.startSec = Math.max(snapped.startSec, cue.startSec)
      if (cue.endSec >= endSec) snapped.endSec = Math.min(snapped.endSec, cue.endSec)
    }
    return snapped
  }

  const issue: StructuredParseIssue = {
    path,
    message: "timestamp range does not overlap transcript evidence"
  }
  throw new StructuredOutputError(
    `Structured video analysis is not grounded in transcript evidence. ${path}: ${issue.message}`,
    [issue]
  )
}

function dedupeKeyPoints(points: VideoAnalysisKeyPoint[]) {
  const seen = new Set<string>()
  const timestamped: VideoAnalysisKeyPoint[] = []
  const untimed: VideoAnalysisKeyPoint[] = []
  for (const point of points) {
    const text = normalizeIdentityText(point.text)
    const range = point.startSec === undefined ? "untimed" : `${point.startSec}:${point.endSec}`
    const key = `${text}|${range}`
    if (seen.has(key)) continue
    seen.add(key)
    if (point.startSec === undefined) untimed.push(point)
    else timestamped.push(point)
  }
  timestamped.sort((left, right) => (left.startSec ?? 0) - (right.startSec ?? 0))
  return [...timestamped, ...untimed]
}

function dedupeChapters(chapters: VideoAnalysisChapter[]) {
  const seen = new Set<string>()
  return chapters.filter((chapter) => {
    const key = `${normalizeIdentityText(chapter.title)}|${chapter.startSec}:${chapter.endSec}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function normalizeIdentityText(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase()
}
