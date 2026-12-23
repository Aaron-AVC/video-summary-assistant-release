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

import {
  acceptAiNotice,
  getAiConsent,
  revokeAiConsent,
  subscribeAiConsent,
  type AiConsent,
} from "@/features/ai-consent/lib/ai-consent"
import { AiConsentNotice } from "@/features/ai-consent/components/ai-consent-notice"
import { getAiNoticeCopy } from "@/features/ai-consent/lib/notice-copy"
import { useI18n } from "@/lib/i18n/i18n-provider"

type ConsentReader = () => Promise<AiConsent | null>

type AiConsentActionGateOptions = {
  read: ConsentReader
  onNeedsConsent: () => void
  onConsent?: (consent: AiConsent | null) => void
}

/**
 * The action boundary deliberately reads persistence for every action. A
 * missing consent only opens the notice; it never stores or replays the action.
 */
export function createAiConsentActionGate({
  read,
  onNeedsConsent,
  onConsent,
}: AiConsentActionGateOptions) {
  return {
    async ensureConsent(): Promise<AiConsent | null> {
      try {
        const consent = await read()
        onConsent?.(consent)
        if (!consent) {
          onNeedsConsent()
          return null
        }
        return consent
      } catch {
        onConsent?.(null)
        onNeedsConsent()
        return null
      }
    },
  }
}

type AiConsentContextValue = {
  consent: AiConsent | null
  ensureConsent: () => Promise<AiConsent | null>
  showNotice: () => void
  revokeConsent: () => Promise<boolean>
  noticeOpen: boolean
  consentBusy: boolean
}

const DEFAULT_AI_CONSENT_CONTEXT: AiConsentContextValue = {
  consent: null,
  ensureConsent: async () => null,
  showNotice: () => {},
  revokeConsent: async () => false,
  noticeOpen: false,
  consentBusy: false,
}

const AiConsentContext = createContext<AiConsentContextValue>(DEFAULT_AI_CONSENT_CONTEXT)

export function AiConsentProvider({ children }: PropsWithChildren) {
  const { locale } = useI18n()
  const [consent, setConsent] = useState<AiConsent | null>(null)
  const [noticeOpen, setNoticeOpen] = useState(false)
  const [noticeError, setNoticeError] = useState<string | null>(null)
  const [isChecking, setIsChecking] = useState(false)
  const [isAccepting, setIsAccepting] = useState(false)
  const [isRevoking, setIsRevoking] = useState(false)
  const mountedRef = useRef(true)

  const onNeedsConsent = useCallback(() => {
    if (!mountedRef.current) return
    setNoticeError(null)
    setNoticeOpen(true)
  }, [])

  const onConsentRead = useCallback((next: AiConsent | null) => {
    if (mountedRef.current) setConsent(next)
  }, [])

  const gateRef = useRef<ReturnType<typeof createAiConsentActionGate> | null>(null)
  if (!gateRef.current) {
    gateRef.current = createAiConsentActionGate({
      read: getAiConsent,
      onNeedsConsent,
      onConsent: onConsentRead,
    })
  }

  useEffect(() => {
    mountedRef.current = true
    void getAiConsent()
      .then((next) => {
        if (mountedRef.current) setConsent(next)
      })
      .catch(() => {
        if (mountedRef.current) setConsent(null)
      })

    let unsubscribe = () => {}
    try {
      unsubscribe = subscribeAiConsent((next) => {
        if (mountedRef.current) setConsent(next)
      })
    } catch {
      if (mountedRef.current) setConsent(null)
    }
    return () => {
      mountedRef.current = false
      unsubscribe()
    }
  }, [])

  const ensureConsent = useCallback(async () => {
    setIsChecking(true)
    setNoticeError(null)
    try {
      return await gateRef.current!.ensureConsent()
    } catch {
      onConsentRead(null)
      onNeedsConsent()
      return null
    } finally {
      if (mountedRef.current) setIsChecking(false)
    }
  }, [onConsentRead, onNeedsConsent])

  const showNotice = useCallback(() => {
    setNoticeError(null)
    setNoticeOpen(true)
  }, [])

  const handleAccept = useCallback(async () => {
    setIsAccepting(true)
    setNoticeError(null)
    try {
      const next = await acceptAiNotice()
      if (!mountedRef.current) return
      setConsent(next)
      setNoticeOpen(false)
    } catch {
      if (mountedRef.current) {
        setNoticeError(getAiNoticeCopy(locale).error)
        setNoticeOpen(true)
      }
    } finally {
      if (mountedRef.current) setIsAccepting(false)
    }
  }, [locale])

  const revokeConsent = useCallback(async () => {
    setIsRevoking(true)
    try {
      await revokeAiConsent()
      if (mountedRef.current) setConsent(null)
      return true
    } catch {
      return false
    } finally {
      if (mountedRef.current) setIsRevoking(false)
    }
  }, [])

  const value = useMemo<AiConsentContextValue>(() => ({
    consent,
    ensureConsent,
    showNotice,
    revokeConsent,
    noticeOpen,
    consentBusy: isChecking || isAccepting || isRevoking,
  }), [consent, ensureConsent, isAccepting, isChecking, isRevoking, noticeOpen, revokeConsent, showNotice])

  return (
    <AiConsentContext.Provider value={value}>
      {children}
      <AiConsentNotice
        locale={locale}
        open={noticeOpen}
        accepting={isAccepting}
        error={noticeError}
        onOpenChange={setNoticeOpen}
        onAccept={() => void handleAccept()}
      />
    </AiConsentContext.Provider>
  )
}

export function useAiConsent() {
  return useContext(AiConsentContext)
}
