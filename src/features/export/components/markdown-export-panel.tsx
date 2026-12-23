import { useState } from "react"
import { ClipboardCopy, Download } from "lucide-react"

import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import type {
  MarkdownExportAvailability,
  MarkdownExportSectionId,
  MarkdownExportSections,
} from "@/features/export/lib/markdown-export"
import { useI18n } from "@/lib/i18n/i18n-provider"
import { cn } from "@/lib/utils"

export type MarkdownExportPanelProps = {
  /** False while no authoritative runtime identity is available. */
  isAvailable: boolean
  /**
   * Per-section availability derived from the authoritative runtime
   * `contentKey`. A section from a stale source stays disabled, so a video
   * switch can never leave a stale section exportable.
   */
  availability: MarkdownExportAvailability
  sections: MarkdownExportSections
  onSectionsChange: (sections: MarkdownExportSections) => void
  onCopy: () => void | Promise<void>
  onDownload: () => void | Promise<void>
  isBusy?: boolean
  variant?: "card" | "popover"
}

const SECTION_IDS: MarkdownExportSectionId[] = ["analysis", "transcript", "knowledge"]

export function MarkdownExportPanel({
  isAvailable,
  availability,
  sections,
  onSectionsChange,
  onCopy,
  onDownload,
  isBusy = false,
  variant = "card",
}: MarkdownExportPanelProps) {
  const { t } = useI18n()
  const [localBusy, setLocalBusy] = useState(false)

  const selected = SECTION_IDS.filter((sectionId) => sections[sectionId])
  const exportable = SECTION_IDS.filter(
    (sectionId) => sections[sectionId] && availability[sectionId]
  )
  const hasAvailableSection = SECTION_IDS.some((sectionId) => availability[sectionId])
  const busy = isBusy || localBusy
  const disabled = !isAvailable || busy || exportable.length === 0

  const run = async (action: () => void | Promise<void>) => {
    if (busy) return
    setLocalBusy(true)
    try {
      await action()
    } finally {
      setLocalBusy(false)
    }
  }

  return (
    <div
      data-export-panel="markdown"
      className={cn(
        "flex min-w-0 flex-col gap-3",
        variant === "card" ? "rounded-lg border border-border bg-card p-3.5 text-card-foreground" : "",
      )}
    >
      <div className="min-w-0 space-y-0.5">
        <h3 className="text-sm font-semibold text-foreground">{t("export.title")}</h3>
        <p className="text-xs leading-relaxed text-muted-foreground">{t("export.description")}</p>
      </div>
      {isAvailable ? (
        <div className="flex min-w-0 flex-col gap-2.5">
          <div className="flex flex-col gap-1.5">
            <span id="markdown-export-sections-label" className="text-[11px] font-medium text-muted-foreground">
              {t("export.sectionsLabel")}
            </span>
            <ToggleGroup
              type="multiple"
              variant="outline"
              size="sm"
              aria-labelledby="markdown-export-sections-label"
              className="flex flex-wrap justify-start gap-1.5"
              value={selected}
              onValueChange={(values) => {
                onSectionsChange({
                  analysis: values.includes("analysis"),
                  transcript: values.includes("transcript"),
                  knowledge: values.includes("knowledge"),
                })
              }}
            >
              {SECTION_IDS.map((sectionId) => (
                <ToggleGroupItem
                  key={sectionId}
                  value={sectionId}
                  disabled={!availability[sectionId]}
                  aria-label={t(`export.section.${sectionId}`)}
                  className="h-7 px-2.5 text-xs"
                >
                  {t(`export.section.${sectionId}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          {hasAvailableSection ? null : (
            <p className="text-xs text-muted-foreground">
              {t("export.noAvailableSections")}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="flex-1"
              disabled={disabled}
              onClick={() => void run(onCopy)}
            >
              <ClipboardCopy className="size-3.5" aria-hidden />
              {t("export.copy")}
            </Button>
            <Button
              type="button"
              variant="default"
              size="xs"
              className="flex-1"
              disabled={disabled}
              onClick={() => void run(onDownload)}
            >
              <Download className="size-3.5" aria-hidden />
              {t("export.download")}
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t("export.unavailable")}</p>
      )}
    </div>
  )
}
