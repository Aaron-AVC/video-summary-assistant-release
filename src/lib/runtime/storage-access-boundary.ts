export type LocalStorageAccessBoundary = {
  waitUntilRestricted: () => Promise<void>
}

type LocalStorageAreaLike = {
  setAccessLevel?: (options: { accessLevel: "TRUSTED_CONTEXTS" }) => void | Promise<void>
}

/** Starts the browser-enforced restriction immediately and memoizes its result. */
export function createStorageAccessBoundary(
  storageArea: LocalStorageAreaLike | null | undefined,
): LocalStorageAccessBoundary {
  let readiness: Promise<void>
  try {
    const setAccessLevel = storageArea?.setAccessLevel
    if (typeof setAccessLevel !== "function") {
      throw new Error("chrome.storage.local.setAccessLevel is unavailable.")
    }
    readiness = Promise.resolve(
      setAccessLevel.call(storageArea, { accessLevel: "TRUSTED_CONTEXTS" }),
    ).then(() => undefined)
  } catch (error) {
    readiness = Promise.reject(error)
  }

  // Keep an unobserved startup failure from becoming an unhandled rejection.
  // Callers still receive the original rejected Promise and fail closed.
  void readiness.catch(() => undefined)

  return { waitUntilRestricted: () => readiness }
}