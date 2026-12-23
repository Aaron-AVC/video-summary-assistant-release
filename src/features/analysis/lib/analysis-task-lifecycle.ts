import type { AnalysisTaskSnapshot } from "./analysis-task-controller"
import { isDocumentKey } from "@/features/transcript/lib/document"
import { isLocalSourceId } from "@/lib/persistence/cache-identity"
import type { TranscriptCue } from "@/features/transcript/lib/transcript-schema"

export type SourceAnalysisTaskSnapshot = AnalysisTaskSnapshot & { localSourceId?: string }

const DOCUMENT_PROMPT_SUFFIX = "+document-v1"

export function analysisPromptVersionForSource(contentKey: string, promptVersion: string): string {
  if (!isDocumentKey(contentKey) || promptVersion.endsWith(DOCUMENT_PROMPT_SUFFIX)) return promptVersion
  return promptVersion + DOCUMENT_PROMPT_SUFFIX
}

export function isDocumentAnalysisSource(source: Pick<AnalysisTaskSnapshot,
  "contentKey" | "localSourceId" | "platform" | "videoId" | "partId" | "sourceTabId"
>): boolean {
  return isDocumentKey(source.contentKey) && isLocalSourceId(source.localSourceId)
    && source.platform === null && source.videoId === null && source.partId === null && source.sourceTabId === null
}

export type LocalAnalysisTranscript = {
  localSourceId: string
  cues: TranscriptCue[]
  fingerprint: string
}

export type AnalysisTaskExecutionPolicy = {
  bypassAnalysisCache: boolean
  forceReloadTranscript: boolean
}

export function getAnalysisTaskExecutionPolicy(regenerate: boolean): AnalysisTaskExecutionPolicy {
  return {
    bypassAnalysisCache: regenerate,
    forceReloadTranscript: false,
  }
}

export function captureAnalysisCompletionTimes(
  taskStartedAt: string,
  now: () => string = () => new Date().toISOString(),
) {
  return {
    taskStartedAt,
    completedAt: now(),
  }
}

export function shouldPublishAnalysisToWorkspace(
  currentContentKey: string | null,
  taskContentKey: string,
  currentLocalSourceId?: string,
  taskLocalSourceId?: string,
): boolean {
  return currentContentKey === taskContentKey && currentLocalSourceId === taskLocalSourceId
}
