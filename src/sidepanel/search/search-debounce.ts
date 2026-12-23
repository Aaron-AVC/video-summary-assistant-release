export const SEARCH_DEBOUNCE_MS = 280

export type SearchDebounceState = {
  isPending: boolean
  isComposing: boolean
}

export type SearchDebounceController = {
  setComposing: (composing: boolean) => void
  onQueryChange: (query: string) => void
  onImmediateSubmit: () => void
  cancel: (options?: { resetComposing?: boolean }) => void
  dispose: () => void
  getState: () => SearchDebounceState
}

export function createSearchDebounceController(options: {
  delayMs?: number
  canSearch: () => boolean
  onRunSearch: (query: string) => void | Promise<void>
  onClearResults: () => void
  onStateChange?: (state: SearchDebounceState) => void
}): SearchDebounceController {
  const delayMs = options.delayMs ?? SEARCH_DEBOUNCE_MS
  let timer: ReturnType<typeof setTimeout> | null = null
  let isComposing = false
  let lastState: SearchDebounceState = { isPending: false, isComposing: false }

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const publishState = () => {
    const next: SearchDebounceState = {
      isPending: timer !== null,
      isComposing,
    }
    if (next.isPending === lastState.isPending && next.isComposing === lastState.isComposing) {
      return
    }
    lastState = next
    options.onStateChange?.(next)
  }

  return {
    getState() {
      return lastState
    },
    setComposing(composing: boolean) {
      isComposing = composing
      if (composing) {
        clearTimer()
      }
      publishState()
    },
    onQueryChange(query: string) {
      clearTimer()
      if (query.trim().length === 0) {
        options.onClearResults()
        publishState()
        return
      }
      if (isComposing || !options.canSearch()) {
        publishState()
        return
      }
      timer = setTimeout(() => {
        timer = null
        if (isComposing || !options.canSearch()) {
          publishState()
          return
        }
        void options.onRunSearch(query)
        publishState()
      }, delayMs)
      publishState()
    },
    onImmediateSubmit() {
      clearTimer()
      isComposing = false
      publishState()
    },
    cancel(cancelOptions) {
      clearTimer()
      if (cancelOptions?.resetComposing) {
        isComposing = false
      }
      publishState()
    },
    dispose() {
      clearTimer()
      isComposing = false
    },
  }
}
