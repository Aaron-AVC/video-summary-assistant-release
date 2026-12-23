import { resolvePlatformAdapter } from "@/features/platform/registry"
import type { FetchLike } from "@/features/transcript/lib/transcript-schema"
import { createBilibiliFetchTransport } from "@/features/platform/bilibili/bilibili-transport"
import { installPlatformContentBridge, fetchPlatformVideoTranscript } from "@/lib/runtime/platform-content-bridge"
import {
  FETCH_BILIBILI_RESOURCE,
  RUNTIME_MESSAGE_NAMESPACE,
  cancelBilibiliResourceMessage,
  sendRuntimeMessage,
  type ContentScriptResponseMessage,
  type RuntimeMessageParseError,
  type RuntimeRequestMessage,
  type RuntimeResponseMessage,
} from "@/lib/runtime/messages"

export const config = {
  matches: [
    "https://www.bilibili.com/video/*",
    "https://www.bilibili.com/zh-Hans/video/*",
  ],
  run_at: "document_idle",
}

const activeBilibiliResources = new Map<string, () => void>()
const BILIBILI_RESOURCE_TIMEOUT_MS = 45_000
type BilibiliResourceRequest = Extract<RuntimeRequestMessage, { type: typeof FETCH_BILIBILI_RESOURCE }>
type BilibiliResourceSender = (
  message: BilibiliResourceRequest,
) => Promise<RuntimeResponseMessage | RuntimeMessageParseError>

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => cancelActiveBilibiliResources())
}

export function cancelActiveBilibiliResources(
  activeResources = activeBilibiliResources,
): void {
  for (const cancel of activeResources.values()) cancel()
  activeResources.clear()
}

export function createBilibiliResourceRequest(
  requestId?: string,
  send: BilibiliResourceSender = (message) => sendRuntimeMessage(message),
  cancelRequest: (message: ReturnType<typeof cancelBilibiliResourceMessage>) => unknown = (message) => {
    void chrome.runtime.sendMessage(message).catch(() => undefined)
  },
  activeResources = activeBilibiliResources,
  readPageUrl: () => string = () => window.location.href,
) {
  return async (url: string, signal?: AbortSignal) => {
    signal?.throwIfAborted()
    const resourceId = requestId ? undefined : crypto.randomUUID()
    const cancel = resourceId
      ? () => cancelRequest(cancelBilibiliResourceMessage(resourceId))
      : undefined
    if (resourceId && cancel) activeResources.set(resourceId, cancel)
    if (resourceId && cancel) signal?.addEventListener("abort", cancel, { once: true })
    try {
      const response = await send({
        channel: RUNTIME_MESSAGE_NAMESPACE,
        type: FETCH_BILIBILI_RESOURCE,
        pageUrl: readPageUrl(),
        ...(requestId ? { requestId } : {
          resourceId,
          deadlineAt: Date.now() + BILIBILI_RESOURCE_TIMEOUT_MS,
        }),
        url,
      })
      signal?.throwIfAborted()
      if (response.ok === false) throw new Error(response.error)
      if (response.type !== FETCH_BILIBILI_RESOURCE) {
        throw new Error("Unexpected Bilibili transport response.")
      }
      return {
        status: response.status,
        body: response.body,
        encoding: response.encoding,
        retryAfter: response.retryAfter,
      }
    } finally {
      if (resourceId && cancel) {
        activeResources.delete(resourceId)
        signal?.removeEventListener("abort", cancel)
      }
    }
  }
}

const fetchForRequest = (requestId?: string) => createBilibiliFetchTransport(
  createBilibiliResourceRequest(requestId),
)
const bilibiliFetch = fetchForRequest()

if (typeof window !== "undefined" && typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  installPlatformContentBridge({
    document,
    window,
    resolveAdapter: resolvePlatformAdapter,
    fetch: bilibiliFetch,
    fetchForRequest,
  })
}

export async function fetchBilibiliVideoTranscript(
  document: Document,
  locationLike: Location,
  fetchImpl: FetchLike = bilibiliFetch,
): Promise<ContentScriptResponseMessage> {
  const location = new URL(locationLike.href)
  const adapter = resolvePlatformAdapter(location)
  return fetchPlatformVideoTranscript(adapter, {
    document,
    location,
    getCurrentUrl: () => new URL(locationLike.href),
    fetch: fetchImpl,
  })
}
