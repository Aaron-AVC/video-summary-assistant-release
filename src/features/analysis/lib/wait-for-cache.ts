import { AnalysisAbortedError, throwIfAborted } from "@/features/analysis/lib/structured-analysis"

// Storage reads may outlive the foreground task. Observe late rejections and
// leave the write decision to the guard immediately before the cache put.
export async function waitForCache<T>(signal: AbortSignal, start: () => Promise<T>): Promise<T> {
  throwIfAborted(signal)
  let onAbort: () => void
  const pending = new Promise<T>((resolve, reject) => {
    onAbort = () => reject(new AnalysisAbortedError())
    signal.addEventListener("abort", onAbort, { once: true })
    start().then(resolve, reject)
  })
  try {
    return await pending
  } finally {
    signal.removeEventListener("abort", onAbort!)
  }
}
