import { Loader2, PlusCircle, Save, Star, Trash2 } from "lucide-react"
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import * as z from "zod"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from "@/components/ui/card"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { currentConnectionStatus, type ProviderConnectionStatus } from "@/features/settings/components/connection-test"
import { SettingsSection } from "@/features/common/components/settings-ui"
import {
  DEFAULT_PROVIDER_GENERATION_TIMEOUT_SEC,
  parseProviderModelDiscoveryInput,
  parseProviderProfileInput,
  normalizeProviderCredentialDestination,
  type ProviderProfileInput
} from "@/features/settings/lib/provider-schema"
import { fetchProviderModels } from "@/features/analysis/lib/openai-compatible-client"
import { requestProviderHostPermission } from "@/features/settings/lib/provider-permissions"
import {
  isExactCredentialDestinationConsent,
  ProviderCredentialDestinationConfirmationRequired,
  settingsStorage,
  type ProviderCredentialDestinationConsent,
  type ProviderConfigRecord
} from "@/features/settings/lib/settings-storage"
import { useI18n } from "@/lib/i18n/i18n-provider"
import { useAiConsent } from "@/features/ai-consent/components/ai-consent-provider"

type ProviderFormProps = {
  active?: boolean
  connectionStatus?: ProviderConnectionStatus | null
  onSelectedProviderChange?: (provider: ProviderConfigRecord | null) => void
  onProvidersChange?: (providers: ProviderConfigRecord[]) => void
  refreshToken?: number
}

export type ProviderDraft = ProviderProfileInput & {
  id: string | null
  apiKey: string
  isDefault: boolean
  hasApiKey: boolean
  modelOptions: string[]
}

type ProviderFieldErrors = Partial<Record<keyof ProviderProfileInput | "apiKey", string>>

type PendingProviderCredentialConsent = {
  operation: "save" | "models"
  sourceBaseUrl: string | null
  targetBaseUrl: string
  consent: ProviderCredentialDestinationConsent
}

const EMPTY_DRAFT: ProviderDraft = {
  id: null,
  name: "",
  baseUrl: "",
  apiKey: "",
  model: "",
  generationTimeoutSec: DEFAULT_PROVIDER_GENERATION_TIMEOUT_SEC,
  isDefault: false,
  hasApiKey: false,
  modelOptions: []
}

function providerDestinationOrNull(value: string): string | null {
  if (!value.trim()) return null
  try {
    return normalizeProviderCredentialDestination(value)
  } catch {
    return null
  }
}

function createEmptyState(defaultSelected = false): ProviderDraft {
  return {
    ...EMPTY_DRAFT,
    isDefault: defaultSelected
  }
}

export function ProviderForm({
  active = true,
  connectionStatus: lastStatus = null,
  onSelectedProviderChange,
  onProvidersChange,
  refreshToken = 0
}: ProviderFormProps) {
  const { t } = useI18n()
  const { ensureConsent } = useAiConsent()
  const [providerConfigs, setProviderConfigs] = useState<ProviderConfigRecord[]>([])
  const [selectedProviderId, setSelectedProviderId] = useState<string>("new")
  const [draft, setDraft] = useState<ProviderDraft>(createEmptyState(true))
  const draftRef = useRef(draft)
  const selectedProviderIdRef = useRef(selectedProviderId)
  const draftCredentialRef = useRef<{
    destination: string | null
    revision: string
  } | null>(null)
  const draftSessionIdRef = useRef(globalThis.crypto.randomUUID())
  const confirmedCredentialConsentRef =
    useRef<ProviderCredentialDestinationConsent | null>(null)
  const formRevisionRef = useRef(0)
  const modelsRequestRevisionRef = useRef(0)
  const [pendingCredentialConsent, setPendingCredentialConsent] =
    useState<PendingProviderCredentialConsent | null>(null)
  const apiKeyInputRef = useRef<HTMLInputElement>(null)
  const [fieldErrors, setFieldErrors] = useState<ProviderFieldErrors>({})
  const [reading, setReading] = useState(true)
  const [readFailure, setReadFailure] = useState<{
    id?: string
    committed?: "save" | "delete"
  } | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const isLoading = reading || Boolean(readFailure) || isDeleting
  const [isFetchingModels, setIsFetchingModels] = useState(false)
  const [modelSearch, setModelSearch] = useState("")
  const [feedback, setFeedback] = useState<{
    state: "idle" | "success" | "error"
    title: string
    message: string
  }>({
    state: "idle",
    title: "",
    message: ""
  })

  draftRef.current = draft
  selectedProviderIdRef.current = selectedProviderId

  useEffect(() => {
    void hydrate()
    return () => {
      formRevisionRef.current += 1
      modelsRequestRevisionRef.current += 1
    }
  }, [refreshToken])

  const selectedProvider = useMemo(
    () =>
      providerConfigs.find((provider) => provider.id === selectedProviderId) ?? null,
    [providerConfigs, selectedProviderId]
  )
  const defaultLocked = providerConfigs.length === 0 || Boolean(selectedProvider?.isDefault)
  const connectionStatus = currentConnectionStatus(lastStatus, selectedProvider)
  const matchesSavedDraft = selectedProvider && !draft.apiKey.trim()
    && draft.model.trim() === selectedProvider.model
    && providerDestinationOrNull(draft.baseUrl) === providerDestinationOrNull(selectedProvider.baseUrl)

  useEffect(() => {
    onSelectedProviderChange?.(!active || isLoading ? null : selectedProvider)
  }, [active, onSelectedProviderChange, selectedProvider, isLoading])

  async function hydrate(id?: string, committed?: "save" | "delete") {
    const revision = ++formRevisionRef.current
    invalidateModelsRequest()
    clearCredentialConsent()
    setReading(true)
    setPendingCredentialConsent(null)
    setFeedback({ state: "idle", title: "", message: "" })
    draftCredentialRef.current = null
    setDraft((current) => ({ ...current, apiKey: "" }))

    let snapshot
    try {
      snapshot = await settingsStorage.getSettingsSnapshot()
    } catch {
      if (revision !== formRevisionRef.current) return false
      setReadFailure({ id, committed })
      setReading(false)
      return false
    }
    if (revision !== formRevisionRef.current) return false
    setReadFailure(null)
    const nextProviders = snapshot.providerConfigs
    const nextProvider = nextProviders.find((entry) => entry.id === id)
      ?? nextProviders.find((entry) => entry.id === snapshot.defaultProviderId)
      ?? nextProviders[0]

    setProviderConfigs(nextProviders)
    const selectedId = nextProvider?.id ?? "new"
    selectedProviderIdRef.current = selectedId
    setSelectedProviderId(selectedId)
    const nextDraft = mapProviderToDraft(nextProvider ?? null)
    draftRef.current = nextDraft
    setDraft(nextDraft)
    setFieldErrors({})
    setReading(false)
    onProvidersChange?.(nextProviders)
    return true
  }

  function handleProviderSelection(value: string) {
    formRevisionRef.current += 1
    invalidateModelsRequest()
    clearCredentialConsent()
    setFeedback({ state: "idle", title: "", message: "" })
    setFieldErrors({})
    setPendingCredentialConsent(null)
    selectedProviderIdRef.current = value
    setSelectedProviderId(value)

    if (value === "new") {
      draftCredentialRef.current = null
      draftSessionIdRef.current = globalThis.crypto.randomUUID()
      const nextDraft = createEmptyState(providerConfigs.length === 0)
      draftRef.current = nextDraft
      setDraft(nextDraft)
      return
    }

    const nextProvider = providerConfigs.find((provider) => provider.id === value)

    if (nextProvider) {
      draftCredentialRef.current = null
      const nextDraft = mapProviderToDraft(nextProvider)
      draftRef.current = nextDraft
      setDraft(nextDraft)
    }
  }

  function clearCredentialConsent() {
    confirmedCredentialConsentRef.current = null
  }

  function invalidateModelsRequest() {
    modelsRequestRevisionRef.current += 1
    setIsFetchingModels(false)
  }

  function updateDraft<K extends keyof ProviderDraft>(key: K, value: ProviderDraft[K]) {
    const current = draftRef.current
    formRevisionRef.current += 1
    if (key === "apiKey") {
      invalidateModelsRequest()
      setPendingCredentialConsent(null)
      clearCredentialConsent()
      draftCredentialRef.current = String(value).trim()
        ? {
            destination: providerDestinationOrNull(current.baseUrl),
            revision: globalThis.crypto.randomUUID()
          }
        : null
    }
    if (key === "baseUrl") {
      const previousDestination = providerDestinationOrNull(current.baseUrl)
      const nextDestination = providerDestinationOrNull(String(value))
      if (previousDestination !== nextDestination) {
        invalidateModelsRequest()
        setPendingCredentialConsent(null)
        clearCredentialConsent()
        const credential = draftCredentialRef.current
        if (credential?.destination === null && nextDestination !== null) {
          credential.destination = nextDestination
        }
        if (previousDestination !== null) {
          const nextDraft = { ...current, modelOptions: [] }
          draftRef.current = nextDraft
          setDraft(nextDraft)
        }
      }
    }
    const nextDraft = { ...draftRef.current, [key]: value }
    draftRef.current = nextDraft
    setDraft(nextDraft)
    setFieldErrors((current) => ({
      ...current,
      [key]: undefined
    }))
  }

  function showFieldErrors(error: z.ZodError, operation: "save" | "models") {
    const errors: ProviderFieldErrors = {}
    for (const issue of error.issues) {
      const field = issue.path[0]
      if (field === "name" || field === "baseUrl" || field === "apiKey" || field === "model" || field === "generationTimeoutSec") {
        errors[field] = t(`provider.fieldError.${field}`)
      }
    }
    setFieldErrors(errors)
    setFeedback({
      state: "error",
      title: t("provider.fixFields"),
      message: t(operation === "save" ? "provider.incomplete" : "provider.modelsIncomplete")
    })
  }

  async function handleSave(consent?: ProviderCredentialDestinationConsent) {
    const operationDraft = draftRef.current
    const selectedId = selectedProviderIdRef.current
    const formRevision = formRevisionRef.current
    const credentialRevision = draftCredentialRef.current?.revision ?? null
    const isCurrent = () =>
      formRevision === formRevisionRef.current
      && selectedId === selectedProviderIdRef.current
      && operationDraft.id === draftRef.current.id
      && credentialRevision === (draftCredentialRef.current?.revision ?? null)

    setIsSaving(true)
    setFeedback({ state: "idle", title: "", message: "" })

    try {
      const parsed = parseProviderProfileInput(operationDraft)
      const providerId = operationDraft.id ?? globalThis.crypto.randomUUID()
      if (!operationDraft.hasApiKey && !operationDraft.apiKey.trim()) {
        const message = t("provider.fieldError.apiKey")
        setFieldErrors({ apiKey: message })
        setFeedback({ state: "error", title: t("provider.fixFields"), message })
        return
      }

      let saveConsent: ProviderCredentialDestinationConsent | undefined
      if (operationDraft.apiKey.trim()) {
        const credential = draftCredentialRef.current
        if (credential) {
          const expectedConsent: ProviderCredentialDestinationConsent = {
            providerId: operationDraft.id ?? draftSessionIdRef.current,
            sourceBaseUrl: credential.destination,
            targetBaseUrl: parsed.baseUrl,
            credentialRevision: credential.revision,
          }
          if (
            credential.destination !== null
            && credential.destination !== normalizeProviderCredentialDestination(parsed.baseUrl)
            && !isExactCredentialDestinationConsent(
              consent ?? confirmedCredentialConsentRef.current ?? undefined,
              expectedConsent,
            )
          ) {
            if (isCurrent()) {
              setPendingCredentialConsent({
                operation: "save",
                sourceBaseUrl: credential.destination,
                targetBaseUrl: parsed.baseUrl,
                consent: expectedConsent,
              })
            }
            return
          }
        }
      } else if (operationDraft.id && operationDraft.hasApiKey) {
        const resolved = await settingsStorage.resolveProvider(operationDraft.id)
        if (!isCurrent()) return
        const targetBaseUrl = normalizeProviderCredentialDestination(parsed.baseUrl)
        const savedProfileBaseUrl = normalizeProviderCredentialDestination(resolved.profile.baseUrl)
        const expectedConsent: ProviderCredentialDestinationConsent = {
          providerId: operationDraft.id,
          sourceBaseUrl: resolved.credentialBaseUrl,
          targetBaseUrl: parsed.baseUrl,
          credentialRevision: resolved.credentialRevision,
        }
        const requiresConsent = targetBaseUrl !== savedProfileBaseUrl
          || targetBaseUrl !== resolved.credentialBaseUrl
        if (requiresConsent) {
          if (!isExactCredentialDestinationConsent(
            consent ?? confirmedCredentialConsentRef.current ?? undefined,
            expectedConsent,
          )) {
            setPendingCredentialConsent({
              operation: "save",
              sourceBaseUrl: resolved.credentialBaseUrl,
              targetBaseUrl: parsed.baseUrl,
              consent: expectedConsent,
            })
            return
          }
          saveConsent = expectedConsent
        }
      }

      if (!isCurrent()) return
      const permissionGranted = await requestProviderHostPermission(parsed.baseUrl)
      if (!isCurrent()) return
      if (!permissionGranted) {
        setFeedback({ state: "error", title: t("provider.saveFailed"), message: t("provider.permissionDenied") })
        return
      }

      const saved = await settingsStorage.saveProviderProfile({
        id: providerId,
        name: parsed.name,
        baseUrl: parsed.baseUrl,
        model: parsed.model,
        generationTimeoutSec: parsed.generationTimeoutSec,
        makeDefault: operationDraft.isDefault && !defaultLocked,
      }, operationDraft.apiKey.trim() || undefined, saveConsent)

      const title = operationDraft.id ? t("provider.updated") : t("provider.savedTitle")
      const message = t(!saved.hasApiKey ? "provider.fieldError.apiKey"
        : saved.isDefault ? "provider.successDefault" : "provider.successAvailable", { name: parsed.name })
      if (!isCurrent() || !await hydrate(providerId, "save")) return
      setFeedback({ state: "success", title, message })
    } catch (error) {
      if (!isCurrent()) return
      if (error instanceof ProviderCredentialDestinationConfirmationRequired) {
        setPendingCredentialConsent({
          operation: "save",
          sourceBaseUrl: error.request.sourceBaseUrl,
          targetBaseUrl: error.request.targetBaseUrl,
          consent: error.request,
        })
        return
      }
      if (error instanceof z.ZodError) {
        showFieldErrors(error, "save")
      } else {
        setFeedback({
          state: "error",
          title: t("provider.saveFailed"),
          message: t("provider.unknownStorageError")
        })
      }
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDelete() {
    formRevisionRef.current += 1
    invalidateModelsRequest()
    clearCredentialConsent()
    if (!draftRef.current.id) {
      draftCredentialRef.current = null
      const nextDraft = createEmptyState(providerConfigs.length === 0)
      draftRef.current = nextDraft
      setDraft(nextDraft)
      selectedProviderIdRef.current = "new"
      setSelectedProviderId("new")
      return
    }

    setIsDeleting(true)

    try {
      await settingsStorage.removeProviderConfig(draft.id)
      if (!await hydrate(undefined, "delete")) return
      setFeedback({
        state: "success",
        title: t("provider.removed"),
        message: t("provider.deleteSuccess")
      })
    } catch {
      setFeedback({
        state: "error",
        title: t("provider.removeFailed"),
        message: t("provider.unknownStorageError")
      })
    } finally {
      setIsDeleting(false)
    }
  }

  async function handleFetchModels(consent?: ProviderCredentialDestinationConsent) {
    const aiConsent = await ensureConsent()
    if (!aiConsent) return
    const requestRevision = ++modelsRequestRevisionRef.current
    const requestDraft = draftRef.current
    const selectedId = selectedProviderIdRef.current
    const draftCredentialRevision = draftCredentialRef.current?.revision ?? null
    const isCurrent = () =>
      requestRevision === modelsRequestRevisionRef.current
      && selectedId === selectedProviderIdRef.current
      && requestDraft.id === draftRef.current.id
      && draftCredentialRevision === (draftCredentialRef.current?.revision ?? null)

    setIsFetchingModels(true)
    setFeedback({ state: "idle", title: "", message: "" })
    try {
      const providerId = requestDraft.id
      const savedProvider = !requestDraft.apiKey.trim() && providerId && requestDraft.hasApiKey
        ? await settingsStorage.resolveProvider(providerId)
        : null
      if (!isCurrent()) return
      const apiKey = requestDraft.apiKey.trim() || savedProvider?.apiKey || ""
      const parsed = parseProviderModelDiscoveryInput({
        baseUrl: requestDraft.baseUrl,
        apiKey,
      })
      const targetBaseUrl = normalizeProviderCredentialDestination(parsed.baseUrl)
      let credentialRequestGuard: ((start: (key: string) => Promise<Response>) => Promise<Response>) | undefined

      if (requestDraft.apiKey.trim()) {
        const credential = draftCredentialRef.current
        if (credential) {
          const expectedConsent: ProviderCredentialDestinationConsent = {
            providerId: providerId ?? draftSessionIdRef.current,
            sourceBaseUrl: credential.destination,
            targetBaseUrl: parsed.baseUrl,
            credentialRevision: credential.revision,
          }
          if (
            credential.destination !== null
            && credential.destination !== targetBaseUrl
            && !isExactCredentialDestinationConsent(
              consent ?? confirmedCredentialConsentRef.current ?? undefined,
              expectedConsent,
            )
          ) {
            if (isCurrent()) {
              setPendingCredentialConsent({
                operation: "models",
                sourceBaseUrl: credential.destination,
                targetBaseUrl: parsed.baseUrl,
                consent: expectedConsent,
              })
            }
            return
          }
        }
      } else if (savedProvider && providerId) {
        const resolved = savedProvider
        const savedProfileBaseUrl = normalizeProviderCredentialDestination(resolved.profile.baseUrl)
        const expectedConsent: ProviderCredentialDestinationConsent = {
          providerId,
          sourceBaseUrl: resolved.credentialBaseUrl,
          targetBaseUrl: parsed.baseUrl,
          credentialRevision: resolved.credentialRevision,
        }
        const requiresConsent = targetBaseUrl !== savedProfileBaseUrl
          || targetBaseUrl !== resolved.credentialBaseUrl
        if (
          requiresConsent
          && !isExactCredentialDestinationConsent(
            consent ?? confirmedCredentialConsentRef.current ?? undefined,
            expectedConsent,
          )
        ) {
          if (isCurrent()) {
            setPendingCredentialConsent({
              operation: "models",
              sourceBaseUrl: resolved.credentialBaseUrl,
              targetBaseUrl: parsed.baseUrl,
              consent: expectedConsent,
            })
          }
          return
        }
        credentialRequestGuard = (start) => settingsStorage.withProviderCredential({
          providerId,
          sourceBaseUrl: resolved.credentialBaseUrl,
          targetBaseUrl: parsed.baseUrl,
          credentialRevision: resolved.credentialRevision,
          ...(requiresConsent
            ? { allowDraftDestination: true, consent: expectedConsent }
            : {}),
        }, start)
      }

      if (!isCurrent()) return
      const permissionGranted = await requestProviderHostPermission(parsed.baseUrl)
      if (!isCurrent()) return
      if (!permissionGranted) {
        setFeedback({ state: "error", title: t("provider.fetchModelsFailed"), message: t("provider.permissionDenied") })
        return
      }
      const result = await fetchProviderModels({
        baseUrl: parsed.baseUrl,
        apiKey,
      }, {
        ...(credentialRequestGuard ? { credentialRequestGuard } : {}),
        consentRevision: aiConsent.revision,
      })
      if (!isCurrent()) return
      const nextDraft = { ...draftRef.current, modelOptions: result.models }
      draftRef.current = nextDraft
      setDraft(nextDraft)
      if (result.error) {
        setFeedback({ state: "error", title: t("provider.modelsUnavailable"), message: result.error })
      } else {
        setFeedback({ state: "success", title: t("provider.modelsLoaded"), message: t("provider.modelsFound", { count: result.models.length }) })
      }
    } catch (error) {
      if (!isCurrent()) return
      if (error instanceof z.ZodError) {
        showFieldErrors(error, "models")
      } else if (error instanceof ProviderCredentialDestinationConfirmationRequired) {
        setPendingCredentialConsent({
          operation: "models",
          sourceBaseUrl: error.request.sourceBaseUrl,
          targetBaseUrl: error.request.targetBaseUrl,
          consent: error.request,
        })
      } else {
        setFeedback({ state: "error", title: t("provider.fetchModelsFailed"), message: t("provider.unknownModelsError") })
      }
    } finally {
      if (requestRevision === modelsRequestRevisionRef.current) setIsFetchingModels(false)
    }
  }

  function handleContinueWithSavedKey() {
    const pending = pendingCredentialConsent
    if (!pending) return
    setPendingCredentialConsent(null)
    confirmedCredentialConsentRef.current = pending.consent
    if (pending.operation === "save") void handleSave(pending.consent)
    else void handleFetchModels(pending.consent)
  }

  function handleEnterNewKey() {
    updateDraft("apiKey", "")
    apiKeyInputRef.current?.focus()
  }

  return (
    <Card className="min-w-0 overflow-hidden border-border bg-card shadow-none">
      <CardHeader className="min-w-0 gap-3 p-4">
        <div className="flex min-w-0 flex-col gap-3 min-[720px]:flex-row min-[720px]:items-start min-[720px]:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <CardTitle className="text-base [overflow-wrap:anywhere]">{t("provider.configuration")}</CardTitle>
              {selectedProvider?.isDefault ? (
                <Badge variant="secondary" className="gap-1">
                  <Star className="h-3 w-3" aria-hidden />
                  {t("provider.default")}
                </Badge>
              ) : null}
            </div>
            <CardDescription className="text-xs leading-relaxed [overflow-wrap:anywhere]">
              {t("provider.description")}
            </CardDescription>
          </div>
          <div className="w-full min-w-0 max-w-xs space-y-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">
              {t("provider.saved")}
            </span>
            <Select disabled={isLoading || isSaving || isFetchingModels} onValueChange={handleProviderSelection} value={selectedProviderId}>
              <SelectTrigger className="h-9 min-w-0 rounded-md">
                <SelectValue placeholder={t("provider.select")} />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="new">
                    <span className="flex items-center gap-2">
                      <PlusCircle className="h-4 w-4" />
                      {t("provider.new")}
                    </span>
                  </SelectItem>
                  {providerConfigs.map((provider) => (
                    <SelectItem key={provider.id} value={provider.id}>
                      {provider.name}
                      {provider.isDefault ? t("provider.defaultSuffix") : ""}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        </div>
      </CardHeader>
      <CardContent className="min-w-0 space-y-6 p-4 pt-0">
        {readFailure ? (
          <Alert variant="destructive">
            <AlertTitle>{t(readFailure.committed === "save" ? "provider.savedRefreshFailed"
              : readFailure.committed === "delete" ? "provider.deletedRefreshFailed" : "provider.readFailed")}</AlertTitle>
            <AlertDescription>
              <Button type="button" variant="outline" disabled={reading}
                onClick={() => void hydrate(readFailure.id, readFailure.committed)}>
                {t("provider.retryRead")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
        {pendingCredentialConsent ? (
          <Alert className="border-destructive/30 bg-destructive/5" role="alertdialog">
            <AlertTitle>{t("provider.destinationConsentTitle")}</AlertTitle>
            <AlertDescription className="space-y-3">
              <p>{t("provider.destinationConsentWarning")}</p>
              {pendingCredentialConsent.sourceBaseUrl ? (
                <p className="break-all text-xs">
                  {t("provider.destinationConsentRoute", {
                    source: pendingCredentialConsent.sourceBaseUrl,
                    target: pendingCredentialConsent.targetBaseUrl,
                  })}
                </p>
              ) : (
                <p className="break-all text-xs">
                  {t("provider.destinationConsentUnknownSource", {
                    target: pendingCredentialConsent.targetBaseUrl,
                  })}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button onClick={handleContinueWithSavedKey} type="button">
                  {t("provider.useSavedKey")}
                </Button>
                <Button onClick={handleEnterNewKey} type="button" variant="outline">
                  {t("provider.enterNewKey")}
                </Button>
                <Button
                  onClick={() => setPendingCredentialConsent(null)}
                  type="button"
                  variant="ghost">
                  {t("provider.cancelDestinationConsent")}
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        ) : null}
        {feedback.state !== "idle" ? (
          <Alert variant={feedback.state === "error" ? "destructive" : "default"}>
            <AlertTitle>{feedback.title}</AlertTitle>
            <AlertDescription>{feedback.message}</AlertDescription>
          </Alert>
        ) : null}

        {!isLoading && connectionStatus && selectedProvider && (connectionStatus.needsRefresh || matchesSavedDraft) ? (
          <Alert
            variant={connectionStatus.state === "error" ? "destructive" : "default"}>
            <AlertTitle>{connectionStatus.title}</AlertTitle>
            <AlertDescription>
              {connectionStatus.message}
              {connectionStatus.needsRefresh ? (
                <Button type="button" variant="outline" disabled={isSaving || isFetchingModels}
                  onClick={() => void hydrate(selectedProvider.id)}>
                  {t("provider.reloadDiscardDraft")}
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}

        <div className="grid min-w-0 gap-4 min-[760px]:grid-cols-[1.35fr_0.65fr]">
          <SettingsSection className="min-w-0 bg-background/70 p-3.5">
            <FieldGroup>
              <ProviderField
                description={t("provider.nameDescription")}
                error={fieldErrors.name}
                id="provider-name"
                label={t("provider.name")}
                disabled={isLoading || isSaving}>
                <Input
                  aria-invalid={Boolean(fieldErrors.name)}
                  autoComplete="off"
                  className="h-9 rounded-md"
                  disabled={isLoading || isSaving}
                  id="provider-name"
                  onChange={(event) => updateDraft("name", event.target.value)}
                  placeholder="Local LM Studio"
                  value={draft.name}
                />
              </ProviderField>

              <div className="grid min-w-0 gap-4 min-[620px]:grid-cols-2">
                <ProviderField
                  description={t("provider.baseUrlDescription")}
                  error={fieldErrors.baseUrl}
                  id="provider-base-url"
                  label={t("provider.baseUrl")}
                  disabled={isLoading || isSaving}>
                  <Input
                    aria-invalid={Boolean(fieldErrors.baseUrl)}
                    autoComplete="url"
                    className="h-9 min-w-0 rounded-md"
                    disabled={isLoading || isSaving}
                    id="provider-base-url"
                    onChange={(event) => updateDraft("baseUrl", event.target.value)}
                    placeholder="https://api.example.com/v1"
                    value={draft.baseUrl}
                  />
                </ProviderField>
                <ProviderField
                  description={t("provider.modelDescription")}
                  error={fieldErrors.model}
                  id="provider-model"
                  label={t("provider.model")}
                  disabled={isLoading || isSaving}>
                  <Input
                    aria-invalid={Boolean(fieldErrors.model)}
                    autoComplete="off"
                    className="h-9 min-w-0 rounded-md"
                    disabled={isLoading || isSaving}
                    id="provider-model"
                    onChange={(event) => updateDraft("model", event.target.value)}
                    placeholder="gpt-4.1-mini"
                    value={draft.model}
                  />
                </ProviderField>
              </div>

              <ProviderField
                description={draft.hasApiKey ? t("provider.keepKey") : draft.id ? t("provider.fieldError.apiKey") : t("provider.newKey")}
                error={fieldErrors.apiKey}
                id="provider-api-key"
                label={t("provider.apiKey")}
                disabled={isLoading || isSaving}>
                <Input
                  aria-invalid={Boolean(fieldErrors.apiKey)}
                  autoComplete="off"
                  className="h-9 min-w-0 rounded-md"
                  disabled={isLoading || isSaving}
                  id="provider-api-key"
                  onChange={(event) => updateDraft("apiKey", event.target.value)}
                  placeholder={draft.hasApiKey ? t("provider.savedKey") : "sk-..."}
                  ref={apiKeyInputRef}
                  type="password"
                  value={draft.apiKey}
                />
              </ProviderField>
              <ProviderField
                description={t("provider.timeoutDescription")}
                error={fieldErrors.generationTimeoutSec}
                id="provider-generation-timeout"
                label={t("provider.timeout")}
                disabled={isLoading || isSaving}>
                <Select
                  disabled={isLoading || isSaving}
                  onValueChange={(value) => updateDraft("generationTimeoutSec", Number(value))}
                  value={String(draft.generationTimeoutSec ?? DEFAULT_PROVIDER_GENERATION_TIMEOUT_SEC)}>
                  <SelectTrigger className="h-9 min-w-0 rounded-md" id="provider-generation-timeout">
                    <SelectValue placeholder={t("provider.selectTimeout")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="180">{t("provider.minutes", { count: 3 })}</SelectItem>
                    <SelectItem value="300">{t("provider.minutes", { count: 5 })}</SelectItem>
                    <SelectItem value="600">{t("provider.minutes", { count: 10 })}</SelectItem>
                    <SelectItem value="1200">{t("provider.minutes", { count: 20 })}</SelectItem>
                    <SelectItem value="1800">{t("provider.minutes", { count: 30 })}</SelectItem>
                  </SelectContent>
                </Select>
              </ProviderField>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  disabled={isLoading || isSaving || isFetchingModels}
                  onClick={() => void handleFetchModels()}
                  type="button"
                  variant="outline">
                  {isFetchingModels ? <Loader2 data-icon="inline-start" className="animate-spin" /> : null}
                  {t("provider.fetchModels")}
                </Button>
                {draft.modelOptions.length > 0 ? (
                  <Input
                    aria-label={t("provider.searchModels")}
                    className="h-8 min-w-0 max-w-xs rounded-md"
                    onChange={(event) => setModelSearch(event.target.value)}
                    placeholder={t("provider.searchModels")}
                    value={modelSearch}
                  />
                ) : null}
              </div>
              {draft.modelOptions.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {draft.modelOptions
                    .filter((model) => model.toLowerCase().includes(modelSearch.trim().toLowerCase()))
                    .map((model) => (
                      <Button
                        key={model}
                        size="xs"
                        className="h-auto max-w-full min-w-0 whitespace-normal py-1 text-left font-mono [overflow-wrap:anywhere]"
                        onClick={() => updateDraft("model", model)}
                        type="button"
                        variant="secondary">
                        <span className="min-w-0 [overflow-wrap:anywhere]">{model}</span>
                      </Button>
                    ))}
                </div>
              ) : null}
            </FieldGroup>
          </SettingsSection>

          <SettingsSection className="min-w-0 space-y-3 bg-muted/40 p-3.5">
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">{t("provider.defaultProvider")}</p>
              <p className="text-xs leading-5 text-muted-foreground">
                {t("provider.defaultProviderDescription")}
              </p>
            </div>
            <Field
              data-disabled={isLoading || isSaving || defaultLocked}
              orientation="horizontal"
              className="rounded-md border bg-background px-3 py-2.5">
              <FieldContent>
                <FieldLabel htmlFor="provider-default">
                  {t("provider.useAsDefault")}
                </FieldLabel>
                <FieldDescription className="text-xs leading-5">
                  {t("provider.oneDefault")}
                </FieldDescription>
              </FieldContent>
              <Switch
                checked={draft.isDefault}
                disabled={isLoading || isSaving || defaultLocked}
                id="provider-default"
                onCheckedChange={(checked) => updateDraft("isDefault", checked)}
              />
            </Field>

            <div className="rounded-md border border-border bg-background/70 p-3">
              <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {t("provider.selectionStatus")}
              </p>
              <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                <p>
                  {selectedProvider
                    ? selectedProvider.hasApiKey ? t("provider.editingStatus", { name: selectedProvider.name }) : t("provider.fieldError.apiKey")
                    : t("provider.createToUnlock")}
                </p>
                <p>
                  {providerConfigs.length > 0
                    ? t("provider.storedCount", { count: providerConfigs.length })
                    : t("provider.noneSaved")}
                </p>
              </div>
            </div>

            <div className="flex min-w-0 flex-wrap gap-2">
              <Button
                size="sm"
                className="flex-1"
                disabled={isLoading || isSaving}
                onClick={() => void handleSave()}>
                {isSaving ? (
                  <Loader2 data-icon="inline-start" className="animate-spin" />
                ) : (
                  <Save data-icon="inline-start" />
                )}
                {draft.id ? t("provider.update") : t("provider.save")}
              </Button>
              <Button
                size="sm"
                disabled={isLoading || isSaving}
                onClick={() => handleProviderSelection("new")}
                type="button"
                variant="outline">
                <PlusCircle data-icon="inline-start" />
                {t("provider.new")}
              </Button>
              <Button
                size="sm"
                disabled={isLoading || isSaving || isDeleting || !draft.id}
                onClick={handleDelete}
                type="button"
                variant="ghost">
                {isDeleting ? (
                  <Loader2 data-icon="inline-start" className="animate-spin" />
                ) : (
                  <Trash2 data-icon="inline-start" />
                )}
                {t("provider.delete")}
              </Button>
            </div>
          </SettingsSection>
        </div>
      </CardContent>
    </Card>
  )
}

function ProviderField({
  children,
  description,
  disabled,
  error,
  id,
  label
}: {
  children: ReactNode
  disabled?: boolean
  description: string
  error?: string
  id: string
  label: string
}) {
  const isInvalid = Boolean(error)

  return (
    <Field data-disabled={disabled} data-invalid={isInvalid}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children}
      {error ? (
        <FieldError>{error}</FieldError>
      ) : (
        <FieldDescription>{description}</FieldDescription>
      )}
    </Field>
  )
}

export function mapProviderToDraft(provider: ProviderConfigRecord | null): ProviderDraft {
  if (!provider) {
    return createEmptyState(true)
  }

  return {
    id: provider.id,
    name: provider.name,
    baseUrl: provider.baseUrl,
    apiKey: "",
    model: provider.model,
    generationTimeoutSec: provider.generationTimeoutSec ?? DEFAULT_PROVIDER_GENERATION_TIMEOUT_SEC,
    isDefault: provider.isDefault,
    hasApiKey: provider.hasApiKey,
    modelOptions: []
  }
}
