export type SearchImeKeyEventInput = {
  key: string
  isComposing?: boolean
  keyCode?: number
}

export type SearchImeSubmitGuard = {
  isComposing: () => boolean
  onCompositionStart: () => void
  onCompositionEnd: () => void
  onCompositionReset: () => void
  onKeyDown: (event: SearchImeKeyEventInput) => void
  onKeyUp: (event: SearchImeKeyEventInput) => void
  onChange: () => void
  onSubmitButtonClick: () => void
  onClear: () => void
  shouldSuppressSubmit: () => boolean
}

function isImeKeySignal(event: SearchImeKeyEventInput): boolean {
  return Boolean(event.isComposing) || event.keyCode === 229 || event.key === "Process"
}

/**
 * Coordinates CJK IME composition lifecycles with form submit events in SearchTab.
 *
 * Keeps suppression armed across synchronous `keydown(Enter/229) -> compositionend -> input -> submit`
 * ordering without intercepting native IME keydown events (`preventDefault`), while clearing stale
 * suppression on subsequent non-IME keys, Enter releases (`keyup`), explicit Submit clicks, or
 * a fresh non-IME Enter keydown.
 */
export function createSearchImeSubmitGuard(): SearchImeSubmitGuard {
  let localComposing = false
  let suppressNextEnterSubmit = false

  return {
    isComposing() {
      return localComposing
    },
    onCompositionStart() {
      localComposing = true
      suppressNextEnterSubmit = false
    },
    onCompositionEnd() {
      // Do NOT clear `suppressNextEnterSubmit` here: browsers may fire
      // `compositionend` and `input` before dispatching an Enter-triggered `submit`.
      localComposing = false
    },
    onCompositionReset() {
      // Preserve `suppressNextEnterSubmit` across React state propagation of
      // `isComposing: true -> false` after `compositionend`; passive effects may
      // flush right before a synthetic/implicit `submit` event in the same turn.
      localComposing = false
    },
    onKeyDown(event) {
      const imeSignal = isImeKeySignal(event)
      if (event.key === "Enter" || event.keyCode === 229 || event.key === "Process") {
        if (localComposing || imeSignal) {
          suppressNextEnterSubmit = true
          return
        }
        if (event.key === "Enter") {
          suppressNextEnterSubmit = false
        }
        return
      }
      if (!imeSignal && !localComposing) {
        suppressNextEnterSubmit = false
      }
    },
    onKeyUp(event) {
      const imeSignal = isImeKeySignal(event)
      if (!localComposing && !imeSignal && (event.key === "Enter" || event.key === "Process")) {
        suppressNextEnterSubmit = false
      }
    },
    onChange() {
      // Preserve pending Enter-confirmation suppression if `input` fires between
      // `compositionend` and `submit` in the same IME commit turn.
    },
    onSubmitButtonClick() {
      if (!localComposing) {
        suppressNextEnterSubmit = false
      }
    },
    onClear() {
      localComposing = false
      suppressNextEnterSubmit = false
    },
    shouldSuppressSubmit() {
      if (localComposing) {
        suppressNextEnterSubmit = false
        return true
      }
      if (suppressNextEnterSubmit) {
        suppressNextEnterSubmit = false
        return true
      }
      return false
    },
  }
}
