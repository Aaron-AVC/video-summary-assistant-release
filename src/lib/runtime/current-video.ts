import { resolvePlatformAdapter } from "@/features/platform/registry"
import type {
  ActiveVideoContext,
  VideoInfo,
  VideoMetadataErrorCode,
} from "@/features/platform/types"
import type { FetchLike } from "@/features/transcript/lib/transcript-schema"
import type { YouTubeLivePlayerState } from "@/features/platform/youtube/youtube-live-state"
import { TranscriptOperation } from "@/lib/runtime/transcript-operation"

export const ACTIVE_VIDEO_REQUEST = "VIDEO_SUMMARY_ASSISTANT_REQUEST_ACTIVE_VIDEO"
export const ACTIVE_VIDEO_RESPONSE = "VIDEO_SUMMARY_ASSISTANT_ACTIVE_VIDEO"

export type ActiveVideoRequestMessage = {
  source: "video-summary-assistant"
  type: typeof ACTIVE_VIDEO_REQUEST
  requestId: string
}

export type ActiveVideoResponseMessage = {
  source: "video-summary-assistant"
  type: typeof ACTIVE_VIDEO_RESPONSE
  requestId: string
  payload: ActiveVideoContext
}

type ActiveVideoBridgeOptions = {
  document: Document
  window: Window
  fetch?: FetchLike
  readYouTubeLivePlayerState?: (videoId: string) => Promise<YouTubeLivePlayerState | null>
  /**
   * Internal delivery path for the active video context. Required on purpose: the
   * bridge must not publish through a page-visible channel (a `CustomEvent` on
   * `window`), because any script on the page could then announce a context the
   * extension trusted as its own.
   */
  onContext: (context: ActiveVideoContext) => void
  /** Synchronously fence transcript work before starting an asynchronous metadata read. */
  onSourceChange?: (url: URL | null) => void
}

export type ActiveVideoBridgeController = {
  readActiveContext: () => Promise<ActiveVideoContext>
  setPageActive: (active: boolean, revision?: number) => void
  dispose: () => void
}

export function createUnsupportedVideoContext(url = ""): ActiveVideoContext {
  return {
    pageType: "unsupported",
    platform: null,
    videoId: null,
    partId: null,
    contentKey: null,
    url,
    canonicalUrl: null,
    title: null,
    author: null,
    timestampSeconds: 0,
    isReady: false,
    metadataErrorCode: null,
  }
}

export async function readActiveVideoContext(
  document: Document,
  locationLike: Location | URL,
  fetchImpl: FetchLike = globalThis.fetch as FetchLike,
  getCurrentUrl?: () => URL,
  readYouTubeLivePlayerState?: (videoId: string) => Promise<YouTubeLivePlayerState | null>,
  mode: "explicit" | "observer" = "explicit",
): Promise<ActiveVideoContext> {
  return readActiveVideoSnapshot(
    document, locationLike, fetchImpl, getCurrentUrl, readYouTubeLivePlayerState, mode,
  )
}

async function readActiveVideoSnapshot(
  document: Document,
  locationLike: Location | URL,
  fetchImpl: FetchLike,
  getCurrentUrl?: () => URL,
  readYouTubeLivePlayerState?: (videoId: string) => Promise<YouTubeLivePlayerState | null>,
  mode: "explicit" | "observer" = "explicit",
  operation?: TranscriptOperation,
): Promise<ActiveVideoContext> {
  const url = locationLike instanceof URL ? locationLike : new URL(locationLike.href)
  const adapter = resolvePlatformAdapter(url)
  if (!adapter) {
    return createUnsupportedVideoContext(url.href)
  }

  const env = {
    document,
    location: url,
    fetch: operation
      ? (input: string | URL, init?: RequestInit) => operation.wait(() =>
        fetchImpl(input, { ...init, signal: operation.signal }))
      : fetchImpl,
    signal: operation?.signal,
    checkCurrent: operation ? () => operation.check() : undefined,
    getCurrentUrl,
    passiveObservation: mode === "observer",
    readYouTubeLivePlayerState,
  }
  let video: VideoInfo
  try {
    video = operation
      ? await operation.wait(async () => adapter.readVideoInfo(env))
      : await adapter.readVideoInfo(env)
  } catch (error) {
    if (operation?.signal.aborted) throw error
    const identity = adapter.getVideoIdentity(url)
    if (!identity) {
      return createUnsupportedVideoContext(url.href)
    }
    const metadataError = readMetadataErrorDetails(error)
    const context: ActiveVideoContext = {
      pageType: "video",
      ...identity,
      partId: identity.partId ?? null,
      url: url.href,
      canonicalUrl: url.href,
      title: document.title.trim() || null,
      author: null,
      timestampSeconds: adapter.getCurrentTime(env),
      isReady: false,
      metadataErrorCode: metadataError.code,
    }
    return context
  }

  return {
    pageType: "video",
    platform: video.platform,
    videoId: video.videoId,
    partId: video.partId ?? null,
    contentKey: video.contentKey,
    url: url.href,
    canonicalUrl: video.canonicalUrl,
    title: video.title,
    author: video.author ?? null,
    timestampSeconds: adapter.getCurrentTime(env),
    isReady: Boolean(video.videoId && video.title),
    metadataErrorCode: null,
  }
}

function readMetadataErrorDetails(error: unknown): { code: VideoMetadataErrorCode | null } {
  const candidate = typeof error === "object" && error !== null
    ? error as { code?: unknown }
    : {}
  switch (candidate.code) {
    case "metadata_fetch_failed":
    case "metadata_api_rejected":
    case "bilibili_session_restricted":
    case "bilibili_login_required":
    case "bilibili_access_denied":
    case "bilibili_rate_limited":
    case "bilibili_retry_cooldown_active":
    case "current_part_cid_missing":
      return { code: candidate.code }
    default:
      return { code: null }
  }
}

export function createActiveVideoBridge({
  document,
  window,
  fetch: fetchImpl = globalThis.fetch as FetchLike,
  readYouTubeLivePlayerState,
  onContext,
  onSourceChange,
}: ActiveVideoBridgeOptions): ActiveVideoBridgeController {
  let previousSerialized = ""
  let publishGeneration = 0
  let lastObservedUrl = window.location.href
  let disposed = false
  let metadataLoad: {
    key: string
    operation: TranscriptOperation
    pending: Promise<ActiveVideoContext>
  } | undefined
  let pageHidden = document.visibilityState === "hidden"
  let pageActive = false
  let pageActivityRevision = 0

  const cancelMetadataLoad = () => {
    publishGeneration += 1
    metadataLoad?.operation.cancel()
    metadataLoad?.operation.dispose()
    metadataLoad = undefined
  }

  const canReadAdapterPage = (adapter: ReturnType<typeof resolvePlatformAdapter>) =>
    !pageHidden && (adapter?.requiresActivePageSignal !== true || pageActive)

  const readContext = (mode: "explicit" | "observer") => {
    const url = new URL(window.location.href)
    const adapter = resolvePlatformAdapter(url)
    if (!canReadAdapterPage(adapter)) {
      return Promise.resolve(createUnsupportedVideoContext(url.href))
    }
    const key = adapter?.getMetadataObservationKey?.(url) ?? null
    if (metadataLoad && metadataLoad.key !== key) {
      metadataLoad.operation.cancel()
      metadataLoad.operation.dispose()
      metadataLoad = undefined
    }
    if (!key) {
      return readActiveVideoSnapshot(
        document, url, fetchImpl, () => new URL(window.location.href),
        mode === "explicit" ? readYouTubeLivePlayerState : undefined, mode,
      )
    }
    if (!metadataLoad) {
      // The active identity owns one bounded metadata operation. Observer and
      // explicit context requests for the same BV and part share this promise.
      const operation = new TranscriptOperation()
      const pending = readActiveVideoSnapshot(
        document, url, fetchImpl, () => new URL(window.location.href), undefined, mode, operation,
      )
      const load = { key, operation, pending }
      metadataLoad = load
      void pending.finally(() => {
        operation.dispose()
        if (metadataLoad === load) metadataLoad = undefined
      }).catch(() => undefined)
    }
    return metadataLoad.pending.then(snapshot => ({ ...snapshot, url: window.location.href }))
  }

  const publishContext = () => {
    if (disposed) return
    const url = new URL(window.location.href)
    if (url.href !== lastObservedUrl) {
      lastObservedUrl = url.href
      onSourceChange?.(url)
    }
    if (!canReadAdapterPage(resolvePlatformAdapter(url))) return
    const generation = ++publishGeneration
    void readContext("observer").then((snapshot) => {
      if (disposed || generation !== publishGeneration) return
      const serialized = JSON.stringify(snapshot)
      if (serialized === previousSerialized) return
      previousSerialized = serialized
      onContext(snapshot)
    }).catch(() => undefined)
  }

  const respondToRequests = (event: MessageEvent<ActiveVideoRequestMessage>) => {
    const adapter = resolvePlatformAdapter(new URL(window.location.href))
    if (disposed || !canReadAdapterPage(adapter) || event.source !== window) return
    if (
      event.data?.source !== "video-summary-assistant"
      || event.data.type !== ACTIVE_VIDEO_REQUEST
    ) return

    void readContext("explicit").then((payload) => {
      if (disposed) return
      const message: ActiveVideoResponseMessage = {
        source: "video-summary-assistant",
        type: ACTIVE_VIDEO_RESPONSE,
        requestId: event.data.requestId,
        payload,
      }
      window.postMessage(message, window.location.origin)
    }).catch(() => undefined)
  }

  const handlePageHide = () => {
    pageHidden = true
    cancelMetadataLoad()
  }

  const handlePageShow = () => {
    pageHidden = document.visibilityState === "hidden"
    if (!pageHidden) publishContext()
  }

  const handleVisibilityChange = () => {
    pageHidden = document.visibilityState === "hidden"
    if (pageHidden) {
      cancelMetadataLoad()
      onSourceChange?.(null)
    } else publishContext()
  }

  const setPageActive = (active: boolean, revision?: number) => {
    if (revision !== undefined) {
      if (!Number.isSafeInteger(revision) || revision <= pageActivityRevision) return
      pageActivityRevision = revision
    } else {
      pageActivityRevision += 1
    }
    if (pageActive === active) return
    pageActive = active
    if (pageActive) publishContext()
    else {
      cancelMetadataLoad()
      onSourceChange?.(null)
    }
  }

  const titleObserver = new MutationObserver(publishContext)
  const pageObserver = new MutationObserver(publishContext)
  const titleElement = document.querySelector("title")
  if (titleElement) {
    titleObserver.observe(titleElement, {
      childList: true,
      subtree: true,
      characterData: true,
    })
  }
  if (document.body) {
    pageObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["href", "title"],
    })
  }

  window.addEventListener("message", respondToRequests)
  window.addEventListener("yt-navigate-finish", publishContext as EventListener)
  window.addEventListener("popstate", publishContext)
  window.addEventListener("hashchange", publishContext)
  window.addEventListener("pagehide", handlePageHide)
  window.addEventListener("pageshow", handlePageShow)
  document.addEventListener?.("visibilitychange", handleVisibilityChange)
  const urlPoll = window.setInterval(() => {
    if (window.location.href === lastObservedUrl) return
    publishContext()
  }, 500)
  publishContext()

  const dispose = () => {
    disposed = true
    publishGeneration += 1
    cancelMetadataLoad()
    window.removeEventListener("message", respondToRequests)
    window.removeEventListener("yt-navigate-finish", publishContext as EventListener)
    window.removeEventListener("popstate", publishContext)
    window.removeEventListener("hashchange", publishContext)
    window.removeEventListener("pagehide", handlePageHide)
    window.removeEventListener("pageshow", handlePageShow)
    document.removeEventListener?.("visibilitychange", handleVisibilityChange)
    window.clearInterval(urlPoll)
    titleObserver.disconnect()
    pageObserver.disconnect()
  }
  return { readActiveContext: () => readContext("explicit"), setPageActive, dispose }
}
