import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import type { ActiveVideoContext, VideoIdentity } from "@/features/platform/types"
import { createUnsupportedVideoContext } from "@/lib/runtime/current-video"
import {
  type VideoTarget,
  ANALYZE_VIDEO,
  GET_ACTIVE_VIDEO_CONTEXT,
  JUMP_TO_TIMESTAMP,
  OPEN_SIDEPANEL,
  RUNTIME_MESSAGE_NAMESPACE,
  sendRuntimeMessage,
  isActiveVideoContextChangedMessage,
  type RuntimeMessageParseError,
  type RuntimeResponseMessage,
} from "@/lib/runtime/messages"
import { ThemeProvider } from "@/lib/theme/theme-provider"

export type ExtensionSurfaceName = "popup" | "sidepanel" | "options"

type ExtensionSurfaceConfig = {
  name: ExtensionSurfaceName
  title: string
  description: string
  minHeightClassName: string
  minWidthClassName: string
}

const SURFACE_CONFIG: Record<ExtensionSurfaceName, ExtensionSurfaceConfig> = {
  popup: {
    name: "popup",
    title: "Popup workspace",
    description: "Quick context and launch actions for the active video tab.",
    minHeightClassName: "min-h-[480px]",
    minWidthClassName: "min-w-[360px]",
  },
  sidepanel: {
    name: "sidepanel",
    title: "Sidepanel workspace",
    description: "Pinned context for video analysis and future summaries.",
    minHeightClassName: "min-h-screen",
    minWidthClassName: "min-w-[320px]",
  },
  options: {
    name: "options",
    title: "Workspace settings",
    description: "Shared runtime preferences and diagnostics for extension surfaces.",
    minHeightClassName: "min-h-screen",
    minWidthClassName: "min-w-full",
  },
}

const ExtensionSurfaceContext = createContext<ExtensionSurfaceConfig | null>(null)
const EMPTY_CONTEXT = createUnsupportedVideoContext()
type RuntimeStatus = "idle" | "loading" | "ready" | "error"

export type JumpToTimestampResult =
  | { ok: true; openedNewTab: boolean }
  | { ok: false; error: string }

export function deriveJumpToTimestampResult(
  response: RuntimeResponseMessage | RuntimeMessageParseError,
): JumpToTimestampResult {
  if (response.ok === false) return { ok: false, error: response.error }
  if (response.type !== JUMP_TO_TIMESTAMP) {
    return { ok: false, error: "Unexpected runtime response while jumping to timestamp." }
  }
  if (!response.jumped && !response.openedNewTab) {
    return { ok: false, error: "Unable to jump: the active video tab did not respond." }
  }
  return { ok: true, openedNewTab: response.openedNewTab }
}

type RuntimeBridgeContextValue = {
  status: RuntimeStatus
  videoContext: ActiveVideoContext
  activeTabId: number | null
  target: VideoTarget | null
  verifyTarget: (target: VideoTarget) => Promise<boolean>
  ownsTarget: (target: VideoTarget) => boolean
  lastError: string | null
  refreshCurrentVideo: () => Promise<void>
  pauseVideo: (paused: boolean) => void
  openSidepanel: () => Promise<void>
  requestAnalysis: () => Promise<void>
  jumpToTimestamp: (
    identity: VideoIdentity,
    timestampSeconds: number,
    openVideo?: boolean,
  ) => Promise<JumpToTimestampResult>
}

const RuntimeBridgeContext = createContext<RuntimeBridgeContextValue | null>(null)

type ExtensionProvidersProps = PropsWithChildren<{ surface: ExtensionSurfaceName }>

export function ExtensionProviders({ surface, children }: ExtensionProvidersProps) {
  const value = useMemo(() => SURFACE_CONFIG[surface], [surface])
  const [status, setStatus] = useState<RuntimeStatus>(surface === "options" ? "idle" : "loading")
  const [videoContext, setVideoContext] = useState<ActiveVideoContext>(EMPTY_CONTEXT)
  const [target, setTarget] = useState<VideoTarget | null>(null)
  const [lastError, setLastError] = useState<string | null>(null)
  const current = useRef<VideoTarget | null>(null)
  const windowId = useRef<number>()
  const sequence = useRef(0)
  const paused = useRef(false)
  const invalidate = useCallback(() => {
    sequence.current++
    current.current = null
    setTarget(null)
    setVideoContext(EMPTY_CONTEXT)
  }, [])
  const pauseVideo = useCallback((next: boolean) => {
    if (paused.current === next) return
    paused.current = next
    invalidate()
    setStatus("idle")
  }, [invalidate])

  // Only the surface knows its owning window. A worker's currentWindow can be
  // an entirely different window, including when the surface is reloaded.
  const capture = useCallback(async (generation: number): Promise<VideoTarget> => {
    const id = (await chrome.windows.getCurrent()).id
    if (id == null || !Number.isSafeInteger(id) || id < 0 || (windowId.current != null && windowId.current !== id)) {
      throw new Error("Cannot identify the source window.")
    }
    windowId.current = id
    const [tab] = await chrome.tabs.query({ active: true, windowId: id })
    if (!tab?.active || tab.windowId !== id || tab.id == null || tab.pendingUrl || !tab.url) {
      throw new Error("No stable active tab in this window.")
    }
    return { windowId: id, tabId: tab.id, pageUrl: tab.url, generation }
  }, [])
  const matches = useCallback(async (expected: VideoTarget) => {
    try {
      const live = await capture(expected.generation)
      return expected.windowId === live.windowId && expected.tabId === live.tabId && expected.pageUrl === live.pageUrl
    } catch { return false }
  }, [capture])
  const ownsTarget = useCallback((expected: VideoTarget) => current.current === expected && !paused.current, [])
  const verifyTarget = useCallback(async (expected: VideoTarget) =>
    ownsTarget(expected) && await matches(expected) && ownsTarget(expected), [matches, ownsTarget])

  const readContext = useCallback(async (type: typeof GET_ACTIVE_VIDEO_CONTEXT | typeof ANALYZE_VIDEO) => {
    if (paused.current) return
    const generation = ++sequence.current
    setStatus("loading")
    try {
      const source = await capture(generation)
      if (generation !== sequence.current) return
      const response = await sendRuntimeMessage({ channel: RUNTIME_MESSAGE_NAMESPACE, type, ...source })
      if (response.ok === false) throw new Error(response.error)
      if ((response.type !== GET_ACTIVE_VIDEO_CONTEXT && response.type !== ANALYZE_VIDEO)
        || response.tabId !== source.tabId || response.context.url !== source.pageUrl || !await matches(source)) {
        throw new Error("The source tab changed.")
      }
      if (generation !== sequence.current) return
      const previous = current.current
      if (!previous || previous.tabId !== source.tabId || previous.pageUrl !== source.pageUrl) {
        current.current = source
        setTarget(source)
      }
      setVideoContext(response.context)
      setStatus("ready")
      setLastError(null)
    } catch (error) {
      if (generation !== sequence.current) return
      invalidate()
      setStatus("error")
      setLastError(error instanceof Error ? error.message : "Video context unavailable.")
    }
  }, [capture, invalidate, matches])
  const refreshCurrentVideo = useCallback(() => readContext(GET_ACTIVE_VIDEO_CONTEXT), [readContext])
  const requestAnalysis = useCallback(() => readContext(ANALYZE_VIDEO), [readContext])
  const openSidepanel = useCallback(async () => {
    if (!target || !await verifyTarget(target)) return
    const response = await sendRuntimeMessage({ channel: RUNTIME_MESSAGE_NAMESPACE, type: OPEN_SIDEPANEL, ...target })
    if (response.ok === false) setLastError(response.error)
  }, [target, verifyTarget])
  const jumpToTimestamp = useCallback(async (
    identity: VideoIdentity, timestampSeconds: number, openVideo = false,
  ): Promise<JumpToTimestampResult> => {
    const generation = sequence.current
    const source: VideoTarget | null = target ?? (openVideo ? await capture(generation).catch(() => null) : null)
    if (!source || (target && !await verifyTarget(target)) || generation !== sequence.current
      || (!openVideo && identity.contentKey !== videoContext.contentKey)) {
      return { ok: false, error: "The source tab changed." }
    }
    const response = await sendRuntimeMessage({
      channel: RUNTIME_MESSAGE_NAMESPACE, type: JUMP_TO_TIMESTAMP, ...source, identity, timestampSeconds, openVideo,
    })
    return deriveJumpToTimestampResult(response)
  }, [target, verifyTarget, videoContext.contentKey, capture])

  useEffect(() => {
    if (surface === "options") return
    const reset = () => {
      if (paused.current) return
      invalidate()
      void refreshCurrentVideo()
    }
    const activated = (info: { windowId: number }) => {
      if (info.windowId === windowId.current || windowId.current == null) reset()
    }
    const updated = (_id: number, change: { url?: string, status?: string }, tab: chrome.tabs.Tab) => {
      if (paused.current || !tab?.active || tab.windowId !== windowId.current) return
      if (change.status === "loading" || change.url) invalidate()
      if (change.status === "complete" || change.url) void refreshCurrentVideo()
    }
    const focused = (focusedWindowId: number) => {
      if (paused.current || focusedWindowId === chrome.windows.WINDOW_ID_NONE) return
      void chrome.windows.getCurrent().then((window) => {
        // Resolve the side panel's owning window at delivery time. A cached
        // target can outlive a failed background-window navigation read.
        if (!paused.current && window.id === focusedWindowId) void refreshCurrentVideo()
      }).catch(() => undefined)
    }
    const removed = (id: number) => { if (current.current?.tabId === id) reset() }
    const attached = (_: number, info: { newWindowId: number }) => {
      if (info.newWindowId === windowId.current && !current.current) reset()
    }
    const pushed = (message: unknown) => {
      const source = current.current
      if (!source || !isActiveVideoContextChangedMessage(message) || source.tabId !== message.tabId
        || source.pageUrl !== message.context.url) return
      const generation = sequence.current
      void verifyTarget(source).then(valid => {
        if (valid && generation === sequence.current) setVideoContext(message.context)
      })
    }
    chrome.runtime.onMessage.addListener(pushed)
    chrome.windows.onFocusChanged.addListener(focused)
    chrome.tabs.onActivated.addListener(activated)
    chrome.tabs.onUpdated.addListener(updated)
    chrome.tabs.onRemoved.addListener(removed)
    chrome.tabs.onDetached?.addListener(removed)
    chrome.tabs.onAttached?.addListener(attached)
    void refreshCurrentVideo()
    return () => {
      sequence.current++
      chrome.runtime.onMessage.removeListener(pushed)
      chrome.windows.onFocusChanged.removeListener(focused)
      chrome.tabs.onActivated.removeListener(activated)
      chrome.tabs.onUpdated.removeListener(updated)
      chrome.tabs.onRemoved.removeListener(removed)
      chrome.tabs.onDetached?.removeListener(removed)
      chrome.tabs.onAttached?.removeListener(attached)
    }
  }, [invalidate, refreshCurrentVideo, surface, verifyTarget])

  const runtimeValue = useMemo<RuntimeBridgeContextValue>(() => ({
    status,
    videoContext,
    activeTabId: target?.tabId ?? null,
    target, verifyTarget, ownsTarget,
    lastError,
    refreshCurrentVideo,
    pauseVideo,
    openSidepanel,
    requestAnalysis,
    jumpToTimestamp,
  }), [target, verifyTarget, ownsTarget, jumpToTimestamp, lastError, openSidepanel, pauseVideo, refreshCurrentVideo, requestAnalysis, status, videoContext])

  return (
    <ThemeProvider>
      <ExtensionSurfaceContext.Provider value={value}>
        <RuntimeBridgeContext.Provider value={runtimeValue}>
          {children}
        </RuntimeBridgeContext.Provider>
      </ExtensionSurfaceContext.Provider>
    </ThemeProvider>
  )
}

export function useExtensionSurface() {
  const context = useContext(ExtensionSurfaceContext)
  if (!context) throw new Error("useExtensionSurface must be used within ExtensionProviders")
  return context
}

export function useRuntimeBridge() {
  const context = useContext(RuntimeBridgeContext)
  if (!context) throw new Error("useRuntimeBridge must be used within ExtensionProviders")
  return context
}
