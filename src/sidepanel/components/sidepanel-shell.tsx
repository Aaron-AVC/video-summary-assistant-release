import type { ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { DatabaseAvailabilityStatus } from "@/sidepanel/workspace/database-availability"
import {
  selectSidePanelTab,
  type SidePanelTab,
} from "@/sidepanel/lib/sidepanel-ux"
import { useI18n } from "@/lib/i18n/i18n-provider"

type SidePanelShellProps = {
  activeTab: SidePanelTab
  onTabChange: (tab: SidePanelTab) => void
  header: ReactNode
  databaseStatus?: DatabaseAvailabilityStatus
  onDatabaseRetry?: () => void
  systemNotice?: ReactNode
  taskBanner?: ReactNode
  overview: ReactNode
  transcript: ReactNode
  ask: ReactNode
  search: ReactNode
  settings: ReactNode
}

export function SidePanelShell({
  activeTab,
  onTabChange,
  header,
  databaseStatus,
  onDatabaseRetry,
  systemNotice,
  taskBanner,
  overview,
  transcript,
  ask,
  search,
  settings,
}: SidePanelShellProps) {
  const { t } = useI18n()
  const primaryTabs: Array<{ value: SidePanelTab; label: string }> = [
    { value: "overview", label: t("side.overview") },
    { value: "transcript", label: t("side.transcript") },
    { value: "ask", label: t("side.ask") },
    { value: "search", label: t("side.records") },
  ]
  return (
    <Tabs
      value={activeTab}
      onValueChange={(value) => onTabChange(selectSidePanelTab(activeTab, value))}
      className="mx-auto flex w-full max-w-3xl min-w-0 flex-col"
    >
      <div className="sticky top-0 z-30 -mx-3 border-b border-border bg-background/95 px-3 pt-2.5 backdrop-blur supports-[backdrop-filter]:bg-background/85 sm:-mx-4 sm:px-4">
        {header}
        <TabsList
          aria-label={t("side.sections")}
          className="grid h-9 w-full min-w-0 grid-cols-4 rounded-none bg-transparent p-0"
        >
          {primaryTabs.map((tab) => (
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              className="relative h-9 min-w-0 truncate rounded-none border-b-2 border-transparent bg-transparent px-1 text-xs font-medium text-muted-foreground shadow-none transition-colors hover:text-foreground data-[state=active]:border-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none sm:text-[13px]"
            >
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>

      <div className="flex min-w-0 flex-col gap-3 pt-3">
        {systemNotice}
        {databaseStatus === "unavailable" || databaseStatus === "retrying" ? (
          <div
            role={databaseStatus === "retrying" ? "status" : "alert"}
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2">
            <p className="min-w-0 flex-1 text-xs text-foreground">
              {t("database.unavailable")}
            </p>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={databaseStatus === "retrying"}
              onClick={onDatabaseRetry}>
              {t(databaseStatus === "retrying" ? "database.retrying" : "database.retry")}
            </Button>
          </div>
        ) : null}
        {taskBanner}
        <TabsContent forceMount value="overview" className="mt-0 data-[state=inactive]:hidden">
          {overview}
        </TabsContent>
        <TabsContent forceMount value="transcript" className="mt-0 data-[state=inactive]:hidden">
          {transcript}
        </TabsContent>
        <TabsContent forceMount value="ask" className="mt-0 data-[state=inactive]:hidden">
          {ask}
        </TabsContent>
        <TabsContent forceMount value="search" className="mt-0 data-[state=inactive]:hidden">
          {search}
        </TabsContent>
        <TabsContent
          forceMount
          value="settings"
          aria-label={t("side.settings")}
          className="mt-0 data-[state=inactive]:hidden"
        >
          {settings}
        </TabsContent>
      </div>
    </Tabs>
  )
}
