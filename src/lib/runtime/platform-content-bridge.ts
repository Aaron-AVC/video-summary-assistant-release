import type { VideoPlatformAdapter, PlatformPageEnvironment } from "@/features/platform/adapter"
import type { ActiveVideoContext, VideoIdentity } from "@/features/platform/types"
import { isBilibiliRefusal } from "@/features/platform/bilibili/bilibili-adapter"
import { TranscriptUnsupportedError, type FetchLike } from "@/features/transcript/lib/transcript-schema"
import { TranscriptOperation } from "@/lib/runtime/transcript-operation"
import { getBilibiliVideoUrlError } from "@/features/platform/bilibili/bilibili-url"
import { createActiveVideoBridge } from "@/lib/runtime/current-video"
import {
  CONTENT_VIDEO_CONTEXT_CHANGED,
  CANCEL_VIDEO_TRANSCRIPT,
  FETCH_VIDEO_TRANSCRIPT,
  GET_DIAGNOSTIC_LOGGING,
  sendRuntimeMessage,
  GET_ACTIVE_VIDEO_CONTEXT,
  JUMP_TO_TIMESTAMP,
  REFRESH_YOUTUBE_CAPTION_RESOURCE,
  READ_YOUTUBE_LIVE_PLAYER_STATE,
  RUNTIME_MESSAGE_NAMESPACE,
  SET_VIDEO_PAGE_ACTIVITY,
  isYouTubeLivePlayerStateResponse,
  isYouTubeCaptionResourceRefreshResponse,
  type ContentScriptRequestMessage,
  type ContentScriptResponseMessage,
  isContentScriptRequestMessage,
} from "@/lib/runtime/messages"

const CONTENT_BRIDGE_KEY = "__videoSummaryAssistantContentBridgeMounted"

type WindowWithContentBridge = Window & { [CONTENT_BRIDGE_KEY]?: boolean }

type PlatformContentBridgeOptions = {
  document: Document
  window: Window
  resolveAdapter: (url: URL | string) => VideoPlatformAdapter | null
  fetch: FetchLike
  fetchForRequest?: (requestId: string) => FetchLike
}

export async function isDiagnosticLoggingEnabled(): Promise<boolean> {
  try {
    const response = await sendRuntimeMessage({
      channel: RUNTIME_MESSAGE_NAMESPACE,
      type: GET_DIAGNOSTIC_LOGGING,
    })
    if (
      response.ok !== true
      || response.type !== GET_DIAGNOSTIC_LOGGING
      || typeof response.enabled !== "boolean"
    ) return false
    return response.enabled
  } catch {
    return false
  }
}

export function installPlatformContentBridge({
  document,
  window,
  resolveAdapter,
  fetch,
  fetchForRequest,
}: PlatformContentBridgeOptions): void {
  if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) return
  const bridgeWindow = window as WindowWithContentBridge
  if (bridgeWindow[CONTENT_BRIDGE_KEY]) return
  bridgeWindow[CONTENT_BRIDGE_KEY] = true

  const currentUrl = () => new URL(window.location.href)
  const loads = new Map<string, { operation: TranscriptOperation; identity: VideoIdentity }>()
  window.addEventListener("pagehide", () => {
    for (const { operation } of loads.values()) operation.cancel()
  })
  const pageFetch: FetchLike = (input, init) => fetch(input, init)
  const readYouTubeLivePlayerState = async (videoId: string) => {
    try {
      const response: unknown = await chrome.runtime.sendMessage({
        channel: RUNTIME_MESSAGE_NAMESPACE,
        type: READ_YOUTUBE_LIVE_PLAYER_STATE,
        videoId,
      })
      return isYouTubeLivePlayerStateResponse(response) && response.ok
        ? response.playerState
        : null
    } catch {
      return null
    }
  }
  const refreshYouTubeCaptionResource = async (videoId: string, previousStartTime: number) => {
    try {
      const response: unknown = await chrome.runtime.sendMessage({
        channel: RUNTIME_MESSAGE_NAMESPACE,
        type: REFRESH_YOUTUBE_CAPTION_RESOURCE,
        videoId,
        previousStartTime,
      })
      return isYouTubeCaptionResourceRefreshResponse(response) && response.ok
        ? response.candidate
        : null
    } catch {
      return null
    }
  }
  // The active video context travels through this direct callback only. It must never
  // ride on a window event: a page script can dispatch the same event name, which
  // would let untrusted page state enter the extension as if the content script sent it.
  const publishRuntimeContext = (context: ActiveVideoContext) => {
    void chrome.runtime.sendMessage({
      channel: RUNTIME_MESSAGE_NAMESPACE,
      type: CONTENT_VIDEO_CONTEXT_CHANGED,
      context,
    }).catch(() => undefined)
  }
  const activeVideoBridge = createActiveVideoBridge({
    document,
    window,
    fetch: pageFetch,
    readYouTubeLivePlayerState,
    onContext: publishRuntimeContext,
    onSourceChange(url) {
      if (!loads.size) return
      const current = url && resolveAdapter(url)?.getVideoIdentity(url)
      for (const { operation, identity } of loads.values()) {
        if (url && !matchesVideoIdentity(current ?? null, identity)) {
          operation.abort(new Error("The source video or part changed."))
        } else if (!url && resolveAdapter(currentUrl())?.requiresActivePageSignal) {
          operation.cancel()
        }
      }
    },
  })

  chrome.runtime.onMessage.addListener((
    message: ContentScriptRequestMessage,
    _sender,
    sendResponse: (response: ContentScriptResponseMessage) => void,
  ) => {
    if (!isContentScriptRequestMessage(message)) return

    if (message.type === CANCEL_VIDEO_TRANSCRIPT) {
      loads.get(message.requestId)?.operation.cancel()
      return
    }

    if (message.type === SET_VIDEO_PAGE_ACTIVITY) {
      activeVideoBridge.setPageActive(message.active, message.revision)
      return
    }

    if (message.type === GET_ACTIVE_VIDEO_CONTEXT) {
      void activeVideoBridge.readActiveContext()
        .then((context) => sendResponse({ ok: true, type: GET_ACTIVE_VIDEO_CONTEXT, context }))
        .catch((error) => sendResponse({
          ok: false,
          type: GET_ACTIVE_VIDEO_CONTEXT,
          error: formatError(error, "Unable to read the active video context."),
        }))
      return true
    }

    const adapter = resolveAdapter(currentUrl())
    if (!adapter) {
      const specificError = getBilibiliVideoUrlError(currentUrl())
      sendResponse({
        ok: false,
        type: message.type,
        error: specificError ?? "Open a supported video page before continuing.",
      })
      return
    }

    const env: PlatformPageEnvironment = {
      document,
      location: currentUrl(),
      getCurrentUrl: currentUrl,
      fetch: pageFetch,
      readYouTubeLivePlayerState,
      refreshYouTubeCaptionResource,
    }

    if (message.type === JUMP_TO_TIMESTAMP) {
      const currentIdentity = adapter.getVideoIdentity(currentUrl())
      if (!matchesVideoIdentity(currentIdentity, message.identity)) {
        sendResponse({
          ok: false,
          type: JUMP_TO_TIMESTAMP,
          error: "The video changed before the seek could be applied.",
        })
        return
      }
      const jumped = adapter.seek(env, message.timestampSeconds)
      sendResponse(jumped
        ? { ok: true, type: JUMP_TO_TIMESTAMP, timestampSeconds: message.timestampSeconds, jumped }
        : { ok: false, type: JUMP_TO_TIMESTAMP, error: "Unable to seek the current player. Retry after it finishes loading." })
      return
    }

    if (message.type === FETCH_VIDEO_TRANSCRIPT) {
      if (!matchesVideoIdentity(adapter.getVideoIdentity(currentUrl()), message.identity)) {
        sendResponse({ ok: false, type: message.type, error: "The source video or part changed." })
        return
      }
      const { requestId, deadlineAt, identity } = message
      if (loads.has(requestId)) {
        sendResponse({ ok: false, type: message.type, error: "Duplicate transcript request." })
        return
      }
      const operation = new TranscriptOperation(deadlineAt)
      loads.set(requestId, { operation, identity })
      const check = () => {
        operation.check()
        if (!matchesVideoIdentity(resolveAdapter(currentUrl())?.getVideoIdentity(currentUrl()) ?? null, identity)) {
          operation.abort(new Error("The source video or part changed."))
          operation.check()
        }
      }
      const transport = fetchForRequest?.(requestId) ?? pageFetch
      const scoped: PlatformPageEnvironment = {
        ...env,
        cachedTranscript: message.cachedTranscript,
        signal: operation.signal,
        checkCurrent: check,
        fetch: (input, init) => operation.wait(() => {
          check()
          return transport(input, { ...init, signal: operation.signal })
        }),
        readYouTubeLivePlayerState: id => operation.wait(() => {
          check()
          return readYouTubeLivePlayerState(id)
        }),
        refreshYouTubeCaptionResource: (id, start) => operation.wait(() => {
          check()
          return refreshYouTubeCaptionResource(id, start)
        }),
      }
      void operation.wait(() => fetchPlatformVideoTranscript(adapter, scoped, isDiagnosticLoggingEnabled))
        .catch((error): ContentScriptResponseMessage => ({
          ok: false,
          type: FETCH_VIDEO_TRANSCRIPT,
          error: formatError(error, "Unable to fetch the video transcript."),
        }))
        .finally(() => {
          loads.delete(requestId)
          operation.cancel()
          operation.dispose()
        })
        .then(sendResponse)
      return true
    }
  })
}

export async function fetchPlatformVideoTranscript(
  adapter: VideoPlatformAdapter | null,
  env: PlatformPageEnvironment,
  getDiagnosticLogging: () => Promise<boolean> = isDiagnosticLoggingEnabled,
): Promise<ContentScriptResponseMessage> {
  if (!adapter) {
    const specificError = getBilibiliVideoUrlError(env.location)
    return {
      ok: false,
      type: FETCH_VIDEO_TRANSCRIPT,
      error: specificError ?? "Open a supported video page before analyzing.",
    }
  }

  const initialIdentity = adapter.getVideoIdentity(env.location)
  if (!initialIdentity) {
    return {
      ok: false,
      type: FETCH_VIDEO_TRANSCRIPT,
      error: "Open a supported video page before analyzing.",
    }
  }

  try {
    const diagnosticLoggingEnabled = await getDiagnosticLogging()
    env.checkCurrent?.()
    const requestEnv = { ...env, diagnosticLoggingEnabled }
    const [video, transcript] = await Promise.all([
      adapter.readVideoInfo(requestEnv),
      adapter.getTranscript(requestEnv),
    ])
    const currentUrl = env.getCurrentUrl?.() ?? env.location
    const currentAdapter = resolveAdapterFromIdentity(adapter, currentUrl)
    const currentIdentity = currentAdapter?.getVideoIdentity(currentUrl)
    if (
      video.contentKey !== initialIdentity.contentKey
      || currentIdentity?.contentKey !== initialIdentity.contentKey
    ) {
      return {
        ok: false,
        type: FETCH_VIDEO_TRANSCRIPT,
        error: "The video part changed while captions were loading. Retry the current part.",
      }
    }
    return { ok: true, type: FETCH_VIDEO_TRANSCRIPT, video, transcript }
  } catch (error) {
    if (isBilibiliRefusal(error)) {
      return {
        ok: false,
        type: FETCH_VIDEO_TRANSCRIPT,
        error: error.message,
        errorCode: error.code,
        httpStatus: error.httpStatus,
      }
    }
    if (error instanceof TranscriptUnsupportedError
      && (error.reason === "youtube_access_denied" || error.reason === "youtube_rate_limited")) {
      return {
        ok: false,
        type: FETCH_VIDEO_TRANSCRIPT,
        error: error.message,
        errorCode: error.reason,
        httpStatus: error.httpStatus,
      }
    }
    return {
      ok: false,
      type: FETCH_VIDEO_TRANSCRIPT,
      error: formatError(error, "Unable to fetch the video transcript."),
    }
  }
}

function resolveAdapterFromIdentity(
  adapter: VideoPlatformAdapter,
  url: URL,
): VideoPlatformAdapter | null {
  return adapter.canHandle(url) ? adapter : null
}

function matchesVideoIdentity(
  current: ReturnType<VideoPlatformAdapter["getVideoIdentity"]>,
  expected: NonNullable<ReturnType<VideoPlatformAdapter["getVideoIdentity"]>>,
): boolean {
  return current !== null
    && current.platform === expected.platform
    && current.videoId === expected.videoId
    && (current.partId ?? null) === (expected.partId ?? null)
    && current.contentKey === expected.contentKey
}

function formatError(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}
