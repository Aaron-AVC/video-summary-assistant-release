export const TRANSCRIPT_TIMEOUT_MS = 45_000
export const TRANSCRIPT_TIMEOUT = "Transcript loading timed out. Please try again."

// The clock crosses the extension boundary. Timer handles and signals stay local.
export class TranscriptOperation {
  private readonly controller = new AbortController()
  readonly signal = this.controller.signal
  readonly deadlineAt: number
  private readonly timer?: ReturnType<typeof setTimeout>

  constructor(deadlineAt = Date.now() + TRANSCRIPT_TIMEOUT_MS, private readonly parent?: AbortSignal) {
    const now = Date.now()
    this.deadlineAt = Math.min(deadlineAt, now + TRANSCRIPT_TIMEOUT_MS)
    if (parent?.aborted) this.cancel()
    else if (this.deadlineAt <= now) this.expire()
    else {
      parent?.addEventListener("abort", this.cancel, { once: true })
      this.timer = setTimeout(this.expire, this.deadlineAt - now)
    }
  }

  private expire = () => this.controller.abort(new DOMException(TRANSCRIPT_TIMEOUT, "TimeoutError"))
  cancel = () => this.controller.abort(new DOMException("Transcript loading cancelled.", "AbortError"))
  abort(reason: Error) { this.controller.abort(reason) }

  check() {
    if (Date.now() >= this.deadlineAt) this.expire()
    this.signal.throwIfAborted()
  }

  // Chrome messaging and storage promises cannot themselves be aborted.
  async wait<T>(start: () => Promise<T>): Promise<T> {
    this.check()
    let onAbort!: () => void
    try {
      const result = await new Promise<T>((resolve, reject) => {
        onAbort = () => reject(this.signal.reason)
        this.signal.addEventListener("abort", onAbort, { once: true })
        start().then(resolve, reject)
      })
      this.check()
      return result
    } finally {
      this.signal.removeEventListener("abort", onAbort)
    }
  }

  dispose() {
    clearTimeout(this.timer)
    this.parent?.removeEventListener("abort", this.cancel)
  }
}
