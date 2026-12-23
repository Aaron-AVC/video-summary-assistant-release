import type { AskVideoAnswer, VideoAnalysis } from "@/features/analysis/lib/analysis-schema"
import { persistedLegacyAnalysisToVideoAnalysis } from "@/features/analysis/lib/analysis-compat"
import { compareChapters } from "@/features/analysis/lib/normalize-video-analysis"
import {
  VIDEO_ANALYSIS_PROMPT_VERSION,
  VIDEO_ANALYSIS_SCHEMA_VERSION
} from "@/features/analysis/lib/analysis-schema"
import { isDocumentKey } from "@/features/transcript/lib/document"
import type { TranscriptCue } from "@/features/transcript/lib/transcript-schema"
import type { AnalysisCacheEntity, AnalysisRunEntity, SegmentSummaryEntity } from "@/lib/schemas/persistence"

/** Bump when the canonical cue serialization changes. */
export const TRANSCRIPT_FINGERPRINT_VERSION = 2
export const VIDEO_QA_SCHEMA_VERSION = 1
export const VIDEO_QA_PROMPT_VERSION = "video-qa-v6"

type CacheOwner = {
  contentKey: string
  localSourceId?: string
  platform?: "youtube" | "bilibili" | null
  videoId?: string | null
  partId?: string | null
}

export type AnalysisCacheIdentityInput = CacheOwner & {
  transcriptFingerprint: string
  schemaVersion?: number
  promptVersion?: string
  providerProfileId: string
  baseUrl: string
  model: string
}

export type QaCacheIdentityInput = CacheOwner & {
  transcriptFingerprint: string
  analysisRunId: string
  providerProfileId: string
  baseUrl: string
  model: string
  question: string
  conversationContextFingerprint?: string | null
  contextFingerprint?: string | null
  schemaVersion?: number
  promptVersion?: string
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, canonicalize(child)])
    )
  }
  return value
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value))
}

export function normalizeCacheBaseUrl(baseUrl: string): string {
  const parsed = new URL(baseUrl.trim())
  parsed.protocol = parsed.protocol.toLowerCase()
  parsed.hostname = parsed.hostname.toLowerCase()
  parsed.hash = ""
  parsed.search = ""
  parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/"
  return parsed.toString().replace(/\/$/, "")
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input)
  )
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

function normalizeCue(cue: TranscriptCue) {
  return {
    startSec: Number(cue.startSec),
    endSec: Number(cue.endSec),
    text: cue.text
  }
}

export function canonicalTranscriptCues(cues: TranscriptCue[]) {
  return cues.map(normalizeCue)
}

export async function computeTranscriptFingerprint(cues: TranscriptCue[]): Promise<string> {
  return sha256Hex(canonicalJson({
    version: TRANSCRIPT_FINGERPRINT_VERSION,
    cues: canonicalTranscriptCues(cues)
  }))
}

export function isLocalSourceId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value !== "platform" && value.trim() === value
}

export function hasDocumentEvidence(input: CacheOwner & { transcriptFingerprint?: string | null }): boolean {
  return isDocumentKey(input.contentKey) && isLocalSourceId(input.localSourceId)
    && input.platform == null && input.videoId == null && input.partId == null
    && typeof input.transcriptFingerprint === "string" && input.transcriptFingerprint.trim().length > 0
}

function localCacheSource(input: AnalysisCacheIdentityInput | QaCacheIdentityInput) {
  if (input.contentKey.startsWith("document:") && !hasDocumentEvidence(input)) {
    throw new Error("Invalid document evidence.")
  }
  const { localSourceId } = input
  if (localSourceId !== undefined && !isLocalSourceId(localSourceId)) throw new Error("Invalid local source.")
  return localSourceId === undefined ? {} : { source: { version: 1, localSourceId } }
}

export function buildAnalysisCacheIdentity(input: AnalysisCacheIdentityInput) {
  return {
    ...localCacheSource(input),
    contentKey: input.contentKey,
    transcriptFingerprint: input.transcriptFingerprint,
    schemaVersion: input.schemaVersion ?? VIDEO_ANALYSIS_SCHEMA_VERSION,
    promptVersion: input.promptVersion ?? VIDEO_ANALYSIS_PROMPT_VERSION,
    providerProfileId: input.providerProfileId,
    baseUrl: normalizeCacheBaseUrl(input.baseUrl),
    model: input.model.trim()
  }
}

export async function computeAnalysisCacheKey(input: AnalysisCacheIdentityInput): Promise<string> {
  return sha256Hex(canonicalJson(buildAnalysisCacheIdentity(input)))
}

export type ExactAnalysisIdentity = CacheOwner & {
  transcriptFingerprint: string | null | undefined
  providerProfileId: string | null | undefined
  baseUrl: string | null | undefined
  model: string | null | undefined
  analysisSchemaVersion: number | null | undefined
  analysisPromptVersion: string | null | undefined
}

export function isExactCurrentAnalysis(
  analysis: ExactAnalysisIdentity | null | undefined,
  current: ExactAnalysisIdentity | null | undefined,
) {
  if (!analysis || !current) return false
  if (analysis.contentKey !== current.contentKey) return false
  if (current.contentKey.startsWith("document:") && (!hasDocumentEvidence(current) || !hasDocumentEvidence(analysis))) return false
  if (analysis.localSourceId !== current.localSourceId) return false
  if (current.localSourceId !== undefined && (!isLocalSourceId(current.localSourceId) || !current.transcriptFingerprint)) return false
  if (analysis.transcriptFingerprint !== current.transcriptFingerprint) return false
  if (analysis.providerProfileId !== current.providerProfileId) return false
  if (analysis.model?.trim() !== current.model?.trim()) return false
  if (analysis.analysisSchemaVersion !== current.analysisSchemaVersion) return false
  if (analysis.analysisPromptVersion !== current.analysisPromptVersion) return false
  if (!analysis.baseUrl || !current.baseUrl) return false
  return normalizeCacheBaseUrl(analysis.baseUrl) === normalizeCacheBaseUrl(current.baseUrl)
}

type AnalysisRunWithSegments = AnalysisRunEntity & { segments?: SegmentSummaryEntity[] }
export type AnalysisRunLookup = (id: string) => Promise<AnalysisRunWithSegments | null>

export function matchesChapterOwner(segment: SegmentSummaryEntity, run: AnalysisRunEntity) {
  if (segment.analysisRunId !== run.id || segment.videoId !== run.videoId) return false
  // Only legacy platform chapters can predate content keys.
  if (!segment.contentKey) return run.localSourceId === undefined && !isDocumentKey(run.contentKey)
  return segment.contentKey === (run.contentKey ?? `youtube:${run.videoId}`)
}

// Regenerating the same input reuses its cache key. Only the saved result
// identifies which run can supply chapters and follow-up conversation history.
export function matchesLocalAnalysisResult(
  cached: AnalysisCacheEntity, run: AnalysisRunEntity, segments: SegmentSummaryEntity[]
) {
  if (!cached.analysis || !cached.localSourceId || cached.analysisRunId !== run.id || run.status !== "completed" ||
    run.analysisCacheKey !== cached.cacheKey || run.localSourceId !== cached.localSourceId ||
    run.contentKey !== cached.contentKey || run.transcriptFingerprint !== cached.transcriptFingerprint ||
    run.videoId !== cached.videoId || run.platform !== cached.platform || run.partId !== cached.partId ||
    run.providerProfileId !== cached.providerProfileId || run.providerModel !== cached.providerModel ||
    run.providerBaseUrl !== cached.providerBaseUrl || run.analysisSchemaVersion !== cached.analysisSchemaVersion ||
    run.analysisPromptVersion !== cached.analysisPromptVersion || !segments.length ||
    !segments.every(segment => matchesChapterOwner(segment, run))) return false
  try {
    const saved = persistedLegacyAnalysisToVideoAnalysis(run, [...segments].sort(compareChapters))
    const analysis = { ...cached.analysis, chapters: [...cached.analysis.chapters].sort(compareChapters) }
    return canonicalJson(saved) === canonicalJson(analysis)
  } catch {
    return false
  }
}

function hasNullVideoIdentity(row: AnalysisCacheEntity | AnalysisRunEntity): boolean {
  return row.platform === null && row.videoId === null && row.partId === null
}

export async function matchesAnalysisCache(
  cached: AnalysisCacheEntity,
  current: ExactAnalysisIdentity,
  cacheKey: string,
  getAnalysisRunById?: AnalysisRunLookup,
): Promise<boolean> {
  if (!isExactCurrentAnalysis({
    localSourceId: cached.localSourceId,
    contentKey: cached.contentKey,
    platform: cached.platform,
    videoId: cached.videoId,
    partId: cached.partId,
    transcriptFingerprint: cached.transcriptFingerprint,
    providerProfileId: cached.providerProfileId,
    baseUrl: cached.providerBaseUrl,
    model: cached.providerModel,
    analysisSchemaVersion: cached.analysisSchemaVersion,
    analysisPromptVersion: cached.analysisPromptVersion,
  }, current)) return false
  const document = isDocumentKey(current.contentKey)
  if (document && !hasNullVideoIdentity(cached)) return false
  const local = current.localSourceId !== undefined
  if (!cached.analysisRunId || !getAnalysisRunById) return !local
  const run = await getAnalysisRunById(cached.analysisRunId)
  if (!run || run.id !== cached.analysisRunId || run.localSourceId !== current.localSourceId) return false
  if (!local) return true
  if (document && !hasNullVideoIdentity(run)) return false
  if (cached.analysis) {
    return cached.cacheKey === cacheKey && !!run.segments && matchesLocalAnalysisResult(cached, run, run.segments)
  }
  return cached.cacheKey === cacheKey && run.analysisCacheKey === cacheKey && run.status === "completed"
    && run.contentKey === current.contentKey && run.transcriptFingerprint === current.transcriptFingerprint
}

export function buildQaCacheIdentity(input: QaCacheIdentityInput) {
  const identity = {
    ...localCacheSource(input),
    contentKey: input.contentKey,
    transcriptFingerprint: input.transcriptFingerprint,
    analysisRunId: input.analysisRunId,
    providerProfileId: input.providerProfileId,
    baseUrl: normalizeCacheBaseUrl(input.baseUrl),
    model: input.model.trim(),
    question: input.question.trim(),
    schemaVersion: input.schemaVersion ?? VIDEO_QA_SCHEMA_VERSION,
    promptVersion: input.promptVersion ?? VIDEO_QA_PROMPT_VERSION
  }
  return {
    ...identity,
    ...(input.conversationContextFingerprint ? { conversationContextFingerprint: input.conversationContextFingerprint } : {}),
    ...(input.contextFingerprint ? { contextFingerprint: input.contextFingerprint } : {}),
  }
}

export async function computeQaCacheKey(input: QaCacheIdentityInput): Promise<string> {
  return sha256Hex(canonicalJson(buildQaCacheIdentity(input)))
}

export function isPersistedVideoAnalysis(value: unknown): value is VideoAnalysis {
  return Boolean(value && typeof value === "object" && "summary" in value && "chapters" in value)
}

export function isPersistedQaAnswer(value: unknown): value is AskVideoAnswer {
  return Boolean(value && typeof value === "object" && "answer" in value && "citations" in value)
}
