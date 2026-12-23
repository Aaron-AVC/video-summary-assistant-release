import type { VideoAnalysis } from "@/features/analysis/lib/analysis-schema"
import type { TranscriptSegment } from "@/features/platform/types"
import { hasDocumentEvidence } from "@/lib/persistence/cache-identity"
import type { KnowledgeItemEntity } from "@/lib/schemas/persistence"

/**
 * The target and both evidence sections carry independent identities.
 * Knowledge belongs to the video or part across transcript revisions.
 *
 * The formatter is byte-deterministic: it never reads the wall clock, so the
 * same runtime source and the same section selection always produce identical
 * text for both Copy and Download.
 */

type MarkdownEvidence = {
  localSourceId?: string
  transcriptFingerprint?: string | null
}

export type MarkdownExportIdentity = MarkdownEvidence & {
  /** Pin the displayed historical run when exporting from Records. */
  analysisRunId?: string | null
  sourceLabel?: string | null
  contentKey: string
  platform: "youtube" | "bilibili" | null
  videoId: string | null
  partId?: string | null
}

export type MarkdownExportAnalysisSource = MarkdownEvidence & {
  contentKey: string | null
  analysis: VideoAnalysis
  analysisRunId: string | null
  lastAnalyzedAt: string | null
}

export type MarkdownExportTranscriptSource = MarkdownEvidence & {
  contentKey: string | null
  cues: TranscriptSegment[]
}

export type MarkdownExportKnowledgeSource = {
  contentKey: string | null
  items: KnowledgeItemEntity[]
}

export type MarkdownExportSections = {
  analysis: boolean
  transcript: boolean
  knowledge: boolean
}

export type MarkdownExportSectionId = "analysis" | "transcript" | "knowledge"

export type MarkdownExportAvailability = Record<MarkdownExportSectionId, boolean>

export const DEFAULT_MARKDOWN_EXPORT_SECTIONS: MarkdownExportSections = Object.freeze({
  analysis: true,
  transcript: true,
  knowledge: true,
})

export type MarkdownExportRequest = {
  identity: MarkdownExportIdentity
  /**
   * Authoritative runtime title only. The formatter falls back to the identity,
   * never to a displayed analysis/history title.
   */
  title: string | null
  /** Authoritative runtime author only. Never derived from another feature. */
  author: string | null
  canonicalUrl: string | null
  analysis: MarkdownExportAnalysisSource | null
  transcript: MarkdownExportTranscriptSource | null
  knowledge: MarkdownExportKnowledgeSource | null
  sections: MarkdownExportSections
}

export type MarkdownExportResult = {
  markdown: string
  filename: string
  includedSections: MarkdownExportSectionId[]
}

export type MarkdownExportAvailabilityInput = {
  identity: MarkdownExportIdentity
  analysis: MarkdownExportAnalysisSource | null
  transcript: MarkdownExportTranscriptSource | null
  knowledge: MarkdownExportKnowledgeSource | null
}

const FILENAME_MAX_LENGTH = 80
const DOCUMENT_LABEL = "Standalone transcript"

/**
 * Whole-second timestamps without locale formatting, so the exported file is
 * stable regardless of the UI locale.
 */
export function formatExportTimestamp(timestampSeconds: number): string {
  const totalSeconds = Math.max(0, Math.round(timestampSeconds))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}

function formatPoint(timestampSeconds: number): string {
  return formatExportTimestamp(timestampSeconds)
}

function formatRange(startSec: number, endSec: number): string {
  return `${formatExportTimestamp(startSec)} – ${formatExportTimestamp(endSec)}`
}

function matchesIdentity(sourceContentKey: string | null, contentKey: string): boolean {
  return sourceContentKey !== null && sourceContentKey === contentKey
}

// Never fall back to legacy platform behavior for a malformed document.
function isDocumentTarget(identity: MarkdownExportIdentity): boolean {
  return identity.platform === null || identity.videoId === null || identity.contentKey.startsWith("document:")
}

function matchesEvidence(
  source: MarkdownExportAnalysisSource | MarkdownExportTranscriptSource,
  identity: MarkdownExportIdentity
): boolean {
  if (!matchesIdentity(source.contentKey, identity.contentKey)) return false
  if (source.localSourceId !== identity.localSourceId) return false
  const fingerprint = identity.transcriptFingerprint ?? null
  if (fingerprint !== (source.transcriptFingerprint ?? null)) return false
  if (isDocumentTarget(identity)) return hasDocumentEvidence(identity)
  // Only legacy platform exports can have two unknown fingerprints.
  if (fingerprint === null) return identity.localSourceId === undefined
  if (!fingerprint.trim()) return false
  return identity.localSourceId === undefined || identity.localSourceId.trim().length > 0
}

function oneLine(value: string): string {
  return value.replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim()
}

// Keep imported and model-generated prose literal, including GFM autolinks.
// Escape input ampersands before introducing any character references.
function literalText(value: string): string {
  return oneLine(value)
    .replace(/[\\`*_{}\[\]()#!|~$]/g, "\\$&")
    .replace(/^(\d{1,9}\. |[-+=]+(?: |$))/, marker => marker.replace(/[.+=-]/g, "\\$&"))
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/:(?=\/\/)/g, "&#58;")
    .replace(/\bwww\./gi, prefix => `${prefix.slice(0, 3)}&#46;`)
    .replace(/@/g, "&#64;")
}

function hasUsableCues(cues: TranscriptSegment[]): boolean {
  return cues.some((cue) => oneLine(cue.text).length > 0)
}

function exactKnowledgeItems(
  source: MarkdownExportKnowledgeSource | null,
  identity: MarkdownExportIdentity
): KnowledgeItemEntity[] {
  if (source === null || isDocumentTarget(identity) || !matchesIdentity(source.contentKey, identity.contentKey)) return []
  return source.items.filter((item) => item.contentKey === identity.contentKey)
}

function isAnalysisAvailable(
  source: MarkdownExportAnalysisSource | null,
  identity: MarkdownExportIdentity
): boolean {
  return (
    source !== null &&
    source.analysis !== null &&
    (identity.analysisRunId == null || identity.analysisRunId === source.analysisRunId) &&
    matchesEvidence(source, identity)
  )
}

function isTranscriptAvailable(
  source: MarkdownExportTranscriptSource | null,
  identity: MarkdownExportIdentity
): boolean {
  return (
    source !== null &&
    matchesEvidence(source, identity) &&
    hasUsableCues(source.cues)
  )
}

export function resolveMarkdownExportAvailability(
  input: MarkdownExportAvailabilityInput
): MarkdownExportAvailability {
  const { identity, analysis, transcript, knowledge } = input
  return {
    analysis: isAnalysisAvailable(analysis, identity),
    transcript: isTranscriptAvailable(transcript, identity),
    knowledge: exactKnowledgeItems(knowledge, identity).length > 0,
  }
}

function appendKeyPoints(lines: string[], analysis: VideoAnalysis): void {
  if (analysis.keyPoints.length === 0) return
  lines.push("## Key points")
  lines.push("")
  for (const keyPoint of analysis.keyPoints) {
    const text = literalText(keyPoint.text)
    if (!text) continue
    if (keyPoint.startSec !== undefined && keyPoint.endSec !== undefined) {
      lines.push(`- **${formatRange(keyPoint.startSec, keyPoint.endSec)}** — ${text}`)
    } else {
      lines.push(`- ${text}`)
    }
  }
  lines.push("")
}

function appendChapters(lines: string[], analysis: VideoAnalysis): void {
  if (analysis.chapters.length === 0) return
  lines.push("## Chapters")
  lines.push("")
  for (const chapter of analysis.chapters) {
    lines.push(`### ${formatRange(chapter.startSec, chapter.endSec)} ${literalText(chapter.title)}`)
    lines.push("")
    lines.push(literalText(chapter.summary))
    lines.push("")
    lines.push(literalText(chapter.detail))
    lines.push("")
  }
}

function appendTranscript(lines: string[], cues: TranscriptSegment[]): void {
  lines.push("## Transcript")
  lines.push("")
  for (const cue of cues) {
    const text = literalText(cue.text)
    if (!text) continue
    lines.push(`- **[${formatRange(cue.startSec, cue.endSec)}]** ${text}`)
  }
  lines.push("")
}

/**
 * Deterministic ordering: anchored items by timestamp, then unanchored items,
 * with creation time and id as stable tie-breakers.
 */
function orderKnowledge(items: KnowledgeItemEntity[]): KnowledgeItemEntity[] {
  return [...items].sort((left, right) => {
    const leftAnchor = left.startSec === null ? Number.POSITIVE_INFINITY : left.startSec
    const rightAnchor = right.startSec === null ? Number.POSITIVE_INFINITY : right.startSec
    if (leftAnchor !== rightAnchor) return leftAnchor - rightAnchor
    if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? -1 : 1
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
  })
}

/**
 * A single point when start and end coincide (or no end exists), the full range
 * otherwise, and no anchor at all for an unanchored item.
 */
function knowledgeAnchor(item: KnowledgeItemEntity): string | null {
  if (item.startSec === null) return null
  if (item.endSec === null || item.endSec === item.startSec) {
    return formatPoint(item.startSec)
  }
  return formatRange(item.startSec, item.endSec)
}

function knowledgeLine(item: KnowledgeItemEntity): string {
  const label = item.kind === "bookmark" ? "Bookmark" : "Note"
  const text = item.kind === "note" && item.text !== null ? literalText(item.text) : ""
  const anchor = knowledgeAnchor(item)

  if (anchor === null) {
    return text ? `- **${label}** — ${text}` : `- **${label}**`
  }
  return text ? `- **${label}** at ${anchor} — ${text}` : `- **${label}** at ${anchor}`
}

function appendKnowledge(lines: string[], items: KnowledgeItemEntity[]): void {
  if (items.length === 0) return
  lines.push("## Bookmarks and notes")
  lines.push("")
  lines.push("Saved for this video or part across subtitle sources.")
  lines.push("")
  for (const item of orderKnowledge(items)) {
    lines.push(knowledgeLine(item))
  }
  lines.push("")
}

function sanitizeSegment(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\-\s]+/, "")
    .replace(/[.\-\s]+$/, "")
}

/**
 * Stable, filesystem-safe name that keeps CJK characters and always preserves
 * the video identity suffix, so Bilibili `p1` and `p2` can never collide even
 * when their titles do.
 */
export function sanitizeMarkdownFilename(
  title: string,
  identity: MarkdownExportIdentity
): string {
  if (isDocumentTarget(identity)) {
    const base = sanitizeSegment(title.slice(0, FILENAME_MAX_LENGTH)) || DOCUMENT_LABEL
    return `${base}.md`
  }
  const suffixSource = identity.partId
    ? `${identity.videoId}-p${identity.partId}`
    : identity.videoId
  const suffix = sanitizeSegment(suffixSource)
  const reserved = suffix ? suffix.length + 3 : 0
  const maxBase = Math.max(1, FILENAME_MAX_LENGTH - reserved)
  const baseSource = sanitizeSegment(title) || sanitizeSegment(identity.videoId) || "video"
  const base = baseSource.slice(0, maxBase).trim()
  const combined = suffix ? `${base} [${suffix}]` : base
  return `${combined}.md`
}

function appendHeader(lines: string[], request: MarkdownExportRequest): void {
  const { identity } = request
  const title = oneLine(request.title ?? "")
  const label = literalText(identity.sourceLabel ?? "")
  if (isDocumentTarget(identity)) {
    lines.push(`# ${literalText(title || DOCUMENT_LABEL)}`, "")
    lines.push(`- Source: ${DOCUMENT_LABEL}${label ? ` — ${label}` : ""}`)
    lines.push("- Timeline: Subtitle timestamps", "")
    return
  }

  lines.push(`# ${literalText(title || identity.videoId || identity.contentKey)}`, "")
  lines.push(`- Platform: ${identity.platform === "bilibili" ? "Bilibili" : "YouTube"}`)
  const local = identity.localSourceId !== undefined
  const source = local ? "Local subtitles" : "Platform subtitles"
  lines.push(`- Source: ${source}${label ? ` — ${label}` : ""}`)
  lines.push(local ? "- Timeline: Subtitle timestamps" : "- Timeline: Video timestamps")
  lines.push(`- Video ID: ${literalText(identity.videoId)}`)
  if (identity.partId != null) lines.push(`- Part: ${literalText(identity.partId)}`)
  const key = oneLine(identity.contentKey)
  lines.push(`- Content key: ${key.includes("`") ? literalText(key) : `\`${key}\``}`)
  const author = literalText(request.author ?? "")
  if (author) lines.push(`- Author: ${author}`)
  if (request.canonicalUrl && /^https?:\/\/[\w./?&=%:+-]+$/i.test(request.canonicalUrl)) {
    lines.push(`- URL: ${request.canonicalUrl}`)
  }
  lines.push("")
}

export function buildMarkdownExport(request: MarkdownExportRequest): MarkdownExportResult {
  const { identity, sections } = request
  const includedSections: MarkdownExportSectionId[] = []
  const lines: string[] = []
  appendHeader(lines, request)

  const analysis = request.analysis
  if (sections.analysis && analysis !== null && isAnalysisAvailable(analysis, identity)) {
    lines.push("## Summary")
    lines.push("")
    lines.push(literalText(analysis.analysis.summary))
    lines.push("")
    appendKeyPoints(lines, analysis.analysis)
    appendChapters(lines, analysis.analysis)
    includedSections.push("analysis")
  }

  const transcript = request.transcript
  if (sections.transcript && transcript !== null && isTranscriptAvailable(transcript, identity)) {
    appendTranscript(lines, transcript.cues)
    includedSections.push("transcript")
  }

  const knowledgeItems = exactKnowledgeItems(request.knowledge, identity)
  if (sections.knowledge && knowledgeItems.length > 0) {
    appendKnowledge(lines, knowledgeItems)
    includedSections.push("knowledge")
  }

  const markdown = `${lines.join("\n").trimEnd()}\n`

  return {
    markdown,
    filename: sanitizeMarkdownFilename(request.title ?? "", identity),
    includedSections,
  }
}
