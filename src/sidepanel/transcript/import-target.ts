import { resolvePlatformAdapter } from "@/features/platform/registry"
import type { ActiveVideoContext, VideoIdentity } from "@/features/platform/types"

export type ImportTarget = { tabId: number, video: VideoIdentity }

export function activationInvalidatesImport(tabId: number, windowId: number | undefined, active: { tabId: number, windowId: number }) {
  return active.tabId !== tabId && (windowId == null || active.windowId == null || active.windowId === windowId)
}
type Context = Pick<ActiveVideoContext, "url" | "videoId" | "partId" | "platform" | "contentKey" | "pageType">

export function captureImportTarget(context: Context, tabId: number | null): ImportTarget | null {
  if (context.pageType !== "video" || tabId == null) return null
  const video = resolvePlatformAdapter(context.url)?.getVideoIdentity(new URL(context.url))
  return video && video.contentKey === context.contentKey && context.platform === video.platform
    && context.videoId === video.videoId && (video.partId ?? null) === context.partId ? {tabId, video} : null
}

type LiveTab = Pick<chrome.tabs.Tab, "id" | "url" | "pendingUrl" | "active"> & { windowId?: number }

export async function stillBound(target: ImportTarget & { windowId?: number, pageUrl?: string }, read = (id: number): Promise<LiveTab> => chrome.tabs.get(id)) {
  try {
    const tab = await read(target.tabId)
    if (!tab.active || tab.id !== target.tabId || !tab.url || tab.pendingUrl) return false
    if (target.pageUrl !== undefined && target.pageUrl !== tab.url) return false
    if (target.windowId !== undefined && tab.windowId !== target.windowId) return false
    return resolvePlatformAdapter(tab.url)?.getVideoIdentity(new URL(tab.url))?.contentKey === target.video.contentKey
  } catch {
    return false
  }
}
