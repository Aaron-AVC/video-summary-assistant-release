import { CheckCircle2, Loader2, PlugZap, ShieldAlert } from "lucide-react"
import { useEffect, useState } from "react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from "@/components/ui/card"
import {
  SettingsSection,
  StatusBadge
} from "@/features/common/components/settings-ui"
import {
  buildProviderEndpoint,
  createOpenAICompatibleClient,
} from "@/features/analysis/lib/openai-compatible-client"
import { normalizeProviderCredentialDestination } from "@/features/settings/lib/provider-schema"
import { requestProviderHostPermission } from "@/features/settings/lib/provider-permissions"
import {
  isExactCredentialDestinationConsent,
  settingsStorage,
  type ProviderCredentialDestinationConsent,
  type ProviderConfigRecord,
} from "@/features/settings/lib/settings-storage"
import { useI18n } from "@/lib/i18n/i18n-provider"

export type ProviderConnectionStatus = {
  providerId: string | null
  state: "idle" | "pending" | "success" | "error"
  title: string
  message: string
}

type ConnectionTestProps = {
  provider: ProviderConfigRecord | null
  status: ProviderConnectionStatus | null
  onStatusChange: (status: ProviderConnectionStatus) => void
}

export function ConnectionTest({
  provider,
  status,
  onStatusChange
}: ConnectionTestProps) {
  const { t } = useI18n()
  const [isTesting, setIsTesting] = useState(false)
  const [pendingConsent, setPendingConsent] = useState<{
    sourceBaseUrl: string | null
    targetBaseUrl: string
    consent: ProviderCredentialDestinationConsent
  } | null>(null)
  const [newApiKey, setNewApiKey] = useState("")

  useEffect(() => {
    setPendingConsent(null)
    setNewApiKey("")
  }, [provider?.id, provider?.baseUrl])

  async function handleTestConnection(
    consent?: ProviderCredentialDestinationConsent,
    apiKeyOverride?: string,
  ) {
    if (!provider) {
      onStatusChange({
        providerId: null,
        state: "error",
        title: t("provider.select"),
        message: t("provider.defaultProviderDescription")
      })
      return
    }

    setIsTesting(true)
    onStatusChange({
      providerId: provider.id,
      state: "pending",
      title: t("provider.testing"),
      message: t("provider.sendingPing", { url: provider.baseUrl })
    })

    try {
      const resolved = await settingsStorage.resolveProvider(provider.id)
      const targetBaseUrl = normalizeProviderCredentialDestination(resolved.profile.baseUrl)
      const expectedConsent: ProviderCredentialDestinationConsent = {
        providerId: provider.id,
        sourceBaseUrl: resolved.credentialBaseUrl,
        targetBaseUrl: resolved.profile.baseUrl,
        credentialRevision: resolved.credentialRevision,
      }
      if (
        resolved.credentialBaseUrl !== targetBaseUrl
        && !isExactCredentialDestinationConsent(consent, expectedConsent)
      ) {
        setPendingConsent({
          sourceBaseUrl: resolved.credentialBaseUrl,
          targetBaseUrl: resolved.profile.baseUrl,
          consent: expectedConsent,
        })
        onStatusChange({
          providerId: provider.id,
          state: "idle",
          title: "",
          message: "",
        })
        return
      }
      const granted = await requestProviderHostPermission(resolved.profile.baseUrl)
      if (!granted) throw new Error(t("provider.permissionDenied"))
      const credentialRequestGuard = (start: (apiKey: string) => Promise<Response>) => (
        settingsStorage.withProviderCredential({
          providerId: provider.id,
          sourceBaseUrl: resolved.credentialBaseUrl,
          targetBaseUrl: resolved.profile.baseUrl,
          credentialRevision: resolved.credentialRevision,
          ...(resolved.credentialBaseUrl !== targetBaseUrl
            ? { allowDraftDestination: true, consent: expectedConsent }
            : {}),
        }, start, apiKeyOverride)
      )
      const client = createOpenAICompatibleClient({
        baseUrl: resolved.profile.baseUrl,
        apiKey: apiKeyOverride?.trim() || resolved.apiKey,
        model: resolved.profile.model,
        generationTimeoutSec: resolved.profile.generationTimeoutSec ?? 600,
      }, { credentialRequestGuard })
      const result = await client.testConnection()

      if (result.ok) {
        onStatusChange({
          providerId: provider.id,
          state: "success",
          title: t("provider.responded"),
          message: t("provider.testSuccess", { model: result.model, url: result.baseUrl, latency: result.latencyMs })
        })
      } else {
        onStatusChange({
          providerId: provider.id,
          state: "error",
          title: t("provider.connectionFailed"),
          message: t("provider.testFailure", {
            error: "error" in result ? result.error : t("provider.unknownModelsError"),
            url: buildProviderEndpoint(result.baseUrl, "chat/completions"),
          })
        })
      }
    } catch (error) {
      onStatusChange({
        providerId: provider.id,
        state: "error",
        title: t("provider.connectionFailed"),
        message: t("provider.testFailure", {
          error: error instanceof Error ? error.message : t("provider.unknownModelsError"),
          url: buildProviderEndpoint(provider.baseUrl, "chat/completions"),
        })
      })
    } finally {
      setIsTesting(false)
    }
  }

  function handleContinueWithSavedKey() {
    const consent = pendingConsent?.consent
    if (!consent) return
    setPendingConsent(null)
    void handleTestConnection(consent)
  }

  function handleTestWithNewKey() {
    const consent = pendingConsent?.consent
    const apiKey = newApiKey.trim()
    if (!consent || !apiKey) return
    setPendingConsent(null)
    setNewApiKey("")
    void handleTestConnection(consent, apiKey)
  }

  function handleCancelConsent() {
    setPendingConsent(null)
    setNewApiKey("")
  }

  const statusTone =
    status?.state === "success"
      ? "success"
      : status?.state === "error"
        ? "destructive"
        : "info"

  return (
    <Card className="min-w-0 overflow-hidden border-border/70 bg-card/95 shadow-lg shadow-primary/5">
      <CardHeader className="min-w-0 gap-3 p-4">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <Badge variant="secondary" className="w-fit rounded-full px-3 py-1">
              {t("provider.connection")}
            </Badge>
            <CardTitle className="[overflow-wrap:anywhere]">{t("provider.connection")}</CardTitle>
            <CardDescription className="[overflow-wrap:anywhere]">
              {t("provider.testDescription")}
            </CardDescription>
          </div>
          <StatusBadge
            tone={statusTone}
            className="hidden rounded-lg p-3 md:inline-flex"
          >
            {status?.state === "success" ? (
              <CheckCircle2 data-icon="inline-start" />
            ) : status?.state === "error" ? (
              <ShieldAlert data-icon="inline-start" />
            ) : (
              <PlugZap data-icon="inline-start" />
            )}
          </StatusBadge>
        </div>
      </CardHeader>
      <CardContent className="min-w-0 space-y-4 p-4 pt-0">
        {pendingConsent ? (
          <Alert className="border-destructive/30 bg-destructive/5" role="alertdialog">
            <AlertTitle>{t("provider.destinationConsentTitle")}</AlertTitle>
            <AlertDescription className="space-y-3">
              <p>{t("provider.destinationConsentWarning")}</p>
              {pendingConsent.sourceBaseUrl ? (
                <p className="break-all text-xs">
                  {t("provider.destinationConsentRoute", {
                    source: pendingConsent.sourceBaseUrl,
                    target: pendingConsent.targetBaseUrl,
                  })}
                </p>
              ) : (
                <p className="break-all text-xs">
                  {t("provider.destinationConsentUnknownSource", {
                    target: pendingConsent.targetBaseUrl,
                  })}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button disabled={isTesting} onClick={handleContinueWithSavedKey} type="button">
                  {t("provider.useSavedKey")}
                </Button>
                <Input
                  aria-label={t("provider.enterNewKey")}
                  autoComplete="off"
                  className="min-w-48 flex-1"
                  onChange={(event) => setNewApiKey(event.target.value)}
                  placeholder={t("provider.enterNewKey")}
                  type="password"
                  value={newApiKey}
                />
                <Button
                  disabled={isTesting || !newApiKey.trim()}
                  onClick={handleTestWithNewKey}
                  type="button"
                  variant="outline">
                  {t("provider.testWithNewKey")}
                </Button>
                <Button
                  onClick={handleCancelConsent}
                  type="button"
                  variant="ghost">
                  {t("provider.cancelDestinationConsent")}
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        ) : null}
        <SettingsSection className="min-w-0">
          <div className="flex min-w-0 flex-col gap-3 min-[520px]:flex-row min-[520px]:items-center min-[520px]:justify-between">
            <div className="min-w-0 space-y-1.5">
              <p className="text-sm font-medium text-foreground">
                {provider ? provider.name : t("provider.select")}
              </p>
              <p className="max-w-full text-sm text-muted-foreground [overflow-wrap:anywhere]">
                {provider
                  ? `${provider.baseUrl} · ${provider.model}`
                  : t("provider.defaultProviderDescription")}
              </p>
            </div>
            <Button
              className="rounded-xl"
              disabled={isTesting || Boolean(pendingConsent)}
              onClick={() => void handleTestConnection()}
              type="button">
              {isTesting ? (
                <Loader2 data-icon="inline-start" className="animate-spin" />
              ) : (
                <PlugZap data-icon="inline-start" />
              )}
              {t("provider.connection")}
            </Button>
          </div>
        </SettingsSection>

        {status && status.state !== "idle" ? (
          <Alert
            variant={status.state === "error" ? "destructive" : "default"}>
            <AlertTitle>{status.title}</AlertTitle>
            <AlertDescription>{status.message}</AlertDescription>
          </Alert>
        ) : (
          <Alert>
          <AlertTitle>{t("provider.localConnection")}</AlertTitle>
            <AlertDescription>{t("provider.probeOnly")}</AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  )
}
