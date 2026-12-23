import type { VideoInfo, VideoTranscript } from "@/features/platform/types"
import { TranscriptUnsupportedError } from "@/features/transcript/lib/transcript-schema"
import { translate, type AppLocale } from "@/lib/i18n/i18n"
import {
  FETCH_VIDEO_TRANSCRIPT,
  cancelTranscriptMessage,
  RUNTIME_MESSAGE_NAMESPACE,
  sendRuntimeMessage,
  type RuntimeMessageParseError,
  type RuntimeResponseMessage,
  type TranscriptRequest,
} from "@/lib/runtime/messages"

export class StaleTranscriptError extends Error {
  constructor() {
    super("The video part changed while captions were loading. Retry the current part.")
    this.name = "StaleTranscriptError"
  }
}

type TranscriptResponse = RuntimeResponseMessage | RuntimeMessageParseError

type LoadCurrentTranscriptOptions = Omit<TranscriptRequest, "channel" | "type"> & {
  locale?: AppLocale
  requestedContentKey: string
  isCurrent: () => boolean
  signal?: AbortSignal
  sendMessage?: (message: TranscriptRequest) => Promise<TranscriptResponse>
}

export type CurrentTranscriptResult = {
  video: VideoInfo
  transcript: VideoTranscript
}

export async function resolveCurrentTranscript({
  requestedContentKey,
  isCurrent,
  forceReload = false,
  sessionResult,
  loadCached,
  loadRemote,
}: {
  requestedContentKey: string
  isCurrent: () => boolean
  forceReload?: boolean
  sessionResult?: CurrentTranscriptResult | null
  loadCached?: () => Promise<CurrentTranscriptResult | null>
  loadRemote: () => Promise<CurrentTranscriptResult>
}): Promise<CurrentTranscriptResult> {
  if (
    !forceReload
    && sessionResult?.video.contentKey === requestedContentKey
    && sessionResult.transcript.segments.length > 0
  ) {
    return sessionResult
  }
  if (!forceReload && loadCached) {
    const cached = await loadCached()
    if (cached && isCurrent()) return cached
  }
  if (!isCurrent()) throw new StaleTranscriptError()
  return loadRemote()
}

export async function loadCurrentTranscript({
  locale = "en",
  requestedContentKey,
  tabId, windowId, pageUrl, generation,
  identity,
  requestId,
  deadlineAt,
  cachedTranscript,
  signal,
  isCurrent,
  sendMessage = sendRuntimeMessage,
}: LoadCurrentTranscriptOptions): Promise<CurrentTranscriptResult> {
  if (!isCurrent() || identity.contentKey !== requestedContentKey) throw new StaleTranscriptError()
  const { platform, videoId, partId, contentKey } = identity
  signal?.throwIfAborted()
  const cancel = () => {
    void chrome.runtime.sendMessage(cancelTranscriptMessage({ tabId, requestId })).catch(() => undefined)
  }
  signal?.addEventListener("abort", cancel, { once: true })
  let response: TranscriptResponse
  try {
    response = await sendMessage({
      channel: RUNTIME_MESSAGE_NAMESPACE,
      type: FETCH_VIDEO_TRANSCRIPT,
      tabId, requestId, deadlineAt, windowId, pageUrl, generation,
      identity: { platform, videoId, contentKey, ...(partId ? { partId } : {}) },
      ...(cachedTranscript ? { cachedTranscript } : {}),
    })
    signal?.throwIfAborted()
  } finally {
    signal?.removeEventListener("abort", cancel)
  }

  if (!isCurrent()) throw new StaleTranscriptError()
  if (response.ok === false) {
    if (response.type === FETCH_VIDEO_TRANSCRIPT
      && (response.errorCode === "youtube_access_denied" || response.errorCode === "youtube_rate_limited")
      && response.httpStatus) {
      if (response.tabId !== tabId) throw new StaleTranscriptError()
      const message = response.errorCode === "youtube_rate_limited"
        ? translate(locale, "transcript.youtubeLimited")
        : translate(locale, "transcript.youtubeDenied", { status: response.httpStatus })
      throw new TranscriptUnsupportedError(response.errorCode, message, response.httpStatus)
    }
    if (response.type === FETCH_VIDEO_TRANSCRIPT && response.errorCode
      && [
        "bilibili_login_required", "bilibili_access_denied", "bilibili_rate_limited",
        "bilibili_retry_cooldown_active", "subtitle_login_required", "subtitle_access_denied",
      ].includes(response.errorCode)) {
      if (response.tabId !== tabId) throw new StaleTranscriptError()
      const messageKey = response.errorCode === "bilibili_login_required" ? "transcript.bilibili_login_required"
        : response.errorCode === "bilibili_access_denied" ? "transcript.bilibili_access_denied"
          : response.errorCode === "bilibili_rate_limited" ? "transcript.bilibili_rate_limited"
            : response.errorCode === "bilibili_retry_cooldown_active" ? "transcript.bilibili_retry_cooldown_active"
              : response.errorCode === "subtitle_login_required" ? "transcript.subtitle_login_required"
                : "transcript.subtitle_access_denied"
      throw new TranscriptUnsupportedError(
        response.errorCode,
        translate(locale, messageKey),
        response.httpStatus,
      )
    }
    throw new Error(response.error)
  }
  if (response.type !== FETCH_VIDEO_TRANSCRIPT) {
    throw new Error("The active video tab returned an unexpected transcript response.")
  }
  if (
    response.video.contentKey !== requestedContentKey
    || response.tabId !== tabId
    || response.video.platform !== platform || response.video.videoId !== videoId || response.video.partId !== partId
  ) {
    throw new StaleTranscriptError()
  }

  return {
    video: response.video,
    transcript: response.transcript,
  }
}
