import {
  PENDING_HISTORY_OPEN_KEY,
  isPendingHistoryOpenPayload,
  withHistoryOpenLock,
  type PendingHistoryOpenPayload,
} from "@/features/history/lib/pending-history-open"

/**
 * Options opens the target panel before publishing its request under
 * `PENDING_HISTORY_OPEN_KEY`. A startup read covers late listener registration.
 * This adapter owns the side-panel half of that handoff: the best-effort
 * initial read, the `chrome.storage.onChanged` subscription, payload
 * validation through the shared helper, and the storage key cleanup.
 *
 * It deliberately knows nothing about history restore, transcript
 * publication, Ask state, or presentation. `onOpen` is the only thing it
 * triggers, and the caller owns everything that happens inside it.
 */

export type PendingHistoryOpenStorageChanges = {
  [key: string]: { newValue?: unknown }
}

export type PendingHistoryOpenStorageChangeListener = (
  changes: PendingHistoryOpenStorageChanges,
  areaName: string,
) => void

/**
 * Narrow storage surface so the lifecycle can be tested without Chrome.
 * A failed remove must reject: it is the claim, not best-effort cleanup.
 */
export type PendingHistoryOpenStorage = {
  exclusive: typeof withHistoryOpenLock
  get: (key: string) => Promise<Record<string, unknown> | undefined>
  remove: (key: string) => Promise<void>
  addChangeListener: (listener: PendingHistoryOpenStorageChangeListener) => void
  removeChangeListener: (listener: PendingHistoryOpenStorageChangeListener) => void
}

export type PendingHistoryOpenAdapterOptions = {
  onOpen: (payload: PendingHistoryOpenPayload) => Promise<void> | void
  getWindowId?: () => Promise<number | undefined>
  onError?: (error: unknown) => void
  storage?: PendingHistoryOpenStorage
}

export type PendingHistoryOpenAdapter = {
  start: () => void
  stop: () => void
}

export function createChromePendingHistoryOpenStorage(
  source: typeof globalThis.chrome | undefined = globalThis.chrome,
): PendingHistoryOpenStorage {
  return {
    exclusive: withHistoryOpenLock,
    async get(key) {
      const local = source?.storage?.local
      if (!local?.get) return undefined
      return local.get(key)
    },
    async remove(key) {
      const local = source?.storage?.local
      if (!local?.remove) throw new Error("History request storage unavailable")
      await local.remove(key)
    },
    addChangeListener(listener) {
      source?.storage?.onChanged?.addListener?.(listener)
    },
    removeChangeListener(listener) {
      source?.storage?.onChanged?.removeListener?.(listener)
    },
  }
}

export function createPendingHistoryOpenAdapter({
  onOpen,
  getWindowId = async () => (await chrome.windows.getCurrent()).id,
  onError,
  storage = createChromePendingHistoryOpenStorage(),
}: PendingHistoryOpenAdapterOptions): PendingHistoryOpenAdapter {
  let active = false
  let stopped = false
  let keyRevision = 0
  let registeredListener: PendingHistoryOpenStorageChangeListener | null = null

  /**
   * Invalid payloads are ignored entirely: no open, no key removal, so a
   * malformed producer write cannot erase a payload another consumer needs.
   */
  const consumePayload = async (rawValue: unknown) => {
    if (!active || !isPendingHistoryOpenPayload(rawValue)) return
    try {
      if (rawValue.targetWindowId !== undefined) {
        const id = await getWindowId()
        if (id == null) throw new Error("Missing side panel window")
        if (id !== rawValue.targetWindowId) return
      }
      const claimed = await storage.exclusive(async () => {
        const current = (await storage.get(PENDING_HISTORY_OPEN_KEY))?.[PENDING_HISTORY_OPEN_KEY]
        if (!active || !isPendingHistoryOpenPayload(current) ||
          current.requestId !== rawValue.requestId || current.targetWindowId !== rawValue.targetWindowId ||
          current.requestedAt !== rawValue.requestedAt || current.videoId !== rawValue.videoId ||
          current.contentKey !== rawValue.contentKey || current.analysisRunId !== rawValue.analysisRunId ||
          current.localSourceId !== rawValue.localSourceId) return false
        await storage.remove(PENDING_HISTORY_OPEN_KEY)
        return true
      })
      if (claimed && active) await onOpen(rawValue)
    } catch (error) {
      if (active) onError?.(error)
    }
  }

  const handleChange: PendingHistoryOpenStorageChangeListener = (changes, areaName) => {
    if (areaName !== "local") return
    const change = changes[PENDING_HISTORY_OPEN_KEY]
    if (change) {
      keyRevision++
      void consumePayload(change.newValue)
    }
  }

  const start = () => {
    if (stopped || registeredListener) return
    active = true
    registeredListener = handleChange
    storage.addChangeListener(handleChange)

    void (async () => {
      try {
        const stored = await storage.get(PENDING_HISTORY_OPEN_KEY)
        // A change (including removal) supersedes the startup read.
        if (keyRevision === 0) await consumePayload(stored?.[PENDING_HISTORY_OPEN_KEY])
      } catch (error) {
        if (active) onError?.(error)
      }
    })()
  }

  const stop = () => {
    if (stopped) return
    stopped = true
    active = false
    const listener = registeredListener
    registeredListener = null
    if (listener) storage.removeChangeListener(listener)
  }

  return { start, stop }
}
