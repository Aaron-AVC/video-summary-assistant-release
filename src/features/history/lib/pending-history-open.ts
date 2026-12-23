import { isDocumentKey } from "@/features/transcript/lib/document"
import { isLocalSourceId } from "@/lib/persistence/cache-identity"

/**
 * Cross-surface signal so the Options History tab can ask the sidepanel to
 * load a specific saved analysis without the user having to click Refresh.
 * The sidepanel watches `chrome.storage.onChanged` for this key, loads the
 * referenced record only after claiming the key under the publisher's lock.
 */
export const PENDING_HISTORY_OPEN_KEY = "yt-summarizer.pending-history-open"

export type PendingHistoryOpenPayload = {
  requestId?: string
  targetWindowId?: number
  videoId: string | null
  contentKey?: string
  analysisRunId?: string
  localSourceId?: string
  requestedAt: number
}

export async function withHistoryOpenLock<T>(operation: () => Promise<T>): Promise<T> {
  return await navigator.locks.request(PENDING_HISTORY_OPEN_KEY, operation)
}

export async function publishHistoryOpen(
  input: Omit<PendingHistoryOpenPayload, "requestId" | "targetWindowId" | "requestedAt">,
  source: {
    windows: { getCurrent(): Promise<{ id?: number }> }
    sidePanel: { open(options: { windowId: number }): Promise<void> }
    storage: { local: { set(items: Record<string, PendingHistoryOpenPayload>): Promise<void> } }
  } = globalThis.chrome,
  exclusive: typeof withHistoryOpenLock = withHistoryOpenLock,
) {
  const windowId = (await source.windows.getCurrent()).id
  if (windowId == null || !Number.isSafeInteger(windowId) || windowId < 0 || !source.sidePanel?.open || !source.storage?.local?.set) {
    throw new Error("History opening is unavailable")
  }
  await source.sidePanel.open({ windowId })
  const payload: PendingHistoryOpenPayload = {
    ...input,
    requestId: crypto.randomUUID(),
    targetWindowId: windowId,
    requestedAt: Date.now(),
  }
  await exclusive(() => source.storage.local.set({ [PENDING_HISTORY_OPEN_KEY]: payload }))
}

function validId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value
}

export function isPendingHistoryOpenPayload(
  value: unknown
): value is PendingHistoryOpenPayload {
  if (!value || typeof value !== "object") return false
  const candidate = value as Partial<PendingHistoryOpenPayload>
  if (!Number.isFinite(candidate.requestedAt)) return false
  if ("requestId" in candidate || "targetWindowId" in candidate) {
    if (!validId(candidate.requestId) || !Number.isSafeInteger(candidate.targetWindowId) ||
      candidate.targetWindowId! < 0) return false
  }
  if (candidate.analysisRunId !== undefined && !validId(candidate.analysisRunId)) return false
  if (candidate.videoId === null) {
    return isDocumentKey(candidate.contentKey) && isLocalSourceId(candidate.localSourceId)
  }
  return (
    validId(candidate.videoId) &&
    (candidate.localSourceId === undefined || (isLocalSourceId(candidate.localSourceId) &&
      !!candidate.contentKey && candidate.analysisRunId === undefined)) &&
    (candidate.contentKey === undefined || (validId(candidate.contentKey) &&
      !candidate.contentKey.startsWith("document:")))
  )
}
