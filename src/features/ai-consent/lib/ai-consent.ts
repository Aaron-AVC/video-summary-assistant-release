import { createStorageAccessBoundary } from "@/lib/runtime/storage-access-boundary"

/** Bump for material changes to data processing or the notice, in both languages. */
export const AI_NOTICE_VERSION = "2026-12-21"
export const AI_CONSENT_KEY = "vsa.ai-consent"
const CONSENT_LOCK = "vsa.ai-consent.dispatch"

export type AiConsent = { noticeVersion: string; acceptedAt: string; revision: string }

export class AiConsentRequiredError extends Error {
  constructor() {
    super("AI consent is required. Review the current AI usage notice in Settings to enable AI features.")
    this.name = "AiConsentRequiredError"
  }
}

function parseConsent(value: unknown): AiConsent | null {
  if (!value || typeof value !== "object") return null
  const record = value as Partial<AiConsent>
  const acceptedAtMilliseconds = typeof record.acceptedAt === "string" ? Date.parse(record.acceptedAt) : NaN
  if (record.noticeVersion !== AI_NOTICE_VERSION
    || typeof record.acceptedAt !== "string"
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(record.acceptedAt)
    || !Number.isFinite(acceptedAtMilliseconds)
    || new Date(acceptedAtMilliseconds).toISOString() !== record.acceptedAt
    || typeof record.revision !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(record.revision)) return null
  return { noticeVersion: record.noticeVersion, acceptedAt: record.acceptedAt, revision: record.revision }
}

const boundaries = new WeakMap<object, ReturnType<typeof createStorageAccessBoundary>>()
async function localStorageArea() {
  const area = globalThis.chrome?.storage?.local
  if (!area?.get || !area.set || !area.remove) throw new AiConsentRequiredError()
  let boundary = boundaries.get(area)
  if (!boundary) {
    boundary = createStorageAccessBoundary(area)
    boundaries.set(area, boundary)
  }
  try { await boundary.waitUntilRestricted() }
  catch { throw new AiConsentRequiredError() }
  return area
}

async function withConsentLock<T>(operation: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks
  if (!locks?.request) throw new AiConsentRequiredError()
  return locks.request(CONSENT_LOCK, { mode: "exclusive" }, operation)
}

export async function getAiConsent(): Promise<AiConsent | null> {
  try {
    const area = await localStorageArea()
    const values = await area.get(AI_CONSENT_KEY)
    return parseConsent(values[AI_CONSENT_KEY])
  } catch { throw new AiConsentRequiredError() }
}

/** Serialize a short local AI write with revocation, even before storage events arrive.
 * Never run a Provider request or acquire the consent lock again in the callback. */
export function withAiConsentForLocalWrite<T>(revision: string, write: () => Promise<T>): Promise<T> {
  return withConsentLock(async () => {
    const current = await getAiConsent()
    if (!current || current.revision !== revision) throw new AiConsentRequiredError()
    return write()
  })
}

/** Called only by the explicit notice acceptance action; never by settings migration. */
export async function acceptAiNotice(): Promise<AiConsent> {
  return withConsentLock(async () => {
    const area = await localStorageArea()
    const consent: AiConsent = {
      noticeVersion: AI_NOTICE_VERSION,
      acceptedAt: new Date().toISOString(),
      revision: crypto.randomUUID(),
    }
    await area.set({ [AI_CONSENT_KEY]: consent })
    return consent
  })
}

export async function revokeAiConsent(): Promise<void> {
  await withConsentLock(async () => { await (await localStorageArea()).remove(AI_CONSENT_KEY) })
}

export function subscribeAiConsent(listener: (consent: AiConsent | null) => void): () => void {
  const changes = globalThis.chrome?.storage?.onChanged
  if (!changes?.addListener || !changes.removeListener) throw new AiConsentRequiredError()
  const handle = (entries: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && Object.hasOwn(entries, AI_CONSENT_KEY)) {
      listener(parseConsent(entries[AI_CONSENT_KEY]?.newValue))
    }
  }
  changes.addListener(handle)
  return () => changes.removeListener(handle)
}

type AiRequestAuthorization = {
  signal: AbortSignal
  dispatch: <T>(
    start: (credential?: string) => Promise<T>,
    guard?: (start: (credential: string) => Promise<T>) => Promise<T>,
  ) => Promise<T>
}

/** One client stays bound to its first acceptance, even across a revoke/reaccept cycle. */
export function createAiConsentGuard(expectedRevision?: string) {
  let revision: string | null = expectedRevision ?? null
  const initialConsent = expectedRevision
    ? null
    : withConsentLock(async () => {
      const consent = await getAiConsent()
      if (!consent) throw new AiConsentRequiredError()
      return consent
    }).then(
      (consent) => ({ consent }),
      () => ({ consent: null }),
    )
  return {
    async run<T>(operation: (authorization: AiRequestAuthorization) => Promise<T>, parent?: AbortSignal): Promise<T> {
      const consent = initialConsent
        ? (await initialConsent).consent
        : await getAiConsent()
      if (!consent || (revision && revision !== consent.revision)) throw new AiConsentRequiredError()
      revision = consent.revision
      const expectedRevision = revision
      const controller = new AbortController()
      const abort = () => controller.abort(parent?.reason)
      if (parent?.aborted) abort()
      else parent?.addEventListener("abort", abort, { once: true })
      let unsubscribe: (() => void) | undefined
      try {
        unsubscribe = subscribeAiConsent((current) => {
          if (!current || current.revision !== expectedRevision) controller.abort(new AiConsentRequiredError())
        })
        controller.signal.throwIfAborted()
        const result = await operation({
          signal: controller.signal,
          dispatch: async (start, guard) => {
            // Always take consent before settings. Both locks cover synchronous fetch start.
            const pending = await withConsentLock(async () => {
              const current = await getAiConsent()
              if (!current || current.revision !== expectedRevision) throw new AiConsentRequiredError()
              controller.signal.throwIfAborted()
              if (!guard) return { request: start() }

              let markStarted!: () => void
              const started = new Promise<void>((resolve) => { markStarted = resolve })
              const request = guard((credential) => {
                controller.signal.throwIfAborted()
                const response = start(credential)
                markStarted()
                return response
              })
              // A failed guard can settle without calling start. Release in either case,
              // leaving the response promise inside the wrapper until outside both locks.
              await Promise.race([started, request])
              return { request }
            })
            return pending.request
          },
        })
        controller.signal.throwIfAborted()
        return result
      } catch (error) {
        if (controller.signal.reason instanceof AiConsentRequiredError) throw controller.signal.reason
        throw error
      } finally {
        unsubscribe?.()
        parent?.removeEventListener("abort", abort)
      }
    },
  }
}
