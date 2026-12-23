import { useState } from "react"
import { ArrowLeft, ExternalLink } from "lucide-react"

import { Button } from "@/components/ui/button"
import { AiConsentSettingsCard } from "@/features/ai-consent/components/ai-consent-settings-card"
import {
  ConnectionTest,
  type ProviderConnectionStatus,
} from "@/features/settings/components/connection-test"
import { ProviderForm } from "@/features/settings/components/provider-form"
import type { ProviderConfigRecord } from "@/features/settings/lib/settings-storage"
import { useI18n } from "@/lib/i18n/i18n-provider"

type SettingsTabProps = {
  onProvidersChange: (providers: ProviderConfigRecord[]) => void
  onBack?: () => void
  onOpenOptions?: () => void
}

export function SettingsTab({
  onProvidersChange,
  onBack,
  onOpenOptions,
}: SettingsTabProps) {
  const { t } = useI18n()
  const [selectedProvider, setSelectedProvider] = useState<ProviderConfigRecord | null>(null)
  const [connectionStatus, setConnectionStatus] = useState<ProviderConnectionStatus | null>(null)

  return (
    <div className="flex min-w-0 flex-col gap-3" data-layout-check="settings-tab">
      <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border pb-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {onBack ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-testid="settings-back-button"
              onClick={onBack}
              className="gap-1 px-2 text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
              {t("settings.back")}
            </Button>
          ) : null}
          <h2 className="truncate text-sm font-semibold text-foreground">{t("side.settings")}</h2>
        </div>
        {onOpenOptions ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onOpenOptions}
            className="shrink-0 gap-1 text-muted-foreground hover:text-foreground"
          >
            {t("settings.moreOptions")}
            <ExternalLink className="h-3 w-3" aria-hidden />
          </Button>
        ) : null}
      </div>
      <AiConsentSettingsCard />
      <ProviderForm
        connectionStatus={connectionStatus}
        onSelectedProviderChange={setSelectedProvider}
        onProvidersChange={onProvidersChange}
      />
      <ConnectionTest
        provider={selectedProvider}
        status={connectionStatus}
        onStatusChange={setConnectionStatus}
      />
    </div>
  )
}
