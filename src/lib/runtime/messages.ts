import * as z from "zod"

import type {
  ActiveVideoContext,
  VideoIdentity,
  VideoInfo,
  VideoTranscript,
} from "@/features/platform/types"
import type {
  YouTubeLivePlayerState,
  YouTubeTimedtextCandidate,
} from "@/features/platform/youtube/youtube-live-state"
import { youtubeTerminalReason, type YouTubeTerminalReason } from "@/features/transcript/lib/transcript-schema"
import { isAllowedBilibiliTransport } from "@/features/platform/bilibili/bilibili-transport-policy"
import { MAX_TRANSCRIPT_CUES } from "@/lib/schemas/container-limits"

export const RUNTIME_MESSAGE_NAMESPACE = "video-summary-assistant/runtime"

export const GET_ACTIVE_VIDEO_CONTEXT = "get-active-video-context"
export const OPEN_SIDEPANEL = "open-sidepanel"
export const ANALYZE_VIDEO = "analyze-video"
export const JUMP_TO_TIMESTAMP = "jump-to-timestamp"
export const FETCH_VIDEO_TRANSCRIPT = "fetch-video-transcript"
export const CANCEL_VIDEO_TRANSCRIPT = "cancel-video-transcript"
export const GET_DIAGNOSTIC_LOGGING = "get-diagnostic-logging"
export const READ_YOUTUBE_LIVE_PLAYER_STATE = "read-youtube-live-player-state"
export const REFRESH_YOUTUBE_CAPTION_RESOURCE = "refresh-youtube-caption-resource"
export const FETCH_BILIBILI_RESOURCE = "fetch-bilibili-resource"
export const CANCEL_BILIBILI_RESOURCE = "cancel-bilibili-resource"
export const CONTENT_VIDEO_CONTEXT_CHANGED = "content-video-context-changed"
export const ACTIVE_VIDEO_CONTEXT_CHANGED = "active-video-context-changed"
export const SET_VIDEO_PAGE_ACTIVITY = "set-video-page-activity"

export type ContentVideoContextChangedMessage = {
  channel: typeof RUNTIME_MESSAGE_NAMESPACE
  type: typeof CONTENT_VIDEO_CONTEXT_CHANGED
  context: ActiveVideoContext
}

export type ActiveVideoContextChangedMessage = {
  channel: typeof RUNTIME_MESSAGE_NAMESPACE
  type: typeof ACTIVE_VIDEO_CONTEXT_CHANGED
  tabId: number
  context: ActiveVideoContext
}

export type VideoTarget = { windowId: number; tabId: number; pageUrl: string; generation: number }

export type TranscriptRequest = Partial<VideoTarget> & {
  channel: typeof RUNTIME_MESSAGE_NAMESPACE
  type: typeof FETCH_VIDEO_TRANSCRIPT
  tabId: number
  identity: VideoIdentity
  requestId: string
  deadlineAt: number
  cachedTranscript?: VideoTranscript
}

export function cancelTranscriptMessage({ tabId, requestId }: Pick<TranscriptRequest, "tabId" | "requestId">) {
  return { channel: RUNTIME_MESSAGE_NAMESPACE, type: CANCEL_VIDEO_TRANSCRIPT, tabId, requestId } as const
}

type TranscriptCancellation = ReturnType<typeof cancelTranscriptMessage>

export type BilibiliTranscriptErrorCode =
  | "bilibili_login_required"
  | "bilibili_access_denied"
  | "bilibili_rate_limited"
  | "bilibili_retry_cooldown_active"
  | "subtitle_login_required"
  | "subtitle_access_denied"

export type RuntimeTranscriptErrorCode = YouTubeTerminalReason | BilibiliTranscriptErrorCode

export function cancelBilibiliResourceMessage(resourceId: string) {
  return {
    channel: RUNTIME_MESSAGE_NAMESPACE,
    type: CANCEL_BILIBILI_RESOURCE,
    resourceId,
  } as const
}

export type RuntimeRequestMessage =
  | TranscriptCancellation
  | {
      channel: typeof RUNTIME_MESSAGE_NAMESPACE
      type: typeof CANCEL_BILIBILI_RESOURCE
      resourceId: string
    }
  | { channel: typeof RUNTIME_MESSAGE_NAMESPACE; type: typeof GET_ACTIVE_VIDEO_CONTEXT } & Partial<VideoTarget>
  | { channel: typeof RUNTIME_MESSAGE_NAMESPACE; type: typeof GET_DIAGNOSTIC_LOGGING }
  | { channel: typeof RUNTIME_MESSAGE_NAMESPACE; type: typeof OPEN_SIDEPANEL } & Partial<VideoTarget>
  | { channel: typeof RUNTIME_MESSAGE_NAMESPACE; type: typeof ANALYZE_VIDEO } & Partial<VideoTarget>
  | {
      channel: typeof RUNTIME_MESSAGE_NAMESPACE
      type: typeof JUMP_TO_TIMESTAMP
      openVideo?: boolean
      identity: VideoIdentity
      timestampSeconds: number
    } & Partial<VideoTarget>
  | TranscriptRequest
  | {
      channel: typeof RUNTIME_MESSAGE_NAMESPACE
      type: typeof READ_YOUTUBE_LIVE_PLAYER_STATE
      videoId: string
    }
  | {
      channel: typeof RUNTIME_MESSAGE_NAMESPACE
      type: typeof REFRESH_YOUTUBE_CAPTION_RESOURCE
      videoId: string
      previousStartTime: number
    }
  | {
      channel: typeof RUNTIME_MESSAGE_NAMESPACE
      type: typeof FETCH_BILIBILI_RESOURCE
      url: string
      pageUrl: string
      requestId?: string
      resourceId?: string
      deadlineAt?: number
    }

export type DiagnosticLoggingResponseMessage =
  | { ok: true; type: typeof GET_DIAGNOSTIC_LOGGING; tabId: number | null; enabled: boolean }
  | { ok: false; type: typeof GET_DIAGNOSTIC_LOGGING; tabId: number | null; enabled: false }

export type RuntimeResponseMessage =
  | { ok: true; type: typeof GET_ACTIVE_VIDEO_CONTEXT; tabId: number | null; context: ActiveVideoContext }
  | { ok: true; type: typeof OPEN_SIDEPANEL; tabId: number | null; opened: boolean }
  | {
      ok: true
      type: typeof ANALYZE_VIDEO
      tabId: number | null
      context: ActiveVideoContext
      accepted: boolean
    }
  | {
      ok: true
      type: typeof JUMP_TO_TIMESTAMP
      tabId: number | null
      timestampSeconds: number
      jumped: boolean
      openedNewTab: boolean
    }
  | {
      ok: true
      type: typeof FETCH_VIDEO_TRANSCRIPT
      tabId: number | null
      video: VideoInfo
      transcript: VideoTranscript
    }
  | {
      ok: true
      type: typeof READ_YOUTUBE_LIVE_PLAYER_STATE
      tabId: number | null
      playerState: YouTubeLivePlayerState | null
    }
  | {
      ok: true
      type: typeof REFRESH_YOUTUBE_CAPTION_RESOURCE
      tabId: number | null
      candidate: YouTubeTimedtextCandidate | null
    }
  | {
      ok: true
      type: typeof FETCH_BILIBILI_RESOURCE
      tabId: number | null
      status: number
      body: string
      encoding: "utf8" | "base64"
      retryAfter?: string
    }
  | {
      ok: false
      type:
        | typeof GET_ACTIVE_VIDEO_CONTEXT
        | typeof OPEN_SIDEPANEL
        | typeof ANALYZE_VIDEO
        | typeof JUMP_TO_TIMESTAMP
        | typeof FETCH_VIDEO_TRANSCRIPT
        | typeof READ_YOUTUBE_LIVE_PLAYER_STATE
        | typeof FETCH_BILIBILI_RESOURCE
        | typeof REFRESH_YOUTUBE_CAPTION_RESOURCE
      error: string
      errorCode?: RuntimeTranscriptErrorCode
      httpStatus?: number
      tabId: number | null
    }

export type ContentScriptRequestMessage =
  | TranscriptCancellation
  | { channel: typeof RUNTIME_MESSAGE_NAMESPACE; type: typeof SET_VIDEO_PAGE_ACTIVITY; active: boolean; revision: number }
  | { channel: typeof RUNTIME_MESSAGE_NAMESPACE; type: typeof GET_ACTIVE_VIDEO_CONTEXT }
  | {
      channel: typeof RUNTIME_MESSAGE_NAMESPACE
      type: typeof JUMP_TO_TIMESTAMP
      identity: VideoIdentity
      timestampSeconds: number
    }
  | TranscriptRequest

export type ContentScriptResponseMessage =
  | { ok: true; type: typeof GET_ACTIVE_VIDEO_CONTEXT; context: ActiveVideoContext }
  | { ok: true; type: typeof JUMP_TO_TIMESTAMP; timestampSeconds: number; jumped: boolean }
  | {
      ok: true
      type: typeof FETCH_VIDEO_TRANSCRIPT
      video: VideoInfo
      transcript: VideoTranscript
    }
  | {
      ok: false
      type: typeof GET_ACTIVE_VIDEO_CONTEXT | typeof JUMP_TO_TIMESTAMP | typeof FETCH_VIDEO_TRANSCRIPT
      error: string
      errorCode?: RuntimeTranscriptErrorCode
      httpStatus?: number
    }

const requestTypeSchema = z.enum([
  CANCEL_VIDEO_TRANSCRIPT,
  CANCEL_BILIBILI_RESOURCE,
  GET_ACTIVE_VIDEO_CONTEXT,
  GET_DIAGNOSTIC_LOGGING,
  OPEN_SIDEPANEL,
  ANALYZE_VIDEO,
  JUMP_TO_TIMESTAMP,
  FETCH_VIDEO_TRANSCRIPT,
  READ_YOUTUBE_LIVE_PLAYER_STATE,
  REFRESH_YOUTUBE_CAPTION_RESOURCE,
  FETCH_BILIBILI_RESOURCE,
])

export function isRuntimeRequestMessage(value: unknown): value is RuntimeRequestMessage {
  if (!(
    isRecord(value)
    && value.channel === RUNTIME_MESSAGE_NAMESPACE
    && requestTypeSchema.safeParse(value.type).success
  )) return false
  if (value.type === GET_DIAGNOSTIC_LOGGING) return Object.keys(value).length === 2
  const validId = typeof value.requestId === "string" && /^[\w-]{1,80}$/.test(value.requestId)
  if (value.type === FETCH_VIDEO_TRANSCRIPT || value.type === CANCEL_VIDEO_TRANSCRIPT) {
    if (typeof value.tabId !== "number" || !Number.isSafeInteger(value.tabId) || value.tabId < 0 || !validId) return false
    return value.type === CANCEL_VIDEO_TRANSCRIPT
      || (
        Number.isSafeInteger(value.deadlineAt)
        && videoIdentitySchema.safeParse(value.identity).success
        && (value.cachedTranscript === undefined || isValidCachedBilibiliTranscript(value.identity, value.cachedTranscript))
      )
  }
  const validResourceId = typeof value.resourceId === "string" && /^[\w-]{16,80}$/.test(value.resourceId)
  const validResourceDeadline = typeof value.deadlineAt === "number"
    && Number.isSafeInteger(value.deadlineAt)
    && value.deadlineAt > Date.now()
    && value.deadlineAt <= Date.now() + 45_000
  if (value.type === CANCEL_BILIBILI_RESOURCE) return validResourceId
    && Object.keys(value).every(key => ["channel", "type", "resourceId"].includes(key))
  if (value.type === FETCH_BILIBILI_RESOURCE) {
    const hasResourceId = value.resourceId !== undefined
    const hasDeadline = value.deadlineAt !== undefined
    const independent = hasResourceId || hasDeadline
    return isAllowedBilibiliTransport(value.url, value.pageUrl)
      && typeof value.pageUrl === "string"
      && (value.requestId === undefined || validId)
      && (independent || validId)
      && (!independent || (hasResourceId && hasDeadline && validResourceId && validResourceDeadline))
      && !(value.requestId !== undefined && independent)
  }
  if (value.type === READ_YOUTUBE_LIVE_PLAYER_STATE) {
    return typeof value.videoId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value.videoId)
  }
  if (value.type === REFRESH_YOUTUBE_CAPTION_RESOURCE) {
    return typeof value.videoId === "string"
      && /^[a-zA-Z0-9_-]{1,128}$/.test(value.videoId)
      && typeof value.previousStartTime === "number"
      && Number.isFinite(value.previousStartTime)
      && value.previousStartTime >= 0
  }
  return true
}

// Page-derived display/identity strings cross the runtime message boundary here.
// These limits bound message size at the earliest shared validator; they are
// safety ceilings, not platform business rules.
const MAX_ACTIVE_CONTEXT_VIDEO_ID_LENGTH = 128
const MAX_ACTIVE_CONTEXT_PART_ID_LENGTH = 16
const MAX_ACTIVE_CONTEXT_CONTENT_KEY_LENGTH = 256
const MAX_ACTIVE_CONTEXT_URL_LENGTH = 16_384
const MAX_ACTIVE_CONTEXT_TEXT_LENGTH = 4_096

// The declared ceiling is a UTF-16 code-unit budget: it has to match
// `String.prototype.length`, because that is what bounds the serialized payload
// and what the hardening spec states. `.max(limit)` keeps the schema's maximum
// length constraint, but on its own it is not enough: Zod measures `.max()` in
// Unicode code points, so it counts an astral character (for example an emoji
// surrogate pair) once while `String.prototype.length` reports two. The explicit
// `.refine(value => value.length <= limit)` additionally enforces the UTF-16
// code-unit ceiling, which makes the effective limit exact for every input,
// emoji-heavy page text included. Both checks run for a given value, so a string
// that exceeds either measure can report a `.max()` issue and a refinement issue
// at the same time; that duplicated issue is expected, not a short-circuit.
function boundedString(
  limit: number,
  configure: (schema: z.ZodString) => z.ZodString = (schema) => schema,
): z.ZodString {
  return configure(z.string())
    .max(limit)
    .refine((value) => value.length <= limit, {
      message: `String must be at most ${limit} UTF-16 code units.`,
    })
}

const activeVideoContextSchema = z.object({
  pageType: z.enum(["video", "unsupported"]),
  platform: z.enum(["youtube", "bilibili"]).nullable(),
  videoId: boundedString(MAX_ACTIVE_CONTEXT_VIDEO_ID_LENGTH, (schema) => schema.min(1)).nullable(),
  partId: boundedString(MAX_ACTIVE_CONTEXT_PART_ID_LENGTH, (schema) => schema.min(1)).nullable(),
  contentKey: boundedString(MAX_ACTIVE_CONTEXT_CONTENT_KEY_LENGTH, (schema) => schema.min(1)).nullable(),
  url: boundedString(MAX_ACTIVE_CONTEXT_URL_LENGTH),
  canonicalUrl: boundedString(MAX_ACTIVE_CONTEXT_URL_LENGTH, (schema) => schema.url()).nullable(),
  title: boundedString(MAX_ACTIVE_CONTEXT_TEXT_LENGTH, (schema) => schema.min(1)).nullable(),
  author: boundedString(MAX_ACTIVE_CONTEXT_TEXT_LENGTH).nullable(),
  timestampSeconds: z.number().finite().nonnegative(),
  isReady: z.boolean(),
  metadataErrorCode: z.enum([
    "metadata_fetch_failed",
    "metadata_api_rejected",
    "bilibili_session_restricted",
    "bilibili_login_required",
    "bilibili_access_denied",
    "bilibili_rate_limited",
    "bilibili_retry_cooldown_active",
    "current_part_cid_missing",
  ]).nullable().optional(),
}).superRefine((context, issueContext) => {
  if (context.platform === "bilibili") {
    const expected = context.videoId && context.partId
      ? `bilibili:${context.videoId}:p:${context.partId}`
      : null
    if (!expected || context.contentKey !== expected) {
      issueContext.addIssue({ code: "custom", path: ["contentKey"], message: "Bilibili context identity is inconsistent." })
    }
  } else if (context.platform === "youtube" && context.videoId && context.contentKey !== `youtube:${context.videoId}`) {
    issueContext.addIssue({ code: "custom", path: ["contentKey"], message: "YouTube context identity is inconsistent." })
  }
})

const contentVideoContextChangedSchema = z.object({
  channel: z.literal(RUNTIME_MESSAGE_NAMESPACE),
  type: z.literal(CONTENT_VIDEO_CONTEXT_CHANGED),
  context: activeVideoContextSchema,
})
const activeVideoContextChangedSchema = z.object({
  channel: z.literal(RUNTIME_MESSAGE_NAMESPACE),
  type: z.literal(ACTIVE_VIDEO_CONTEXT_CHANGED),
  tabId: z.number().int().nonnegative(),
  context: activeVideoContextSchema,
})

export function isContentVideoContextChangedMessage(
  value: unknown,
): value is ContentVideoContextChangedMessage {
  return contentVideoContextChangedSchema.safeParse(value).success
}

export function isActiveVideoContextChangedMessage(
  value: unknown,
): value is ActiveVideoContextChangedMessage {
  return activeVideoContextChangedSchema.safeParse(value).success
}

export function isContentScriptRequestMessage(value: unknown): value is ContentScriptRequestMessage {
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>
    if (record.channel === RUNTIME_MESSAGE_NAMESPACE && record.type === SET_VIDEO_PAGE_ACTIVITY) {
      return typeof record.active === "boolean"
        && typeof record.revision === "number" && Number.isSafeInteger(record.revision) && record.revision > 0
    }
  }
  if (!isRuntimeRequestMessage(value)) {
    return false
  }

  if (value.type === JUMP_TO_TIMESTAMP) {
    return videoIdentitySchema.safeParse(value.identity).success
      && typeof value.timestampSeconds === "number"
      && Number.isFinite(value.timestampSeconds)
  }

  return value.type === GET_ACTIVE_VIDEO_CONTEXT || value.type === FETCH_VIDEO_TRANSCRIPT || value.type === CANCEL_VIDEO_TRANSCRIPT
}

const tabIdSchema = z.number().int().nonnegative().nullable()
const videoPlatformSchema = z.enum(["youtube", "bilibili"])
const videoIdentitySchema = z.object({
  platform: videoPlatformSchema,
  videoId: z.string().min(1),
  partId: z.string().min(1).optional(),
  contentKey: z.string().min(1),
})
const videoInfoSchema = videoIdentitySchema.extend({
  title: z.string().min(1),
  author: z.string().nullable().optional(),
  durationSec: z.number().finite().nonnegative().nullable().optional(),
  thumbnailUrl: z.string().url().nullable().optional(),
  canonicalUrl: z.string().url(),
})
const transcriptSegmentSchema = z.object({
  startSec: z.number().finite().nonnegative(),
  endSec: z.number().finite().nonnegative(),
  text: z.string().trim().min(1),
}).refine((segment) => segment.endSec >= segment.startSec, {
  path: ["endSec"],
  message: "Transcript segment end must not precede its start.",
})
const youtubeLivePlayerStateSchema = z.object({
  videoId: z.string().min(1).max(128),
  title: z.string().nullable(),
  author: z.string().nullable(),
  captionTracks: z.array(z.object({
    languageCode: z.string().min(1).max(64),
    languageName: z.string().nullable(),
    displayName: z.string().nullable(),
    kind: z.string().nullable(),
    vssId: z.string().nullable(),
  })).max(100),
  subtitlesOn: z.boolean().nullable().optional(),
  currentCaptionTrack: z.object({
    languageCode: z.string().min(1).max(64),
    kind: z.string().max(512).nullable().optional(),
    vssId: z.string().max(512).nullable().optional(),
  }).nullable().optional(),
  timedtextCandidates: z.array(z.object({
    url: z.string().min(1).max(16_384),
    videoId: z.string().min(1).max(128),
    languageCode: z.string().min(1).max(64),
    format: z.string().max(32).nullable(),
    startTime: z.number().finite().nonnegative(),
  })).max(100),
})
const youtubeTimedtextCandidateSchema = z.object({
  responseStatus: z.literal([401, 403, 429]).optional(),
  url: z.string().min(1).max(16_384),
  videoId: z.string().min(1).max(128),
  languageCode: z.string().min(1).max(64),
  format: z.string().max(32).nullable(),
  startTime: z.number().finite().nonnegative(),
})
const videoTranscriptSchema = z.object({
  segments: z.array(transcriptSegmentSchema).max(MAX_TRANSCRIPT_CUES),
  language: z.string().nullable().optional(),
  source: z.enum(["manual", "auto", "unknown"]),
  bilibiliResourceKey: z.string().regex(/^[0-9a-f]{64}$/i).optional(),
  raw: z.object({
    format: z.literal("vtt"),
    text: z.string(),
    sourceUrl: z.string().url().nullable().optional(),
  }).optional(),
})
const cachedTranscriptSchema = videoTranscriptSchema.omit({ raw: true }).strict()

function isValidCachedBilibiliTranscript(identity: unknown, transcript: unknown): boolean {
  if (!isRecord(identity) || identity.platform !== "bilibili") return false
  const parsed = cachedTranscriptSchema.safeParse(transcript)
  if (!parsed.success) return false
  return Boolean(parsed.data.bilibiliResourceKey)
}
const runtimeResponseSuccessSchema = z.discriminatedUnion("type", [
  z.object({
    ok: z.literal(true), type: z.literal(GET_ACTIVE_VIDEO_CONTEXT), tabId: tabIdSchema,
    context: activeVideoContextSchema,
  }),
  z.object({
    ok: z.literal(true), type: z.literal(GET_DIAGNOSTIC_LOGGING), tabId: tabIdSchema,
    enabled: z.boolean(),
  }).strict(),
  z.object({
    ok: z.literal(true), type: z.literal(OPEN_SIDEPANEL), tabId: tabIdSchema,
    opened: z.boolean(),
  }),
  z.object({
    ok: z.literal(true), type: z.literal(ANALYZE_VIDEO), tabId: tabIdSchema,
    context: activeVideoContextSchema, accepted: z.boolean(),
  }),
  z.object({
    ok: z.literal(true), type: z.literal(JUMP_TO_TIMESTAMP), tabId: tabIdSchema,
    timestampSeconds: z.number().finite(), jumped: z.boolean(), openedNewTab: z.boolean(),
  }),
  z.object({
    ok: z.literal(true), type: z.literal(FETCH_VIDEO_TRANSCRIPT), tabId: tabIdSchema,
    video: videoInfoSchema, transcript: videoTranscriptSchema,
  }).superRefine((row, issueContext) => {
    if (row.transcript.bilibiliResourceKey && row.video.platform !== "bilibili") {
      issueContext.addIssue({
        code: "custom",
        path: ["transcript", "bilibiliResourceKey"],
        message: "A Bilibili resource key requires a Bilibili video.",
      })
    }
  }),
  z.object({
    ok: z.literal(true), type: z.literal(READ_YOUTUBE_LIVE_PLAYER_STATE), tabId: tabIdSchema,
    playerState: youtubeLivePlayerStateSchema.nullable(),
  }),
  z.object({
    ok: z.literal(true), type: z.literal(REFRESH_YOUTUBE_CAPTION_RESOURCE), tabId: tabIdSchema,
    candidate: youtubeTimedtextCandidateSchema.nullable(),
  }),
  z.object({
    ok: z.literal(true), type: z.literal(FETCH_BILIBILI_RESOURCE), tabId: tabIdSchema,
    status: z.number().int().min(100).max(599), body: z.string().max(12 * 1024 * 1024),
    encoding: z.enum(["utf8", "base64"]).default("utf8"),
    retryAfter: z.string().max(256).regex(/^[\x20-\x7e]*$/).optional(),
  }),
])
const runtimeResponseFailureSchema = z.union([
  z.object({
    ok: z.literal(false),
    type: z.enum([
      GET_ACTIVE_VIDEO_CONTEXT,
      OPEN_SIDEPANEL,
      ANALYZE_VIDEO,
      JUMP_TO_TIMESTAMP,
      FETCH_VIDEO_TRANSCRIPT,
      READ_YOUTUBE_LIVE_PLAYER_STATE,
      REFRESH_YOUTUBE_CAPTION_RESOURCE,
      FETCH_BILIBILI_RESOURCE,
    ]),
    error: z.string(),
    errorCode: z.enum([
      "youtube_access_denied",
      "youtube_rate_limited",
      "bilibili_login_required",
      "bilibili_access_denied",
      "bilibili_rate_limited",
      "bilibili_retry_cooldown_active",
      "subtitle_login_required",
      "subtitle_access_denied",
    ]).optional(),
    httpStatus: z.literal([401, 403, 429]).optional(),
    tabId: tabIdSchema.nullish(),
  }).refine(row => {
    if (row.errorCode === undefined) return row.httpStatus === undefined
    if (row.type !== FETCH_VIDEO_TRANSCRIPT) return false
    if (row.httpStatus === undefined) return row.errorCode !== "youtube_access_denied"
      && row.errorCode !== "youtube_rate_limited"
    if (row.errorCode === "youtube_access_denied" || row.errorCode === "youtube_rate_limited") {
      return row.errorCode === youtubeTerminalReason(row.httpStatus)
    }
    return true
  }),
  z.object({
    ok: z.literal(false),
    type: z.literal(GET_DIAGNOSTIC_LOGGING),
    tabId: tabIdSchema,
    enabled: z.literal(false),
  }).strict(),
])
const runtimeResponseMessageSchema = z.union([
  runtimeResponseSuccessSchema,
  runtimeResponseFailureSchema,
])

export type RuntimeMessageParseError = {
  ok: false
  type: "runtime-message-parse-error"
  error: string
  tabId: null
}

type RuntimeMessageResponse = RuntimeResponseMessage | DiagnosticLoggingResponseMessage

export function sendRuntimeMessage(
  message: Extract<RuntimeRequestMessage, { type: typeof GET_DIAGNOSTIC_LOGGING }>,
): Promise<DiagnosticLoggingResponseMessage | RuntimeMessageParseError>
export function sendRuntimeMessage(
  message: Exclude<RuntimeRequestMessage, { type: typeof GET_DIAGNOSTIC_LOGGING }>,
): Promise<RuntimeResponseMessage | RuntimeMessageParseError>
export async function sendRuntimeMessage(
  message: RuntimeRequestMessage,
): Promise<RuntimeMessageResponse | RuntimeMessageParseError> {
  let raw: unknown
  try {
    raw = await chrome.runtime.sendMessage(message)
  } catch (transportError) {
    return {
      ok: false,
      type: "runtime-message-parse-error",
      error: transportError instanceof Error
        ? transportError.message
        : "Runtime message transport failed.",
      tabId: null,
    }
  }

  const parsed = runtimeResponseMessageSchema.safeParse(raw)
  if (!parsed.success) {
    return {
      ok: false,
      type: "runtime-message-parse-error",
      error: `Runtime response failed validation: ${parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
        .join("; ")}`,
      tabId: null,
    }
  }
  return parsed.data as RuntimeMessageResponse
}

export function isRuntimeMessageParseError(value: unknown): value is RuntimeMessageParseError {
  return isRecord(value) && value.ok === false && value.type === "runtime-message-parse-error"
}

export function isYouTubeLivePlayerStateResponse(
  value: unknown,
): value is Extract<RuntimeResponseMessage, { type: typeof READ_YOUTUBE_LIVE_PLAYER_STATE }> {
  return runtimeResponseMessageSchema.safeParse(value).success
    && isRecord(value)
    && value.ok === true
    && value.type === READ_YOUTUBE_LIVE_PLAYER_STATE
}

export function isYouTubeCaptionResourceRefreshResponse(
  value: unknown,
): value is Extract<RuntimeResponseMessage, { type: typeof REFRESH_YOUTUBE_CAPTION_RESOURCE }> {
  return runtimeResponseMessageSchema.safeParse(value).success
    && isRecord(value)
    && value.ok === true
    && value.type === REFRESH_YOUTUBE_CAPTION_RESOURCE
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}
