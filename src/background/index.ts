import { createStorageAccessBoundary } from "@/lib/runtime/storage-access-boundary"
import { TranscriptOperation } from "@/lib/runtime/transcript-operation"
import { resolvePlatformAdapter, resolvePlatformAdapterForIdentity } from "@/features/platform/registry"
import { parseContentKey } from "@/features/platform/content-key"
import {
  normalizeYouTubeLivePlayerState,
  normalizeYouTubeTimedtextCandidate,
  readYouTubeLivePlayerStateInMainWorld,
  refreshYouTubeCaptionResourceInMainWorld,
} from "@/features/platform/youtube/youtube-live-state"
import {
  isAllowedBilibiliResourceUrl,
  isAllowedBilibiliTransport,
} from "@/features/platform/bilibili/bilibili-transport-policy"
import { isSupportedBilibiliVideoUrl } from "@/features/platform/bilibili/bilibili-url"
import {
  readBilibiliResponseBytes,
  readBilibiliResponseText,
} from "@/features/platform/bilibili/bilibili-transport"
import type { ActiveVideoContext, VideoIdentity } from "@/features/platform/types"
import { createUnsupportedVideoContext } from "@/lib/runtime/current-video"
import { matchesManifestPattern } from "@/lib/runtime/manifest-pattern"
import {
  ANALYZE_VIDEO,
  CANCEL_BILIBILI_RESOURCE,
  CANCEL_VIDEO_TRANSCRIPT,
  cancelTranscriptMessage,
  ACTIVE_VIDEO_CONTEXT_CHANGED,
  CONTENT_VIDEO_CONTEXT_CHANGED,
  FETCH_VIDEO_TRANSCRIPT,
  GET_DIAGNOSTIC_LOGGING,
  FETCH_BILIBILI_RESOURCE,
  GET_ACTIVE_VIDEO_CONTEXT,
  JUMP_TO_TIMESTAMP,
  OPEN_SIDEPANEL,
  READ_YOUTUBE_LIVE_PLAYER_STATE,
  REFRESH_YOUTUBE_CAPTION_RESOURCE,
  SET_VIDEO_PAGE_ACTIVITY,
  RUNTIME_MESSAGE_NAMESPACE,
  type ContentScriptRequestMessage,
  type ContentScriptResponseMessage,
  type RuntimeRequestMessage,
  type TranscriptRequest,
  type VideoTarget,
  type RuntimeResponseMessage,
  type DiagnosticLoggingResponseMessage,
  isRuntimeRequestMessage,
  isActiveVideoContextChangedMessage,
  isContentVideoContextChangedMessage,
} from "@/lib/runtime/messages"

const DIAGNOSTIC_LOGGING_KEY = "yt-summarizer.diagnostic-logging"
const MAX_RETRY_AFTER_HEADER_LENGTH = 256

function initializeLocalStorageAccessBoundary(): void {
  const boundary = createStorageAccessBoundary(chrome.storage?.local)
  void boundary.waitUntilRestricted().catch((error) => {
    const unavailable = error instanceof Error && /setAccessLevel is unavailable/i.test(error.message)
    if (unavailable) {
      console.warn(
        "[Video Summary Assistant] chrome.storage.local.setAccessLevel is unavailable. The storage access restriction is not active.",
      )
      return
    }
    console.error(
      "[Video Summary Assistant] chrome.storage.local.setAccessLevel could not be confirmed. The storage access restriction may not be active.",
    )
  })
}

initializeLocalStorageAccessBoundary()
const loads = new Map<string, { request: TranscriptRequest; operation: TranscriptOperation }>()
const bilibiliResourceLoads = new Map<string, {
  tabId: number
  windowId: number
  frameId: number
  pageUrl: string
  operation: TranscriptOperation
}>()
let pageActivityGeneration = 0
let latestPageActivitySync: Promise<void> = Promise.resolve()
const PAGE_ACTIVITY_REVISION_KEY = "vsa.bilibili-page-activity-revision"
let pageActivityRevision = 0
let pageActivityRevisionWrite: Promise<void> = Promise.resolve()
const pageActivityRevisionReady = (async () => {
  try {
    const session = chrome.storage.session
    if (!session?.get) return
    const values = await session.get(PAGE_ACTIVITY_REVISION_KEY)
    const saved = values[PAGE_ACTIVITY_REVISION_KEY]
    if (typeof saved === "number" && Number.isSafeInteger(saved) && saved >= 0) pageActivityRevision = saved
  } catch { /* Worker-local revisions remain safe until the next restart. */ }
})()

async function nextPageActivityRevision(): Promise<number> {
  await pageActivityRevisionReady
  const next = pageActivityRevisionWrite.then(async () => {
    const revision = ++pageActivityRevision
    try { await chrome.storage.session?.set?.({ [PAGE_ACTIVITY_REVISION_KEY]: revision }) } catch { /* Keep the worker-local sequence. */ }
    return revision
  })
  pageActivityRevisionWrite = next.then(() => undefined, () => undefined)
  return next
}

async function sendPageActivity(tabId: number, active: boolean): Promise<void> {
  const revision = await nextPageActivityRevision()
  await chrome.tabs.sendMessage(tabId, {
    channel: RUNTIME_MESSAGE_NAMESPACE,
    type: SET_VIDEO_PAGE_ACTIVITY,
    active,
    revision,
  }).catch(() => undefined)
}

function synchronizePageActivity(): Promise<void> {
  const generation = ++pageActivityGeneration
  const synchronization = (async () => {
    const actuallyFocusedWindow = await chrome.windows.getLastFocused()
      .then(window => window.focused ? window.id ?? null : null, () => null)
    if (generation !== pageActivityGeneration) return
    const tabs = await chrome.tabs.query({})
    if (generation !== pageActivityGeneration) return
    await Promise.all(tabs.flatMap((tab) => {
      if (tab.id == null || !tab.url || resolvePlatformAdapter(tab.url)?.requiresActivePageSignal !== true) return []
      const active = actuallyFocusedWindow !== null && tab.windowId === actuallyFocusedWindow && tab.active
      return [sendPageActivity(tab.id, active)]
    }))
  })().catch(() => undefined)
  latestPageActivitySync = synchronization
  return synchronization
}

synchronizePageActivity()
chrome.tabs.onDetached?.addListener(tabId => {
  for (const { request, operation } of loads.values()) {
    if (request.tabId === tabId) operation.abort(new Error("The source tab moved."))
  }
  abortBilibiliResources(tabId, new Error("The source tab moved."))
})
chrome.tabs.onActivated?.addListener(({ windowId, tabId }) => {
  for (const { request, operation } of loads.values()) {
    if (request.windowId === windowId && request.tabId !== tabId) operation.cancel()
  }
  for (const resource of bilibiliResourceLoads.values()) {
    if (resource.windowId === windowId && resource.tabId !== tabId) resource.operation.cancel()
  }
  synchronizePageActivity()
})
chrome.windows?.onFocusChanged?.addListener((nextFocusedWindowId) => {
  for (const { request, operation } of loads.values()) {
    if (resolvePlatformAdapterForIdentity(request.identity)?.requiresActivePageSignal === true && request.windowId !== nextFocusedWindowId) operation.cancel()
  }
  for (const resource of bilibiliResourceLoads.values()) {
    if (resource.windowId !== nextFocusedWindowId) resource.operation.cancel()
  }
  synchronizePageActivity()
})
chrome.tabs.onRemoved?.addListener(tabId => {
  for (const { request, operation } of loads.values()) {
    if (request.tabId === tabId) operation.abort(new Error("The source tab was closed."))
  }
  abortBilibiliResources(tabId, new Error("The source tab was closed."))
})
chrome.tabs.onUpdated?.addListener((tabId, change) => {
  if (!change.url && change.status !== "loading" && change.status !== "complete") return
  const navigationStarted = change.status === "loading"
  const hasUrlUpdate = typeof change.url === "string"
  for (const { request, operation } of loads.values()) {
    if (request.tabId !== tabId) continue
    if (navigationStarted || (hasUrlUpdate && change.url !== request.pageUrl)) {
      operation.abort(new Error("The source video or part changed."))
    }
  }
  if (navigationStarted || hasUrlUpdate) {
    abortBilibiliResources(tabId, new Error("The source video or part changed."), navigationStarted ? undefined : change.url)
  }
  if (change.status === "complete") synchronizePageActivity()
})
chrome.action.onClicked.addListener(async (tab) => {
  if (tab.id) await openSidepanel(tab.id)
})

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (isActiveVideoContextChangedMessage(message)) return
  if (isContentVideoContextChangedMessage(message)) {
    void relayActiveVideoContext(message.context, sender)
    return
  }
  if (!isRuntimeRequestMessage(message)) return
  if (message.type === CANCEL_VIDEO_TRANSCRIPT) {
    const load = loads.get(message.requestId)
    if (load?.request.tabId === message.tabId) load.operation.cancel()
    return
  }
  if (message.type === CANCEL_BILIBILI_RESOURCE) {
    const tabId = sender?.tab?.id
    const frameId = sender?.frameId ?? 0
    const resource = bilibiliResourceLoads.get(message.resourceId)
    if (
      sender?.id === chrome.runtime.id
      && typeof tabId === "number"
      && resource?.tabId === tabId
      && resource.frameId === frameId
    ) resource.operation.cancel()
    return
  }
  if (message.type === GET_DIAGNOSTIC_LOGGING) {
    void readDiagnosticLoggingFromSender(sender).then(sendResponse)
    return true
  }
  if (message.type === READ_YOUTUBE_LIVE_PLAYER_STATE) {
    void readYouTubeLivePlayerStateFromPage(message, sender).then(sendResponse)
    return true
  }
  if (message.type === REFRESH_YOUTUBE_CAPTION_RESOURCE) {
    void refreshYouTubeCaptionResourceFromPage(message, sender).then(sendResponse)
    return true
  }
  void handleRuntimeMessage(message, sender).then(sendResponse)
  return true
})

async function relayActiveVideoContext(context: ActiveVideoContext, sender: chrome.runtime.MessageSender) {
  const tabId = sender.tab?.id
  const senderUrl = sender.url ?? sender.tab?.url ?? ""
  let senderPageUrl: URL
  try {
    senderPageUrl = new URL(senderUrl)
  } catch {
    return
  }
  const adapter = resolvePlatformAdapter(senderPageUrl)
  const identity = adapter?.getVideoIdentity(senderPageUrl)
  if (
    tabId === undefined
    || !identity
    || context.contentKey !== identity.contentKey
    || context.url !== senderUrl
  ) return
  try {
    await chrome.runtime.sendMessage({
      channel: RUNTIME_MESSAGE_NAMESPACE,
      type: ACTIVE_VIDEO_CONTEXT_CHANGED,
      tabId,
      context,
    })
  } catch {
    // The side panel may not be open; the next explicit context read is authoritative.
  }
}

async function readYouTubeLivePlayerStateFromPage(
  message: Extract<RuntimeRequestMessage, { type: typeof READ_YOUTUBE_LIVE_PLAYER_STATE }>,
  sender?: chrome.runtime.MessageSender,
): Promise<RuntimeResponseMessage> {
  const tabId = sender?.tab?.id ?? null
  const empty = (): RuntimeResponseMessage => ({
    ok: true,
    type: READ_YOUTUBE_LIVE_PLAYER_STATE,
    tabId,
    playerState: null,
  })
  if (tabId === null || sender?.frameId !== 0) return empty()

  const senderUrl = sender.url ?? sender.tab?.url ?? ""
  let senderPageUrl: URL
  try {
    senderPageUrl = new URL(senderUrl)
  } catch {
    return empty()
  }

  const senderAdapter = resolvePlatformAdapter(senderPageUrl)
  const senderIdentity = senderAdapter?.getVideoIdentity(senderPageUrl)
  if (
    senderAdapter?.platform !== "youtube"
    || senderIdentity?.videoId !== message.videoId
  ) return empty()

  try {
    const currentTab = await getTab(tabId)
    const currentUrl = currentTab?.url ? new URL(currentTab.url) : null
    const currentAdapter = currentUrl ? resolvePlatformAdapter(currentUrl) : null
    if (currentAdapter?.getVideoIdentity(currentUrl!)?.videoId !== message.videoId) return empty()

    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: readYouTubeLivePlayerStateInMainWorld,
      args: [message.videoId],
    })

    const tabAfterInjection = await getTab(tabId)
    const pageAfterInjection = tabAfterInjection?.url ? new URL(tabAfterInjection.url) : null
    const adapterAfterInjection = pageAfterInjection ? resolvePlatformAdapter(pageAfterInjection) : null
    if (adapterAfterInjection?.getVideoIdentity(pageAfterInjection!)?.videoId !== message.videoId) {
      return empty()
    }

    return {
      ok: true,
      type: READ_YOUTUBE_LIVE_PLAYER_STATE,
      tabId,
      playerState: normalizeYouTubeLivePlayerState(injection?.result, message.videoId),
    }
  } catch {
    // MAIN-world access is an optional fast path; all existing fallbacks remain available.
    return empty()
  }
}

async function refreshYouTubeCaptionResourceFromPage(
  message: Extract<RuntimeRequestMessage, { type: typeof REFRESH_YOUTUBE_CAPTION_RESOURCE }>,
  sender?: chrome.runtime.MessageSender,
): Promise<RuntimeResponseMessage> {
  const tabId = sender?.tab?.id ?? null
  const empty = (): RuntimeResponseMessage => ({
    ok: true,
    type: REFRESH_YOUTUBE_CAPTION_RESOURCE,
    tabId,
    candidate: null,
  })
  if (tabId === null || sender?.frameId !== 0) return empty()

  const senderUrl = sender.url ?? sender.tab?.url ?? ""
  let senderPageUrl: URL
  try {
    senderPageUrl = new URL(senderUrl)
  } catch {
    return empty()
  }

  const senderAdapter = resolvePlatformAdapter(senderPageUrl)
  const senderIdentity = senderAdapter?.getVideoIdentity(senderPageUrl)
  if (
    senderAdapter?.platform !== "youtube"
    || senderIdentity?.videoId !== message.videoId
  ) return empty()

  try {
    const currentTab = await getTab(tabId)
    const currentUrl = currentTab?.url ? new URL(currentTab.url) : null
    const currentAdapter = currentUrl ? resolvePlatformAdapter(currentUrl) : null
    if (currentAdapter?.getVideoIdentity(currentUrl!)?.videoId !== message.videoId) return empty()

    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: refreshYouTubeCaptionResourceInMainWorld,
      args: [message.videoId, message.previousStartTime],
    })

    const tabAfterInjection = await getTab(tabId)
    const pageAfterInjection = tabAfterInjection?.url ? new URL(tabAfterInjection.url) : null
    const adapterAfterInjection = pageAfterInjection ? resolvePlatformAdapter(pageAfterInjection) : null
    if (adapterAfterInjection?.getVideoIdentity(pageAfterInjection!)?.videoId !== message.videoId) {
      return empty()
    }

    const candidate = normalizeYouTubeTimedtextCandidate(injection?.result, message.videoId)
    if (!candidate || candidate.startTime < message.previousStartTime) return empty()
    if (candidate.startTime === message.previousStartTime && !candidate.responseStatus) return empty()
    return {
      ok: true,
      type: REFRESH_YOUTUBE_CAPTION_RESOURCE,
      tabId,
      candidate,
    }
  } catch {
    return empty()
  }
}

async function readDiagnosticLoggingFromSender(
  sender: chrome.runtime.MessageSender,
): Promise<DiagnosticLoggingResponseMessage> {
  const senderTabId = sender.tab?.id
  const tabId = typeof senderTabId === "number"
    && Number.isInteger(senderTabId)
    && senderTabId >= 0
    ? senderTabId
    : null
  const failureResponse: DiagnosticLoggingResponseMessage = {
    ok: false,
    type: GET_DIAGNOSTIC_LOGGING,
    tabId,
    enabled: false,
  }

  if (
    sender.id !== chrome.runtime.id
    || tabId === null
    || sender.frameId !== 0
  ) return failureResponse

  const senderUrl = sender.url ?? sender.tab?.url ?? ""
  let senderPageUrl: URL
  try {
    senderPageUrl = new URL(senderUrl)
  } catch {
    return failureResponse
  }

  const adapter = resolvePlatformAdapter(senderPageUrl)
  if (!adapter?.getVideoIdentity(senderPageUrl)) return failureResponse

  try {
    const data = await chrome.storage.local.get(DIAGNOSTIC_LOGGING_KEY)
    return {
      ok: true,
      type: GET_DIAGNOSTIC_LOGGING,
      tabId,
      enabled: data[DIAGNOSTIC_LOGGING_KEY] === true,
    }
  } catch {
    return failureResponse
  }
}
async function handleRuntimeMessage(
  message: Exclude<RuntimeRequestMessage, {
    type: typeof GET_DIAGNOSTIC_LOGGING | typeof CANCEL_VIDEO_TRANSCRIPT | typeof CANCEL_BILIBILI_RESOURCE
  }>,
  sender?: chrome.runtime.MessageSender,
): Promise<RuntimeResponseMessage> {
  // Reject invalid timestamps before reading the specified tab.
  if (message.type === JUMP_TO_TIMESTAMP && !Number.isFinite(message.timestampSeconds)) {
    return {
      ok: false,
      type: JUMP_TO_TIMESTAMP,
      tabId: typeof message.tabId === "number" ? message.tabId : null,
      error: "Timestamp must be a finite number.",
    }
  }

  const tabId = message.type === FETCH_BILIBILI_RESOURCE
    ? sender?.tab?.id ?? null
    : "tabId" in message ? message.tabId ?? null : null

  try {
    switch (message.type) {
      case GET_ACTIVE_VIDEO_CONTEXT: {
        const context = await requestActiveVideoContext(message)
        return { ok: true, type: GET_ACTIVE_VIDEO_CONTEXT, tabId, context }
      }
      case OPEN_SIDEPANEL: {
        await checkedTab(message)
        const opened = await openSidepanel(tabId)
        return { ok: true, type: OPEN_SIDEPANEL, tabId, opened }
      }
      case ANALYZE_VIDEO: {
        const context = await requestActiveVideoContext(message)
        return { ok: true, type: ANALYZE_VIDEO, tabId, context, accepted: context.isReady }
      }
      case JUMP_TO_TIMESTAMP: {
        const identity = resolveJumpIdentity(message.identity)
        if (!identity) throw new Error("The target video identity is invalid.")

        const adapter = resolvePlatformAdapterForIdentity(identity)
        if (!adapter) throw new Error("The target video platform is not supported.")

        const tab = await checkedTab(message)
        if (resolvePlatformAdapter(tab.url)?.getVideoIdentity(new URL(tab.url))?.contentKey === identity.contentKey) {
          const jumped = await jumpToTimestamp(tabId, identity, message.timestampSeconds)
          return {
            ok: true,
            type: JUMP_TO_TIMESTAMP,
            tabId,
            timestampSeconds: message.timestampSeconds,
            jumped,
            openedNewTab: false,
          }
        }

        if (message.openVideo !== true) throw new Error("The video or part changed.")
        const newTab = await chrome.tabs.create({
          windowId: tab.windowId,
          url: adapter.buildTimestampUrl(identity, message.timestampSeconds),
          active: true,
        })
        return {
          ok: true,
          type: JUMP_TO_TIMESTAMP,
          tabId: newTab.id ?? null,
          timestampSeconds: message.timestampSeconds,
          jumped: true,
          openedNewTab: true,
        }
      }
      case FETCH_VIDEO_TRANSCRIPT: {
        const result = await runTranscriptRequest(message)
        if (result.ok === false) {
          return { ...result, type: FETCH_VIDEO_TRANSCRIPT, tabId }
        }
        return {
          ok: true,
          type: FETCH_VIDEO_TRANSCRIPT,
          tabId,
          video: result.video,
          transcript: result.transcript,
        }
      }
      case FETCH_BILIBILI_RESOURCE: {
        const senderDocumentUrl = sender?.url ?? sender?.tab?.url ?? ""
        const requestPageUrl = message.pageUrl
        if (!isAllowedBilibiliResourceUrl(message.url)
          || !isAllowedBilibiliTransport(message.url, requestPageUrl)
          || !isSupportedBilibiliVideoUrl(senderDocumentUrl)) {
          throw new Error("Bilibili resource request is not allowed from this page.")
        }
        if (sender?.id !== chrome.runtime.id || typeof sender.tab?.id !== "number") {
          throw new Error("Bilibili resource request has no trusted source tab.")
        }
        const sourceTab = sender.tab
        const currentPageUrl = sourceTab.url ?? ""
        const sourceTabId = sourceTab.id
        const sourceWindowId = sourceTab.windowId
        let senderDocumentOrigin: string
        let currentPageOrigin: string
        try {
          senderDocumentOrigin = new URL(senderDocumentUrl).origin
          currentPageOrigin = new URL(currentPageUrl).origin
        } catch {
          throw new Error("Bilibili resource request has no trusted source tab.")
        }
        if (sender.frameId !== 0 || !Number.isSafeInteger(sourceTabId)
          || !Number.isSafeInteger(sourceWindowId) || typeof sourceTab.url !== "string"
          || requestPageUrl !== currentPageUrl
          || senderDocumentOrigin !== currentPageOrigin) {
          throw new Error("Bilibili resource request has no trusted source tab.")
        }

        const load = message.requestId ? loads.get(message.requestId) : undefined
        if (message.requestId && (!load || load.request.tabId !== tabId
          || load.request.windowId !== sourceWindowId || load.request.pageUrl !== requestPageUrl
          || resolvePlatformAdapter(requestPageUrl)?.getVideoIdentity(new URL(requestPageUrl))?.contentKey !== load.request.identity.contentKey)) {
          throw new Error("The transcript request is no longer active on this page.")
        }
        if (message.resourceId && bilibiliResourceLoads.has(message.resourceId)) {
          throw new Error("The Bilibili resource request is already active.")
        }
        if (!load && (!message.resourceId || typeof message.deadlineAt !== "number")) {
          throw new Error("The independent Bilibili resource lifetime is missing.")
        }
        const operation = load?.operation ?? new TranscriptOperation(message.deadlineAt)
        if (!load && message.resourceId) {
          bilibiliResourceLoads.set(message.resourceId, {
            tabId: sender.tab.id,
            windowId: sender.tab.windowId,
            frameId: sender.frameId ?? 0,
            pageUrl: requestPageUrl,
            operation,
          })
        }
        try {
          return await operation.wait(async () => {
            await assertActiveBilibiliSource(sourceTabId, sourceWindowId, currentPageUrl)
            operation.check()
            const response = await fetch(message.url, {
              signal: operation.signal,
              method: "GET",
              credentials: "include",
              cache: "no-store",
              redirect: "error",
              referrer: "https://www.bilibili.com/",
              referrerPolicy: "strict-origin-when-cross-origin",
              headers: { Accept: "application/json, text/plain, */*" },
            }).catch(() => { throw new Error("Bilibili resource request failed.") })
            operation.check()
            const isBinary = new URL(message.url).pathname === "/x/v2/subtitle/web/view"
            // A terminal status is authoritative even when its body stalls or is unreadable.
            let body = ""
            if ([401, 403, 429].includes(response.status)) {
              void response.body?.cancel().catch(() => undefined)
            } else {
              body = isBinary
                ? encodeBase64(await readBilibiliResponseBytes(response, undefined, operation.signal))
                : await readBilibiliResponseText(response, undefined, operation.signal)
            }
            const retryAfterHeader = response.headers.get("retry-after")
            const retryAfter = retryAfterHeader !== null
              && retryAfterHeader.length <= MAX_RETRY_AFTER_HEADER_LENGTH
              && /^[\x20-\x7e]*$/.test(retryAfterHeader)
              ? retryAfterHeader
              : undefined
            return {
              ok: true,
              type: FETCH_BILIBILI_RESOURCE,
              tabId,
              status: response.status,
              body,
              encoding: isBinary ? "base64" : "utf8",
              ...(retryAfter !== undefined ? { retryAfter } : {}),
            } as const
          })
        } finally {
          if (!load) {
            if (message.resourceId) bilibiliResourceLoads.delete(message.resourceId)
            operation.dispose()
          }
        }
      }
    }
  } catch (error) {
    return {
      ok: false,
      type: message.type,
      tabId,
      error: error instanceof Error ? error.message : "Unknown background failure.",
    }
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = ""
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

function abortBilibiliResources(tabId: number, reason: Error, currentUrl?: string): void {
  for (const resource of bilibiliResourceLoads.values()) {
    if (resource.tabId === tabId && resource.pageUrl !== currentUrl) resource.operation.abort(reason)
  }
}

async function checkedTab({ tabId, windowId, generation, pageUrl }: Partial<VideoTarget>) {
  if (tabId == null || ![tabId, windowId, generation].every(n => n != null && Number.isSafeInteger(n) && n >= 0)
    || typeof pageUrl !== "string") throw new Error("Missing source window or tab.")
  const tab = await getTab(tabId)
  if (!tab) throw new Error("The source tab was closed.")
  if (tab.id !== tabId || tab.windowId !== windowId || !tab.active || tab.pendingUrl || tab.url !== pageUrl) {
    throw new Error("The source video or part changed. Retry on the current page.")
  }
  return { ...tab, id: tabId, url: pageUrl }
}

async function requestActiveVideoContext(target: Partial<VideoTarget>): Promise<ActiveVideoContext> {
  const tab = await checkedTab(target)
  const tabId = tab.id
  const adapter = tab?.url ? resolvePlatformAdapter(tab.url) : null
  if (!tab?.url || !adapter) {
    return createUnsupportedVideoContext(tab?.url ?? "")
  }
  if (adapter.requiresActivePageSignal === true) {
    await activateSourcePage(target)
  }

  let context: ActiveVideoContext
  try {
    context = await readActiveVideoContextFromContent(tabId)
  } catch (error) {
    if (!isMissingContentReceiverError(error)) throw error
    await checkedTab(target)
    if (adapter.requiresActivePageSignal === true) await assertFocusedWindow(tab.windowId)
    if (!await injectContentScript(tabId, tab.url)) {
      const fallbackTab = await checkedTab(target)
      if (adapter.requiresActivePageSignal === true) await assertFocusedWindow(tab.windowId)
      return createVideoFallbackContext(fallbackTab)
    }
    if (adapter.requiresActivePageSignal === true) {
      await activateSourcePage(target)
    } else {
      await checkedTab(target)
    }
    context = await readActiveVideoContextFromContent(tabId)
  }
  // A Bilibili SPA can regain focus in the same turn that the content bridge
  // receives its active-page signal. If that first read observes a transient
  // metadata fetch failure, give the bridge one bounded retry after the signal
  // has settled. Refusal and login errors are terminal and are deliberately not
  // retried here.
  if (adapter.requiresActivePageSignal === true && context.metadataErrorCode === "metadata_fetch_failed") {
    try {
      // Reassert page activity in case the worker's previous focus sync raced
      // the surface read and left the content bridge inactive.
      await activateSourcePage(target)
      await new Promise((resolve) => setTimeout(resolve, 25))
      const retried = await readActiveVideoContextFromContent(tabId)
      if (retried.metadataErrorCode !== "metadata_fetch_failed" || retried.isReady) context = retried
    } catch {
      // Preserve the original diagnostic if the bridge disappeared during the
      // retry; the final ownership check below still fails closed.
    }
  }
  await checkedTab(target)
  if (adapter.requiresActivePageSignal === true) await assertFocusedWindow(tab.windowId)
  const expected = resolvePlatformAdapter(tab.url)?.getVideoIdentity(new URL(tab.url))
  if (context.url !== tab.url || context.contentKey !== (expected?.contentKey ?? null)) throw new Error("Video context changed.")
  return context
}

async function assertFocusedWindow(windowId: number): Promise<void> {
  const window = await chrome.windows.get(windowId)
  if (!window.focused) throw new Error("The source browser window is no longer focused.")
}

async function assertActiveBilibiliSource(tabId: number, windowId: number, pageUrl: string): Promise<void> {
  const tab = await getTab(tabId)
  if (!tab || tab.id !== tabId || tab.windowId !== windowId || !tab.active
    || tab.pendingUrl || tab.url !== pageUrl) {
    throw new Error("The Bilibili source tab is no longer active on this page.")
  }
  await assertFocusedWindow(windowId)
}

async function activateSourcePage(target: Partial<VideoTarget>): Promise<void> {
  // Script injection may have completed after the source lost focus.
  await checkedTab(target)
  await assertFocusedWindow(target.windowId!)
  const activityGeneration = pageActivityGeneration
  const tabId = target.tabId!
  await sendPageActivity(tabId, true)
  try {
    await checkedTab(target)
    await assertFocusedWindow(target.windowId!)
  } catch (error) {
    // Reconcile against current ownership, not a stale activation or an unrelated tab's completion.
    if (activityGeneration === pageActivityGeneration) await synchronizePageActivity()
    else await latestPageActivitySync
    throw error
  }
}

async function sendContentScriptMessage(
  tabId: number,
  message: ContentScriptRequestMessage,
): Promise<ContentScriptResponseMessage> {
  return (await chrome.tabs.sendMessage(tabId, message)) as ContentScriptResponseMessage
}

async function injectContentScript(tabId: number, tabUrl: string): Promise<boolean> {
  const files = await findMatchingContentScriptFiles(tabUrl)
  if (files.length === 0) return false
  await chrome.scripting.executeScript({ target: { tabId }, files })
  return true
}

async function findMatchingContentScriptFiles(tabUrl: string): Promise<string[]> {
  const manifest = chrome.runtime.getManifest() as chrome.runtime.Manifest & {
    content_scripts?: Array<{ matches?: string[]; js?: string[] }>
  }
  const entry = manifest.content_scripts?.find((script) =>
    script.matches?.some((pattern) => matchesManifestPattern(tabUrl, pattern)),
  )
  return entry?.js ?? []
}

async function readActiveVideoContextFromContent(tabId: number): Promise<ActiveVideoContext> {
  const response = await sendContentScriptMessage(tabId, {
    channel: RUNTIME_MESSAGE_NAMESPACE,
    type: GET_ACTIVE_VIDEO_CONTEXT,
  })
  if (response.ok === false) throw new Error(response.error)
  if (response.type !== GET_ACTIVE_VIDEO_CONTEXT) {
    throw new Error("Content script returned an unexpected response type.")
  }
  return response.context
}

async function getTab(tabId: number): Promise<chrome.tabs.Tab | null> {
  try {
    return await chrome.tabs.get(tabId)
  } catch {
    return null
  }
}

function createVideoFallbackContext(tab: chrome.tabs.Tab): ActiveVideoContext {
  const url = tab.url ?? ""
  const adapter = resolvePlatformAdapter(url)
  const identity = adapter?.getVideoIdentity(new URL(url)) ?? null
  if (!adapter || !identity) return createUnsupportedVideoContext(url)

  const canonicalUrl = new URL(adapter.buildTimestampUrl(identity, 0))
  canonicalUrl.searchParams.delete("t")
  return {
    pageType: "video",
    platform: identity.platform,
    videoId: identity.videoId,
    partId: identity.partId ?? null,
    contentKey: identity.contentKey,
    url,
    canonicalUrl: canonicalUrl.toString(),
    title: tab.title?.trim() || null,
    author: null,
    timestampSeconds: 0,
    isReady: false,
    metadataErrorCode: null,
  }
}

/**
 * The jump request crosses a privileged boundary: its identity decides which page the
 * background is allowed to navigate a tab to. Only an identity the platform adapters
 * could have produced themselves is accepted, so `parseContentKey` is used to reverse
 * the canonical key and every field must agree with it. A malformed identity resolves
 * to `null` and must never reach `resolvePlatformAdapterForIdentity`, `checkedTab`
 * or `chrome.tabs.create`.
 */
function resolveJumpIdentity(value: unknown): VideoIdentity | null {
  if (typeof value !== "object" || value === null) return null

  const candidate = value as {
    platform?: unknown
    videoId?: unknown
    partId?: unknown
    contentKey?: unknown
  }
  if (typeof candidate.platform !== "string") return null
  if (typeof candidate.videoId !== "string") return null
  if (typeof candidate.contentKey !== "string") return null

  const parsed = parseContentKey(candidate.contentKey)
  if (!parsed) return null
  if (candidate.platform !== parsed.platform) return null
  if (candidate.videoId !== parsed.videoId) return null

  if (parsed.platform === "youtube") {
    // A YouTube identity has no part, so an explicit part — including `null` — is a
    // forged field rather than metadata to drop silently.
    if (candidate.partId !== undefined) return null
    return { platform: "youtube", videoId: parsed.videoId, contentKey: parsed.contentKey }
  }

  // The canonical key is authoritative for the part; an omitted part is filled in from
  // it, while an explicit part has to match exactly.
  if (candidate.partId !== undefined && candidate.partId !== parsed.partId) return null
  return {
    platform: "bilibili",
    videoId: parsed.videoId,
    partId: parsed.partId,
    contentKey: parsed.contentKey,
  }
}

async function jumpToTimestamp(
  tabId: number | null,
  identity: VideoIdentity,
  timestampSeconds: number,
): Promise<boolean> {
  if (tabId === null) return false
  try {
    const response = await sendContentScriptMessage(tabId, {
      channel: RUNTIME_MESSAGE_NAMESPACE,
      type: JUMP_TO_TIMESTAMP,
      identity,
      timestampSeconds,
    })
    if (response.ok === false) throw new Error(response.error)
    if (response.type !== JUMP_TO_TIMESTAMP) {
      throw new Error("Content script returned an unexpected response type.")
    }
    return response.jumped
  } catch (error) {
    if (isMissingContentReceiverError(error)) return false
    throw error
  }
}

async function openSidepanel(tabId: number | null): Promise<boolean> {
  if (tabId === null) return false
  const chromeWithSidePanel = chrome as typeof chrome & {
    sidePanel?: { open: (options: { tabId: number }) => Promise<void> | void }
  }
  if (!chromeWithSidePanel.sidePanel) return false
  await chromeWithSidePanel.sidePanel.open({ tabId })
  return true
}

async function runTranscriptRequest(request: TranscriptRequest) {
  const { requestId, tabId } = request
  if (loads.has(requestId)) throw new Error("Duplicate transcript request.")
  const operation = new TranscriptOperation(request.deadlineAt)
  loads.set(requestId, { request, operation })
  const cancel = () => {
    void chrome.tabs.sendMessage(tabId, cancelTranscriptMessage(request)).catch(() => undefined)
  }
  operation.signal.addEventListener("abort", cancel)
  try {
    return await operation.wait(() => requestVideoTranscript({ ...request, deadlineAt: operation.deadlineAt }, operation))
  } finally {
    loads.delete(requestId)
    operation.signal.removeEventListener("abort", cancel)
    operation.cancel()
    operation.dispose()
  }
}

async function requestVideoTranscript(message: TranscriptRequest, operation: TranscriptOperation) {
  const { tabId } = message
  const identity = resolveJumpIdentity(message.identity)
  if (!identity) throw new Error("The transcript target is invalid.")
  const checkSource = async () => {
    operation.check()
    const tab = await checkedTab(message)
    if (resolvePlatformAdapterForIdentity(identity)?.requiresActivePageSignal === true) await assertFocusedWindow(message.windowId)
    operation.check()
    if (!tab.url || resolvePlatformAdapter(tab.url)?.getVideoIdentity(new URL(tab.url))?.contentKey !== identity.contentKey) {
      throw new Error("The source video or part changed. Retry on the current page.")
    }
    return tab.url
  }

  const target = { ...message, identity }
  await checkSource()
  let response: ContentScriptResponseMessage
  try {
    response = await sendContentScriptMessage(tabId, target)
  } catch (error) {
    const url = await checkSource()
    if (!isMissingContentReceiverError(error)) throw error
    if (!(await injectContentScript(tabId, url))) {
      throw new Error("The source page is not ready. Reload the page and try again.")
    }
    await checkSource()
    response = await sendContentScriptMessage(tabId, target)
  }

  await checkSource()
  if (response.type !== FETCH_VIDEO_TRANSCRIPT) {
    throw new Error("Content script returned an unexpected response type.")
  }
  if (response.ok === false) return response
  if (resolveJumpIdentity(response.video)?.contentKey !== identity.contentKey) {
    throw new Error("The transcript does not match the requested video part.")
  }
  return response
}

function isMissingContentReceiverError(error: unknown) {
  return error instanceof Error
    && error.message.includes("Could not establish connection. Receiving end does not exist.")
}
