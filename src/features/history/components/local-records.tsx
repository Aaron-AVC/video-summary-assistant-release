import { translate, type AppLocale } from "@/lib/i18n/i18n"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { db } from "@/lib/db"
import { useI18n } from "@/lib/i18n/i18n-provider"
import { parseContentKey } from "@/features/platform/content-key"
import { documentTitle, isDocumentKey } from "@/features/transcript/lib/document"
import { historyRepository } from "../lib/history-repository"
import { localTranscripts } from "../lib/local-transcripts"
import { performDestructiveOperation } from "../lib/destructive-operation-coordinator"

type Open = (videoId: string | null, ownerKey: string, runId?: string, sourceId?: string) => unknown
type RecordPage = Awaited<ReturnType<typeof localTranscripts.listRecordPage>>
const PAGE_SIZE = 10

export function LocalRecords({open}: {open: Open}) {
  const {locale,t} = useI18n()
  const zh = locale === "zh-CN"
  const [page, setPage] = useState<RecordPage | null>({records: [], hasMore: false})
  const [count, setCount] = useState(PAGE_SIZE)
  useEffect(() => localTranscripts.subscribeRecordPage(count, setPage), [count])
  if (!page) return <p role="alert">{t("history.loadFailed")}</p>
  if (!page.records.length && !page.hasMore) return null
  return <section className="mb-3 space-y-2 rounded-lg border bg-card p-3 text-xs [overflow-wrap:anywhere]">
    <h3 className="font-semibold">{zh ? "本地字幕" : "Local subtitles"}</h3>
    {page.records.map(record => (
      <LocalRecordGroup key={record.ownerKey} record={record} locale={locale} open={open} />
    ))}
    {page.hasMore && <button onClick={()=>setCount(current=>current+PAGE_SIZE)}>
      {zh ? "更早记录" : "Older records"}
    </button>}
  </section>
}

export function LocalRecordGroup({ record, locale, open }: {
  record: RecordPage["records"][number]
  locale: AppLocale
  open: Open
}) {
  const { ownerKey, items, selected, updated } = record
  const zh = locale === "zh-CN"
  const t = translate.bind(null, locale)
  const standalone = isDocumentKey(ownerKey)
  const video = standalone ? null : parseContentKey(ownerKey)
  if (!video && !standalone) return null
  const title = standalone ? `${zh ? "独立文稿" : "Standalone transcript"} · ${documentTitle(items[0].label)}` : ownerKey
  const deleteLabel = standalone ? (zh ? "删除文稿" : "Delete document") : (zh ? "删除本地稿" : "Delete copy")
  return <details>
    <summary className="cursor-pointer">{title} · {items.length} · {new Date(updated).toLocaleString(locale)}</summary>
    {items.map(({sourceId, label, createdAt, format, language, runs}) => <div key={sourceId} className="my-2 space-y-1 border-t pt-2">
      <button className="text-left underline" onClick={() => open(video?.videoId ?? null, ownerKey, undefined, sourceId)}>
        {selected === sourceId && "✓ "}{label} · {format.toUpperCase()} · {language ?? "—"} · {new Date(createdAt).toLocaleString(locale)}
      </button>
      <div className="flex justify-between">
        {runs.length ? `${zh ? "分析" : "Analyses"} · ${runs.length}` : zh ? "未分析" : "Not analyzed"}
        <button onClick={async () => {
          try {
            const threads = runs.length ? await db.qaThreads.where("analysisRunId").anyOf(runs.map(run => run.id)).count() : 0
            if (!window.confirm(`${label} · ${ownerKey}\n` + (zh
              ? `${deleteLabel}、${runs.length} 次分析和 ${threads} 个问答线程？保留笔记及其中的摘录。`
              : `${deleteLabel}, ${runs.length} analyses and ${threads} conversations? Notes and excerpts are kept.`))) return
            await performDestructiveOperation("delete-local-source", {contentKey:ownerKey,localSourceId:sourceId},
              () => localTranscripts.remove(ownerKey,sourceId))
          } catch { toast.error(t("history.deleteFailed")) }
        }}>{deleteLabel}</button>
      </div>
      {runs.map(run => <div key={run.id} className="flex justify-between gap-2">
        <button className="underline" onClick={() => video
          ? open(video.videoId, ownerKey, run.id)
          : open(null, ownerKey, run.id, sourceId)}>
          {zh ? "打开分析" : "Open analysis"} · {new Date(run.updatedAt).toLocaleString(locale)}
        </button>
        <button onClick={async () => {
          if (!window.confirm(t("history.deleteAnalysis"))) return
          try {
            await performDestructiveOperation("delete-analysis-run", {analysisRunId:run.id, contentKey:ownerKey},
              () => historyRepository.deleteAnalysisRun(run.id))
          } catch { toast.error(t("history.deleteFailed")) }
        }}>{t("history.deleteAnalysis")}</button>
      </div>)}
    </div>)}
    {video && <button onClick={async () => {
      if (!window.confirm(t("history.deleteVideoDetail", {title:video.videoId,owner:ownerKey,count:items.length}))) return
      try {
        await performDestructiveOperation("delete-video-data", {contentKey:ownerKey},
          () => historyRepository.deleteVideoData(ownerKey))
      } catch { toast.error(t("history.videoDeleteFailed")) }
    }}>{t("history.deleteVideo")}</button>}
  </details>
}
