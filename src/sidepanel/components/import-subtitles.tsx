import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { localTranscripts, type LocalTranscript } from "@/features/history/lib/local-transcripts"
import { LocalSubtitleError, readLocalSubtitle } from "@/features/transcript/lib/local-subtitle"
import { useI18n } from "@/lib/i18n/i18n-provider"
import { formatTimestamp } from "../lib/sidepanel-pure-helpers"
import { activationInvalidatesImport, stillBound, type ImportTarget } from "../transcript/import-target"
import { filterTranscriptSegments } from "./transcript-tab"

export type Preview = Awaited<ReturnType<typeof readLocalSubtitle>> & { label: string, language: string | null }

type Props = {
  sources?: Array<{sourceId:string, label:string, fingerprint:string, fileSha256:string}>
  duration?: number | null
  target: ImportTarget & import("@/lib/runtime/messages").VideoTarget
  formatTime: (seconds: number) => string
  jump: (seconds: number) => void
  save?: (preview: Preview, current: () => boolean, existingId?:string) => Promise<void>
}

type DocumentProps = { onOpen: (source: LocalTranscript) => void }

export function DocumentImport({ onOpen }: DocumentProps) {
  return <SubtitleImport onOpen={onOpen} />
}

// Mounted with a key scoped to the initiating tab, part and source revision.
export function ImportSubtitles(props: Props) {
  return <SubtitleImport {...props} />
}

function SubtitleImport(props: Props | DocumentProps) {
  const zh = useI18n().locale === "zh-CN"
  const binding = "target" in props ? props : undefined
  const { sources = [], duration, target, formatTime = formatTimestamp, save } = binding ?? {}
  const input = useRef<HTMLInputElement>(null)
  const operation = useRef<AbortController>()
  const windowId = target?.windowId
  const [preview, show] = useState<Preview>()
  const [documentLabel, setDocumentLabel] = useState<string | null>(null)
  const [status, report] = useState("")
  const [error, fail] = useState("")
  const [query, search] = useState("")
  const [offset, page] = useState(0)
  const [language, setLanguage] = useState("")
  const tabId = target?.tabId
  const video = target?.video
  const title = video && video.videoId + (video.partId ? ` · P${video.partId}` : "")
  const changed = zh ? "视频或分 P 已变化，请重新选择文件。" : "Video or part changed. Choose the file again."
  function cancel(message = "") {
    operation.current?.abort()
    operation.current = undefined
    show(undefined)
    setDocumentLabel(null)
    report("")
    fail(message)
    search("")
    page(0)
    setLanguage("")
  }
  useEffect(() => {
    if (tabId === undefined) return () => operation.current?.abort()
    const invalidate = () => { if (operation.current) cancel(changed) }
    const activate = (active: { tabId: number, windowId: number }) => {
      const picker = operation.current
      if (!picker) return
      if (operation.current === picker && activationInvalidatesImport(tabId, windowId, active)) invalidate()
    }
    const update = (id:number, info:{url?:string,status?:string}) => {
      if (id === tabId && (info.url || info.status === "loading")) invalidate()
    }
    const close = (id:number) => { if (id === tabId) invalidate() }
    chrome.tabs.onActivated.addListener(activate)
    chrome.tabs.onUpdated.addListener(update)
    chrome.tabs.onRemoved.addListener(close)
    chrome.tabs.onDetached?.addListener(close)
    return () => {
      operation.current?.abort()
      chrome.tabs.onActivated.removeListener(activate)
      chrome.tabs.onUpdated.removeListener(update)
      chrome.tabs.onRemoved.removeListener(close)
      chrome.tabs.onDetached?.removeListener(close)
    }
  }, [tabId,windowId,changed])

  async function verifyVideo(target: ImportTarget, signal: AbortSignal) {
    const ok = windowId != null && Number.isSafeInteger(windowId) && windowId >= 0 &&
      await stillBound({ ...target, windowId })
    if (signal.aborted) return false
    if (!ok) cancel(changed)
    return ok
  }
  async function read(file: File) {
    const signal = operation.current?.signal
    if (!signal || signal.aborted || (target && !await verifyVideo(target, signal))) return
    report(zh ? "正在读取…" : "Reading…")
    try {
      const data = await readLocalSubtitle(file, signal, (bytes,cues) => {
        if (!signal.aborted) report(`${bytes} B · ${cues} ${zh ? "条" : "cues"}`)
      })
      if (signal.aborted) return
      if (target) {
        if (!await verifyVideo(target, signal)) return
      } else {
        const existing = await localTranscripts.findDocument(data.fileSha256)
        if (signal.aborted) return
        setDocumentLabel(existing?.label ?? null)
      }
      show({...data,label:file.name.replace(/[\x00-\x1f\\/\u202a-\u202e\u2066-\u2069]/g, "_").slice(0,180),language:null})
      report("")
    } catch (cause) {
      if (!signal.aborted) cancel(cause instanceof LocalSubtitleError ? cause.describe(zh) : zh ? "读取失败，请重试。" : "Could not read file. Try again.")
    }
  }
  async function confirm({ existingId, saveAs = false }: { existingId?: string, saveAs?: boolean } = {}) {
    const signal = operation.current?.signal
    if (!signal || signal.aborted || !preview || status) return
    let tag: string | null = null
    const reuse = existingId !== undefined || (documentLabel !== null && !saveAs)
    try { if (!reuse && language.trim()) tag = Intl.getCanonicalLocales(language.trim())[0] }
    catch { fail(zh ? "请输入有效的语言标签，如 zh-CN。" : "Use a language tag such as en-US."); return }
    fail("")
    report(zh ? "保存中…" : "Saving…")
    try {
      const current = () => !signal.aborted
      const data = { ...preview, language: tag }
      if ("onOpen" in props) {
        const source = await localTranscripts.saveDocument(data, saveAs, current)
        if (current()) props.onOpen(source)
      } else {
        if (!await verifyVideo(props.target, signal)) return
        await props.save?.(data, current, existingId)
      }
      if (!signal.aborted) cancel()
    } catch (cause) {
      if (signal.aborted) return
      if (cause instanceof Error && (cause.name === "QuotaExceededError" || ("reason" in cause && cause.reason === "quota_exceeded"))) {
        cancel(zh ? "本地空间不足，未保存。" : "Not enough space. File not saved.")
      } else if (target) {
        cancel(zh ? "未保存。请检查当前来源后重试。" : "Not saved. Check the selected source and retry.")
      } else {
        cancel(zh ? "文稿导入失败，请重试。" : "Could not import the transcript. Try again.")
      }
    }
  }
  const exact = preview && sources.find(row => row.fileSha256 === preview.fileSha256)
  const similar = exact ?? (preview && sources.find(row => row.fingerprint === preview.fingerprint))
  const end = preview?.cues.reduce((n,c) => Math.max(n,c.endSec),0) ?? 0
  const matches = preview && filterTranscriptSegments(preview.cues, query)
  const action = binding
    ? zh ? "导入字幕" : "Import subtitles"
    : zh ? "打开独立文稿" : "Open standalone transcript"
  return <section data-testid={binding ? undefined : "document-import"} className="mb-3 space-y-2 rounded-lg border bg-card p-3 text-xs [overflow-wrap:anywhere]">
    <input type="file" hidden ref={input} accept=".srt,.vtt" onClick={e => {
      // Video imports must observe tab changes while the file picker is open.
      if (binding) {
        cancel()
        operation.current = new AbortController()
      }
      e.currentTarget.value = ""
    }} onChange={e => {
      const file = e.target.files?.[0]
      if (!file) return
      if (!binding) {
        cancel()
        operation.current = new AbortController()
      }
      void read(file)
    }} />
    <div className="flex flex-wrap items-center gap-2">
      <Button size="xs" variant="outline" disabled={!!status} onClick={() => input.current?.click()}>{action} · SRT / VTT</Button>
      {title && <b>{title}</b>}
      {(preview || status) && <Button size="xs" variant="ghost" onClick={() => cancel()}>{zh ? "取消" : "Cancel"}</Button>}
    </div>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {preview && matches && <>
      <p>{zh ? "预览 · 未保存" : "Preview · Unsaved"} · {preview.label} · {preview.format.toUpperCase()} · {preview.cues.length} · {formatTime(preview.cues[0].startSec)}–{formatTime(end)}</p>
      {binding && <p>{zh ? "视频时长" : "Video duration"} · {duration ? formatTime(duration) : zh ? "未知" : "Unknown"}</p>}
      {duration != null && end > duration && <p role="alert">{zh ? "字幕超过视频时长，请核对分 P。超出部分仅在文内定位。" : "Captions exceed the video duration. Check the part. Out-of-range timestamps stay in the text."}</p>}
      <Input placeholder={zh ? "搜索预览" : "Search preview"} value={query} onChange={e=>{search(e.target.value);page(0)}} />
      <div className="max-h-52 overflow-auto">
        {matches.slice(offset,offset+50).map((cue,i) => {
          const text = `${formatTime(cue.startSec)} · ${cue.text}`
          if (!binding) return <p key={i} className="py-1">{text}</p>
          return <button className="block w-full py-1 text-left hover:bg-accent" key={i} onClick={async () => {
            const signal = operation.current?.signal
            if (signal && (duration == null || cue.startSec < duration) && await verifyVideo(binding.target, signal)) binding.jump(cue.startSec)
          }}>{text}</button>
        })}
      </div>
      <div className="flex items-center gap-2"><button disabled={!offset} onClick={()=>page(offset-50)}>←</button>{Math.min(offset+50,matches.length)} / {matches.length}<button disabled={offset+50>=matches.length} onClick={()=>page(offset+50)}>→</button></div>
      {(!binding || save) && <>
        {!exact && <Input value={language} placeholder={documentLabel !== null
          ? zh ? "副本语言（可选，如 zh-CN）" : "Copy language (optional, e.g. en)"
          : zh ? "语言（可选，如 zh-CN）" : "Language (optional, e.g. en)"} onChange={e=>setLanguage(e.target.value)} />}
        <p>{zh ? "仅在本机保存字幕正文和时间。主动使用 AI 时会发送所需内容，可能产生费用。" : "Text and timing are saved locally. AI actions send relevant content and may incur charges."}</p>
      </>}
      {!binding && <>
        {documentLabel !== null && <p>{zh ? "此文件已导入为独立文稿。" : "Already imported as a standalone transcript."} · {documentLabel}</p>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" data-testid="document-save" disabled={!!status} onClick={() => confirm()}>
            {documentLabel !== null ? zh ? "打开已有文稿" : "Open existing transcript" : zh ? "保存并打开独立文稿" : "Save and open transcript"}
          </Button>
          {documentLabel !== null && <Button size="sm" variant="outline" data-testid="document-copy" disabled={!!status} onClick={() => confirm({ saveAs: true })}>
            {zh ? "另存一份" : "Save as a copy"}
          </Button>}
        </div>
      </>}
      {save && <>
        {similar && <>
          <p>{exact ? zh ? "此文件已导入。" : "Already imported." : zh ? "字幕正文和时间与已有稿相同。" : "Text and timing match a saved copy."}</p>
          <Button size="sm" disabled={!!status} onClick={() => confirm({ existingId: similar.sourceId })}>{zh ? "使用已有稿" : "Use existing"} · {similar.label}</Button>
        </>}
        {!exact && <Button size="sm" disabled={!!status} onClick={() => confirm()}>{similar ? zh ? "另存一份到" : "Save another copy to" : zh ? "保存到" : "Save to"} {title}</Button>}
      </>}
    </>}
  </section>
}
