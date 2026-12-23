import { db } from "@/lib/db"
import { LocalRecords } from "./local-records"
import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"

import { historyRepository } from "@/features/history/lib/history-repository"
import { performDestructiveOperation } from "@/features/history/lib/destructive-operation-coordinator"
import {
  RecentAnalysisList,
  type RecentAnalysisListItem
} from "@/features/history/components/recent-analysis-list"
import { publishHistoryOpen } from "@/features/history/lib/pending-history-open"
import { useI18n } from "@/lib/i18n/i18n-provider"

const FULL_HISTORY_LIMIT = 200

function toListItem(
  recent: { videoId: string; title: string; channelTitle?: string; updatedAt: string; contentKey?: string; analysisRunId?: string; partId?: string | null; platform?: "youtube" | "bilibili" },
  status: string | null
): RecentAnalysisListItem {
  return {
    videoId: recent.videoId,
    analysisRunId: recent.analysisRunId,
    contentKey: recent.contentKey,
    partId: recent.partId,
    platform: recent.platform,
    title: recent.title,
    channelTitle: recent.channelTitle ?? null,
    status,
    updatedAt: recent.updatedAt
  }
}

export function HistoryPanel() {
  const { t } = useI18n()
  const [items, setItems] = useState<RecentAnalysisListItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    setIsLoading(true)
    setLoadError(null)
    try {
      const records = await historyRepository.listRecentAnalyses(FULL_HISTORY_LIMIT, true)
      const next = records.map(({ recentVideo, analysis }) =>
        toListItem(recentVideo, analysis?.status ?? null)
      )
      setItems(next)
    } catch {
      setLoadError(t("history.loadFailed"))
    } finally {
      setIsLoading(false)
    }
  }, [t])

  useEffect(() => {
    void reload()
  }, [reload])

  const handleSelect = useCallback(async (videoId: string | null, contentKey?: string, analysisRunId?: string, localSourceId?: string) => {
    try {
      await publishHistoryOpen({ videoId, contentKey, analysisRunId, localSourceId })
    } catch {
      toast.error(t("history.loadFailed"))
    }
  }, [t])

  const handleDeleteAnalysis = useCallback(async (item: RecentAnalysisListItem) => {
    if (!item.analysisRunId) return
    if (!window.confirm(`${t("history.deleteAnalysis")}\n\n${item.title}`)) return
    try {
      await performDestructiveOperation(
        "delete-analysis-run",
        { analysisRunId: item.analysisRunId, contentKey: item.contentKey },
        () => historyRepository.deleteAnalysisRun(item.analysisRunId!),
      )
      await reload()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("history.deleteFailed"))
    }
  }, [reload, t])

  const handleDeleteVideo = useCallback(async (item: RecentAnalysisListItem) => {
    if (!item.contentKey) return
    if (!window.confirm(`${t("history.deleteVideoPrompt")}\n\n${item.title}`)) return
    try {
      const count = await db.localTranscripts.where("ownerKey").equals(item.contentKey).count()
      if (!window.confirm(t("history.deleteVideoDetail", {title:item.title, owner:item.contentKey, count}))) return
      await performDestructiveOperation(
        "delete-video-data",
        { contentKey: item.contentKey },
        () => historyRepository.deleteVideoData(item.contentKey!),
      )
      await reload()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("history.videoDeleteFailed"))
    }
  }, [reload, t])

  return (
    <>
    <LocalRecords open={handleSelect} />
    <RecentAnalysisList
      items={items}
      isLoading={isLoading}
      activeVideoId={null}
      onSelect={handleSelect}
      onDeleteAnalysis={handleDeleteAnalysis}
      onDeleteVideo={handleDeleteVideo}
      loadError={loadError}
      onRetry={() => { void reload() }}
      searchPlaceholder={t("history.search")}
      emptyMatchMessage={t("history.noFullMatch")}
      scrollHeightClassName="h-[32rem]"
    />
    </>
  )
}
