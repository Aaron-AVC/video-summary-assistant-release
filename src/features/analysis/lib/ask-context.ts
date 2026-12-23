import type { VideoAnalysis } from "./analysis-schema"
import type { QaConversationContextMessage } from "./qa-conversation-context"
import { parseTimestamp } from "@/features/transcript/lib/parse-vtt"
import type { TranscriptCue } from "@/features/transcript/lib/transcript-schema"
export const ASK_CONTEXT_STRATEGY_VERSION = "ask-context-v1"

// Keep retrieval local. Adjacent Han pairs allow matching a term embedded in
// a sentence without a dictionary or an embedding service.
function terms(text: string): Set<string> {
  const words = text.toLowerCase().match(/\p{Script=Han}+|[\p{L}\p{N}]+/gu) ?? []
  const result = new Set<string>()
  for (const word of words) {
    if (/\p{Script=Han}/u.test(word)) {
      const chars = Array.from(word)
      for (let i = 1; i < chars.length; i++) result.add(chars[i - 1] + chars[i])
    } else if (word.length > 1 && !/^(what|when|who|how|why|where|which|does|did|this|that|the|of|was|is|in|it|and|to|for|video)$/.test(word)) {
      result.add(word)
    }
  }
  return result
}

// Match points independently unless the user actually expressed a range.
function timeWindows(question: string) {
  const matches = [...question.matchAll(/\b\d+(?::[0-5]\d){1,2}(?:\.\d+)?\b/g)]
  const windows = []
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i]
    const next = matches[i + 1]
    const first = parseTimestamp(start[0])
    const between = question.slice(start.index! + start[0].length, next?.index).trim()
    if (next && /^(-|–|—|~|至|到|to|through)$/i.test(between)) {
      const last = parseTimestamp(next[0])
      windows.push({ start: Math.min(first, last), end: Math.max(first, last) })
      i++
    } else {
      windows.push({ start: first, end: first })
    }
  }
  return windows
}

// Visit endpoints first, then bisect remaining cue ranges breadth-first.
// Even a short prefix of this order spans the whole requested interval.
function distributed(indices: number[]) {
  if (indices.length < 3) return indices
  const order = [indices[0], indices[indices.length - 1]]
  const ranges = [[1, indices.length - 1]]
  for (const [start, end] of ranges) {
    const mid = Math.floor((start + end) / 2)
    order.push(indices[mid])
    if (mid > start) ranges.push([start, mid])
    if (mid + 1 < end) ranges.push([mid + 1, end])
  }
  return order
}

function interleave(...lists: number[][]) {
  const order = new Set<number>()
  const length = Math.max(...lists.map(list => list.length))
  for (let i = 0; i < length; i++) {
    for (const list of lists) if (i < list.length) order.add(list[i])
  }
  return [...order]
}

function neighboring(indices: number[], length: number) {
  const order = new Set<number>()
  for (const index of indices) {
    order.add(index)
    if (index > 0) order.add(index - 1)
    if (index + 1 < length) order.add(index + 1)
  }
  return [...order]
}

function topicHits(cues: TranscriptCue[], question: string, previous: string) {
  const query = terms(question)
  const topic = terms(previous)
  return cues.map((cue, index) => {
    let score = 0
    for (const word of terms(cue.text)) {
      if (query.has(word)) score += 3
      if (topic.has(word)) score++
    }
    return { index, score }
  }).filter(hit => hit.score > 0).sort((a, b) => b.score - a.score).map(hit => hit.index)
}

export class AskTimeRangeError extends Error {}

export function rankAskCues(
  cues: TranscriptCue[], question: string, history: QaConversationContextMessage[], analysis?: VideoAnalysis | null,
  document = false,
) {
  const windows = timeWindows(question)
  if (windows.length) {
    const timed = new Set<number>()
    const targets = new Set<number>()
    for (const { start, end } of windows) {
      const matches = cues.flatMap((cue, index) => cue.endSec > start &&
        (start === end ? cue.startSec <= start : cue.startSec < end) ? [index] : [])
      if (!matches.length) throw new AskTimeRangeError("No transcript cues overlap a requested time. Check the timestamp.")
      targets.add(matches[0])
      for (const index of matches) timed.add(index)
    }
    const spread = distributed([...timed].sort((a, b) => a - b))
    const ranked = [...new Set([...targets, ...spread, ...neighboring(spread, cues.length)])]
    return { mode: "time" as const, ranked, required: targets.size }
  }

  const previous = [...history].reverse().find(message => message.role === "user")?.content ?? ""
  const hits = topicHits(cues, question, previous)
  const broad = /全片|全视频|整个|总结|概括|梳理|时间线|各章|对比|比较|区别|变化|脉络|始末|前后|\b(entire|whole|timeline|summary|summari[sz]e|compare|contrast|across|chapters|overview|throughout|differences?|chronology)\b/i
  const wholeDocument = document && /全文|全篇|整篇|整份/.test(question)
  if (hits.length && !wholeDocument && !broad.test(question)) {
    return { mode: "local" as const, ranked: neighboring(hits, cues.length), required: 1 }
  }

  // Reuse the current analysis as a map of the full transcript. Anchors are
  // hints only: the final evidence is always the original timed cue.
  const anchors = [...(analysis?.chapters ?? []), ...(analysis?.keyPoints ?? [])]
    .map(({ startSec }) => startSec === undefined ? -1 : cues.findIndex(cue => cue.endSec > startSec))
    .filter(index => index >= 0)
  const spread = distributed(cues.map((_, index) => index))
  const ranked = [...new Set([...spread.slice(0, 2), ...interleave(spread, anchors, neighboring(hits, cues.length))])]
  return { mode: "overview" as const, ranked, required: 1 }
}
