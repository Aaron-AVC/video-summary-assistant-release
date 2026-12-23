import type {
  VideoAnalysis,
} from "@/features/analysis/lib/analysis-schema"
import {
  resolveAnalysisPresetStrategy,
  type AnalysisPresetStrategy,
} from "@/features/analysis/lib/analysis-preset"
import {
  VIDEO_ANALYSIS_SCHEMA_VERSION,
} from "@/features/analysis/lib/analysis-schema"
import type { AnalysisTaskPhase } from "@/features/analysis/lib/analysis-task-controller"
import {
  analysisPromptVersionForSource,
  captureAnalysisCompletionTimes,
  isDocumentAnalysisSource,
  type LocalAnalysisTranscript,
  type SourceAnalysisTaskSnapshot,
  type AnalysisTaskExecutionPolicy,
} from "@/features/analysis/lib/analysis-task-lifecycle"
import { DEFAULT_ANALYSIS_BUDGET_POLICY } from "@/features/analysis/lib/analysis-budget"
import { getTranscriptBounds } from "@/features/analysis/lib/transcript-time"
import {
  FINAL_CHECKPOINT_PLANNING_VERSION,
  type FinalCheckpointCandidateAttempt,
  type FinalCheckpointContext,
  type FinalResumeCheckpointController,
} from "@/features/analysis/lib/final-resume-checkpoint"
import type { RunAnalysisOptions, RunAnalysisResult, AnalysisProgressEvent } from "@/features/analysis/lib/run-analysis"
import { throwIfAborted } from "@/features/analysis/lib/structured-analysis"
import { waitForCache } from "@/features/analysis/lib/wait-for-cache"
import type { SaveAnalysisRunInput } from "@/features/history/lib/history-repository"
import { persistIfSupportedPlatform } from "@/features/platform/persistence-compat"
import type { VideoInfo, VideoPlatform, VideoTranscript } from "@/features/platform/types"
import { isDocumentKey, type DocumentInfo } from "@/features/transcript/lib/document"
import type { SaveTaskCacheInput } from "@/sidepanel/transcript/transcript-controller"
import {
  canonicalTranscriptCues,
  computeAnalysisCacheKey,
  computeTranscriptFingerprint,
  isLocalSourceId,
  matchesAnalysisCache,
  type AnalysisRunLookup,
} from "@/lib/persistence/cache-identity"
import type {
  AnalysisCacheEntity,
  TranscriptSnapshotEntity,
  VideoRecordEntity,
} from "@/lib/schemas/persistence"
import type { ProviderCredentialRequestRunner } from "@/features/settings/lib/settings-storage"

/** Execution request for the post-transcript-finalization analysis workflow. */
export type AnalysisExecutionRequest = {
  consentRevision: string
  taskSnapshot: SourceAnalysisTaskSnapshot
  sourceVideo: VideoInfo | DocumentInfo
  localTranscript?: LocalAnalysisTranscript
  transcript?: VideoTranscript
  transcriptFingerprint?: string
  executionPolicy: AnalysisTaskExecutionPolicy
  signal: AbortSignal
  setPhase: (phase: AnalysisTaskPhase) => void
  onProgress?: (event: AnalysisProgressEvent) => void
  ensureTaskCurrent: () => void
  verifyDispatch?: () => Promise<void>
  /** Per-Side-Panel in-memory checkpoint; absence preserves the pre-M2 execution path. */
  finalCheckpoint?: {
    controller: FinalResumeCheckpointController
    workspaceEpoch: number
  }
}

/**
 * Everything root needs to build the AnalysisView and the QA restore identity.
 * Never carries `errorMessage` or any provider secret.
 *
 * `analysisRunId` mirrors the persistence schema: a freshly completed run always
 * carries a generated id, while an exact cache hit preserves the cache row,
 * whose `analysisRunId` is nullable.
 */
export type AnalysisExecutionPublication = {
  localSourceId?: string
  platform: VideoPlatform | null
  videoId: string | null
  partId: string | null
  contentKey: string
  title: string
  analysis: VideoAnalysis
  analysisRunId: string | null
  transcriptFingerprint: string
  providerProfileId: string | null
  providerBaseUrl: string | null
  providerModel: string | null
  analysisSchemaVersion: number | null
  analysisPromptVersion: string | null
  lastAnalyzedAt: string
}

export type AnalysisExecutionResult =
  | { kind: "cached"; publication: AnalysisExecutionPublication }
  | { kind: "completed"; publication: AnalysisExecutionPublication }

export type AnalysisProviderSecret = {
  apiKey: string
  credentialRevision: string
  credentialBaseUrl: string | null
  /** Non-secret storage revision used to close the metadata-update race. */
  profileUpdatedAt: string
  /** Execution metadata is compared directly because timestamps may share a millisecond. */
  profileBaseUrl: string
  profileModel: string
  profileGenerationTimeoutSec: number
}

export type AnalysisControllerDependencies = {
  resolveProvider: (providerId: string, displayed?: SourceAnalysisTaskSnapshot["displayedProvider"]) => Promise<AnalysisProviderSecret>
  runWithProviderCredential?: ProviderCredentialRequestRunner
  saveTaskTranscriptCache: (input: SaveTaskCacheInput, canWrite?: () => boolean) => Promise<void>
  getAnalysisCache: (cacheKey: string) => Promise<AnalysisCacheEntity | null>
  getAnalysisRunById?: AnalysisRunLookup
  saveVideoRecord: (input: VideoRecordEntity, canWrite?: () => boolean) => Promise<unknown>
  saveTranscriptSnapshot: (input: TranscriptSnapshotEntity, canWrite?: () => boolean) => Promise<unknown>
  saveAnalysisRun: (input: SaveAnalysisRunInput, canWrite?: () => boolean) => Promise<unknown>
  saveAnalysisCache: (input: AnalysisCacheEntity, canWrite?: () => boolean) => Promise<unknown>
  runAnalysis: (options: RunAnalysisOptions) => Promise<RunAnalysisResult>
  now?: () => string
  randomUUID?: () => string
}

export type AnalysisController = {
  runExecutionTask: (request: AnalysisExecutionRequest) => Promise<AnalysisExecutionResult>
  /**
   * The single completion persistence used by a one-shot success and by a
   * Final-only resume. Both paths must produce identical rows in the same order.
   */
  persistCompletedAnalysis: (input: CompletedAnalysisPersistenceInput) => Promise<CompletedAnalysisPersistenceResult>
}

export type CompletedAnalysisPersistenceInput = {
  ensureTaskCurrent?: () => void
  taskSnapshot: SourceAnalysisTaskSnapshot
  sourceVideo: VideoInfo | DocumentInfo
  transcript: VideoTranscript
  transcriptFingerprint: string
  analysis: VideoAnalysis
  /** Exact analysis cache identity for this completion. */
  cacheKey: string
  analysisPromptVersion: string
  transcriptCapturedAt: string
  taskStartedAt: string
  completedAt: string
  analysisRunId: string
  transcriptSnapshotId: string
}

export type CompletedAnalysisPersistenceResult = {
  analysisRunId: string
}

function assertAnalysisSource(task: SourceAnalysisTaskSnapshot, source: VideoInfo | DocumentInfo) {
  if (source.contentKey !== task.contentKey || source.videoId !== task.videoId || source.platform !== task.platform
    || (source.partId ?? null) !== task.partId) throw new Error("Local transcript identity mismatch.")
  if (isDocumentKey(task.contentKey)) {
    if (!isDocumentAnalysisSource(task) || task.canonicalUrl !== null || source.canonicalUrl !== null) {
      throw new Error("Invalid document identity.")
    }
  } else if (task.sourceTabId === null || task.platform === null || task.videoId === null) {
    throw new Error("Invalid video identity.")
  }
}

export function createAnalysisController(
  dependencies: AnalysisControllerDependencies,
): AnalysisController {
  const now = dependencies.now ?? (() => new Date().toISOString())
  const randomUUID = dependencies.randomUUID ?? (() => crypto.randomUUID())

  const persistCompletedAnalysis = async (
    input: CompletedAnalysisPersistenceInput,
  ): Promise<CompletedAnalysisPersistenceResult> => {
    const {
      taskSnapshot,
      sourceVideo,
      transcript,
      transcriptFingerprint,
      analysis,
      cacheKey,
      analysisPromptVersion,
      transcriptCapturedAt,
      taskStartedAt,
      completedAt,
      analysisRunId,
      transcriptSnapshotId,
    } = input

    assertAnalysisSource(taskSnapshot, sourceVideo)
    const { localSourceId } = taskSnapshot
    if (localSourceId !== undefined && !isLocalSourceId(localSourceId)) throw new Error("Invalid local source.")
    const source = localSourceId ? { localSourceId } : {}
    const canWrite = () => {
      input.ensureTaskCurrent?.()
      return true
    }
    const persist = async () => {
      if (!localSourceId && sourceVideo.platform !== null) {
        input.ensureTaskCurrent?.()
        await dependencies.saveVideoRecord({
          contentKey: taskSnapshot.contentKey,
          platform: sourceVideo.platform,
          videoId: sourceVideo.videoId,
          partId: taskSnapshot.partId,
          title: sourceVideo.title,
          channelTitle: sourceVideo.author,
          thumbnailUrl: sourceVideo.thumbnailUrl ?? null,
          canonicalUrl: sourceVideo.canonicalUrl || null,
          durationSec: sourceVideo.durationSec ?? null,
          openedAt: taskStartedAt,
          updatedAt: completedAt,
          analyzedAt: completedAt,
        }, canWrite)
      }
      input.ensureTaskCurrent?.()
      await dependencies.saveTranscriptSnapshot({
        ...source,
        ...(localSourceId ? { fingerprint: transcriptFingerprint } : {}),
        id: transcriptSnapshotId,
        videoId: taskSnapshot.videoId,
        platform: taskSnapshot.platform,
        contentKey: taskSnapshot.contentKey,
        partId: taskSnapshot.partId,
        language: transcript.language ?? null,
        sourceUrl: localSourceId ? null : transcript.raw?.sourceUrl ?? null,
        rawVtt: localSourceId ? null : transcript.raw?.text ?? null,
        cues: transcript.segments,
        createdAt: transcriptCapturedAt,
        updatedAt: transcriptCapturedAt,
      }, canWrite)
      input.ensureTaskCurrent?.()
      await dependencies.saveAnalysisRun({
        analysisRun: {
          ...source,
          id: analysisRunId,
          videoId: taskSnapshot.videoId,
          platform: taskSnapshot.platform,
          contentKey: taskSnapshot.contentKey,
          partId: taskSnapshot.partId,
          transcriptSnapshotId,
          providerConfigId: taskSnapshot.providerProfileId,
          transcriptFingerprint,
          analysisSchemaVersion: VIDEO_ANALYSIS_SCHEMA_VERSION,
          analysisPromptVersion,
          analysisCacheKey: cacheKey,
          providerProfileId: taskSnapshot.providerProfileId,
          providerBaseUrl: taskSnapshot.providerBaseUrl,
          providerModel: taskSnapshot.providerModel,
          status: "completed",
          summary: analysis.summary,
          keyPoints: analysis.keyPoints,
          topics: [],
          errorMessage: null,
          createdAt: taskStartedAt,
          updatedAt: completedAt,
          completedAt,
        },
        segments: analysis.chapters.map((chapter) => ({
          id: randomUUID(),
          analysisRunId,
          videoId: taskSnapshot.videoId,
          contentKey: taskSnapshot.contentKey,
          title: chapter.title,
          summary: chapter.summary,
          detail: chapter.detail,
          startSec: chapter.startSec,
          endSec: chapter.endSec,
          createdAt: taskStartedAt,
          updatedAt: completedAt,
        })),
        recentVideo: sourceVideo.platform === null ? null : {
          videoId: sourceVideo.videoId,
          analysisRunId,
          contentKey: taskSnapshot.contentKey,
          title: sourceVideo.title,
          channelTitle: sourceVideo.author,
          thumbnailUrl: sourceVideo.thumbnailUrl ?? null,
          status: "completed",
          openedAt: taskStartedAt,
          analyzedAt: completedAt,
          updatedAt: completedAt,
        },
      }, canWrite)
      input.ensureTaskCurrent?.()
      await dependencies.saveAnalysisCache({
        ...source,
        cacheKey,
        contentKey: taskSnapshot.contentKey,
        platform: taskSnapshot.platform,
        videoId: taskSnapshot.videoId,
        partId: taskSnapshot.partId,
        transcriptFingerprint,
        analysisSchemaVersion: VIDEO_ANALYSIS_SCHEMA_VERSION,
        analysisPromptVersion,
        providerProfileId: taskSnapshot.providerProfileId,
        providerBaseUrl: taskSnapshot.providerBaseUrl,
        providerModel: taskSnapshot.providerModel,
        analysisRunId,
        analysis,
        createdAt: taskStartedAt,
        updatedAt: completedAt,
      }, canWrite)
    }
    if (sourceVideo.platform === null) await persist()
    else await persistIfSupportedPlatform(sourceVideo, persist)

    input.ensureTaskCurrent?.()
    return { analysisRunId }
  }

  const runExecutionTask = async (
    request: AnalysisExecutionRequest,
  ): Promise<AnalysisExecutionResult> => {
    const {
      localTranscript,
      executionPolicy,
      signal,
      setPhase,
    } = request

    const ensureTaskCurrent = () => {
      throwIfAborted(signal)
      request.ensureTaskCurrent()
    }
    const localSourceId = localTranscript?.localSourceId
    const source = localSourceId ? { localSourceId } : {}
    const taskSnapshot = { ...request.taskSnapshot, ...source }
    taskSnapshot.analysisPromptVersion = analysisPromptVersionForSource(
      taskSnapshot.contentKey, taskSnapshot.analysisPromptVersion,
    )
    const sourceVideo = { ...request.sourceVideo }
    assertAnalysisSource(request.taskSnapshot, sourceVideo)
    const transcript: VideoTranscript | undefined = localTranscript
      ? { source: "manual", segments: canonicalTranscriptCues(localTranscript.cues) }
      : request.transcript
    const transcriptFingerprint = localTranscript ? localTranscript.fingerprint : request.transcriptFingerprint
    if (!transcript || !transcriptFingerprint) throw new Error("Transcript unavailable.")
    if (request.taskSnapshot.localSourceId !== undefined && request.taskSnapshot.localSourceId !== localSourceId) {
      throw new Error("Local transcript unavailable or changed.")
    }
    if (localTranscript && (!isLocalSourceId(localSourceId) || !transcript.segments.length
      || await computeTranscriptFingerprint(transcript.segments) !== transcriptFingerprint)) {
      throw new Error("Local transcript identity mismatch.")
    }
    if (localTranscript) ensureTaskCurrent()
    const durationSec = localTranscript ? getTranscriptBounds(transcript.segments).endSec : sourceVideo.durationSec
    setPhase("analyzing")

    /**
     * The preset strategy and effective prompt version come from the task
     * snapshot captured at task start, never from the current global setting, so
     * a mid-flight preference change cannot alter this task's prompt or cache
     * identity.
     */
    const preset: AnalysisPresetStrategy = resolveAnalysisPresetStrategy(taskSnapshot.analysisPresetId)
    const analysisPromptVersion = taskSnapshot.analysisPromptVersion
    const providerMatchesFrozenExecution = (provider: AnalysisProviderSecret): boolean =>
      provider.profileBaseUrl === taskSnapshot.providerBaseUrl
      && provider.profileModel === taskSnapshot.providerModel
      && provider.profileGenerationTimeoutSec === taskSnapshot.generationTimeoutSec

    const resolvedProvider = await dependencies.resolveProvider(taskSnapshot.providerProfileId, taskSnapshot.displayedProvider)
    ensureTaskCurrent()
    if (!providerMatchesFrozenExecution(resolvedProvider)) {
      request.finalCheckpoint?.controller.invalidate("provider-changed")
      throw new Error("Provider configuration changed before analysis startup")
    }

    const cacheKey = await computeAnalysisCacheKey({
      ...source,
      contentKey: taskSnapshot.contentKey,
      transcriptFingerprint,
      providerProfileId: taskSnapshot.providerProfileId,
      baseUrl: taskSnapshot.providerBaseUrl,
      model: taskSnapshot.providerModel,
      promptVersion: analysisPromptVersion,
    })

    const transcriptCapturedAt = now()
    ensureTaskCurrent()
    if (!localTranscript && sourceVideo.platform !== null) {
      await waitForCache(signal, () => dependencies.saveTaskTranscriptCache({
        sourceVideo,
        transcript,
        taskContentKey: taskSnapshot.contentKey,
        fingerprint: transcriptFingerprint,
        now: transcriptCapturedAt,
      }, () => {
        if (signal.aborted) return false
        ensureTaskCurrent()
        return true
      }))
      ensureTaskCurrent()
    }

    if (!executionPolicy.bypassAnalysisCache) {
      const cached = await waitForCache(signal, () => dependencies.getAnalysisCache(cacheKey))
      if (cached?.analysis && await waitForCache(signal, () => matchesAnalysisCache(cached, {
        ...source,
        contentKey: taskSnapshot.contentKey,
        transcriptFingerprint,
        providerProfileId: taskSnapshot.providerProfileId,
        baseUrl: taskSnapshot.providerBaseUrl,
        model: taskSnapshot.providerModel,
        analysisSchemaVersion: VIDEO_ANALYSIS_SCHEMA_VERSION,
        analysisPromptVersion,
      }, cacheKey, dependencies.getAnalysisRunById))) {
        ensureTaskCurrent()
        return {
          kind: "cached",
          publication: {
            ...source,
            platform: sourceVideo.platform,
            videoId: sourceVideo.videoId,
            partId: sourceVideo.partId ?? null,
            contentKey: sourceVideo.contentKey,
            title: sourceVideo.title,
            analysis: cached.analysis,
            analysisRunId: cached.analysisRunId,
            transcriptFingerprint,
            providerProfileId: cached.providerProfileId ?? null,
            providerBaseUrl: cached.providerBaseUrl ?? null,
            providerModel: cached.providerModel ?? null,
            analysisSchemaVersion: cached.analysisSchemaVersion ?? null,
            analysisPromptVersion: cached.analysisPromptVersion ?? null,
            lastAnalyzedAt: cached.updatedAt,
          },
        }
      }
    }

    // Cancellation may land while the asynchronous cache lookup is in flight.
    // Check before the model boundary, not only after a completed model call.
    ensureTaskCurrent()

    const checkpointRequest = request.finalCheckpoint
    let finalCheckpointHooks: RunAnalysisOptions["finalCheckpoint"]
    if (checkpointRequest) {
      const { controller, workspaceEpoch } = checkpointRequest
      let candidateAttempt: FinalCheckpointCandidateAttempt | null = null
      const providerIsCurrent = async (): Promise<boolean> => {
        ensureTaskCurrent()
        const current = await dependencies.resolveProvider(taskSnapshot.providerProfileId, taskSnapshot.displayedProvider)
        ensureTaskCurrent()
        return providerMatchesFrozenExecution(current)
          && current.apiKey === resolvedProvider.apiKey
          && current.credentialRevision === resolvedProvider.credentialRevision
          && current.profileUpdatedAt === resolvedProvider.profileUpdatedAt
          && current.profileBaseUrl === resolvedProvider.profileBaseUrl
          && current.profileModel === resolvedProvider.profileModel
          && current.profileGenerationTimeoutSec === resolvedProvider.profileGenerationTimeoutSec
      }
      const checkpointContext = (): FinalCheckpointContext => ({
        source: {
          ...source,
          taskId: taskSnapshot.taskId,
          workspaceEpoch,
          sourceTabId: taskSnapshot.sourceTabId,
          platform: taskSnapshot.platform,
          videoId: taskSnapshot.videoId,
          partId: taskSnapshot.partId,
          contentKey: taskSnapshot.contentKey,
          title: sourceVideo.title,
          durationSec: durationSec ?? null,
        },
        transcript: { fingerprint: transcriptFingerprint, cues: transcript.segments },
        provider: {
          profileId: taskSnapshot.providerProfileId,
          baseUrl: taskSnapshot.providerBaseUrl,
          model: taskSnapshot.providerModel,
          timeoutMs: taskSnapshot.generationTimeoutSec * 1000,
          credentialRevision: resolvedProvider.credentialRevision,
        },
        preset: { ...preset, promptVersion: analysisPromptVersion },
        schemaVersion: VIDEO_ANALYSIS_SCHEMA_VERSION,
        planningVersion: FINAL_CHECKPOINT_PLANNING_VERSION,
        budgetPolicy: { ...DEFAULT_ANALYSIS_BUDGET_POLICY },
      })
      finalCheckpointHooks = {
        prepareFinalCandidate: async (candidate) => {
          candidateAttempt = null
          if (!await providerIsCurrent()) {
            controller.invalidate("provider-changed")
            return false
          }
          candidateAttempt = await controller.beginCandidate({
            regeneration: executionPolicy.bypassAnalysisCache,
            context: checkpointContext(),
            execution: { videoId: sourceVideo.videoId, ...candidate },
          })
          if (!candidateAttempt) return false
          if (!await providerIsCurrent()) {
            candidateAttempt.discard("provider-changed")
            return false
          }
          return candidateAttempt.validate()
        },
        promoteFinalFailure: async (error) => {
          if (!candidateAttempt) return false
          if (!await providerIsCurrent()) {
            controller.invalidate("provider-changed")
            return false
          }
          const published = await candidateAttempt.promoteFinalFailure(error)
          // A cross-panel key replacement may have raced the asynchronous digest.
          if (!await providerIsCurrent()) {
            controller.invalidate("provider-changed")
            return false
          }
          return published
        },
        discardFinalCandidate: () => {
          candidateAttempt?.discard("final-response")
          candidateAttempt = null
        },
      }
    }

    const completed = await dependencies.runAnalysis({
      provider: {
        baseUrl: taskSnapshot.providerBaseUrl,
        apiKey: resolvedProvider.apiKey,
        model: taskSnapshot.providerModel,
        generationTimeoutSec: taskSnapshot.generationTimeoutSec,
      },
      ...(dependencies.runWithProviderCredential
        ? {
            credentialRequestGuard: async (start) => {
              await request.verifyDispatch?.()
              return dependencies.runWithProviderCredential!({
                providerId: taskSnapshot.providerProfileId,
                sourceBaseUrl: resolvedProvider.credentialBaseUrl,
                targetBaseUrl: taskSnapshot.providerBaseUrl,
                displayedProvider: taskSnapshot.displayedProvider,
                credentialRevision: resolvedProvider.credentialRevision,
              }, (apiKey) => {
                ensureTaskCurrent()
                return start(apiKey)
              })
            },
          }
        : {}),
      consentRevision: request.consentRevision,
      transcript: {
        videoId: sourceVideo.videoId,
        title: isDocumentKey(taskSnapshot.contentKey) ? null : sourceVideo.title,
        cues: transcript.segments,
        durationSec,
      },
      preset,
      signal,
      ...(request.onProgress ? { onProgress: request.onProgress } : {}),
      ...(finalCheckpointHooks ? { finalCheckpoint: finalCheckpointHooks } : {}),
    })
    ensureTaskCurrent()
    setPhase("finalizing")

    const { completedAt, taskStartedAt } = captureAnalysisCompletionTimes(taskSnapshot.startedAt, now)
    const analysisRunId = randomUUID()
    const transcriptSnapshotId = randomUUID()

    await persistCompletedAnalysis({
      ensureTaskCurrent,
      taskSnapshot,
      sourceVideo,
      transcript,
      transcriptFingerprint,
      analysis: completed.analysis,
      cacheKey,
      analysisPromptVersion,
      transcriptCapturedAt,
      taskStartedAt,
      completedAt,
      analysisRunId,
      transcriptSnapshotId,
    })

    return {
      kind: "completed",
      publication: {
        ...source,
        platform: taskSnapshot.platform,
        videoId: taskSnapshot.videoId,
        partId: taskSnapshot.partId,
        contentKey: taskSnapshot.contentKey,
        title: sourceVideo.title,
        analysis: completed.analysis,
        analysisRunId,
        transcriptFingerprint,
        providerProfileId: taskSnapshot.providerProfileId,
        providerBaseUrl: taskSnapshot.providerBaseUrl,
        providerModel: taskSnapshot.providerModel,
        analysisSchemaVersion: VIDEO_ANALYSIS_SCHEMA_VERSION,
        analysisPromptVersion,
        lastAnalyzedAt: completedAt,
      },
    }
  }

  return { runExecutionTask, persistCompletedAnalysis }
}
