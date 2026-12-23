import { DocumentImport, ImportSubtitles } from "./components/import-subtitles"
import { documentInfo, isDocumentKey } from "@/features/transcript/lib/document"
import { documentCueIndex } from "./lib/document-focus"
import { localTranscripts, type LocalTranscript } from "@/features/history/lib/local-transcripts"
import { parseContentKey } from "@/features/platform/content-key"
import { useSources } from "./transcript/use-sources"
import { db } from "@/lib/db"
import { getTranscriptBounds } from "@/features/analysis/lib/transcript-time"
import { captureImportTarget, stillBound } from "./transcript/import-target"
import "@/styles/globals.css"

import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Toaster } from "@/components/ui/sonner"
import { CurrentVideoCard } from "@/features/analysis/components/current-video-card"
import { ActiveAnalysisTaskBanner } from "@/features/analysis/components/active-analysis-task"
import { ActiveAskTaskBanner } from "@/features/analysis/components/active-ask-task"
import type {
  AskVideoAnswer,
  VideoAnalysis,
} from "@/features/analysis/lib/analysis-schema"
import { askVideo, AskRepairInputBudgetExceededError } from "@/features/analysis/lib/ask-video"
import { AskTimeRangeError } from "@/features/analysis/lib/ask-context"
import { AnalysisInputBudgetExceededError } from "@/features/analysis/lib/analysis-budget"
import {
  DEFAULT_ANALYSIS_PRESET_ID,
  createAnalysisPresetSnapshot,
  resolveAnalysisPromptVersion,
  type AnalysisPresetId,
} from "@/features/analysis/lib/analysis-preset"
import { qaConversationRepository } from "@/features/analysis/lib/qa-conversation-repository"
import {
  knowledgeRepository,
  normalizeKnowledgeTimestamp,
} from "@/features/knowledge/lib/knowledge-repository"
import {
  getAnalysisTaskExecutionPolicy,
  analysisPromptVersionForSource,
  isDocumentAnalysisSource,
} from "@/features/analysis/lib/analysis-task-lifecycle"
import {
  AI_CONSENT_REVISION_CHANGED,
  AnalysisTaskAlreadyRunningError,
  AnalysisTaskController,
  type ActiveAnalysisTask,
  type AnalysisTaskSnapshot,
} from "@/features/analysis/lib/analysis-task-controller"
import {
  AskTaskController,
  type ActiveAskTask,
} from "@/features/analysis/lib/ask-task-controller"
import { AnalysisAbortedError, runAnalysis } from "@/features/analysis/lib/run-analysis"
import { OpenAICompatibleClientError } from "@/features/analysis/lib/openai-compatible-client"
import type { RecentAnalysisListItem } from "@/features/history/components/recent-analysis-list"
import { historyRepository } from "@/features/history/lib/history-repository"
import { isDatabaseUnavailableError } from "@/lib/db/errors"
import { isDatabaseReady, verifyDatabaseReady } from "@/lib/db/readiness"
import {
  admitDestructiveTask,
  performDestructiveOperation,
  subscribeToDestructiveOperations,
  type TaskAdmissionHandle,
  type DestructiveTaskSnapshot,
} from "@/features/history/lib/destructive-operation-coordinator"
import {
  computeAnalysisCacheKey,
  isExactCurrentAnalysis,
} from "@/lib/persistence/cache-identity"
import { VIDEO_ANALYSIS_SCHEMA_VERSION } from "@/features/analysis/lib/analysis-schema"
import type {
  ActiveVideoContext,
  VideoIdentity,
  VideoInfo,
} from "@/features/platform/types"
import {
  settingsStorage,
  SETTINGS_KEYS,
  ProviderConfigurationChanged,
  matchesDisplayedProvider,
  type ProviderConfigRecord,
} from "@/features/settings/lib/settings-storage"
import { downloadRawVtt } from "@/features/transcript/lib/download-vtt"
import {
  ExtensionProviders,
  useRuntimeBridge,
} from "@/lib/providers/extension-providers"
import { AskTab } from "@/sidepanel/components/ask-tab"
import { createAnalysisController, type AnalysisExecutionPublication } from "@/sidepanel/analysis/analysis-controller"
import {
  createFinalResumeCheckpointController,
  type FinalCheckpointMetadata,
  type FinalResumeCheckpointController,
} from "@/features/analysis/lib/final-resume-checkpoint"
import { SidePanelFinalCheckpointLifecycle } from "@/sidepanel/analysis/final-checkpoint-lifecycle"
import {
  FINAL_RESUME_TTL_FALLBACK_MS,
  computeFinalResumeConflict,
  createFinalResumeAvailability,
  createFinalResumeTtlScheduler,
  resolveCheckpointIdentityTransition,
  shouldRefreshFinalResumeOnTaskAdmission,
  shouldRefreshFinalResumeOnTaskRelease,
  type FinalResumeAvailability,
  type FinalResumeView,
} from "@/sidepanel/analysis/final-resume-availability"
import { assertLiveSourceMatchesTask } from "@/sidepanel/analysis/final-resume-source-identity"
import { runFinalOnlyAnalysis } from "@/features/analysis/lib/run-final-only-analysis"
import {
  createFinalResumeCoordinator,
  type FinalResumeChoice,
  type FinalResumeResult,
} from "@/features/analysis/lib/final-resume-coordinator"
import { OverviewTab } from "@/sidepanel/components/overview-tab"
import { SettingsTab } from "@/sidepanel/components/settings-tab"
import { SidePanelShell } from "@/sidepanel/components/sidepanel-shell"
import { TranscriptTab } from "@/sidepanel/components/transcript-tab"
import {
  StaleTranscriptError,
  loadCurrentTranscript,
  type CurrentTranscriptResult,
} from "@/sidepanel/lib/load-current-transcript"
import {
  INITIAL_SIDE_PANEL_TAB,
  hasAskModelSelection,
  type AnalysisPhase,
  type SidePanelTab,
} from "@/sidepanel/lib/sidepanel-ux"
import {
  formatTimestamp,
  historyContextIdentityFromContentKey,
  identityFromAnalysis,
  identityFromContext,
  type ContentKeyHistoryIdentity,
} from "@/sidepanel/lib/sidepanel-pure-helpers"
import { getAnalysisHeaderPresentation } from "@/sidepanel/lib/task-presentation"
import { navigateToTimestamp } from "@/sidepanel/navigation/timestamp-navigation"
import { TRANSCRIPT_TIMEOUT } from "@/lib/runtime/transcript-operation"
import {
  type TranscriptAcquisitionRequest,
  createManualTranscriptAcquisitionRequest,
  type TranscriptSessionSnapshot,
} from "@/sidepanel/transcript/transcript-acquisition"
import {
  TranscriptController,
  type TranscriptPublication,
} from "@/sidepanel/transcript/transcript-controller"
import {
  compareAskTranscriptIdentity,
  matchesAskRequestWorkspaceIdentity,
} from "@/sidepanel/lib/ask-transcript-identity"
import type { QaMessageEntity, QaThreadEntity } from "@/lib/schemas/persistence"
import { applySidepanelDataMutation } from "@/sidepanel/lib/apply-data-mutation"
import { createAnalysisPresetWriter } from "@/sidepanel/lib/analysis-preset-write"
import { I18nProvider, useI18n } from "@/lib/i18n/i18n-provider"
import { AiConsentProvider, useAiConsent } from "@/features/ai-consent/components/ai-consent-provider"
import {
  createHistoryController,
  type HistoryContext,
  type HistoryRestoreSnapshot,
} from "@/sidepanel/history/history-controller"
import { openSavedHistoryAndNavigate } from "@/sidepanel/history/history-open-navigation"
import { createPendingHistoryOpenAdapter } from "@/sidepanel/history/pending-history-open-adapter"
import {
  DEFAULT_MARKDOWN_EXPORT_SECTIONS,
  buildMarkdownExport,
  resolveMarkdownExportAvailability,
  type MarkdownExportSections,
} from "@/features/export/lib/markdown-export"
import {
  copyMarkdownExport,
  downloadMarkdownExport,
} from "@/features/export/lib/markdown-delivery"
import { downloadMarkdownFile } from "@/sidepanel/lib/markdown-download"
import {
  createAskController,
  type AskCurrentProvider,
  type AskProviderMigrationConsent,
} from "@/sidepanel/ask/ask-controller"
import type { ProviderCredentialDestinationConsent } from "@/features/settings/lib/settings-storage"
import { buildProviderEndpoint } from "@/features/analysis/lib/openai-compatible-client"
import { createKnowledgeController } from "@/sidepanel/knowledge/knowledge-controller"
import {
  createSearchController,
  type SearchResult,
  type SearchRuntimeProjection,
} from "@/sidepanel/search/search-controller"
import { createSearchDebounceController, type SearchDebounceState } from "@/sidepanel/search/search-debounce"
import { searchRepository } from "@/features/search/lib/search-repository"
import { SearchTab } from "@/sidepanel/components/search-tab"
import {
  createSearchOpener,
  type SearchOpener,
  type SearchOpenerEffects,
} from "@/sidepanel/search/search-opening"
import { publishCompletedAnalysis } from "@/sidepanel/workspace/analysis-publication"
import { commitRestoredDisplaySelection } from "@/sidepanel/workspace/restored-display-selection"
import {
  WorkspaceController,
  type WorkspaceHistoryRestoreMode,
  type WorkspaceRestoredAnalysisIdentity,
} from "@/sidepanel/workspace/workspace-controller"
import { DatabaseAvailabilityController } from "@/sidepanel/workspace/database-availability"
import { loadWorkspaceBranches } from "@/sidepanel/workspace/workspace-bootstrap"

/** Content-free identity used to decide whether a resume entry still applies. */
type FinalResumeIdentitySnapshot = {
  localSourceId?: string
  sourceTabId: number | null
  contentKey: string | null
  partId: string | null
  title: string | null
  durationSec: number | null
  transcriptFingerprint: string | null
  providerProfileId: string | null
  analysisPresetId: AnalysisPresetId
}

type AnalysisView = {
  localSourceId?: string
  platform: "youtube" | "bilibili" | null
  videoId: string | null
  partId: string | null
  contentKey: string
  title: string
  analysis: VideoAnalysis
  analysisRunId: string | null
  transcriptFingerprint: string | null
  providerProfileId: string | null
  providerBaseUrl: string | null
  providerModel: string | null
  analysisSchemaVersion: number | null
  analysisPromptVersion: string | null
  lastAnalyzedAt: string | null
  errorMessage: string | null
}

type PendingAskProviderConsent =
  | {
      kind: "thread"
      currentProvider: AskCurrentProvider
      sourceBaseUrl: string
      targetBaseUrl: string
      consent: AskProviderMigrationConsent
      question: string
      providerId: string
      model: string
    }
  | {
      kind: "credential"
      currentProvider: AskCurrentProvider
      sourceBaseUrl: string | null
      targetBaseUrl: string
      consent: ProviderCredentialDestinationConsent
      question: string
      providerId: string
      model: string
    }

type AskRequestOptions = {
  question?: string
  newConversation?: boolean
  providerId?: string
  model?: string
  providerMigrationConsent?: AskProviderMigrationConsent
  credentialDestinationConsent?: ProviderCredentialDestinationConsent
}

function displayedEndpoint(profile: ProviderConfigRecord | null) {
  if (!profile) return null
  try {
    return buildProviderEndpoint(profile.baseUrl, "chat/completions")
  } catch {
    return null // A malformed legacy setting must not prevent opening Settings.
  }
}

function SidepanelWorkspace({ standalone, setStandalone }: { standalone: boolean; setStandalone: (active: boolean) => void }) {
  const { t, locale } = useI18n()
  const { consent, ensureConsent, showNotice } = useAiConsent()
  const localeRef = useRef(locale)
  localeRef.current = locale
  const { target: videoTarget, ownsTarget, verifyTarget, activeTabId, jumpToTimestamp, refreshCurrentVideo, status, videoContext, pauseVideo } = useRuntimeBridge()
  const [documentFocus, setDocumentFocus] = useState<{index: number} | null>(null)
  const videoContextRef = useRef(videoContext)
  videoContextRef.current = videoContext
  // The live tab id is part of the source identity a resume must re-verify, so
  // it is mirrored into a ref for the same reason as the video context: the
  // coordinator reads it from inside async work that outlives this render.
  const verifyDispatch = useCallback(async (target: typeof videoTarget) => {
    if (target && !await verifyTarget(target)) throw new StaleTranscriptError()
  }, [verifyTarget])
  const activeTabIdRef = useRef(activeTabId)
  activeTabIdRef.current = activeTabId

  const databaseAvailabilityControllerRef = useRef<DatabaseAvailabilityController | null>(null)
  if (!databaseAvailabilityControllerRef.current) {
    databaseAvailabilityControllerRef.current = new DatabaseAvailabilityController({
      probe: () => verifyDatabaseReady(),
    })
  }
  const databaseAvailabilityController = databaseAvailabilityControllerRef.current
  const [databaseAvailability, setDatabaseAvailability] = useState(
    databaseAvailabilityController.getSnapshot(),
  )
  const databaseAvailabilityRef = useRef(databaseAvailability.status)
  databaseAvailabilityRef.current = databaseAvailability.status

  const [activeTab, setActiveTabState] = useState<SidePanelTab>(INITIAL_SIDE_PANEL_TAB)
  const activeTabRef = useRef<SidePanelTab>(INITIAL_SIDE_PANEL_TAB)
  const lastPrimaryTabRef = useRef<Exclude<SidePanelTab, "settings">>("overview")
  const tabSelectionSeqRef = useRef(0)
  activeTabRef.current = activeTab
  const setActiveTab = useCallback(
    (next: SidePanelTab | ((prev: SidePanelTab) => SidePanelTab)) => {
      const prevTab = activeTabRef.current
      const resolved = typeof next === "function" ? next(prevTab) : next
      if (resolved === prevTab) return
      tabSelectionSeqRef.current += 1
      if (resolved === "ask" && !consent) showNotice()
      if (prevTab !== "settings") {
        lastPrimaryTabRef.current = prevTab
      } else if (resolved !== "settings") {
        lastPrimaryTabRef.current = resolved
      }
      activeTabRef.current = resolved
      setActiveTabState(resolved)
    },
    [consent, showNotice],
  )
  const [provider, setProvider] = useState<ProviderConfigRecord | null>(null)
  const [askProviders, setAskProviders] = useState<ProviderConfigRecord[]>([])
  const [selectedAskProviderId, setSelectedAskProviderId] = useState("")
  const [selectedAskModel, setSelectedAskModel] = useState("")
  const askProviderSelectionRef = useRef({ providerId: "", model: "" })
  const selectedAskProvider = askProviders.find(
    (item) => item.id === selectedAskProviderId,
  ) ?? provider
  const analysisEndpoint = displayedEndpoint(provider)
  const askEndpoint = displayedEndpoint(selectedAskProvider)
  const [analysisPresetId, setAnalysisPresetId] = useState<AnalysisPresetId>(DEFAULT_ANALYSIS_PRESET_ID)
  const [isAnalysisPresetSaving, setIsAnalysisPresetSaving] = useState(false)
  const [analysisView, setAnalysisView] = useState<AnalysisView | null>(null)
  const [recentItems, setRecentItems] = useState<RecentAnalysisListItem[]>([])
  const [askQuestion, setAskQuestion] = useState("")
  const [askAnswer, setAskAnswer] = useState<AskVideoAnswer | null>(null)
  const [qaThreadId, setQaThreadId] = useState<string | null>(null)
  const [qaThreads, setQaThreads] = useState<QaThreadEntity[]>([])
  const [qaMessages, setQaMessages] = useState<QaMessageEntity[]>([])
  const [askError, setAskError] = useState<string | null>(null)
  const [pendingAskProviderConsent, setPendingAskProviderConsent] =
    useState<PendingAskProviderConsent | null>(null)
  const [isBootstrapping, setIsBootstrapping] = useState(true)
  const [historyLoadError, setHistoryLoadError] = useState<string | null>(null)
  const [isAnalysisFetching, setIsAnalysisFetching] = useState(false)
  const [analysisPhase, setAnalysisPhase] = useState<AnalysisPhase>("idle")
  const [analysisError, setAnalysisError] = useState<string | null>(null)

  const reportDatabaseFailure = useCallback((error: unknown, failureGeneration: number) => {
    if (isDatabaseUnavailableError(error)) {
      databaseAvailabilityController.markUnavailable(error, failureGeneration)
    }
  }, [databaseAvailabilityController])

  const runDatabaseOperation = <T,>(operation: () => Promise<T>): Promise<T> => {
    const failureGeneration = databaseAvailabilityController.captureFailureGeneration()
    let result: Promise<T>
    try {
      result = Promise.resolve(operation())
    } catch (error) {
      reportDatabaseFailure(error, failureGeneration)
      return Promise.reject(error)
    }
    return result.catch((error: unknown) => {
      reportDatabaseFailure(error, failureGeneration)
      throw error
    })
  }

  const ensureDatabaseAvailable = useCallback(() => {
    if (isDatabaseReady(databaseAvailabilityRef.current)) return true
    toast.error(t("database.unavailable"))
    return false
  }, [t])

  const analysisTaskControllerRef = useRef<AnalysisTaskController | null>(null)
  if (!analysisTaskControllerRef.current) analysisTaskControllerRef.current = new AnalysisTaskController()
  const analysisTaskController = analysisTaskControllerRef.current
  const askTaskControllerRef = useRef<AskTaskController | null>(null)
  if (!askTaskControllerRef.current) askTaskControllerRef.current = new AskTaskController()
  const askTaskController = askTaskControllerRef.current
  const transcriptControllerRef = useRef<TranscriptController | null>(null)
  if (!transcriptControllerRef.current) {
    transcriptControllerRef.current = new TranscriptController({
      readCached: (contentKey) => runDatabaseOperation(
        () => historyRepository.getLatestTranscriptByContentKey(contentKey),
      ),
      loadRemote: async ({ request, isCurrent, operation, cachedTranscript }) => {
        const source = request.videoTarget
        if (!source || source.tabId !== request.sourceTabId || !await verifyTarget(source)) throw new StaleTranscriptError()
        const result = await loadCurrentTranscript({
          locale: localeRef.current,
          requestedContentKey: request.video.contentKey,
          identity: request.video,
          ...source,
          requestId: crypto.randomUUID(),
          deadlineAt: operation.deadlineAt,
          ...(cachedTranscript ? { cachedTranscript } : {}),
          signal: operation.signal,
          isCurrent: () => ownsTarget(source) && isCurrent(),
        })
        if (!await verifyTarget(source)) throw new StaleTranscriptError()
        return result
      },
      saveCache: (payload, canWrite) => runDatabaseOperation(
        () => historyRepository.saveTranscriptCache(payload, canWrite),
      ),
    })
  }
  const transcriptController = transcriptControllerRef.current
  useEffect(() => {
    const invalidate = () => transcriptController.invalidateLoadEpoch()
    window.addEventListener("pagehide", invalidate)
    return () => {
      window.removeEventListener("pagehide", invalidate)
      invalidate()
    }
  }, [videoTarget, videoContext.contentKey, transcriptController])
  const historyControllerRef = useRef<ReturnType<typeof createHistoryController> | null>(null)
  if (!historyControllerRef.current) {
    historyControllerRef.current = createHistoryController({
      listRecentAnalyses: (limit) => runDatabaseOperation(
        () => historyRepository.listRecentAnalyses(limit, true),
      ),
      getCurrentAnalysisByVideoId: (videoId) => runDatabaseOperation(
        () => historyRepository.getCurrentAnalysisByVideoId(videoId),
      ),
      getLatestTranscriptSnapshotByVideoId: (videoId) => runDatabaseOperation(
        () => historyRepository.getLatestTranscriptSnapshotByVideoId(videoId),
      ),
      getCurrentAnalysisByContentKey: (contentKey) => runDatabaseOperation(
        () => historyRepository.getCurrentAnalysisByContentKey(contentKey),
      ),
      getLatestTranscriptByContentKey: (contentKey) => runDatabaseOperation(
        () => historyRepository.getLatestTranscriptByContentKey(contentKey),
      ),
      getSavedAnalysisRunById: (analysisRunId) => runDatabaseOperation(
        () => historyRepository.getSavedAnalysisRunById(analysisRunId),
      ),
      deleteAnalysisRun: (analysisRunId) => runDatabaseOperation(
        () => historyRepository.deleteAnalysisRun(analysisRunId),
      ),
      deleteVideoData: (contentKey) => runDatabaseOperation(
        () => historyRepository.deleteVideoData(contentKey),
      ),
      performDestructiveOperation,
    })
  }
  const historyController = historyControllerRef.current
  const askControllerRef = useRef<ReturnType<typeof createAskController> | null>(null)
  if (!askControllerRef.current) {
    askControllerRef.current = createAskController({
      listQaThreadsForVideo: (contentKey, analysisRunId) => (
        runDatabaseOperation(() => qaConversationRepository.listQaThreadsForVideo(contentKey, analysisRunId))
      ),
      getQaThread: (threadId) => runDatabaseOperation(() => qaConversationRepository.getQaThread(threadId)),
      listQaMessages: (threadId) => runDatabaseOperation(() => qaConversationRepository.listQaMessages(threadId)),
      deleteQaThread: (threadId) => runDatabaseOperation(() => qaConversationRepository.deleteQaThread(threadId)),
      createQaThread: (input, canWrite) => runDatabaseOperation(() => qaConversationRepository.createQaThread(input, canWrite)),
      updateQaThreadProviderIdentity: (input, canWrite) => runDatabaseOperation(
        () => qaConversationRepository.updateQaThreadProviderIdentity(input, canWrite),
      ),
      resolveProvider: (providerId) => settingsStorage.resolveProvider(providerId),
      withAuthorizedProviderCredential: (request, operation) => (
        settingsStorage.withAuthorizedProviderCredential(request, operation).catch(onDispatchError)
      ),
      runWithProviderCredential: (request, start) => (
        settingsStorage.withProviderCredential(request, start).catch(onDispatchError)
      ),
      appendQaMessage: (input, canWrite) => runDatabaseOperation(() => qaConversationRepository.appendQaMessage(input, canWrite)),
      getQaAnswer: (cacheKey) => runDatabaseOperation(() => historyRepository.getQaAnswer(cacheKey)),
      saveQaAnswer: (input, canWrite) => runDatabaseOperation(() => historyRepository.saveQaAnswer(input, canWrite)),
      runAskVideo: (input) => {
        if (!isDatabaseReady(databaseAvailabilityRef.current)) {
          throw new Error("Local database is unavailable.")
        }
        return askVideo(input)
      },
      appendAssistantMessage: (input, canWrite) => runDatabaseOperation(
        () => qaConversationRepository.appendQaMessage(input, canWrite),
      ),
    })
  }
  const askController = askControllerRef.current
  const providerRead = useRef(0)
  const explicitSelection = useRef({ provider: false, model: false })
  const displayedAsk = useRef<ProviderConfigRecord | undefined>(undefined)
  const applyAskProviderConfigs = useCallback((providers: ProviderConfigRecord[]) => {
    setProvider(providers.find((item) => item.isDefault) ?? null)
    setAskProviders(providers)
    const previous = askProviderSelectionRef.current
    const pinned = explicitSelection.current.provider
      ? providers.find(item => item.id === previous.providerId) : undefined
    const selected = pinned
      ?? providers.find((item) => item.isDefault)
      ?? providers[0]
    const selection = {
      providerId: selected?.id ?? "",
      model: explicitSelection.current.model && selected?.id === previous.providerId
        ? previous.model
        : selected?.model ?? "",
    }
    if (!pinned) explicitSelection.current.provider = false
    if (selection.providerId !== previous.providerId) explicitSelection.current.model = false
    const changed = displayedAsk.current && (!selected || !matchesDisplayedProvider(displayedAsk.current, selected))
    displayedAsk.current = selected
    if (changed || selection.providerId !== previous.providerId || selection.model !== previous.model) {
      askProviderSelectionRef.current = selection
      askController.invalidateExecutionGeneration()
      setPendingAskProviderConsent(null)
      setSelectedAskProviderId(selection.providerId)
      setSelectedAskModel(selection.model)
    }
  }, [askController])
  const refreshProviders = useCallback(async (current: () => boolean = () => true) => {
    const read = ++providerRead.current
    try {
      const configs = await settingsStorage.getProviderConfigs()
      if (read === providerRead.current && current()) applyAskProviderConfigs(configs)
      return configs
    } catch (error) {
      if (read === providerRead.current && current()) applyAskProviderConfigs([])
      throw error
    }
  }, [applyAskProviderConfigs])
  const refreshAfterChange = useCallback(async () => {
    const chinese = locale === "zh-CN"
    try {
      await refreshProviders()
      toast.message(chinese ? "配置已变化，请核对服务地址和模型后重试。" : "Provider changed. Check the endpoint and model before retrying.")
    } catch {
      toast.error(chinese ? "读取配置失败，请重新打开设置。" : "Could not read providers. Reopen Settings to retry.")
    }
  }, [locale, refreshProviders])
  useEffect(() => {
    const changes = chrome.storage.onChanged
    const onChange = (items: Record<string, unknown>, area: string) => {
      if (area === "local" && [SETTINGS_KEYS.providerProfiles, SETTINGS_KEYS.providerSecrets,
        SETTINGS_KEYS.defaultProviderId].some(key => key in items)) {
        void refreshProviders().catch(() => toast.error(locale === "zh-CN"
          ? "读取配置失败，请重新打开设置。" : "Could not read providers. Reopen Settings to retry."))
      }
    }
    changes.addListener(onChange)
    return () => changes.removeListener(onChange)
  }, [locale, refreshProviders])
  const refreshChangedRef = useRef(refreshAfterChange)
  refreshChangedRef.current = refreshAfterChange
  function onDispatchError(error: unknown): never {
    if (error instanceof ProviderConfigurationChanged) void refreshChangedRef.current()
    throw error
  }
  async function resolveAnalysisProvider(id: string, displayed?: ProviderConfigRecord) {
    const resolved = await settingsStorage.resolveProvider(id).catch(error => {
      void refreshChangedRef.current()
      throw error
    })
    if (displayed && !matchesDisplayedProvider(displayed, resolved.profile)) {
      void refreshChangedRef.current()
      throw new Error("Provider configuration changed before analysis startup")
    }
    return {
      apiKey: resolved.apiKey,
      credentialRevision: resolved.credentialRevision,
      credentialBaseUrl: resolved.credentialBaseUrl,
      profileUpdatedAt: resolved.profile.updatedAt,
      profileBaseUrl: resolved.profile.baseUrl,
      profileModel: resolved.profile.model,
      profileGenerationTimeoutSec: resolved.profile.generationTimeoutSec,
    }
  }
  const analysisControllerRef = useRef<ReturnType<typeof createAnalysisController> | null>(null)
  if (!analysisControllerRef.current) {
    analysisControllerRef.current = createAnalysisController({
      resolveProvider: resolveAnalysisProvider,
      saveTaskTranscriptCache: (input, canWrite) => transcriptController.saveTaskCache(input, canWrite),
      getAnalysisRunById: id => runDatabaseOperation(() => historyRepository.getAnalysisRunById(id)),
      getAnalysisCache: (cacheKey) => runDatabaseOperation(
        () => historyRepository.getAnalysisCache(cacheKey),
      ),
      saveVideoRecord: (input, canWrite) => runDatabaseOperation(
        () => historyRepository.saveVideoRecord(input, canWrite),
      ),
      saveTranscriptSnapshot: (input, canWrite) => runDatabaseOperation(
        () => historyRepository.saveTranscriptSnapshot(input, canWrite),
      ),
      saveAnalysisRun: (input, canWrite) => runDatabaseOperation(
        () => historyRepository.saveAnalysisRun(input, canWrite),
      ),
      saveAnalysisCache: (input, canWrite) => runDatabaseOperation(
        () => historyRepository.saveAnalysisCache(input, canWrite),
      ),
      runWithProviderCredential: (request, start) => (
        settingsStorage.withProviderCredential(request, start).catch(onDispatchError)
      ),
      runAnalysis: (options) => {
        if (!isDatabaseReady(databaseAvailabilityRef.current)) {
          throw new Error("Local database is unavailable.")
        }
        return runAnalysis(options)
      },
    })
  }
  const analysisController = analysisControllerRef.current
  const finalCheckpointLifecycleRef = useRef<SidePanelFinalCheckpointLifecycle<FinalResumeCheckpointController> | null>(null)
  if (!finalCheckpointLifecycleRef.current) {
    const hasChromeEvents = typeof chrome !== "undefined"
    finalCheckpointLifecycleRef.current = new SidePanelFinalCheckpointLifecycle(
      createFinalResumeCheckpointController(),
      hasChromeEvents ? {
        storage: {
          addListener: (listener) => chrome.storage.onChanged.addListener(listener),
          removeListener: (listener) => chrome.storage.onChanged.removeListener(listener),
        },
        tabs: {
          onUpdated: {
            addListener: (listener) => chrome.tabs.onUpdated.addListener(listener),
            removeListener: (listener) => chrome.tabs.onUpdated.removeListener(listener),
          },
          onRemoved: {
            addListener: (listener) => chrome.tabs.onRemoved.addListener(listener),
            removeListener: (listener) => chrome.tabs.onRemoved.removeListener(listener),
          },
        },
      } : {},
    )
  }
  const finalCheckpointLifecycle = finalCheckpointLifecycleRef.current
  const previousConsentRef = useRef<typeof consent>(consent)
  const consentEffectStartedRef = useRef(false)
  useEffect(() => {
    const previousConsent = previousConsentRef.current
    if (consentEffectStartedRef.current && previousConsent && previousConsent.revision !== consent?.revision) {
      // Keep an already available Final retry checkpoint. Cancelling the active
      // task and the Provider dispatch revision fence prevent stale work from
      // continuing after revocation or consent replacement without discarding
      // recoverable local state.
      analysisTaskController.cancel(AI_CONSENT_REVISION_CHANGED)
      // Preparation starts before there is a task for cancel() to abort.
      askController.invalidateExecutionGeneration()
      setPendingAskProviderConsent(null)
      askTaskController.cancel()
    }
    previousConsentRef.current = consent
    consentEffectStartedRef.current = true
  }, [analysisTaskController, askController, askTaskController, consent])
  /**
   * Duration captured by the last real transcript acquisition, together with
   * the content key it belongs to. The key turns the value from "the last
   * duration we saw" into "the duration of *this* content", so a resume can
   * never borrow a duration recorded for a different video or Bilibili part.
   */
  const finalCheckpointDurationRef = useRef<{ contentKey: string; durationSec: number | null } | null>(null)
  const readFinalCheckpointDuration = (contentKey: string | null): number | null => {
    const captured = finalCheckpointDurationRef.current
    if (!captured || contentKey === null || captured.contentKey !== contentKey) return null
    return captured.durationSec
  }
  /**
   * M2 only exposes a synchronous metadata read, so the panel owns the
   * subscription, TTL watch and phase state needed for a live resume entry.
   */
  const finalResumeIdentityRef = useRef<FinalResumeIdentitySnapshot>({
    sourceTabId: null,
    contentKey: null,
    partId: null,
    title: null,
    durationSec: null,
    transcriptFingerprint: null,
    providerProfileId: null,
    analysisPresetId: DEFAULT_ANALYSIS_PRESET_ID,
  })
  const finalResumeCheckpointIdentityRef = useRef<FinalResumeIdentitySnapshot>(
    finalResumeIdentityRef.current,
  )
  /**
   * Last checkpoint state this panel reconciled against.
   *
   * The checkpoint controller exposes only a synchronous `getMetadata()` and has
   * no subscription, so "the checkpoint just appeared" cannot be observed from
   * React alone. This mirror plus `checkpointStateVersion` turn that transition
   * into a real render, and the reconcile below seeds the *expected* identity
   * exactly once per checkpoint.
   */
  const checkpointStateRef = useRef<FinalCheckpointMetadata["state"]>("empty")
  const [checkpointStateVersion, setCheckpointStateVersion] = useState(0)
  const finalResumeConflictRef = useRef<() => boolean>(() => false)
  const finalResumeAvailabilityRef = useRef<FinalResumeAvailability | null>(null)
  if (!finalResumeAvailabilityRef.current) {
    finalResumeAvailabilityRef.current = createFinalResumeAvailability({
      readMetadata: () => finalCheckpointLifecycle.controller.getMetadata(),
      readIdentity: () => finalCheckpointLifecycle.controller.getMetadata().state === "empty"
        ? finalResumeIdentityRef.current
        : finalResumeCheckpointIdentityRef.current,
      readCurrentIdentity: () => finalResumeIdentityRef.current,
      hasConflict: () => finalResumeConflictRef.current(),
    })
  }
  const finalResumeAvailability = finalResumeAvailabilityRef.current
  /**
   * Reconciles the *expected* checkpoint identity against the real checkpoint
   * state, and turns a state transition into a render.
   *
   * `expected` is the source snapshot the checkpoint is bound to. It is seeded
   * once when a checkpoint appears and is never overwritten while it lives:
   * overwriting it with the live identity would make expected equal current on
   * every video/part switch and silently disable the identity protection, so a
   * checkpoint created for video A could be resumed against video B. The
   * decision itself lives in the pure `resolveCheckpointIdentityTransition`.
   *
   * The controller exposes only a synchronous `getMetadata()` and has no
   * subscription, so this is invoked from every place a transition can be
   * observed (identity effect, task notifications, TTL wake-up).
   */
  const reconcileCheckpointIdentityRef = useRef<(input: {
    currentIdentity: FinalResumeIdentitySnapshot
    taskIdentity?: FinalResumeIdentitySnapshot | null
  }) => boolean>(() => false)
  const reconcileCheckpointIdentity = (input: {
    currentIdentity: FinalResumeIdentitySnapshot
    taskIdentity?: FinalResumeIdentitySnapshot | null
  }): boolean => {
    const nextState = finalCheckpointLifecycle.controller.getMetadata().state
    const transition = resolveCheckpointIdentityTransition({
      previousState: checkpointStateRef.current,
      nextState,
      previousExpected: finalResumeCheckpointIdentityRef.current,
      currentIdentity: input.currentIdentity,
      taskIdentity: input.taskIdentity ?? null,
    })
    if (transition.kind === "unchanged") return false
    // The panel's snapshot narrows `analysisPresetId` to AnalysisPresetId; the
    // resolver only ever echoes the preset it was given, so this cast is safe.
    finalResumeCheckpointIdentityRef.current = transition.expected as FinalResumeIdentitySnapshot
    checkpointStateRef.current = nextState
    // Publish immediately so the entry appears in this same frame instead of
    // waiting for the next TTL wake-up.
    finalResumeAvailability.refresh({ kind: `checkpoint-${transition.kind}` })
    setCheckpointStateVersion((version) => version + 1)
    return true
  }
  // Stable handle for the task subscription, which is created once.
  reconcileCheckpointIdentityRef.current = reconcileCheckpointIdentity

  const workspaceControllerRef = useRef<WorkspaceController | null>(null)
  if (!workspaceControllerRef.current) workspaceControllerRef.current = new WorkspaceController()
  const workspaceController = workspaceControllerRef.current
  const analysisPresetWriterRef = useRef<ReturnType<typeof createAnalysisPresetWriter> | null>(null)
  if (!analysisPresetWriterRef.current) {
    analysisPresetWriterRef.current = createAnalysisPresetWriter(
      (presetId) => settingsStorage.setAnalysisPresetId(presetId),
    )
  }
  const analysisPresetWriter = analysisPresetWriterRef.current
  const knowledgeControllerRef = useRef<ReturnType<typeof createKnowledgeController> | null>(null)
  if (!knowledgeControllerRef.current) {
    knowledgeControllerRef.current = createKnowledgeController({
      repository: {
        listByContentKey: (contentKey) => runDatabaseOperation(
          () => knowledgeRepository.listByContentKey(contentKey),
        ),
        toggleBookmark: (input) => runDatabaseOperation(() => knowledgeRepository.toggleBookmark(input)),
        createNote: (input) => runDatabaseOperation(() => knowledgeRepository.createNote(input)),
        updateNote: (input) => runDatabaseOperation(() => knowledgeRepository.updateNote(input)),
        deleteItem: (id) => runDatabaseOperation(() => knowledgeRepository.deleteItem(id)),
      },
    })
  }
  const knowledgeController = knowledgeControllerRef.current
  const searchControllerRef = useRef<ReturnType<typeof createSearchController> | null>(null)
  if (!searchControllerRef.current) {
    searchControllerRef.current = createSearchController({
      repository: {
        loadCandidates: () => runDatabaseOperation(() => searchRepository.loadCandidates()),
      },
    })
  }
  const searchController = searchControllerRef.current
  const [transcriptSnapshot, setTranscriptSnapshot] = useState(
    transcriptController.getSnapshot(),
  )
  const [knowledgeSnapshot, setKnowledgeSnapshot] = useState(knowledgeController.getSnapshot())
  const [searchSnapshot, setSearchSnapshot] = useState(searchController.getSnapshot())
  useEffect(() => {
    setDatabaseAvailability(databaseAvailabilityController.getSnapshot())
    const unsubscribe = databaseAvailabilityController.subscribe((snapshot) => {
      databaseAvailabilityRef.current = snapshot.status
      setDatabaseAvailability(snapshot)
    })
    void databaseAvailabilityController.initialize()
    return unsubscribe
  }, [databaseAvailabilityController])
  useEffect(() => {
    const root = document.getElementById("__plasmo")
    if (!root) return
    root.setAttribute("data-database-status", databaseAvailability.status)
    return () => {
      if (root.getAttribute("data-database-status") === databaseAvailability.status) {
        root.removeAttribute("data-database-status")
      }
    }
  }, [databaseAvailability.status])
  useEffect(() => searchController.subscribe(() => {
    setSearchSnapshot(searchController.getSnapshot())
  }), [searchController])

  const [transcriptFocusTimestamp, setTranscriptFocusTimestamp] = useState<number | null>(null)
  const [markdownExportSections, setMarkdownExportSections] = useState<MarkdownExportSections>(
    DEFAULT_MARKDOWN_EXPORT_SECTIONS,
  )
  const {
    cues: transcriptCues,
    identity: transcriptIdentity,
    title: transcriptTitle,
    fingerprint: currentTranscriptFingerprint,
    rawVtt,
    error: transcriptError,
    isLoading: isTranscriptLoading,
  } = transcriptSnapshot
  const zh = locale === "zh-CN"
  const { sources, retry: retrySources } = useSources(standalone ? null : videoContext.contentKey)
  const [record, setRecord] = useState(false)
  const [local, setLocal] = useState<LocalTranscript | null>(null)
  const [sourceError, setSourceError] = useState(false)
  const platformSelected = !standalone && sources?.selected === "platform" && !record && !local && !transcriptSnapshot.localSourceId
  const localSourceId = transcriptSnapshot.localSourceId
  const localReady = !!local && localSourceId === local.sourceId && local.fingerprint === currentTranscriptFingerprint
    && local.ownerKey === transcriptIdentity?.contentKey
  const documentSource = standalone && localReady && isDocumentKey(local.ownerKey)
    ? documentInfo(local.ownerKey, local.label) : null
  const subject = standalone ? documentSource : videoContext
  const ownerKey = subject?.contentKey ?? null
  const subjectTitle = subject?.title ?? subject?.videoId ?? null
  const liveOwner = useRef(ownerKey)
  liveOwner.current = ownerKey
  const readyForAnalysis = standalone ? !!documentSource : (platformSelected && videoContext.isReady) || (localReady && !record
    && sources?.selected === localSourceId && !!captureImportTarget(videoContext,activeTabId))
  const documentUnavailable = zh ? "无法读取文稿或关联的分析证据。请重试或重新导入。" : "Cannot read this document or its analysis evidence. Retry or import again."
  const unavailable = standalone ? documentUnavailable : zh ? "本地字幕不可用。请重试、重新导入或手动选择其他来源。" : "Local subtitles unavailable. Retry, import again or select another source."
  const [activeAnalysisTask, setActiveAnalysisTask] = useState<ActiveAnalysisTask | null>(
    analysisTaskController.getSnapshot(),
  )
  // Mirrors the state for the subscription callback: it needs the *previous*
  // task to tell a release from an unrelated notification.
  const activeAnalysisTaskRef = useRef<ActiveAnalysisTask | null>(activeAnalysisTask)
  /**
   * Authority mirrors for the conflict decision.
   *
   * The conflict closure is invoked from inside refresh(), i.e. from the task
   * controller's own notification or from a timer, never from a render. Reading
   * Render-state variables there is one render behind: at the instant a task
   * finished, React still held the finished task and the entry published a
   * `conflict` snapshot for an already-free workspace. These refs are written
   * synchronously at the point the authority changes.
   */
  const analysisTaskActiveRef = useRef(activeAnalysisTask !== null)
  const analysisTaskReleasedRef = useRef(false)
  const analysisPhaseRef = useRef<AnalysisPhase>(analysisPhase)
  // Keep the authority mirror in step with the render as well: the subscription
  // writes it at the transition, and this covers a state set from anywhere else.
  analysisTaskActiveRef.current = activeAnalysisTask !== null
  // The phase is React state, so the ref has to follow a render. Refreshing on
  // a real change keeps the published snapshot in step with it: leaving the
  // conflict phases is what makes the entry evaluable again after a failure.
  useEffect(() => {
    if (analysisPhaseRef.current === analysisPhase) return
    analysisPhaseRef.current = analysisPhase
    finalResumeAvailability.refresh({ kind: "analysis-phase" })
  }, [analysisPhase, finalResumeAvailability])
  const [activeAskTask, setActiveAskTask] = useState<ActiveAskTask | null>(
    askTaskController.getSnapshot(),
  )
  const askStartLockRef = useRef(false)
  const currentTranscriptFingerprintRef = useRef<string | null>(null)
  const pendingAskOperationRef = useRef<DestructiveTaskSnapshot | null>(null)
  const destructiveWorkspaceRef = useRef({
    analysisRunId: null as string | null,
    analysisContentKey: null as string | null,
    hasPersistedAnalysis: false,
    transcriptContentKey: null as string | null,
    videoContextContentKey: null as string | null,
  })
  currentTranscriptFingerprintRef.current = transcriptSnapshot.fingerprint
  workspaceController.syncDisplaySelection({
    analysis: analysisView
      ? {
          contentKey: analysisView.contentKey,
          analysisRunId: analysisView.analysisRunId,
        }
      : null,
    qaThreadId,
  })
  destructiveWorkspaceRef.current = {
    analysisRunId: analysisView?.analysisRunId ?? null,
    analysisContentKey: analysisView?.contentKey ?? null,
    hasPersistedAnalysis: Boolean(analysisView),
    transcriptContentKey: transcriptIdentity?.contentKey ?? null,
    videoContextContentKey: ownerKey,
  }

  const publishTranscript = useCallback((publication: TranscriptPublication) => {
    const next = transcriptController.publish(publication)
    currentTranscriptFingerprintRef.current = next.fingerprint
  }, [transcriptController])

  const setTranscriptFingerprint = useCallback((fingerprint: string | null) => {
    const next = transcriptController.setFingerprint(fingerprint)
    currentTranscriptFingerprintRef.current = next.fingerprint
  }, [transcriptController])

  const resetTranscript = useCallback(() => {
    const next = transcriptController.reset()
    currentTranscriptFingerprintRef.current = next.fingerprint
  }, [transcriptController])

  const clearQaWorkspace = useCallback(() => {
    workspaceController.setSelectedQaThreadId(null)
    setQaThreadId(null)
    setQaThreads([])
    setQaMessages([])
    setAskAnswer(null)
  }, [workspaceController])

  const resetSource = useCallback(() => {
    setDocumentFocus(null)
    workspaceController.changeTranscriptSource()
    analysisTaskController.cancel()
    askTaskController.cancel()
    askController.invalidateThreadLoadGeneration()
    askController.invalidateExecutionGeneration()
    transcriptController.invalidateLoadEpoch()
    finalCheckpointLifecycle.invalidate()
    searchDebounceRef.current?.cancel({resetComposing:true})
    searchController.reset()
    resetTranscript()
    clearQaWorkspace()
    setRecord(false)
    setLocal(null)
    setSourceError(false)
    setPendingAskProviderConsent(null)
    setTranscriptFocusTimestamp(null)
    setAnalysisView(null)
    setAnalysisError(null)
    setAnalysisPhase("idle")
    setIsAnalysisFetching(false)
    setIsBootstrapping(false)
    setAskQuestion("")
    setAskError(null)
  }, [workspaceController, analysisTaskController, askTaskController, askController, transcriptController,
    finalCheckpointLifecycle, searchController, resetTranscript, clearQaWorkspace])

  const showLocal = useCallback((source: LocalTranscript) => {
    const doc = isDocumentKey(source.ownerKey) ? documentInfo(source.ownerKey, source.label) : null
    const identity = doc ?? parseContentKey(source.ownerKey)
    if (!identity) throw new Error("Invalid owner")
    setLocal(source)
    setSourceError(false)
    const context = videoContextRef.current
    publishTranscript({ identity, localSourceId: source.sourceId, fingerprint: source.fingerprint,
      cues: source.cues, rawVtt: null, title: doc?.title ??
        (context.contentKey === source.ownerKey ? context.title : null) ?? identity.videoId ?? source.label })
  }, [publishTranscript])

  const restoreQaConversation = useCallback(async (
    contentKey: string,
    analysisRunId: string | null | undefined,
    generation: number,
    transcriptFingerprint?: string | null,
    isPublicationCurrent?: () => boolean,
  ) => {
    const isCurrent = () => (
      workspaceController.isLoadGenerationCurrent(generation)
      && (isPublicationCurrent === undefined || isPublicationCurrent())
    )
    const result = await askController.restoreConversation({
      localSourceId: transcriptController.getSnapshot().localSourceId,
      contentKey,
      analysisRunId,
      transcriptFingerprint: transcriptFingerprint ?? null,
      isCurrent,
    })
    if (result.kind === "stale" || !isCurrent()) return
    const { threads, currentThreadId, messages, answer } = result.snapshot
    setQaThreads(threads)
    workspaceController.setSelectedQaThreadId(currentThreadId)
    setQaThreadId(currentThreadId)
    setQaMessages(messages)
    setAskAnswer(answer)
  }, [askController, workspaceController])

  const publishHistoryRestore = useCallback(async ({
    mode,
    snapshot,
    workspaceEpoch,
    generation,
    displayGeneration,
  }: {
    mode: WorkspaceHistoryRestoreMode
    snapshot: HistoryRestoreSnapshot
    workspaceEpoch: number
    generation: number
    displayGeneration: number
  }) => {
    const isRequestCurrent = () => workspaceController.isLoadGenerationCurrent(generation)
    return workspaceController.publishHistoryRestore({
      mode,
      snapshot,
      workspaceEpoch,
      isRequestCurrent,
      displayGeneration,
      effects: {
        publishTranscript: (publication) => publishTranscript(publication),
        clearTranscriptError: () => transcriptController.setError(null),
        clearAnalysis: () => setAnalysisView(null),
        setAnalysisIdle: () => setAnalysisPhase("idle"),
        publishAnalysis: (analysis) => setAnalysisView({ ...analysis }),
        setAnalysisCompleted: () => setAnalysisPhase("completed"),
        clearAskWorkspace: () => clearQaWorkspace(),
        restoreQaConversation: (input) => restoreQaConversation(
          input.contentKey,
          input.analysisRunId,
          generation,
          input.transcriptFingerprint,
          input.isCurrent,
        ),
      },
    })
  }, [clearQaWorkspace, publishTranscript, restoreQaConversation, transcriptController, workspaceController])

  useEffect(() => analysisTaskController.subscribe(() => {
    const next = analysisTaskController.getSnapshot()
    const previousContentKey = activeAnalysisTaskRef.current?.snapshot.contentKey ?? null
    const nextContentKey = next?.snapshot.contentKey ?? null
    activeAnalysisTaskRef.current = next
    setActiveAnalysisTask(next)
    // The controller is the authority for "is a task running", so mirror it
    // synchronously for the conflict closure. React state is one render behind
    // this callback, and reading it here published a wrong `conflict` snapshot
    // at the exact instant a task finished.
    analysisTaskActiveRef.current = next !== null
    // A release clears the workspace even though `analysisPhase` is still the
    // phase of the run that just ended (React has not re-rendered it yet).
    if (previousContentKey !== null && nextContentKey === null) {
      analysisTaskReleasedRef.current = true
    } else if (nextContentKey !== null) {
      analysisTaskReleasedRef.current = false
    }
    // A released task stops being a conflict, but the state update above only
    // reaches React on the next render. Recompute here so the entry is correct
    // at the release instant, which is what makes the button come back after a
    // first Final attempt failed. Admission/rotation is refreshed too, so a
    // hidden action never outlives its reason.
    //
    // The checkpoint may have appeared or disappeared during this task (the
    // Final failure path promotes a candidate to `available` right before the
    // task settles), so reconcile the expected identity first and only then
    // refresh: the refresh must observe the seeded identity, not a stale null.
    reconcileCheckpointIdentityRef.current({
      currentIdentity: finalResumeIdentityRef.current,
      taskIdentity: next
        ? {
            localSourceId: next.snapshot.localSourceId,
            sourceTabId: next.snapshot.sourceTabId,
            contentKey: next.snapshot.contentKey,
            partId: next.snapshot.partId,
            title: next.snapshot.title,
            durationSec: readFinalCheckpointDuration(next.snapshot.contentKey),
            transcriptFingerprint: currentTranscriptFingerprintRef.current,
            providerProfileId: next.snapshot.providerProfileId,
            analysisPresetId: next.snapshot.analysisPresetId,
          }
        : null,
    })
    if (shouldRefreshFinalResumeOnTaskRelease({ previousTaskContentKey: previousContentKey, nextTaskContentKey: nextContentKey })
      || shouldRefreshFinalResumeOnTaskAdmission({ previousTaskContentKey: previousContentKey, nextTaskContentKey: nextContentKey })) {
      finalResumeAvailability.refresh({ kind: "task-transition" })
    }
  }), [analysisTaskController, finalResumeAvailability])

  useEffect(() => () => finalCheckpointLifecycle.destroy(), [finalCheckpointLifecycle])

  const [finalResumeView, setFinalResumeView] = useState<FinalResumeView>(
    finalResumeAvailability.getSnapshot(),
  )
  useEffect(() => {
    setFinalResumeView(finalResumeAvailability.getSnapshot())
    return finalResumeAvailability.subscribe(() => {
      setFinalResumeView(finalResumeAvailability.getSnapshot())
    })
  }, [finalResumeAvailability])

  // The action must disappear on its own when the TTL elapses; a manual refresh
  // is not part of the contract. The scheduler arms a single wake-up at the real
  // `metadata.expiresAt`, so the button disappears at the expiry instant instead
  // of up to a poll interval later. It re-reads the expiry on every wake-up, so
  // a replacement checkpoint is picked up without restarting the panel, and it
  // keeps a bounded idle re-check while no checkpoint exists yet (the normal
  // state after mount, and after a checkpoint was discarded). Refreshing only
  // re-reads a synchronous view.
  useEffect(() => {
    const scheduler = createFinalResumeTtlScheduler({
      readExpiresAt: () => finalCheckpointLifecycle.controller.getMetadata().expiresAt,
      refresh: () => finalResumeAvailability.refresh({ kind: "ttl" }),
      // The wake-up targets the real expiry. This only covers the "no checkpoint
      // yet" state, which must still self-heal when one appears later.
      idleRecheckMs: FINAL_RESUME_TTL_FALLBACK_MS,
    })
    scheduler.start()
    return () => scheduler.stop()
  }, [finalCheckpointLifecycle, finalResumeAvailability])

  useEffect(() => () => finalResumeAvailability.destroy(), [finalResumeAvailability])

  // A workspace conflict (another analysis or a destructive operation) hides the
  // entry without discarding the checkpoint itself.
  //
  // This closure is called from refresh(), which runs from the task controller's
  // own notification and from timers, never from a render. It therefore reads
  // the authority mirrors rather than the render-era state: otherwise the
  // release notification (which fires before React re-renders) would decide on
  // the task that just finished. See computeFinalResumeConflict.
  finalResumeConflictRef.current = () => computeFinalResumeConflict({
    taskActive: analysisTaskActiveRef.current,
    phase: analysisPhaseRef.current,
    taskReleased: analysisTaskReleasedRef.current,
  })

  useEffect(() => {
    const identity: FinalResumeIdentitySnapshot = {
      localSourceId,
      sourceTabId: activeTabId,
      contentKey: ownerKey,
      partId: videoContext.partId,
      title: subjectTitle,
      durationSec: readFinalCheckpointDuration(ownerKey),
      transcriptFingerprint: currentTranscriptFingerprint,
      providerProfileId: provider?.id ?? null,
      analysisPresetId,
    }
    finalResumeIdentityRef.current = identity
    // A checkpoint binds the source of the analysis task that created it, so
    // the task snapshot wins over the (possibly already drifted) live context.
    // Seeding happens once per checkpoint; while one lives this never
    // overwrites `expected`, which is what keeps the identity protection real.
    reconcileCheckpointIdentity({
      currentIdentity: identity,
      taskIdentity: activeAnalysisTask
        ? {
            localSourceId: activeAnalysisTask.snapshot.localSourceId,
            sourceTabId: activeAnalysisTask.snapshot.sourceTabId,
            contentKey: activeAnalysisTask.snapshot.contentKey,
            partId: activeAnalysisTask.snapshot.partId,
            title: activeAnalysisTask.snapshot.title,
            durationSec: readFinalCheckpointDuration(activeAnalysisTask.snapshot.contentKey),
            transcriptFingerprint: currentTranscriptFingerprint,
            providerProfileId: activeAnalysisTask.snapshot.providerProfileId,
            analysisPresetId: activeAnalysisTask.snapshot.analysisPresetId,
          }
        : null,
    })
    finalCheckpointLifecycle.syncSource({
      localSourceId,
      sourceTabId: activeTabId,
      platform: videoContext.platform,
      videoId: videoContext.videoId,
      partId: videoContext.partId,
      contentKey: ownerKey,
      title: subjectTitle,
      durationSec: readFinalCheckpointDuration(ownerKey),
      workspaceEpoch: workspaceController.captureEpoch(),
      transcriptFingerprint: currentTranscriptFingerprint,
      providerProfileId: provider?.id ?? null,
      analysisPresetId,
    })
    finalResumeAvailability.refresh({ kind: "identity" })
  }, [
    activeTabId,
    analysisPresetId,
    activeAnalysisTask,
    // Re-runs when a checkpoint appeared or disappeared, so the expected side
    // is reconciled even though `getMetadata()` cannot subscribe by itself.
    checkpointStateVersion,
    localSourceId,
    currentTranscriptFingerprint,
    finalCheckpointLifecycle,
    provider?.id,
    ownerKey,
    videoContext.partId,
    videoContext.platform,
    subjectTitle,
    videoContext.videoId,
    finalResumeAvailability,
    workspaceController,
  ])

  useEffect(() => askTaskController.subscribe(() => {
    setActiveAskTask(askTaskController.getSnapshot())
  }), [askTaskController])

  useEffect(() => transcriptController.subscribe(() => {
    setTranscriptSnapshot(transcriptController.getSnapshot())
  }), [transcriptController])

  useEffect(() => knowledgeController.subscribe(() => {
    setKnowledgeSnapshot(knowledgeController.getSnapshot())
  }), [knowledgeController])

  const title = videoContext.title ?? t("video.openTitle")
  const canonicalUrl = videoContext.canonicalUrl ?? videoContext.url ?? t("video.noSupportedPage")
  const workspaceTask = activeAnalysisTask?.snapshot.contentKey === ownerKey
    ? activeAnalysisTask
    : null
  const isAnalysisBusy = Boolean(workspaceTask) || analysisPhase === "loading-transcript"
    || analysisPhase === "analyzing"
    || analysisPhase === "finalizing"
    || analysisPhase === "cancelling"
  const isAnalysisLoading = isBootstrapping || isAnalysisFetching || isAnalysisBusy
  const hasMatchingTranscript = Boolean(
    analysisView
    && transcriptIdentity?.contentKey === analysisView.contentKey
    && transcriptCues.length > 0,
  )
  const askTranscriptMatch = compareAskTranscriptIdentity({
    analysisLocalSourceId:analysisView?.localSourceId, currentLocalSourceId:localSourceId,
    analysisFingerprint: analysisView?.transcriptFingerprint,
    currentFingerprint: currentTranscriptFingerprint,
  })
  const hasMatchingAskTranscript = hasMatchingTranscript && askTranscriptMatch === "match"
  const hasAskTranscriptMismatch = Boolean(
    hasMatchingTranscript
    && askTranscriptMatch === "mismatch",
  )
  const isAsking = Boolean(activeAskTask)
  const canAsk = Boolean(
    (!localSourceId || localReady) && isDatabaseReady(databaseAvailability.status)
    && selectedAskProvider?.hasApiKey && askEndpoint
    && hasAskModelSelection(selectedAskModel)
    && analysisView
    && hasMatchingAskTranscript
    && askQuestion.trim()
    && !isAsking
    && !isTranscriptLoading
    && !isAnalysisFetching
    && !isAnalysisBusy,
  )
  const isExactCurrentDisplayedAnalysis = isExactCurrentAnalysis(
    analysisView
      ? {
          localSourceId:analysisView.localSourceId,
          contentKey: analysisView.contentKey,
          transcriptFingerprint: analysisView.transcriptFingerprint,
          providerProfileId: analysisView.providerProfileId,
          baseUrl: analysisView.providerBaseUrl,
          model: analysisView.providerModel,
          analysisSchemaVersion: analysisView.analysisSchemaVersion,
          analysisPromptVersion: analysisView.analysisPromptVersion,
        }
      : null,
    ownerKey && provider
      ? {
          localSourceId,
          contentKey: ownerKey,
          transcriptFingerprint: currentTranscriptFingerprint,
          providerProfileId: provider.id,
          baseUrl: provider.baseUrl,
          model: provider.model,
          analysisSchemaVersion: VIDEO_ANALYSIS_SCHEMA_VERSION,
          analysisPromptVersion: analysisPromptVersionForSource(ownerKey, resolveAnalysisPromptVersion(analysisPresetId)),
        }
      : null,
  )

  const refreshRecentAnalyses = useCallback(async () => {
    try {
      const recent = await historyController.listRecentAnalyses(10)
      setRecentItems(recent)
      setHistoryLoadError(null)
    } catch (error) {
      if (!isDatabaseUnavailableError(error)) setHistoryLoadError(t("history.loadFailed"))
      throw error
    }
  }, [historyController, reportDatabaseFailure, t])

  const applyMutation = useCallback(async (mutation: Parameters<typeof applySidepanelDataMutation>[0]) => {
    if (mutation.type === "delete-local-source" && transcriptController.getSnapshot().localSourceId === mutation.localSourceId) resetSource()
    if (mutation.type === "clear-all" || (mutation.type === "delete-video-data" && transcriptController.getSnapshot().identity?.contentKey === mutation.contentKey)) resetSource()
    finalCheckpointLifecycle.handleMutation(mutation)
    await applySidepanelDataMutation(mutation, destructiveWorkspaceRef.current, {
      invalidateWorkspace: (clearTranscript) => {
        workspaceController.invalidateLoadGeneration()
        askController.invalidateThreadLoadGeneration()
        askController.invalidateExecutionGeneration()
        if (clearTranscript) transcriptController.invalidateLoadEpoch()
      },
      clearAnalysis: () => {
        setAnalysisView(null)
        setAnalysisError(null)
        setIsAnalysisFetching(false)
      },
      setAnalysisIdle: () => setAnalysisPhase("idle"),
      clearAskWorkspace: () => {
        askController.invalidateThreadLoadGeneration()
        askController.invalidateExecutionGeneration()
        clearQaWorkspace()
        setAskQuestion("")
        setAskError(null)
      },
      clearTranscriptWorkspace: () => {
        resetTranscript()
      },
      clearKnowledgeWorkspace: () => {
        knowledgeController.reset()
      },
      refreshRecentAnalyses,
      refreshProvider: async () => {
        await refreshProviders()
      },
      refreshAnalysisPreset: async () => {
        // clear-all wipes Settings, so re-read the global default instead of
        // assuming the previously selected preset survived.
        setAnalysisPresetId(await settingsStorage.getAnalysisPresetId())
      },
    })
  }, [resetSource, refreshProviders, askController, clearQaWorkspace, finalCheckpointLifecycle, knowledgeController, refreshRecentAnalyses, resetTranscript, transcriptController, workspaceController])

  useEffect(() => {
    const getTasks = () => {
      const tasks: DestructiveTaskSnapshot[] = []
      const analysisTask = analysisTaskController.getSnapshot()
      const askTask = askTaskController.getSnapshot()
      if (analysisTask) {
        tasks.push({
          kind: "analysis",
          taskId: analysisTask.snapshot.taskId,
          contentKey: analysisTask.snapshot.contentKey,
          analysisRunId: destructiveWorkspaceRef.current.analysisRunId ?? undefined,
          phase: analysisTask.phase,
        })
      }
      if (askTask) {
        tasks.push({
          kind: "ask",
          taskId: askTask.snapshot.taskId,
          contentKey: askTask.snapshot.contentKey,
          analysisRunId: askTask.snapshot.analysisRunId,
          threadId: askTask.snapshot.threadId,
          phase: askTask.phase,
        })
      } else if (pendingAskOperationRef.current) {
        tasks.push(pendingAskOperationRef.current)
      }
      return tasks
    }
    return subscribeToDestructiveOperations(getTasks, async (mutation) => {
      try {
        await applyMutation(mutation)
      } catch {
        toast.error(t("toast.localDataChanged"))
      }
    })
  }, [analysisTaskController, askTaskController, applyMutation])

  const loadSavedAnalysis = useCallback(async (
    videoId: string,
    generation: number,
    displayGeneration: number,
  ) => {
    const workspaceEpoch = workspaceController.captureEpoch()
    const isRestoreCurrent = () => (
      workspaceController.isLoadGenerationCurrent(generation)
      && workspaceController.isEpochCurrent(workspaceEpoch)
    )
    setIsAnalysisFetching(true)
    try {
      const result = await historyController.loadLegacyVideoRestore({
        videoId,
        isCurrent: isRestoreCurrent,
      })
      if (result.kind !== "ready") return null
      const publication = await publishHistoryRestore({
        mode: "legacy-video",
        snapshot: result.snapshot,
        workspaceEpoch,
        generation,
        displayGeneration,
      })
      return publication.kind === "published" ? publication.restored : null
    } finally {
      if (workspaceController.isLoadGenerationCurrent(generation)) {
        setIsAnalysisFetching(false)
      }
    }
  }, [historyController, publishHistoryRestore, workspaceController])

  const loadSavedAnalysisForContext = useCallback(async (
    context: ActiveVideoContext,
    generation: number,
    displayGeneration: number,
  ) => {
    if (!context.contentKey || !context.videoId || !context.platform) return
    const workspaceEpoch = workspaceController.captureEpoch()
    const isRestoreCurrent = () => (
      workspaceController.isLoadGenerationCurrent(generation)
      && workspaceController.isEpochCurrent(workspaceEpoch)
    )
    setIsAnalysisFetching(true)
    try {
      const historyContext: HistoryContext = {
        platform: context.platform,
        videoId: context.videoId,
        partId: context.partId,
        contentKey: context.contentKey,
        title: context.title,
      }
      const result = await historyController.loadCurrentContextRestore({
        context: historyContext,
        isCurrent: isRestoreCurrent,
      })
      if (result.kind !== "ready") return null
      const publication = await publishHistoryRestore({
        mode: "current-context",
        snapshot: result.snapshot,
        workspaceEpoch,
        generation,
        displayGeneration,
      })
      return publication.kind === "published" ? publication.restored : null
    } finally {
      if (workspaceController.isLoadGenerationCurrent(generation)) setIsAnalysisFetching(false)
    }
  }, [historyController, publishHistoryRestore, workspaceController])

  const loadSavedAnalysisRun = useCallback(async (
    analysisRunId: string,
    generation: number,
    displayGeneration: number,
    expectedDocument?: LocalTranscript,
  ) => {
    const workspaceEpoch = workspaceController.captureEpoch()
    const isRestoreCurrent = () => (
      workspaceController.isLoadGenerationCurrent(generation)
      && workspaceController.isEpochCurrent(workspaceEpoch)
    )
    setIsAnalysisFetching(true)
    try {
      const result = await historyController.loadSavedRunRestore({
        documentLabel: expectedDocument?.label,
        contentKey: expectedDocument?.ownerKey,
        localSourceId: expectedDocument?.sourceId,
        analysisRunId,
        isCurrent: isRestoreCurrent,
      })
      if (result.kind !== "ready") return null
      const {analysis, transcript} = result.snapshot
      if (expectedDocument || isDocumentKey(analysis?.contentKey)) {
        if (!expectedDocument || analysis?.contentKey !== expectedDocument.ownerKey ||
          analysis.localSourceId !== expectedDocument.sourceId ||
          analysis.transcriptFingerprint !== expectedDocument.fingerprint) return null
      }
      if (analysis?.localSourceId) {
        const source = await localTranscripts.get(analysis.contentKey, analysis.localSourceId).catch(() => null)
        if (!isRestoreCurrent()) return null
        if (source && transcript.exists && source.fingerprint === transcript.fingerprint) setLocal(source)
        else {
          if (expectedDocument && source?.fingerprint !== expectedDocument.fingerprint) return null
          result.snapshot.transcript = {...transcript, identity:null, exists:false, cues:[], fingerprint:null}
          setLocal(null)
          setSourceError(true)
          toast.error(expectedDocument ? documentUnavailable : unavailable)
        }
      }
      const publication = await publishHistoryRestore({
        mode: "saved-run",
        snapshot: result.snapshot,
        workspaceEpoch,
        generation,
        displayGeneration,
      })
      return publication.kind === "published" ? publication.restored : null
    } finally {
      if (workspaceController.isLoadGenerationCurrent(generation)) setIsAnalysisFetching(false)
    }
  }, [historyController, publishHistoryRestore, workspaceController, documentUnavailable, unavailable])

  const viewingRecord = useRef(false)
  viewingRecord.current = record
  const loadWorkspace = useCallback(async ({ retryDatabase = false }: { retryDatabase?: boolean } = {}) => {
    const generation = workspaceController.beginLoadGeneration()
    const displayGenerationAtLoadStart = workspaceController.getDisplayGeneration()
    const isCurrent = () => workspaceController.isLoadGenerationCurrent(generation)
    setIsBootstrapping(true)
    setHistoryLoadError(null)
    try {
      const branches = await loadWorkspaceBranches({
        loadProvider: () => refreshProviders(isCurrent),
        loadPreset: async () => {
          const persistedPresetId = await settingsStorage.getAnalysisPresetId()
          if (isCurrent()) setAnalysisPresetId(persistedPresetId)
          return persistedPresetId
        },
        loadRecent: async () => {
          const readiness = retryDatabase
            ? await databaseAvailabilityController.retry()
            : await databaseAvailabilityController.initialize()
          if (!isDatabaseReady(readiness)) {
            throw new Error("Local database is unavailable.")
          }
          const recent = await historyController.listRecentAnalyses(10)
          if (!isCurrent()) return recent
          setRecentItems(recent)
          setHistoryLoadError(null)

          if (videoContext.platform && videoContext.videoId && videoContext.contentKey && !viewingRecord.current) {
            if (!sources || !sources.selected) return recent
            if (sources.selected !== "platform") {
              try {
                const source = await localTranscripts.get(videoContext.contentKey, sources.selected)
                if (!isCurrent()) return recent
                showLocal(source)
                const runs = await db.analysisRuns.where("localSourceId").equals(source.sourceId).toArray()
                const latest = runs.filter(run => run.contentKey === source.ownerKey && run.status === "completed"
                  && run.transcriptFingerprint === source.fingerprint).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))[0]
                if (latest && isCurrent()) await loadSavedAnalysisRun(latest.id, generation, displayGenerationAtLoadStart)
              } catch {
                if (isCurrent()) setSourceError(true)
              }
              return recent
            }
            await loadSavedAnalysisForContext(
              videoContext,
              generation,
              displayGenerationAtLoadStart,
            )
          }
          return recent
        },
      }, {
        isRecentCurrent: isCurrent,
        onHistoryFailure: () => {
          if (databaseAvailabilityController.getSnapshot().status !== "unavailable") {
            setHistoryLoadError(t("history.loadFailed"))
          }
        },
      })

      if (!isCurrent()) return
      if (branches.provider.status === "rejected") {
        console.error("Side Panel provider settings initialization failed.", branches.provider.reason)
      }
      if (branches.preset.status === "rejected") {
        console.error("Side Panel analysis preset initialization failed.", branches.preset.reason)
      }
    } catch (error) {
      if (isCurrent()) {
        if (!isDatabaseUnavailableError(error)) {
          setHistoryLoadError(t("history.loadFailed"))
        }
        console.error("Side Panel workspace initialization failed.", error)
      }
    } finally {
      if (isCurrent()) setIsBootstrapping(false)
    }
  }, [
    databaseAvailabilityController,
    historyController,
    loadSavedAnalysisForContext,
    loadSavedAnalysisRun,
    showLocal,
    sources?.selected,
    sources?.revision,
    t,
    videoContext,
    activeTabId,
    workspaceController,
    refreshProviders,
  ])

  useEffect(() => {
    if (standalone) return
    const transition = workspaceController.observeRuntimeContent({
      videoContext,
      activeTabId,
    })

    if (!transition.shouldReset) return
    if (viewingRecord.current && !videoContext.contentKey) return

    setLocal(null)
    viewingRecord.current = false
    setRecord(false)
    setSourceError(false)
    workspaceController.applyRuntimeReset({
      invalidateAskThreadLoadGeneration: () => askController.invalidateThreadLoadGeneration(),
      invalidateTranscriptLoadEpoch: () => transcriptController.invalidateLoadEpoch(),
      invalidateAskExecutionGeneration: () => askController.invalidateExecutionGeneration(),
      clearAnalysis: () => setAnalysisView(null),
      clearAnalysisError: () => setAnalysisError(null),
      setAnalysisIdle: () => setAnalysisPhase("idle"),
      resetTranscript,
      clearAskQuestion: () => setAskQuestion(""),
      clearAskWorkspace: () => clearQaWorkspace(),
      clearAskError: () => setAskError(null),
      clearAnalysisFetching: () => setIsAnalysisFetching(false),
    })
  }, [
    standalone,
    activeTabId,
    askController,
    clearQaWorkspace,
    resetTranscript,
    transcriptController,
    videoContext.author,
    videoContext.canonicalUrl,
    videoContext.contentKey,
    videoContext.isReady,
    videoContext.partId,
    videoContext.platform,
    videoContext.title,
    videoContext.url,
    videoContext.videoId,
    workspaceController,
  ])

  /**
   * Knowledge follows the authoritative runtime contentKey only. Unsupported or
   * missing content resets the controller so the previous video's collection can
   * never leak into the next one.
   */
  useEffect(() => {
    const context = videoContextRef.current
    const identity = context.isReady && context.contentKey
      ? identityFromContext(context)
      : null
    if (!identity) {
      knowledgeController.reset()
      return
    }
    if (!isDatabaseReady(databaseAvailability.status)) return
    void knowledgeController.loadForContent({ identity })
  }, [
    databaseAvailability.status,
    knowledgeController,
    videoContext.contentKey,
    videoContext.isReady,
    videoContext.partId,
    videoContext.platform,
    videoContext.videoId,
  ])

  const priorSelection = useRef(sources)
  useEffect(() => {
    const previous = priorSelection.current
    priorSelection.current = sources
    if (standalone || viewingRecord.current) return
    if (previous && (!sources || (previous.ownerKey === sources.ownerKey &&
        (previous.deleteGeneration !== sources.deleteGeneration || previous.selected !== sources.selected)))) {
      resetSource()
    }
  }, [sources, resetSource, standalone])

  useEffect(() => {
    if (!standalone && !viewingRecord.current) void loadWorkspace()
  }, [loadWorkspace, standalone])

  const loadTranscriptForCurrent = useCallback(async (forceReload = false): Promise<CurrentTranscriptResult> => {
    const current = videoContextRef.current
    const sourceTabId = videoTarget?.tabId
    if (!platformSelected || !current.isReady || !current.contentKey || !videoTarget || sourceTabId == null || !await verifyTarget(videoTarget)) {
      throw new Error(t("transcript.openSupportedPage"))
    }

    const request = { ...createManualTranscriptAcquisitionRequest(current, sourceTabId), videoTarget }
    return transcriptController.loadCurrent({
      request,
      forceReload,
      isTargetCurrent: () => ownsTarget(videoTarget)
        && videoContextRef.current.contentKey === request.video.contentKey,
      onFingerprintChanged: () => {
        askController.invalidateExecutionGeneration()
        clearQaWorkspace()
        setAskQuestion("")
        setAskAnswer(null)
        setAskError(null)
      },
      onPublished: (snapshot) => {
        currentTranscriptFingerprintRef.current = snapshot.fingerprint
      },
    })
  }, [videoTarget, verifyTarget, ownsTarget, platformSelected, askController, clearQaWorkspace, t, transcriptController])

  const handleLoadTranscript = useCallback(async () => {
    try {
      await loadTranscriptForCurrent(true)
      toast.success(t("toast.transcriptLoaded"))
    } catch (error) {
      if (error instanceof StaleTranscriptError) return
      if (error instanceof DOMException && error.name === "AbortError") return
      if (error instanceof Error && error.message === TRANSCRIPT_TIMEOUT) {
        toast.error(t("transcript.timeout"))
        return
      }
      toast.error(error instanceof Error ? error.message : t("toast.unknownTranscriptError"))
    }
  }, [loadTranscriptForCurrent, reportDatabaseFailure, t])

  const readBoundLocal = useCallback(async (snapshot: AnalysisTaskSnapshot) => {
    if (isDocumentAnalysisSource(snapshot) && snapshot.localSourceId) {
      const source = await localTranscripts.get(snapshot.contentKey, snapshot.localSourceId)
      const current = transcriptController.getSnapshot()
      if (liveOwner.current !== source.ownerKey || current.identity?.contentKey !== source.ownerKey ||
        current.localSourceId !== source.sourceId || current.fingerprint !== source.fingerprint) throw new StaleTranscriptError()
      return source
    }
    const target = captureImportTarget(videoContextRef.current, activeTabIdRef.current)
    if (!target || !snapshot.localSourceId || snapshot.contentKey !== target.video.contentKey || target.tabId !== snapshot.sourceTabId) throw new StaleTranscriptError()
    const source = await localTranscripts.get(snapshot.contentKey, snapshot.localSourceId)
    const selection = await db.transcriptSelections.get(snapshot.contentKey)
    const current = transcriptController.getSnapshot()
    if (selection?.selected !== source.sourceId || current.localSourceId !== source.sourceId || current.fingerprint !== source.fingerprint
      || !snapshot.videoTarget || !await verifyTarget(snapshot.videoTarget)
      || !await stillBound({ ...target, ...snapshot.videoTarget })) throw new StaleTranscriptError()
    return source
  }, [verifyTarget, transcriptController])

  const loadTranscriptForTask = useCallback(async (
    task: ActiveAnalysisTask,
    forceReloadTranscript: boolean,
    signal: AbortSignal,
  ): Promise<CurrentTranscriptResult> => {
    const { snapshot } = task
    if (!snapshot.videoId || !snapshot.platform || snapshot.sourceTabId === null) throw new StaleTranscriptError()
    if (snapshot.localSourceId) {
      const source = await readBoundLocal(snapshot)
      return {
        video: {platform:snapshot.platform, videoId:snapshot.videoId, contentKey:snapshot.contentKey,
          partId:snapshot.partId ?? undefined, title:snapshot.title, author:snapshot.author, thumbnailUrl:null,
          canonicalUrl:snapshot.canonicalUrl ?? "", durationSec:getTranscriptBounds(source.cues).endSec},
        transcript: {source:"manual", segments:source.cues, language:source.language ?? undefined},
      }
    }
    if (transcriptController.getSnapshot().localSourceId) throw new StaleTranscriptError()
    const isCurrentTask = () => !!snapshot.videoTarget && ownsTarget(snapshot.videoTarget) && analysisTaskController.isCurrent(snapshot.taskId)
    const request: TranscriptAcquisitionRequest = {
      video: {
        platform: snapshot.platform,
        videoId: snapshot.videoId,
        contentKey: snapshot.contentKey,
        ...(snapshot.partId ? { partId: snapshot.partId } : {}),
        title: snapshot.title,
        author: snapshot.author,
        canonicalUrl: snapshot.canonicalUrl
          ?? (snapshot.platform === "youtube"
            ? `https://www.youtube.com/watch?v=${snapshot.videoId}`
            : `https://www.bilibili.com/video/${snapshot.videoId}?p=${snapshot.partId ?? "1"}`),
      },
      videoTarget: snapshot.videoTarget,
      sourceTabId: snapshot.sourceTabId,
      cachedPartIdFallback: snapshot.partId,
    }
    const session: TranscriptSessionSnapshot = {
      identity: transcriptIdentity?.platform ? transcriptIdentity : null,
      segments: transcriptCues,
      rawVtt,
    }

    const result = await transcriptController.acquireForTask({
      signal,
      request,
      session,
      forceReload: forceReloadTranscript,
      isTaskCurrent: isCurrentTask,
    })
    return result
  }, [ownsTarget, readBoundLocal, analysisTaskController, rawVtt, transcriptCues, transcriptIdentity, transcriptController])

  // Publishing a completed analysis replaces the displayed analysis without
  // starting a workspace load. Recording the selection synchronously keeps an
  // in-flight History restore from committing a stale analysis identity. Both
  // the cached and the fresh completion paths must go through this helper so
  // they cannot drift apart again.
  const publishCompleted = useCallback((publication: AnalysisExecutionPublication) => {
    publishCompletedAnalysis(publication, {
      publishAnalysisView: setAnalysisView,
      readSelectedQaThreadId: () => workspaceController.getDisplaySelection().qaThreadId,
      syncDisplaySelection: (selection) => {
        workspaceController.syncDisplaySelection(selection)
      },
    })
  }, [workspaceController])

  const prepareAnalysisInput = useCallback(async (task: ActiveAnalysisTask, force: boolean, signal: AbortSignal) => {
    const snapshot = task.snapshot
    if (isDocumentAnalysisSource(snapshot)) {
      const source = await readBoundLocal(snapshot)
      const identity = documentInfo(source.ownerKey, source.label)
      return {
        transcript: { source: "manual" as const, segments: source.cues, language: source.language },
        transcriptFinalization: {
          sourceVideo: identity, transcriptFingerprint: source.fingerprint,
          publication: { identity, title: identity.title, cues: source.cues, rawVtt: null },
        },
      }
    }
    const result = await loadTranscriptForTask(task, force, signal)
    if (signal.aborted) throw new AnalysisAbortedError()
    return { transcript: result.transcript,
      transcriptFinalization: await transcriptController.prepareTaskFinalization({ result, taskSource: snapshot }) }
  }, [loadTranscriptForTask, readBoundLocal, transcriptController])

  const handleAnalyze = useCallback(async ({ force = false }: { force?: boolean } = {}) => {
    const aiConsent = await ensureConsent()
    if (!aiConsent) return
    if (!readyForAnalysis || !ensureDatabaseAvailable()) return
    if (analysisPresetWriter.isPending()) return
    if (activeAnalysisTask) {
      toast.error(t("toast.anotherAnalysis"))
      return
    }
    if (!readyForAnalysis || !ownerKey || !subjectTitle || (!standalone && (!videoContext.videoId || activeTabId === null))) {
      toast.error(t("toast.openSupportedPage"))
      return
    }
    if (!provider?.hasApiKey || !analysisEndpoint) {
      setActiveTab("settings")
      return
    }

    finalCheckpointLifecycle.invalidate()
    askController.invalidateExecutionGeneration()
    askController.invalidateThreadLoadGeneration()
    clearQaWorkspace()
    const requestedProvider = provider
    const executionPolicy = getAnalysisTaskExecutionPolicy(force)
    const requestedPreset = createAnalysisPresetSnapshot(analysisPresetId)
    const taskSnapshot = {
      localSourceId,
      videoTarget: standalone ? undefined : videoTarget ?? undefined,
      sourceTabId: activeTabId,
      platform: videoContext.platform,
      videoId: videoContext.videoId,
      partId: videoContext.partId,
      contentKey: ownerKey,
      title: subjectTitle,
      author: videoContext.author,
      canonicalUrl: standalone ? null : videoContext.canonicalUrl ?? videoContext.url ?? null,
      displayedProvider: requestedProvider,
      providerProfileId: requestedProvider.id,
      providerBaseUrl: requestedProvider.baseUrl,
      providerModel: requestedProvider.model,
      generationTimeoutSec: requestedProvider.generationTimeoutSec ?? 600,
      analysisPresetId: requestedPreset.id,
      analysisPromptVersion: analysisPromptVersionForSource(ownerKey, requestedPreset.promptVersion),
    }
    const requestedWorkspaceEpoch = workspaceController.captureEpoch()
    setAnalysisError(null)
    setAskAnswer(null)
    setAskError(null)

    const runTask = async () => {
      let admission: TaskAdmissionHandle | null = null
      let taskPromise: Promise<void> | null = null
      try {
        admission = await admitDestructiveTask({
          kind: "analysis",
          contentKey: taskSnapshot.contentKey,
          analysisRunId: destructiveWorkspaceRef.current.analysisRunId ?? undefined,
          phase: "loading-transcript",
        }, (taskId) => {
          taskPromise = analysisTaskController.start(taskSnapshot, async ({ taskId, signal, setPhase, setProgress }) => {
          const task = analysisTaskController.getSnapshot()
          if (!task || task.snapshot.taskId !== taskId) throw new Error("Analysis task is no longer active.")
          const ensureTaskCurrent = () => {
            if ((!standalone && (!videoTarget || !ownsTarget(videoTarget))) || !analysisTaskController.isCurrent(taskId)) throw new Error("Analysis task is no longer active.")
            if (signal.aborted || !workspaceController.isEpochCurrent(requestedWorkspaceEpoch)) throw new AnalysisAbortedError()
          }

          ensureTaskCurrent()
          const { transcript, transcriptFinalization } = await prepareAnalysisInput(task, executionPolicy.forceReloadTranscript, signal)
          ensureTaskCurrent()
          const {
            sourceVideo,
            transcriptFingerprint,
            publication,
          } = transcriptFinalization
          workspaceController.publishAnalysisTranscript({
            workspaceEpoch: requestedWorkspaceEpoch,
            currentLocalSourceId:transcriptController.getSnapshot().localSourceId,
            taskLocalSourceId:localSourceId,
            taskContentKey: task.snapshot.contentKey,
            currentContentKey: liveOwner.current,
            effects: {
              publishTranscript: () => {
                publishTranscript({
                  localSourceId,
                  cues: publication.cues,
                  identity: publication.identity,
                  title: publication.title,
                  fingerprint: transcriptFingerprint,
                  rawVtt: publication.rawVtt,
                })
              },
            },
          })

          finalCheckpointDurationRef.current = {
            contentKey: task.snapshot.contentKey,
            durationSec: sourceVideo.durationSec ?? null,
          }
          finalCheckpointLifecycle.syncSource({
            localSourceId,
            sourceTabId: task.snapshot.sourceTabId,
            platform: task.snapshot.platform,
            videoId: task.snapshot.videoId,
            partId: task.snapshot.partId,
            contentKey: task.snapshot.contentKey,
            title: sourceVideo.title,
            durationSec: sourceVideo.durationSec ?? null,
            workspaceEpoch: requestedWorkspaceEpoch,
            transcriptFingerprint,
            providerProfileId: task.snapshot.providerProfileId,
            analysisPresetId: task.snapshot.analysisPresetId,
          })
          const execution = await analysisController.runExecutionTask({
            consentRevision: aiConsent.revision,
            verifyDispatch: () => verifyDispatch(videoTarget),
            localTranscript:localSourceId ? {localSourceId, cues:transcript.segments, fingerprint:transcriptFingerprint} : undefined,
            taskSnapshot: task.snapshot,
            sourceVideo,
            transcript,
            transcriptFingerprint,
            executionPolicy,
            finalCheckpoint: {
              controller: finalCheckpointLifecycle.controller,
              workspaceEpoch: requestedWorkspaceEpoch,
            },
            signal,
            setPhase,
            onProgress: setProgress,
            ensureTaskCurrent,
          })

          if (execution.kind === "cached") {
            await workspaceController.publishAnalysisResult({
              workspaceEpoch: requestedWorkspaceEpoch,
              currentLocalSourceId:transcriptController.getSnapshot().localSourceId,
              taskLocalSourceId:localSourceId,
              taskContentKey: task.snapshot.contentKey,
              currentContentKey: liveOwner.current,
              effects: {
                publishAnalysis: () => {
                  publishCompleted(execution.publication)
                },
                setAnalysisCompleted: () => {
                  setAnalysisPhase("completed")
                },
                restoreQaConversation: async (input) => {
                  await restoreQaConversation(
                    execution.publication.contentKey,
                    execution.publication.analysisRunId,
                    workspaceController.captureLoadGeneration(),
                    execution.publication.transcriptFingerprint,
                    input.isCurrent,
                  )
                },
              },
            })
            await refreshRecentAnalyses()
            toast.success(t("toast.loadedCached", { title: sourceVideo.title }))
            return
          }

          await refreshRecentAnalyses()
          await workspaceController.publishAnalysisResult({
            workspaceEpoch: requestedWorkspaceEpoch,
            currentLocalSourceId:transcriptController.getSnapshot().localSourceId,
            taskLocalSourceId:localSourceId,
            taskContentKey: task.snapshot.contentKey,
            currentContentKey: liveOwner.current,
            effects: {
              publishAnalysis: () => {
                publishCompleted(execution.publication)
              },
              setAnalysisCompleted: () => {
                setAnalysisPhase("completed")
              },
              restoreQaConversation: async (input) => {
                await restoreQaConversation(
                  execution.publication.contentKey,
                  execution.publication.analysisRunId,
                  workspaceController.captureLoadGeneration(),
                  execution.publication.transcriptFingerprint,
                  input.isCurrent,
                )
              },
            },
          })
          toast.success(t("toast.analysisCompleted", { title: sourceVideo.title }))
          }, { taskId })
        })
        await taskPromise
      } catch (error) {
        const isAbort = error instanceof AnalysisAbortedError
          || (error instanceof DOMException && error.name === "AbortError")
        if (isAbort) {
          finalCheckpointLifecycle.invalidate()
          workspaceController.publishAnalysisCancelled({
            workspaceEpoch: requestedWorkspaceEpoch,
            currentLocalSourceId:transcriptController.getSnapshot().localSourceId,
            taskLocalSourceId:localSourceId,
            taskContentKey: taskSnapshot.contentKey,
            currentContentKey: liveOwner.current,
            effects: {
              clearAnalysisError: () => {
                setAnalysisError(null)
              },
              setAnalysisCancelled: () => {
                setAnalysisPhase("cancelled")
              },
            },
          })
          toast.message(t("toast.analysisCancelled"))
          return
        }
        const message = error instanceof StaleTranscriptError
          || (error instanceof Error && error.message.includes("video part changed while captions were loading"))
          ? t("transcript.sourceChangedBeforeCapture")
          : error instanceof Error ? error.message : t("toast.unknownAnalysisError")
        finalResumeAvailability.refresh({ kind: "analysis-failed" })
        workspaceController.publishAnalysisError({
          workspaceEpoch: requestedWorkspaceEpoch,
          currentLocalSourceId:transcriptController.getSnapshot().localSourceId,
          taskLocalSourceId:localSourceId,
          taskContentKey: taskSnapshot.contentKey,
          currentContentKey: liveOwner.current,
          effects: {
            publishAnalysisError: () => {
              setAnalysisError(message)
            },
            setAnalysisErrorPhase: () => {
              setAnalysisPhase("error")
            },
            markDisplayedAnalysisError: () => {
              setAnalysisView((current) => current ? { ...current, errorMessage: message } : null)
            },
          },
        })
        toast.error(message)
      } finally {
        admission?.release()
      }
    }

    void runTask()
  }, [videoTarget, ownsTarget, verifyDispatch, ownerKey, subjectTitle, standalone, localSourceId, readyForAnalysis, activeAnalysisTask, activeTabId, analysisController, analysisPresetId, analysisPresetWriter, analysisTaskController, askController, clearQaWorkspace, ensureConsent, ensureDatabaseAvailable, finalCheckpointLifecycle, prepareAnalysisInput, provider, publishCompleted, publishTranscript, refreshRecentAnalyses, reportDatabaseFailure, restoreQaConversation, t, transcriptController, videoContext, workspaceController])

  const handleCancelAnalysis = useCallback(() => {
    finalCheckpointLifecycle.invalidate()
    analysisTaskController.cancel()
  }, [analysisTaskController, finalCheckpointLifecycle])

  /**
   * Explicit Final-only resume.
   *
   * It is deliberately not a variant of `handleAnalyze`: that path starts by
   * invalidating the checkpoint and always runs a full analysis. Here the
   * checkpoint is the input, the source is re-collected and re-verified, and a
   * dedicated admission owns the task. A failure before the Final request costs
   * zero AI calls.
   */
  const handleResumeFinal = useCallback(async (choice?: FinalResumeChoice) => {
    const aiConsent = choice === "use-existing" ? null : await ensureConsent()
    if (choice !== "use-existing" && !aiConsent) return
    if (!ensureDatabaseAvailable()) return
    if (analysisPresetWriter.isPending()) return
    if (activeAnalysisTask) {
      toast.error(t("toast.anotherAnalysis"))
      return
    }
    if (!readyForAnalysis || !ownerKey || !subjectTitle || (!standalone && activeTabId === null)) {
      toast.error(t("toast.openSupportedPage"))
      return
    }
    if (!provider?.hasApiKey || !analysisEndpoint) {
      setActiveTab("settings")
      return
    }
    if (finalCheckpointLifecycle.controller.getMetadata().state !== "available") {
      toast.error(t("finalResume.toast.unavailable"))
      return
    }

    const requestedProvider = provider
    const requestedPreset = createAnalysisPresetSnapshot(analysisPresetId)
    type ResumeTaskSnapshot = Omit<AnalysisTaskSnapshot, "taskId" | "startedAt">
    const taskSnapshot: ResumeTaskSnapshot = {
      localSourceId,
      videoTarget: standalone ? undefined : videoTarget ?? undefined,
      sourceTabId: activeTabId,
      platform: videoContext.platform,
      videoId: videoContext.videoId,
      partId: videoContext.partId,
      contentKey: ownerKey,
      title: subjectTitle,
      author: videoContext.author,
      canonicalUrl: standalone ? null : videoContext.canonicalUrl ?? videoContext.url ?? null,
      displayedProvider: requestedProvider,
      providerProfileId: requestedProvider.id,
      providerBaseUrl: requestedProvider.baseUrl,
      providerModel: requestedProvider.model,
      generationTimeoutSec: requestedProvider.generationTimeoutSec ?? 600,
      analysisPresetId: requestedPreset.id,
      analysisPromptVersion: analysisPromptVersionForSource(ownerKey, requestedPreset.promptVersion),
    }
    const requestedWorkspaceEpoch = workspaceController.captureEpoch()
    finalResumeAvailability.setPhase(choice === "use-existing" ? "checking" : "resuming")

    const runResume = async () => {
      let admission: TaskAdmissionHandle | null = null
      let taskPromise: Promise<void> | null = null
      let settled: FinalResumeResult | null = null
      try {
        admission = await admitDestructiveTask({
          kind: "analysis",
          contentKey: taskSnapshot.contentKey,
          analysisRunId: destructiveWorkspaceRef.current.analysisRunId ?? undefined,
          phase: "loading-transcript",
        }, (taskId) => {
          taskPromise = analysisTaskController.start(
            taskSnapshot,
            async ({ taskId, signal, setPhase, setProgress }) => {
              const task = analysisTaskController.getSnapshot()
              if (!task || task.snapshot.taskId !== taskId) {
                throw new Error("Analysis task is no longer active.")
              }
              const ensureCheckpointOwnerCurrent = () => {
                if ((!standalone && (!videoTarget || !ownsTarget(videoTarget))) || !analysisTaskController.isCurrent(taskId)) {
                  throw new Error("Analysis task is no longer active.")
                }
                if (!workspaceController.isEpochCurrent(requestedWorkspaceEpoch)
                  || liveOwner.current !== taskSnapshot.contentKey
                  || transcriptController.getSnapshot().localSourceId !== localSourceId) {
                  throw new AnalysisAbortedError()
                }
              }
              const ensureTaskCurrent = () => {
                ensureCheckpointOwnerCurrent()
                if (signal.aborted) throw new AnalysisAbortedError()
              }

              const coordinator = createFinalResumeCoordinator({
                consentRevision: aiConsent?.revision,
                // F-02: readiness *and* identity come from the same live runtime
                // read. The frozen resume task only supplies what to compare
                // against, never what to report, so a video/part switch while
                // this resume waits can only fail closed. The coordinator calls
                // this once per real re-capture (admission, before the Final
                // request, before persistence), so it must stay uncached.
                readLiveSource: async () => {
                  const active = analysisTaskController.getSnapshot()
                  if (!active || active.snapshot.taskId !== taskId) {
                    throw new Error("Analysis task is no longer active.")
                  }
                  const current = videoContextRef.current
                  const source = isDocumentAnalysisSource(active.snapshot) ? await readBoundLocal(active.snapshot) : null
                  ensureTaskCurrent()
                  const doc = source && documentInfo(source.ownerKey, source.label)
                  // Throws FinalResumeSourceMismatchError on any divergence
                  // (tab, platform, video, part, content key) before returning.
                  const live = assertLiveSourceMatchesTask({
                    current: {
                      localSourceId:transcriptController.getSnapshot().localSourceId,
                      isReady: !!doc || current.isReady || !!(localSourceId && captureImportTarget(current, activeTabIdRef.current)),
                      sourceTabId: activeTabIdRef.current,
                      platform: current.platform,
                      videoId: current.videoId,
                      partId: current.partId,
                      contentKey: liveOwner.current,
                      title: doc?.title ?? current.title,
                    },
                    frozen: {
                      localSourceId,
                      sourceTabId: taskSnapshot.sourceTabId,
                      platform: taskSnapshot.platform,
                      videoId: taskSnapshot.videoId,
                      partId: taskSnapshot.partId,
                      contentKey: taskSnapshot.contentKey,
                      title: taskSnapshot.title,
                    },
                  })
                  if (live.platform === null) {
                    if (!doc) throw new StaleTranscriptError()
                    return { taskSnapshot: active.snapshot, sourceVideo: doc, workspaceEpoch: workspaceController.captureEpoch() }
                  }
                  const video: VideoInfo = {
                    platform: live.platform,
                    videoId: live.videoId,
                    partId: live.partId ?? undefined,
                    contentKey: live.contentKey,
                    title: live.title,
                    author: current.author,
                    // Only a duration captured for this exact content key may be
                    // reused. `finalCheckpointDurationRef` is written from the
                    // last real transcript acquisition and is keyed by content
                    // key, so a value recorded for another video or part can
                    // never leak into this resume's identity. When no trustworthy
                    // duration exists it stays null and the coordinator's strict
                    // checkpoint comparison decides.
                    durationSec: readFinalCheckpointDuration(live.contentKey),
                    thumbnailUrl: null,
                    canonicalUrl: current.canonicalUrl ?? current.url ?? null,
                  }
                  return {
                    taskSnapshot: active.snapshot,
                    sourceVideo: video,
                    workspaceEpoch: requestedWorkspaceEpoch,
                  }
                },
                loadTranscript: async (live) => {
                  if (localSourceId) {
                    const source = await readBoundLocal(task.snapshot)
                    ensureTaskCurrent()
                    return {localSourceId, transcript:{source:"manual", segments:source.cues},
                      fingerprint:source.fingerprint, capturedAt:new Date().toISOString()}
                  }
                  if (!live.sourceVideo.platform || taskSnapshot.sourceTabId === null) throw new StaleTranscriptError()
                  const result = await transcriptController.acquireForTask({
                    signal,
                    request: {
                      video: {
                        platform: live.sourceVideo.platform,
                        videoId: live.sourceVideo.videoId,
                        contentKey: live.sourceVideo.contentKey,
                        ...(live.sourceVideo.partId ? { partId: live.sourceVideo.partId } : {}),
                        title: live.sourceVideo.title,
                        author: live.sourceVideo.author,
                        canonicalUrl: live.sourceVideo.canonicalUrl,
                      },
                      videoTarget: taskSnapshot.videoTarget,
                      sourceTabId: taskSnapshot.sourceTabId,
                      cachedPartIdFallback: taskSnapshot.partId,
                    },
                    session: {
                      identity: transcriptIdentity?.platform ? transcriptIdentity : null,
                      segments: transcriptCues,
                      rawVtt,
                    },
                    forceReload: false,
                    isTaskCurrent: () => analysisTaskController.isCurrent(taskId) && !signal.aborted,
                  })
                  // The audit time of the transcript this resume actually used.
                  // An ordinary run records the moment captions were acquired,
                  // so the resume path must not substitute the save time; taken
                  // right here, between acquisition and finalization.
                  const capturedAt = new Date().toISOString()
                  ensureTaskCurrent()
                  const finalized = await transcriptController.prepareTaskFinalization({
                    result,
                    taskSource: task.snapshot,
                  })
                  ensureTaskCurrent()
                  return {
                    transcript: result.transcript,
                    fingerprint: finalized.transcriptFingerprint,
                    capturedAt,
                  }
                },
                resolveProvider: resolveAnalysisProvider,
                runWithProviderCredential: async (request, start) => {
                  await verifyDispatch(videoTarget)
                  return settingsStorage.withProviderCredential(request, key => {
                    ensureTaskCurrent()
                    return start(key)
                  }).catch(onDispatchError)
                },
                getAnalysisRunById: id => runDatabaseOperation(() => historyRepository.getAnalysisRunById(id)),
                getAnalysisCache: (cacheKey) => runDatabaseOperation(
                  () => historyRepository.getAnalysisCache(cacheKey),
                ),
                runFinalOnlyAnalysis: (options) => {
                  if (!isDatabaseReady(databaseAvailabilityRef.current)) {
                    throw new Error("Local database is unavailable.")
                  }
                  return runFinalOnlyAnalysis(options)
                },
                persistCompletedAnalysis: async (input) => {
                  const cacheKey = await computeAnalysisCacheKey({
                    localSourceId,
                    contentKey: input.taskSnapshot.contentKey,
                    transcriptFingerprint: input.transcriptFingerprint,
                    providerProfileId: input.taskSnapshot.providerProfileId,
                    baseUrl: input.taskSnapshot.providerBaseUrl,
                    model: input.taskSnapshot.providerModel,
                    promptVersion: input.taskSnapshot.analysisPromptVersion,
                  })
                  const result = await analysisController.persistCompletedAnalysis({
                    ensureTaskCurrent:input.ensureTaskCurrent,
                    taskSnapshot: input.taskSnapshot,
                    sourceVideo: input.sourceVideo,
                    transcript: input.transcript,
                    transcriptFingerprint: input.transcriptFingerprint,
                    analysis: input.analysis,
                    cacheKey,
                    analysisPromptVersion: input.taskSnapshot.analysisPromptVersion,
                    // The real transcript acquisition time carried by the
                    // coordinator, never the save time: an ordinary run records
                    // the capture moment, so a resumed write must match it.
                    transcriptCapturedAt: input.transcriptCapturedAt,
                    taskStartedAt: input.taskStartedAt,
                    completedAt: input.completedAt,
                    analysisRunId: input.analysisRunId,
                    transcriptSnapshotId: input.transcriptSnapshotId,
                  })
                  return { analysisRunId: result.analysisRunId }
                },
              })

              settled = await coordinator.resume({
                choice,
                taskSnapshot: task.snapshot,
                workspaceEpoch: requestedWorkspaceEpoch,
                signal,
                setPhase,
                onProgress: setProgress,
                ensureTaskCurrent,
                ensureCheckpointOwnerCurrent,
                checkpoint: finalCheckpointLifecycle.controller,
                checkpointMetadata: () => finalCheckpointLifecycle.controller.getMetadata(),
              })
              finalResumeAvailability.refresh({ kind: "resume-settled" })
            },
            { taskId },
          )
        })
        await taskPromise
      } catch (error) {
        const message = error instanceof Error ? error.message : t("toast.unknownAnalysisError")
        toast.error(message)
      } finally {
        admission?.release()
      }

      const outcome = settled
      finalResumeAvailability.setPhase("available")
      if (!outcome) return
      switch (outcome.kind) {
        case "completed":
        case "cached": {
          await workspaceController.publishAnalysisResult({
            workspaceEpoch: requestedWorkspaceEpoch,
            currentLocalSourceId:transcriptController.getSnapshot().localSourceId,
            taskLocalSourceId:localSourceId,
            taskContentKey: taskSnapshot.contentKey,
            currentContentKey: liveOwner.current,
            effects: {
              publishAnalysis: () => publishCompleted(outcome.publication),
              setAnalysisCompleted: () => setAnalysisPhase("completed"),
              restoreQaConversation: async (input) => {
                await restoreQaConversation(
                  outcome.publication.contentKey,
                  outcome.publication.analysisRunId,
                  workspaceController.captureLoadGeneration(),
                  outcome.publication.transcriptFingerprint,
                  input.isCurrent,
                )
              },
            },
          })
          await refreshRecentAnalyses()
          setAnalysisError(null)
          toast.success(outcome.kind === "cached"
            ? t("finalResume.toast.cached")
            : t("finalResume.toast.completed", { title: taskSnapshot.title }))
          return
        }
        case "cache-miss":
          toast.error(t("finalResume.toast.cacheMiss"))
          return
        case "choice-required":
          finalResumeAvailability.refresh({ kind: outcome.kind })
          return
        case "final-retryable":
          finalResumeAvailability.refresh({ kind: "retryable" })
          toast.error(t("finalResume.toast.retryable", {
            status: outcome.error instanceof OpenAICompatibleClientError
              ? (outcome.error.status ?? 0)
              : 0,
          }))
          return
        case "cancelled":
          finalResumeAvailability.refresh({ kind: "cancelled" })
          workspaceController.publishAnalysisCancelled({
            workspaceEpoch: requestedWorkspaceEpoch,
            currentLocalSourceId:transcriptController.getSnapshot().localSourceId,
            taskLocalSourceId:localSourceId,
            taskContentKey: taskSnapshot.contentKey,
            currentContentKey: liveOwner.current,
            effects: {
              clearAnalysisError: () => setAnalysisError(null),
              setAnalysisCancelled: () => setAnalysisPhase("cancelled"),
            },
          })
          toast.message(t("finalResume.toast.cancelled"))
          return
        case "persistence-failed":
          toast.error(t("finalResume.toast.persistence", {
            error: outcome.error instanceof Error ? outcome.error.message : t("toast.unknownAnalysisError"),
          }))
          return
        case "structured-output-failed":
          finalResumeAvailability.refresh({ kind: "structured" })
          toast.error(t("finalResume.toast.structured"))
          return
        case "fatal-failure":
          finalResumeAvailability.refresh({ kind: "fatal" })
          toast.error(t("finalResume.toast.fatal", {
            error: outcome.error instanceof Error ? outcome.error.message : t("toast.unknownAnalysisError"),
          }))
          return
        default:
          finalResumeAvailability.refresh({ kind: outcome.kind })
          toast.error(t("finalResume.toast.unavailable"))
      }
    }

    void runResume()
  }, [videoTarget, ownsTarget, verifyDispatch, ownerKey, subjectTitle, standalone, localSourceId, readyForAnalysis, readBoundLocal, activeAnalysisTask, activeTabId, analysisController, analysisPresetId, analysisPresetWriter, analysisTaskController, ensureConsent, ensureDatabaseAvailable, finalCheckpointLifecycle, finalResumeAvailability, provider, publishCompleted, rawVtt, refreshRecentAnalyses, reportDatabaseFailure, restoreQaConversation, t, transcriptController, transcriptCues, transcriptIdentity, videoContext, workspaceController])

  const switchMode = useCallback((documentMode: boolean) => {
    searchOpenerRef.current?.cancel()
    resetSource()
    pauseVideo(documentMode)
    setStandalone(documentMode)
    setActiveTab("transcript")
    if (!documentMode) void refreshCurrentVideo()
  }, [resetSource, pauseVideo, refreshCurrentVideo, setActiveTab])

  const openDocument = useCallback(async (key: string, sourceId: string, runId?: string) => {
    if (!isDocumentKey(key)) return
    switchMode(true)
    const tabSequence = tabSelectionSeqRef.current
    const generation = workspaceController.beginLoadGeneration()
    const display = workspaceController.getDisplayGeneration()
    const current = () => workspaceController.isLoadGenerationCurrent(generation)
    try {
      const source = await localTranscripts.get(key, sourceId)
      if (!current()) return
      if (runId) {
        const restored = await loadSavedAnalysisRun(runId, generation, display, source)
        if (!current()) return
        if (!restored) throw new Error("Missing document evidence")
        if (tabSequence === tabSelectionSeqRef.current) setActiveTab("overview")
      } else {
        showLocal(source)
      }
    } catch {
      if (current()) {
        resetSource()
        setSourceError(true)
        toast.error(documentUnavailable)
      }
    }
  }, [switchMode, workspaceController, loadSavedAnalysisRun, setActiveTab, showLocal, resetSource, documentUnavailable])

  const openLocal = useCallback(async (videoId: string, ownerKey: string, sourceId: string) => {
    if (parseContentKey(ownerKey)?.videoId !== videoId) {
      toast.error(unavailable)
      return
    }
    resetSource()
    const generation = workspaceController.beginLoadGeneration()
    try {
      const source = await localTranscripts.get(ownerKey, sourceId)
      if (!workspaceController.isLoadGenerationCurrent(generation)) return
      showLocal(source)
      pauseVideo(false)
      setStandalone(false)
      setRecord(true)
      setActiveTab("transcript")
    } catch {
      if (workspaceController.isLoadGenerationCurrent(generation)) toast.error(unavailable)
    }
  }, [resetSource, showLocal, workspaceController, setActiveTab, unavailable, pauseVideo])

  const handleOpenSavedAnalysis = useCallback(async (
    videoId: string,
    contentKey?: string,
    analysisRunId?: string,
  ) => {
    if (!ensureDatabaseAvailable()) return null
    // Resolve the saved content identity before any workspace side effect.
    // The content-key restore clears the displayed analysis before it can
    // report that nothing matched, so an unparsable key has to be rejected
    // here: returning now leaves the current analysis, transcript and Ask
    // workspace exactly as they were. A run id always wins, mirroring the
    // branch priority below, so a malformed key never blocks that restore.
    let savedIdentity: ContentKeyHistoryIdentity | null = null
    if (!analysisRunId && contentKey) {
      savedIdentity = historyContextIdentityFromContentKey(contentKey)
      if (!savedIdentity) return null
    }
    resetSource()
    const generation = workspaceController.beginLoadGeneration()
    // Ownership of the displayed analysis, captured before any await. A
    // competing analysis publication replaces the displayed analysis without
    // starting a workspace load, so the load generation alone cannot see it.
    const displayGeneration = workspaceController.getDisplayGeneration()
    let restored: WorkspaceRestoredAnalysisIdentity | null = null
    try {
      if (analysisRunId) {
        restored = await loadSavedAnalysisRun(analysisRunId, generation, displayGeneration)
      } else if (contentKey && savedIdentity) {
        const current = videoContextRef.current
        restored = await loadSavedAnalysisForContext({
          ...current,
          videoId,
          contentKey,
          platform: savedIdentity.platform,
          partId: savedIdentity.partId,
        }, generation, displayGeneration)
      } else {
        restored = await loadSavedAnalysis(videoId, generation, displayGeneration)
      }
    } catch (error) {
      if (workspaceController.isLoadGenerationCurrent(generation)) {
        toast.error(t("database.unavailable"))
      }
      return null
    }
    // A finished restore is not proof that this request is still current: the
    // publication boundary permits a newer load to start while an older one is
    // awaiting its QA restore, and does not roll back. Commit the displayed
    // selection only when the captured generation is still current, and keep
    // that check and the update in one synchronous segment.
    const committed = commitRestoredDisplaySelection({
      generation,
      displayGeneration,
      restored,
      effects: {
        isLoadGenerationCurrent: (value) => workspaceController.isLoadGenerationCurrent(value),
        readDisplayedAnalysis: () => workspaceController.getDisplaySelection().analysis,
        readDisplayGeneration: () => workspaceController.getDisplayGeneration(),
        readSelectedQaThreadId: () => workspaceController.getDisplaySelection().qaThreadId,
        syncDisplaySelection: (selection) => workspaceController.syncDisplaySelection(selection),
      },
    })

    if (!committed) return null
    pauseVideo(false)
    setStandalone(false)
    setRecord(true)

    toast.success(t("toast.loadedHistory"))
    return committed
  }, [resetSource, ensureDatabaseAvailable, loadSavedAnalysis, loadSavedAnalysisForContext, loadSavedAnalysisRun, reportDatabaseFailure, t, transcriptController, workspaceController, pauseVideo])

  const hasActiveTaskForContent = useCallback((contentKey?: string) => {
    if (!contentKey) return false
    return activeAnalysisTask?.snapshot.contentKey === contentKey
      || activeAskTask?.snapshot.contentKey === contentKey
  }, [activeAnalysisTask, activeAskTask])

  const allowSwitch = useCallback(() => !((activeAnalysisTask && activeAnalysisTask.phase !== "cancelling") ||
    (activeAskTask && activeAskTask.phase !== "cancelling") || isTranscriptLoading) ||
    window.confirm(zh ? "取消进行中的任务并切换字幕？" : "Cancel active tasks and switch subtitles?"),
  [activeAnalysisTask, activeAskTask, isTranscriptLoading, zh])

  const handleDeleteAnalysis = useCallback(async (item: RecentAnalysisListItem) => {
    if (!ensureDatabaseAvailable()) return
    if (!item.analysisRunId) return
    if (hasActiveTaskForContent(item.contentKey)) {
      toast.error(t("history.cancelFirst"))
      return
    }
    if (!window.confirm(`${t("history.deleteAnalysis")}\n\n${item.title}`)) return
    try {
      const mutation = await historyController.deleteAnalysisRun({
        analysisRunId: item.analysisRunId,
        contentKey: item.contentKey,
      })
      await applyMutation(mutation)
      toast.success(t("history.deleted"))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("history.deleteFailed"))
    }
  }, [applyMutation, ensureDatabaseAvailable, hasActiveTaskForContent, historyController, reportDatabaseFailure, t])

  const handleDeleteVideo = useCallback(async (item: RecentAnalysisListItem) => {
    if (!ensureDatabaseAvailable()) return
    if (!item.contentKey) return
    if (hasActiveTaskForContent(item.contentKey)) {
      toast.error(t("history.cancelFirst"))
      return
    }
    if (!window.confirm(`${t("history.deleteVideo")}\n\n${item.title}`)) return
    try {
      const count = await db.localTranscripts.where("ownerKey").equals(item.contentKey).count()
      if (!window.confirm(t("history.deleteVideoDetail", {title:item.title, owner:item.contentKey, count}))) return
      const mutation = await historyController.deleteVideoData({ contentKey: item.contentKey })
      await applyMutation(mutation)
      toast.success(t("history.allDeleted"))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("history.videoDeleteFailed"))
    }
  }, [applyMutation, ensureDatabaseAvailable, hasActiveTaskForContent, historyController, reportDatabaseFailure, t])

  useEffect(() => {
    if (isBootstrapping || (videoContext.contentKey && sources === undefined)) return
    const adapter = createPendingHistoryOpenAdapter({
      onOpen: async (payload) => {
        if (!allowSwitch()) return
        if (payload.videoId === null) {
          if (payload.localSourceId && payload.contentKey) await openDocument(payload.contentKey, payload.localSourceId, payload.analysisRunId)
          return
        }
        if (payload.localSourceId && payload.contentKey) return openLocal(payload.videoId, payload.contentKey, payload.localSourceId)
        if (!await handleOpenSavedAnalysis(payload.videoId, payload.contentKey, payload.analysisRunId)) {
          throw new Error("Saved history is unavailable")
        }
        setActiveTab("overview")
      },
      onError: () => toast.error(t("history.loadFailed")),
    })

    adapter.start()

    return () => adapter.stop()
  }, [handleOpenSavedAnalysis, openLocal, openDocument, isBootstrapping, videoContext.contentKey, sources, setActiveTab, allowSwitch, t])

  const handleAsk = useCallback(async (options: AskRequestOptions = {}) => {
    const aiConsent = await ensureConsent()
    if (!aiConsent) return
    const selectedProviderId = options.providerId ?? selectedAskProvider?.id ?? ""
    const selectedModel = (options.model ?? selectedAskModel).trim()
    const selectedProvider = askProviders.find((item) => item.id === selectedProviderId)
      ?? (selectedAskProvider?.id === selectedProviderId ? selectedAskProvider : null)
    if (!selectedProvider?.hasApiKey || !displayedEndpoint(selectedProvider) || !selectedModel) return
    const selectionIsCurrent = () => {
      const current = askProviderSelectionRef.current
      return current.providerId === selectedProviderId
        && current.model.trim() === selectedModel
    }
    if (!ensureDatabaseAvailable()) return
    if (askStartLockRef.current || activeAskTask) {
      toast.message(t("toast.anotherAsk"))
      return
    }
    if (!analysisView || (localSourceId && !localReady)) return
    const askTarget = standalone || record ? null : videoTarget
    if (!standalone && !record && (!askTarget || !ownsTarget(askTarget) || videoContext.contentKey !== analysisView.contentKey)) return
    const submittedQuestion = options.question ?? askQuestion.trim()
    const preflightAskGeneration = askController.captureExecutionGeneration()
    if (isTranscriptLoading || isAnalysisFetching || isAnalysisBusy) {
      const message = t("toast.transcriptStillLoading")
      setAskError(message)
      toast.error(message)
      return
    }
    const requestedTranscriptLoadGeneration = transcriptController.captureLoadEpoch()
    let requestIdentity: Awaited<ReturnType<typeof askController.prepareExecutionTranscriptIdentity>>
    try {
      if (localSourceId) {
        const run = analysisView.analysisRunId && await historyRepository.getSavedAnalysisRunById(analysisView.analysisRunId)
        if (!run || run.analysisRun.localSourceId !== localSourceId || !run.transcript
          || run.transcript.fingerprint !== analysisView.transcriptFingerprint) throw new Error(unavailable)
      }
      requestIdentity = await askController.prepareExecutionTranscriptIdentity({
        currentLocalSourceId:localSourceId, analysisLocalSourceId:analysisView.localSourceId,
        analysisFingerprint: analysisView.transcriptFingerprint,
        currentFingerprint: currentTranscriptFingerprintRef.current,
        transcriptCues,
        contentMatches: transcriptIdentity?.contentKey === analysisView.contentKey,
      })
    } catch (error) {
      const message = error instanceof AnalysisInputBudgetExceededError
        ? error instanceof AskRepairInputBudgetExceededError
          ? t("ask.repairBudgetExceeded")
          : t("ask.budgetExceeded")
        : error instanceof AskTimeRangeError
          ? t("ask.timeRangeUnavailable")
          : error instanceof Error ? error.message : t("toast.unknownAskError")
      setAskError(message)
      toast.error(message)
      return
    }
    if (!transcriptController.isLoadEpochCurrent(requestedTranscriptLoadGeneration)) {
      const message = t("toast.transcriptChangedWhileLoading")
      setAskError(message)
      toast.error(message)
      return
    }
    if (
      !askController.isExecutionGenerationCurrent(preflightAskGeneration)
      || !selectionIsCurrent()
    ) return
    if (!requestIdentity.ok) {
      const message = "reason" in requestIdentity && requestIdentity.reason === "transcript-mismatch"
        ? t("ask.transcriptChangedHint")
        : t("ask.loadCurrentTranscriptHint")
      setAskError(message)
      toast.error(message)
      return
    }
    const actualTranscriptFingerprint = requestIdentity.transcriptFingerprint
    setTranscriptFingerprint(actualTranscriptFingerprint)
    const requestedContentKey = analysisView.contentKey
    const requestedAnalysisRunId = analysisView.analysisRunId ?? "legacy"
    const requestedTranscriptFingerprint = actualTranscriptFingerprint
    if (askStartLockRef.current || activeAskTask) {
      toast.message(t("toast.anotherAsk"))
      return
    }
    pendingAskOperationRef.current = {
      kind: "ask",
      contentKey: requestedContentKey,
      analysisRunId: requestedAnalysisRunId,
      phase: "preparing",
    }
    const requestedThreadId = options.newConversation
      ? null
      : qaThreadId ?? workspaceController.getDisplaySelection().qaThreadId
    const generation = askController.beginExecutionGeneration()
    let requestThreadId = requestedThreadId
    const isCurrentAsk = () => {
      const currentSelection = workspaceController.getDisplaySelection()

      return (
        (!askTarget || ownsTarget(askTarget))
        && askController.isExecutionGenerationCurrent(generation)
        && selectionIsCurrent()
        && matchesAskRequestWorkspaceIdentity({
          localSourceId,
          contentKey: requestedContentKey,
          analysisRunId: requestedAnalysisRunId,
          threadId: requestThreadId,
          transcriptFingerprint: requestedTranscriptFingerprint,
        }, {
          localSourceId:transcriptController.getSnapshot().localSourceId,
          contentKey: currentSelection.analysis?.contentKey ?? null,
          analysisRunId: currentSelection.analysis?.analysisRunId ?? "legacy",
          threadId: currentSelection.qaThreadId,
          transcriptFingerprint: currentTranscriptFingerprintRef.current,
        })
        && transcriptController.isLoadEpochCurrent(requestedTranscriptLoadGeneration)
      )
    }

    setAskError(null)
    askStartLockRef.current = true
    let admission: TaskAdmissionHandle | null = null
    let askSignal: AbortSignal | null = null
    try {
      admission = await admitDestructiveTask({
        kind: "ask",
        contentKey: requestedContentKey,
        analysisRunId: requestedAnalysisRunId,
        phase: "preparing",
      }, () => {})
      const preparedThread = await askController.prepareExecutionThread({
        consentRevision: aiConsent.revision,
        localSourceId,
        requestedThreadId: requestThreadId,
        contentKey: requestedContentKey,
        analysisRunId: requestedAnalysisRunId,
        transcriptFingerprint: requestedTranscriptFingerprint,
        platform: analysisView.platform,
        videoId: analysisView.videoId,
        partId: analysisView.partId,
        question: submittedQuestion,
        selectedProviderId,
        displayedProvider: selectedProvider,
        selectedModel,
        providerMigrationConsent: options.providerMigrationConsent,
        credentialDestinationConsent: options.credentialDestinationConsent,
        isCurrent: isCurrentAsk,
      })
      if (preparedThread.kind === "stale") return
      if (preparedThread.kind === "provider-changed") {
        await refreshAfterChange()
        return
      }
      if (preparedThread.kind === "provider-mismatch") {
        setPendingAskProviderConsent({
          kind: "thread",
          currentProvider: preparedThread.currentProvider,
          sourceBaseUrl: preparedThread.thread.providerBaseUrl,
          targetBaseUrl: preparedThread.currentProvider.baseUrl,
          consent: preparedThread.consent,
          question: submittedQuestion,
          providerId: selectedProviderId,
          model: selectedModel,
        })
        return
      }
      if (preparedThread.kind === "credential-mismatch") {
        setPendingAskProviderConsent({
          kind: "credential",
          currentProvider: preparedThread.currentProvider,
          sourceBaseUrl: preparedThread.consent.sourceBaseUrl,
          targetBaseUrl: preparedThread.consent.targetBaseUrl,
          consent: preparedThread.consent,
          question: submittedQuestion,
          providerId: selectedProviderId,
          model: selectedModel,
        })
        return
      }
      const { thread, providerRequest: frozenProviderRequest } = preparedThread
      if (preparedThread.created) {
        requestThreadId = thread.id
        workspaceController.setSelectedQaThreadId(thread.id)
        setQaThreadId(thread.id)
        setQaThreads((current) => [thread, ...current.filter((item) => item.id !== thread.id)])
      }
      if (!isCurrentAsk()) return

      const { conversationHistory, userMessage } = await askController.prepareExecutionTurn({
        consentRevision: aiConsent.revision,
        localSourceId, isCurrent:isCurrentAsk,
        threadId: thread.id,
        question: submittedQuestion,
      })
      setAskQuestion("")
      if (isCurrentAsk()) {
        setQaMessages((current) => [...current.filter((message) => message.id !== userMessage.id), userMessage])
      }
      const {
        qaCacheKey,
        taskSnapshot,
        providerRequest: taskProviderRequest,
        taskAnalysis,
        taskTranscriptCues,
        taskConversationHistory,
      } = await askController.prepareExecutionTaskInput({
        localSourceId,
        thread,
        requestedContentKey,
        requestedAnalysisRunId,
        question: submittedQuestion,
        providerRequest: frozenProviderRequest,
        platform: analysisView.platform,
        videoId: analysisView.videoId,
        partId: analysisView.partId,
        videoTitle: isDocumentKey(analysisView.contentKey) ? null : analysisView.title,
        analysis: analysisView.analysis,
        transcriptCues,
        conversationHistory,
      })
      if (!isCurrentAsk() || !ensureDatabaseAvailable()) return
      const taskPromise = askTaskController.start(taskSnapshot, async ({ taskId, signal, setPhase }) => {
        askSignal = signal
        const { answer, assistantMessage } = await askController.runExecutionTask({
          consentRevision: aiConsent.revision,
          qaCacheKey,
          taskSnapshot,
          providerRequest: taskProviderRequest,
          taskAnalysis,
          taskTranscriptCues,
          taskConversationHistory,
          signal,
          verifyDispatch: () => verifyDispatch(askTarget),
          isTaskCurrent: () => (!askTarget || ownsTarget(askTarget)) && askTaskController.isCurrent(taskId) && (!localSourceId || isCurrentAsk()),
          setPhase,
        })
        // Read the live displayed identity at completion time, never the
        // startup-time state: the user may have switched away from this video
        // and back. The exact immutable task identity (not the workspace epoch)
        // decides whether this result may touch the current Ask UI.
        const currentSelection = workspaceController.getDisplaySelection()
        workspaceController.publishAskResult({
          requested: {
            localSourceId:taskSnapshot.localSourceId,
            contentKey: taskSnapshot.contentKey,
            analysisRunId: taskSnapshot.analysisRunId,
            threadId: taskSnapshot.threadId,
            transcriptFingerprint: taskSnapshot.transcriptFingerprint,
          },
          current: {
            localSourceId:transcriptController.getSnapshot().localSourceId,
          contentKey: currentSelection.analysis?.contentKey ?? null,
            analysisRunId: currentSelection.analysis?.analysisRunId ?? "legacy",
            threadId: currentSelection.qaThreadId,
            transcriptFingerprint: currentTranscriptFingerprintRef.current,
          },
          effects: {
            publishAssistantMessage: () => {
              setQaMessages((current) => [...current, assistantMessage])
            },
            publishAnswer: () => {
              setAskAnswer(answer)
            },
          },
        })
      }, { taskId: admission.taskId })
      await taskPromise
    } catch (error) {
      const wasCancelled = askSignal?.aborted
      if (wasCancelled) {
        toast.message(t("toast.askCancelled"))
        return
      }
      const message = error instanceof AnalysisInputBudgetExceededError
        ? error instanceof AskRepairInputBudgetExceededError
          ? t("ask.repairBudgetExceeded")
          : t("ask.budgetExceeded")
        : error instanceof AskTimeRangeError
          ? t("ask.timeRangeUnavailable")
          : error instanceof Error ? error.message : t("toast.unknownAskError")
      if (!isCurrentAsk()) return
      setAskError(message)
      toast.error(message)
    } finally {
      admission?.release()
      pendingAskOperationRef.current = null
      askStartLockRef.current = false
    }
  }, [videoTarget, verifyDispatch, ownsTarget, videoContext.contentKey, standalone, record, localSourceId, localReady, unavailable, activeAskTask, analysisView, askController, refreshAfterChange, askProviders, askQuestion, askTaskController, ensureConsent, ensureDatabaseAvailable, isAnalysisBusy, isAnalysisFetching, isTranscriptLoading, qaThreadId, reportDatabaseFailure, selectedAskModel, selectedAskProvider, setTranscriptFingerprint, t, transcriptController, transcriptCues, transcriptIdentity, workspaceController])

  const handleContinueWithAskProvider = useCallback(() => {
    const pending = pendingAskProviderConsent
    if (!pending) return

    setPendingAskProviderConsent(null)
    void handleAsk({
      question: pending.question,
      providerId: pending.providerId,
      model: pending.model,
      ...(pending.kind === "thread"
        ? { providerMigrationConsent: pending.consent }
        : { credentialDestinationConsent: pending.consent }),
    })
  }, [handleAsk, pendingAskProviderConsent])

  const handleStartNewConversationFromConsent = useCallback(() => {
    const pending = pendingAskProviderConsent
    if (!pending || pending.kind !== "thread") return

    setPendingAskProviderConsent(null)
    workspaceController.setSelectedQaThreadId(null)
    setQaThreadId(null)
    setQaMessages([])
    setAskAnswer(null)
    setAskError(null)
    void handleAsk({
      newConversation: true,
      question: pending.question,
      providerId: pending.providerId,
      model: pending.model,
    })
  }, [handleAsk, pendingAskProviderConsent, workspaceController])

  const handleCancelAskProviderConsent = useCallback(() => {
    setPendingAskProviderConsent(null)
  }, [])

  const handleCancelAsk = useCallback(() => {
    askTaskController.cancel()
  }, [askTaskController])

  const handleNewQaChat = useCallback(() => {
    if (isAsking) return
    setPendingAskProviderConsent(null)
    askController.invalidateExecutionGeneration()
    askController.invalidateThreadLoadGeneration()
    workspaceController.setSelectedQaThreadId(null)
    setQaThreadId(null)
    setQaMessages([])
    setAskAnswer(null)
    setAskQuestion("")
    setAskError(null)
  }, [askController, isAsking, workspaceController])

  const handleOpenQaThread = useCallback(async (threadId: string) => {
    if (!ensureDatabaseAvailable()) return
    if (isAsking || isTranscriptLoading || isAnalysisFetching || isAnalysisBusy) return
    setPendingAskProviderConsent(null)
    try {
    const requestedContentKey = analysisView?.contentKey
    const requestedAnalysisRunId = analysisView?.analysisRunId ?? "legacy"
    const requestedTranscriptFingerprint = await askController.resolveOpenThreadTranscriptFingerprint({
      currentFingerprint: currentTranscriptFingerprintRef.current,
      transcriptCues,
    })
    const requestedTranscriptLoadGeneration = transcriptController.captureLoadEpoch()
    askController.invalidateExecutionGeneration()
    const generation = askController.beginThreadLoadGeneration()
    const isCurrent = () => {
      const currentSelection = workspaceController.getDisplaySelection()

      return (
        askController.isThreadLoadGenerationCurrent(generation)
        && transcriptController.isLoadEpochCurrent(requestedTranscriptLoadGeneration)
        && (currentSelection.analysis?.contentKey ?? null) === requestedContentKey
        && (currentSelection.analysis?.analysisRunId ?? "legacy") === requestedAnalysisRunId
        && currentTranscriptFingerprintRef.current === requestedTranscriptFingerprint
      )
    }
    const result = await askController.openThread({
        localSourceId,
      threadId,
      contentKey: requestedContentKey,
      analysisRunId: requestedAnalysisRunId,
      transcriptFingerprint: requestedTranscriptFingerprint,
      isCurrent,
    })
    if (result.kind !== "ready" || !isCurrent()) return
    workspaceController.setSelectedQaThreadId(threadId)
    setQaThreadId(threadId)
    setQaMessages(result.thread.messages)
    setAskQuestion("")
    setAskAnswer(result.thread.answer)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("database.unavailable"))
    }
  }, [localSourceId, analysisView, askController, ensureDatabaseAvailable, isAnalysisBusy, isAnalysisFetching, isAsking, isTranscriptLoading, reportDatabaseFailure, t, transcriptController, transcriptCues, workspaceController])

  const handleDeleteQaThread = useCallback(async (threadId: string) => {
    if (!ensureDatabaseAvailable()) return
    if (isAsking) return
    try {
      await askController.deleteThread({ threadId })
      setQaThreads((current) => current.filter((thread) => thread.id !== threadId))
      if (
        qaThreadId === threadId
        || workspaceController.getDisplaySelection().qaThreadId === threadId
      ) handleNewQaChat()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("database.unavailable"))
    }
  }, [askController, ensureDatabaseAvailable, handleNewQaChat, isAsking, qaThreadId, reportDatabaseFailure, t, workspaceController])

  const jumpWithIdentity = useCallback(async (
    identity: VideoIdentity | null,
    timestampSeconds: number,
    openVideo = false,
  ) => {
    const outcome = await navigateToTimestamp({
      identity,
      timestampSeconds,
      navigate: (video, seconds) => jumpToTimestamp(video, seconds, openVideo),
    })
    switch (outcome.kind) {
      case "missing-identity":
        toast.error(t("toast.noVideoContext"))
        break
      case "jumped-active":
        toast.success(t("runtime.jumpedActive", { timestamp: formatTimestamp(timestampSeconds) }))
        break
      case "opened-new-tab":
        toast.success(t("runtime.openedVideoAt", { timestamp: formatTimestamp(timestampSeconds) }))
        break
      case "runtime-failure":
        toast.error(outcome.error)
        break
    }

    // The Search opener needs the real outcome to clear a pending cross-video
    // request when navigation could not reach the target.
    return outcome
  }, [jumpToTimestamp, t])

  /**
   * Latest Search effects. The opener is created once and always forwards to
   * this ref, so a re-render with fresh callbacks never strands it.
   */
  const searchOpeningEffectsRef = useRef<SearchOpenerEffects | null>(null)
  searchOpeningEffectsRef.current = {
    readCurrentContentKey: () => videoContextRef.current.contentKey,
    readDisplayedAnalysis: () => workspaceController.getDisplaySelection().analysis,
    readCurrentTranscriptFingerprint: () => currentTranscriptFingerprintRef.current,
    restoreAnalysis: (input) => handleOpenSavedAnalysis(
      input.videoId,
      input.contentKey,
      input.analysisRunId,
    ),
    openThread: (input) => {
      askController.invalidateExecutionGeneration()
      return askController.openThread({...input,localSourceId:transcriptController.getSnapshot().localSourceId})
    },
    publishThread: (input) => {
      workspaceController.setSelectedQaThreadId(input.threadId)
      setQaThreadId(input.threadId)
      setQaMessages(input.thread.messages)
      setAskQuestion("")
      setAskAnswer(input.thread.answer)
    },
    jump: (identity, timestampSeconds) => jumpWithIdentity(identity, timestampSeconds, true),
    showSurface: (surface, timestampSeconds) => {
      if (surface === "ask") {
        setActiveTab("ask")
        return
      }

      setActiveTab(surface)

      if (surface === "transcript") setTranscriptFocusTimestamp(timestampSeconds)
    },
  }

  const searchOpenerRef = useRef<SearchOpener | null>(null)
  if (!searchOpenerRef.current) {
    const current = () => searchOpeningEffectsRef.current as SearchOpenerEffects

    searchOpenerRef.current = createSearchOpener({
      readCurrentContentKey: () => current().readCurrentContentKey(),
      readDisplayedAnalysis: () => current().readDisplayedAnalysis(),
      readCurrentTranscriptFingerprint: () => current().readCurrentTranscriptFingerprint(),
      restoreAnalysis: (input) => current().restoreAnalysis(input),
      openThread: (input) => current().openThread(input),
      publishThread: (input) => current().publishThread(input),
      jump: (identity, timestampSeconds) => current().jump(identity, timestampSeconds),
      showSurface: (surface, timestampSeconds) => current().showSurface(surface, timestampSeconds),
    })
  }

  const [searchDebounceState, setSearchDebounceState] = useState<SearchDebounceState>({
    isPending: false,
    isComposing: false,
  })
  const searchDebounceRef = useRef<ReturnType<typeof createSearchDebounceController> | null>(null)
  if (!searchDebounceRef.current) {
    searchDebounceRef.current = createSearchDebounceController({
      canSearch: () => activeTabRef.current === "search" && isDatabaseReady(databaseAvailabilityRef.current),
      onRunSearch: async (query) => {
        if (!ensureDatabaseAvailable()) return
        await searchController.search({
          query,
          runtime: searchRuntimeRef.current,
        })
      },
      onClearResults: () => {
        searchController.clearResults()
      },
      onStateChange: setSearchDebounceState,
    })
  }
  const searchDebounce = searchDebounceRef.current

  useEffect(() => () => searchDebounce.dispose(), [searchDebounce])

  const handleSearchQueryChange = useCallback((query: string) => {
    searchController.setQuery(query)
    searchDebounce.onQueryChange(query)
  }, [searchController, searchDebounce])

  const handleSearchCompositionChange = useCallback((composing: boolean) => {
    searchDebounce.setComposing(composing)
  }, [searchDebounce])

  const handleSearchClear = useCallback(() => {
    searchDebounce.cancel({ resetComposing: true })
    searchController.setQuery("")
    searchDebounce.onQueryChange("")
  }, [searchController, searchDebounce])

  const handleSearchSubmit = useCallback(async () => {
    searchDebounce.onImmediateSubmit()
    if (!ensureDatabaseAvailable()) return
    await searchController.search({
      query: searchController.getSnapshot().query,
      runtime: searchRuntimeRef.current,
    })
  }, [ensureDatabaseAvailable, searchController, searchDebounce])

  const handleOpenSearchResult = useCallback(async (result: SearchResult) => {
    if (!ensureDatabaseAvailable()) return
    if (standalone) {
      toast.info(zh ? "请先返回视频模式，再打开视频搜索结果。" : "Return to video mode to open video search results.")
      return
    }
    try {
      await searchOpenerRef.current?.open(result)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("database.unavailable"))
    }
  }, [ensureDatabaseAvailable, standalone, zh, t])

  useEffect(() => {
    // A pending cross-video request only resumes once the runtime bridge owns
    // the exact contentKey it was queued for.
    if (!isDatabaseReady(databaseAvailability.status)) return
    const failureGeneration = databaseAvailabilityController.captureFailureGeneration()
    void searchOpenerRef.current?.notifyRuntimeContent(videoContext.contentKey).catch((error: unknown) => {
      reportDatabaseFailure(error, failureGeneration)
    })
  }, [databaseAvailability.status, databaseAvailabilityController, reportDatabaseFailure, videoContext.contentKey])

  useEffect(() => {
    if (activeTab !== "search") {
      searchDebounce.cancel({ resetComposing: true })
      return
    }
    searchDebounce.cancel()
    // The active content identity is part of this effect's inputs: a video or
    // Bilibili part switch must recompute the current-video row for the new
    // exact contentKey instead of leaving the previous runtime's hit visible.
    // A null identity is a real state (navigation, unsupported page) and must
    // also refresh, so it drops the stale current-video row while keeping the
    // query and the global results.
    if (!isDatabaseReady(databaseAvailability.status)) {
      searchDebounce.cancel({ resetComposing: true })
      searchController.clearResults()
      return
    }
    if (searchDebounce.getState().isComposing) return
    void searchController.refresh(searchRuntimeRef.current).catch(() => {
      searchController.clearResults()
    })
  }, [activeTab, databaseAvailability.status, searchController, searchDebounce, videoContext.contentKey])

  const [knownDuration, setKnownDuration] = useState<{owner:string, seconds:number} | null>(null)
  useEffect(() => {
    const owner = videoContext.contentKey
    if (!owner || !isDatabaseReady(databaseAvailability.status)) return
    let stale = false
    void db.videoRecords.get(owner).then(row => {
      if (!stale) setKnownDuration(row?.durationSec && row.durationSec > 0 ? {owner,seconds:row.durationSec} : null)
    }).catch(() => { if (!stale) setKnownDuration(null) })
    return () => { stale = true }
  }, [videoContext.contentKey, databaseAvailability.status, localSourceId])
  const duration = knownDuration?.owner === videoContext.contentKey ? knownDuration?.seconds : null
  const focusDocument = useCallback((seconds: number, exactIndex?: number) => {
    const index = documentCueIndex(transcriptCues, seconds, exactIndex)
    if (index < 0) {
      toast.message(zh ? "此时间没有对应的字幕。" : "No caption at or after this time.")
      return
    }
    setDocumentFocus({ index })
    setActiveTab("transcript")
  }, [transcriptCues, setActiveTab, zh])
  const historyVideo = record ? parseContentKey(transcriptIdentity?.contentKey ?? analysisView?.contentKey ?? "") : null
  const seekOrFocus = useCallback((identity: VideoIdentity | null, seconds: number, index?: number) => {
    const target = captureImportTarget(videoContextRef.current, activeTabIdRef.current)
    const matches = !!identity && target?.video.contentKey === identity.contentKey
    if (standalone || (record && !matches)) return focusDocument(seconds, index)
    if ((local || record) && matches && duration != null && seconds >= duration) {
      toast.message(zh ? "超出视频时长，仅在字幕内定位。" : "Outside video duration. Showing the transcript only.")
      return focusDocument(seconds, index)
    }
    void jumpWithIdentity(identity, seconds)
  }, [standalone, record, local, duration, zh, focusDocument, jumpWithIdentity])
  const handleAnalysisJump = useCallback((timestampSeconds: number) => {
    if (analysisView?.localSourceId && !localReady) {toast.error(unavailable);return}
    const identity = analysisView
      ? analysisView.platform && analysisView.videoId ? identityFromAnalysis({...analysisView,
        platform:analysisView.platform, videoId:analysisView.videoId}) : null
      : identityFromContext(videoContextRef.current)
    seekOrFocus(identity, timestampSeconds)
  }, [analysisView, localReady, unavailable, seekOrFocus])

  const importTarget = standalone ? null : captureImportTarget(videoContext, activeTabId)
  const handleTranscriptJump = useCallback((timestampSeconds: number, index?: number) => {
    seekOrFocus(transcriptIdentity?.platform ? transcriptIdentity : null, timestampSeconds, index)
  }, [seekOrFocus, transcriptIdentity])

  /**
   * Knowledge commands always receive the complete canonical identity captured
   * from the authoritative runtime content; a bare `videoId` is never enough.
   */
  const knowledgeIdentity = videoContext.isReady && videoContext.contentKey
    ? identityFromContext(videoContext)
    : null
  const knowledgeVideoTitle = videoContext.title ?? knowledgeIdentity?.videoId ?? null
  /**
   * Canonical runtime identity for the Knowledge authoring draft. Mirrors the
   * load effect, so an unsupported or missing runtime content clears the draft
   * instead of keeping an editable state from the previous video.
   */
  const knowledgeContentKey = knowledgeIdentity ? knowledgeIdentity.contentKey : null

  const handleToggleKnowledgeBookmark = useCallback(async () => {
    if (!ensureDatabaseAvailable()) return
    if (!knowledgeIdentity || !knowledgeVideoTitle) return
    const timestampSeconds = videoContextRef.current.timestampSeconds
    if (!Number.isFinite(timestampSeconds)) {
      toast.error(t("knowledge.bookmarkUnavailable"))
      return
    }
    const normalized = normalizeKnowledgeTimestamp(timestampSeconds)
    try {
      const result = await knowledgeController.toggleBookmark({
        identity: knowledgeIdentity,
        videoTitle: knowledgeVideoTitle,
        timestampSeconds: normalized,
      })
      if (result.kind === "created") {
        toast.success(t("knowledge.bookmarkSaved", { timestamp: formatTimestamp(normalized) }))
      } else {
        toast.success(t("knowledge.bookmarkRemoved", { timestamp: formatTimestamp(normalized) }))
      }
    } catch (error) {
      toast.error(t("knowledge.bookmarkFailed"))
    }
  }, [ensureDatabaseAvailable, formatTimestamp, knowledgeController, knowledgeIdentity, knowledgeVideoTitle, reportDatabaseFailure, t])

  const handleCreateKnowledgeNote = useCallback(async (input: {
    text: string
    attachTimestamp: boolean
  }) => {
    if (!ensureDatabaseAvailable()) return
    if (!knowledgeIdentity || !knowledgeVideoTitle) return
    const anchor = input.attachTimestamp
      ? normalizeKnowledgeTimestamp(videoContextRef.current.timestampSeconds)
      : null
    try {
      await knowledgeController.createNote({
        identity: knowledgeIdentity,
        videoTitle: knowledgeVideoTitle,
        text: input.text,
        timestampSeconds: anchor,
      })
      toast.success(t("knowledge.noteSaved"))
    } catch (error) {
      toast.error(t("knowledge.noteFailed"))
    }
  }, [ensureDatabaseAvailable, knowledgeController, knowledgeIdentity, knowledgeVideoTitle, reportDatabaseFailure, t])

  const handleUpdateKnowledgeNote = useCallback(async (id: string, text: string) => {
    if (!ensureDatabaseAvailable()) return
    try {
      await knowledgeController.updateNote({ id, text })
      toast.success(t("knowledge.noteSaved"))
    } catch (error) {
      toast.error(t("knowledge.updateFailed"))
    }
  }, [ensureDatabaseAvailable, knowledgeController, reportDatabaseFailure, t])

  const handleDeleteKnowledgeItem = useCallback(async (id: string) => {
    if (!ensureDatabaseAvailable()) return
    try {
      await knowledgeController.deleteItem(id)
    } catch (error) {
      toast.error(t("knowledge.deleteFailed"))
    }
  }, [ensureDatabaseAvailable, knowledgeController, reportDatabaseFailure, t])

  const handleKnowledgeJump = useCallback((timestampSeconds: number) => {
    void jumpWithIdentity(knowledgeIdentity, timestampSeconds)
  }, [jumpWithIdentity, knowledgeIdentity])

  /**
   * Export follows the displayed historical evidence or the current video.
   * Recheck local ownership after async reads before copying or downloading.
   */
  const markdownExportIdentity = (() => {
    if ((standalone || localSourceId) && !localReady) return null
    const identity = localReady || record ? transcriptIdentity : videoContext.isReady ? identityFromContext(videoContext) : null
    if (!identity) return null
    return {
      contentKey: identity.contentKey,
      platform: identity.platform,
      videoId: identity.videoId,
      partId: identity.partId ?? null,
      localSourceId,
      sourceLabel:local?.label,
      transcriptFingerprint:currentTranscriptFingerprint ?? analysisView?.transcriptFingerprint,
      analysisRunId:record || standalone ? analysisView?.analysisRunId : undefined,
    }
  })()

  /**
   * Export sources are rebuilt from the same authoritative runtime identity on
   * every render, so availability and payload can never drift apart.
   */
  const markdownExportSources = {
    analysis: analysisView
      ? {
          contentKey: analysisView.contentKey,
          analysis: analysisView.analysis,
          localSourceId:analysisView.localSourceId,
          transcriptFingerprint:analysisView.transcriptFingerprint,
          analysisRunId: analysisView.analysisRunId,
          lastAnalyzedAt: analysisView.lastAnalyzedAt,
        }
      : null,
    transcript: {
      localSourceId, transcriptFingerprint:currentTranscriptFingerprint,
      contentKey: transcriptSnapshot.identity?.contentKey ?? null,
      cues: transcriptCues,
    },
    knowledge: knowledgeSnapshot.contentKey
      ? { contentKey: knowledgeSnapshot.contentKey, items: knowledgeSnapshot.items }
      : null,
  }

  const markdownExportAvailability = markdownExportIdentity
    ? resolveMarkdownExportAvailability({
        identity: markdownExportIdentity,
        ...markdownExportSources,
      })
    : { analysis: false, transcript: false, knowledge: false }

  /**
   * Authoritative runtime projection handed to the Search controller. Only
   * sources whose canonical contentKey matches the runtime identity are
   * exposed, so foreign analysis or transcript data can never be searched.
   */
  const searchRuntime = (() => {
    const identity = identityFromContext(videoContext) ?? importTarget?.video
    if (!identity) return null
    const analysisMatches = analysisView !== null && analysisView.contentKey === identity.contentKey
    const transcriptMatches = transcriptIdentity?.contentKey === identity.contentKey
    return {
      identity,
      title: videoContext.title ?? identity.videoId,
      author: videoContext.author ?? null,
      analysis: analysisMatches && analysisView
        ? {
            analysisRunId: analysisView.analysisRunId,
            transcriptFingerprint: analysisView.transcriptFingerprint,
            analysis: analysisView.analysis,
          }
        : null,
      transcript: {
        contentKey: transcriptMatches ? identity.contentKey : null,
        cues: transcriptMatches ? transcriptCues : [],
      },
    } satisfies SearchRuntimeProjection
  })()
  const searchRuntimeRef = useRef<SearchRuntimeProjection | null>(null)
  searchRuntimeRef.current = searchRuntime

  const buildMarkdownExportPayload = useCallback(async () => {
    if (!markdownExportIdentity) return null
    const epoch = workspaceController.captureEpoch()
    if (localSourceId) {
      try {
        const source = await localTranscripts.get(markdownExportIdentity.contentKey,localSourceId)
        if (source.fingerprint !== currentTranscriptFingerprint) return null
        if (analysisView?.analysisRunId) {
          const run = await historyRepository.getSavedAnalysisRunById(analysisView.analysisRunId)
          if (run?.analysisRun.localSourceId !== localSourceId || run.transcript?.fingerprint !== source.fingerprint) return null
        }
        if (!record && !isDocumentKey(source.ownerKey) && (await db.transcriptSelections.get(source.ownerKey))?.selected !== source.sourceId) return null
      } catch { return null }
    }
    if (!workspaceController.isEpochCurrent(epoch) || transcriptController.getSnapshot().localSourceId !== localSourceId
      || workspaceController.getDisplaySelection().analysis?.analysisRunId !== analysisView?.analysisRunId) return null
    return buildMarkdownExport({
      identity: markdownExportIdentity,
      title: transcriptTitle ?? analysisView?.title ?? videoContext.title ?? markdownExportIdentity.videoId ?? "",
      author: record ? null : videoContext.author ?? null,
      canonicalUrl: record ? null : videoContext.canonicalUrl ?? null,
      ...markdownExportSources,
      sections: markdownExportSections,
    })
  }, [
    analysisView,
    knowledgeSnapshot.contentKey,
    knowledgeSnapshot.items,
    markdownExportIdentity,
    markdownExportSections,
    transcriptCues,
    transcriptSnapshot.identity,
    videoContext.author,
    videoContext.canonicalUrl,
    videoContext.title,
  ])

  const handleCopyMarkdown = useCallback(async () => {
    const payload = await buildMarkdownExportPayload()
    if (!payload || payload.includedSections.length === 0) {
      toast.error(t("export.empty"))
      return
    }
    try {
      await copyMarkdownExport(payload, (value) => navigator.clipboard.writeText(value))
      toast.success(t("export.copySuccess"))
    } catch {
      toast.error(t("export.copyFailed"))
    }
  }, [buildMarkdownExportPayload, t])

  const handleDownloadMarkdown = useCallback(async () => {
    const payload = await buildMarkdownExportPayload()
    if (!payload || payload.includedSections.length === 0) {
      toast.error(t("export.empty"))
      return
    }
    try {
      downloadMarkdownExport(payload, downloadMarkdownFile)
      toast.success(t("export.downloadSuccess"))
    } catch {
      toast.error(t("export.downloadFailed"))
    }
  }, [buildMarkdownExportPayload, t])

  const handleDownload = useCallback(async () => {
    if (!rawVtt || !transcriptIdentity?.platform) {
      toast.error(t("toast.originalUnavailable"))
      return
    }
    await downloadRawVtt({
      rawVtt,
      videoId: transcriptIdentity.videoId,
      title: transcriptTitle ?? transcriptIdentity.videoId,
    })
    toast.success(t("toast.downloadStarted"))
  }, [rawVtt, t, transcriptIdentity, transcriptTitle])

  const handleProvidersChange = useCallback((providers: ProviderConfigRecord[]) => {
    providerRead.current++
    applyAskProviderConfigs(providers)
  }, [applyAskProviderConfigs])

  /**
   * Preset changes only move the global default, so the control stays usable
   * while a task runs: the running task keeps the strategy it captured at start.
   *
   * Writes are single-flight: the selector is disabled while a save settles, and
   * the writer refuses an overlapping request, so a stale completion or rollback
   * can never overwrite a newer selection.
   */
  const handleAnalysisPresetChange = useCallback(async (nextPresetId: AnalysisPresetId) => {
    if (analysisPresetWriter.isPending()) return
    const previousPresetId = analysisPresetId
    if (nextPresetId === previousPresetId) return
    setIsAnalysisPresetSaving(true)
    setAnalysisPresetId(nextPresetId)
    try {
      const result = await analysisPresetWriter.submit({
        requestedPresetId: nextPresetId,
        previousPresetId,
      })
      setAnalysisPresetId(result.kind === "ignored" ? previousPresetId : result.presetId)
      if (result.kind === "failed") toast.error(t("toast.analysisPresetSaveFailed"))
    } finally {
      setIsAnalysisPresetSaving(false)
    }
  }, [analysisPresetId, analysisPresetWriter, t])

  const visibleAnalysisError = analysisError
    ?? (activeAnalysisTask && activeAnalysisTask.snapshot.contentKey !== ownerKey
      ? t("analysis.otherRunning")
      : null)
    ?? analysisView?.errorMessage ?? (
    !standalone && status === "error" ? t("analysis.unavailable") : null
  )
  const headerAnalysisState = t(getAnalysisHeaderPresentation({
    isAnalysisFetching,
    phase: workspaceTask?.phase ?? analysisPhase,
    hasAnalysis: Boolean(analysisView),
  }).statusKey)
  const headerAnalysisTone = isAnalysisBusy
    ? "busy"
    : visibleAnalysisError || analysisPhase === "error"
      ? "error"
      : isExactCurrentDisplayedAnalysis
        ? "ready"
        : "idle"
  const visibleHistoryLoadError = historyLoadError
    ?? (databaseAvailability.status === "unavailable" ? t("database.unavailable") : null)
  const openFullHistory = () => {
    const url = chrome.runtime.getURL("options.html#history")
    void chrome.tabs.create({ url })
  }
  const openAllSettings = () => {
    const url = chrome.runtime.getURL("options.html")
    void chrome.tabs.create({ url })
  }

  return (
    <main className="min-h-screen min-w-0 overflow-x-clip bg-background px-3 pb-4 pt-0 text-foreground sm:px-4">
      <SidePanelShell
        activeTab={activeTab}
        onTabChange={setActiveTab}
        databaseStatus={databaseAvailability.status}
        onDatabaseRetry={() => { void loadWorkspace({ retryDatabase: true }) }}
        systemNotice={historyLoadError && databaseAvailability.status !== "unavailable" ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2">
            <p className="min-w-0 flex-1 text-xs text-foreground">{historyLoadError}</p>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={isBootstrapping}
              onClick={() => { void loadWorkspace() }}>
              {t("history.retry")}
            </Button>
          </div>
        ) : null}
        header={(
          <CurrentVideoCard
            documentMode={standalone ? {
              label: zh ? "独立文稿" : "Standalone transcript",
              returnLabel: zh ? "返回当前视频" : "Back to video",
              onReturn: () => { if (allowSwitch()) switchMode(false) },
            } : undefined}
            platform={videoContext.platform}
            partId={videoContext.partId}
            title={standalone ? documentSource?.title ?? analysisView?.title ?? (zh ? "打开独立文稿" : "Open standalone transcript") : title}
            author={standalone ? local?.label ?? null : videoContext.author}
            canonicalUrl={canonicalUrl}
            videoId={videoContext.videoId ?? t("runtime.unavailableVideoId")}
            timestampLabel={t("runtime.playbackAt", { timestamp: formatTimestamp(videoContext.timestampSeconds) })}
            timestampText={formatTimestamp(videoContext.timestampSeconds)}
            isReady={videoContext.isReady}
            runtimeStatus={status}
            providerName={provider?.name ?? null}
            providerModel={provider?.model ?? null}
            analysisState={headerAnalysisState}
            analysisTone={headerAnalysisTone}
            onRefresh={refreshCurrentVideo}
            markdownExport={{
              isAvailable: markdownExportIdentity !== null,
              availability: markdownExportAvailability,
              sections: markdownExportSections,
              onSectionsChange: setMarkdownExportSections,
              onCopy: handleCopyMarkdown,
              onDownload: handleDownloadMarkdown,
            }}
            isSettingsOpen={activeTab === "settings"}
            onOpenSettings={() => {
              setActiveTab(activeTab === "settings" ? lastPrimaryTabRef.current : "settings")
            }}
          />
        )}
        taskBanner={(
          <>
            {activeAnalysisTask ? (
              <ActiveAnalysisTaskBanner task={activeAnalysisTask} onCancel={handleCancelAnalysis} />
            ) : null}
            {activeAskTask ? (
              <ActiveAskTaskBanner task={activeAskTask} onCancel={handleCancelAsk} />
            ) : null}
          </>
        )}
        search={(
          <SearchTab
            query={searchSnapshot.query}
            onQueryChange={handleSearchQueryChange}
            onSubmit={handleSearchSubmit}
            onClear={handleSearchClear}
            onCompositionChange={handleSearchCompositionChange}
            results={searchSnapshot.results}
            isSearching={searchSnapshot.isSearching}
            isPending={searchDebounceState.isPending}
            isComposing={searchDebounceState.isComposing}
            errorMessage={searchSnapshot.error}
            onOpen={handleOpenSearchResult}
            formatTimestamp={formatTimestamp}
            recentItems={recentItems}
            isHistoryLoading={isBootstrapping}
            historyLoadError={visibleHistoryLoadError}
            onRetryHistory={() => {
              void loadWorkspace({
                retryDatabase: databaseAvailabilityRef.current === "unavailable",
              })
            }}
            activeVideoId={analysisView?.videoId ?? videoContext.videoId}
            activeAnalysisRunId={analysisView?.analysisRunId}
            onSelectHistory={(videoId, contentKey, analysisRunId, localSourceId) => {
              if (!allowSwitch()) return
              if (videoId === null) {
                if (contentKey && localSourceId) return openDocument(contentKey, localSourceId, analysisRunId)
                return
              }
              if (localSourceId && contentKey) return openLocal(videoId, contentKey, localSourceId)
              const capturedTabSeq = tabSelectionSeqRef.current
              void openSavedHistoryAndNavigate({
                capturedTabSeq,
                getCurrentTabSeq: () => tabSelectionSeqRef.current,
                getActiveTab: () => activeTabRef.current,
                openSavedAnalysis: () => handleOpenSavedAnalysis(videoId, contentKey, analysisRunId),
                navigateToOverview: () => setActiveTab("overview"),
              })
            }}
            onDeleteAnalysis={handleDeleteAnalysis}
            onDeleteVideo={handleDeleteVideo}
            onOpenFullHistory={openFullHistory}
          />
        )}
        overview={(<>
          {sourceError && <p role="alert">{unavailable}</p>}
          {provider && <p className="mb-2 text-xs [overflow-wrap:anywhere]">
            {provider.name} · {provider.model} · {analysisEndpoint ?? (zh ? "地址无效" : "Invalid endpoint")}
            {!provider.hasApiKey && (zh ? " · 缺少密钥" : " · API key missing")}
            {local && <> · {local.label}</>}
            {standalone ? (zh ? " · 分析可能分段发送全文、时间和摘要，不附加文件名。可能计费，取消不能撤回已发送内容。" : " · Analysis may send the full transcript, timing and summaries in stages without attaching the filename. Charges may apply. Cancellation cannot recall sent data.") :
              zh ? " · 分析可能分段发送全部字幕、时间、视频信息和摘要，可能计费。取消不能撤回已发送内容。" : " · Analysis may send all captions, timing, video details and summaries in stages. Charges may apply. Cancellation cannot recall sent data."}</p>}
          <OverviewTab
            analysis={analysisView?.analysis ?? null}
            hasCurrentAnalysis={isExactCurrentDisplayedAnalysis}
            analysisError={visibleAnalysisError}
            analysisPhase={workspaceTask?.phase ?? analysisPhase}
            isLoading={isAnalysisLoading}
            hasProvider={Boolean(provider?.hasApiKey && analysisEndpoint)}
            canAnalyze={Boolean(
              readyForAnalysis
              && isDatabaseReady(databaseAvailability.status)
              && provider?.hasApiKey && analysisEndpoint
              && !activeAnalysisTask
              && !isAnalysisBusy
              && !isTranscriptLoading
              && !isAnalysisFetching
              && !isAnalysisPresetSaving,
            )}
            lastAnalyzedAt={analysisView?.lastAnalyzedAt
              ? new Date(analysisView.lastAnalyzedAt).toLocaleString(locale)
              : null}
            analysisPresetId={analysisPresetId}
            isAnalysisPresetLoading={isBootstrapping}
            isAnalysisPresetSaving={isAnalysisPresetSaving}
            onAnalysisPresetChange={handleAnalysisPresetChange}
            activeVideoId={analysisView?.videoId ?? videoContext.videoId}
            onAnalyze={handleAnalyze}
            onCancel={handleCancelAnalysis}
            finalResume={{
              view: finalResumeView,
              analysisTaskActive: Boolean(workspaceTask),
              onResume: handleResumeFinal,
              onRegenerate: () => {
                void handleAnalyze({ force: true })
              },
              onCancel: handleCancelAnalysis,
            }}
            onConfigureProvider={() => setActiveTab("settings")}
            onJump={handleAnalysisJump}
            formatTimestamp={formatTimestamp}
            knowledgeItems={knowledgeSnapshot.items}
            knowledgeContentKey={knowledgeContentKey}
            isKnowledgeLoading={knowledgeSnapshot.isLoading}
            knowledgeError={knowledgeSnapshot.error}
            currentTimestamp={Number.isFinite(videoContext.timestampSeconds)
              ? normalizeKnowledgeTimestamp(videoContext.timestampSeconds)
              : null}
            knowledgeHandlers={standalone ? undefined : {
              onToggleBookmark: handleToggleKnowledgeBookmark,
              onCreateNote: handleCreateKnowledgeNote,
              onUpdateNote: handleUpdateKnowledgeNote,
              onDeleteItem: handleDeleteKnowledgeItem,
              onJump: handleKnowledgeJump,
            }}
          />
        </>)}
        transcript={(<>
          {standalone ? <DocumentImport key={workspaceController.captureEpoch()}
            onOpen={source => void openDocument(source.ownerKey, source.sourceId)} /> :
            <Button variant="outline" size="sm" className="mb-3 w-full" data-testid="document-mode" disabled={isBootstrapping}
              onClick={() => { if (allowSwitch()) switchMode(true) }}>
              {zh ? "打开独立文稿" : "Open standalone transcript"}
            </Button>}
          {record && <div className="mb-2 text-xs">{zh ? "历史记录" : "History"} · {local?.label} · {transcriptIdentity?.contentKey}
            {historyVideo && <button className="ml-2 underline" onClick={() => void jumpWithIdentity(historyVideo, 0, true)}>
              {zh ? "打开对应视频" : "Open corresponding video"}</button>}
            {local && sources?.ownerKey === local.ownerKey && <button className="ml-2 underline" onClick={async () => {
              if (!allowSwitch()) return
              try {
                await localTranscripts.select(local.ownerKey, local.sourceId, sources.revision, undefined, sources.deleteGeneration)
                switchMode(false)
                retrySources()
              }
              catch {toast.error(unavailable)}
            }}>{zh ? "设为当前" : "Set as current"}</button>}
            <button className="ml-2 underline" onClick={() => {if (allowSwitch()) {switchMode(false); retrySources()}}}>{zh ? "返回当前" : "Return to current"}</button>
          </div>}
          {(sources === null || sourceError || sources?.selected === null) && <p role="alert" className="mb-2 text-xs">{unavailable}
            {!standalone && <button className="underline" onClick={retrySources}>{zh ? "重试" : "Retry"}</button>}</p>}
          {sourceError && sources?.selected && sources.selected !== "platform" && !sources.sources.some(row => row.sourceId === sources.selected) &&
            <button className="text-xs underline" onClick={async () => {
              if (!window.confirm(zh ? "删除损坏的本地稿和关联分析及问答？保留笔记。" : "Delete this damaged copy, analyses and chats? Notes are kept.")) return
              try {
                await performDestructiveOperation("delete-local-source", {contentKey:sources.ownerKey,localSourceId:sources.selected!},
                  () => localTranscripts.remove(sources.ownerKey,sources.selected!))
              } catch {toast.error(t("history.deleteFailed"))}
            }}>{zh ? "删除损坏稿" : "Delete damaged copy"}</button>}
          {sources && (sources.sources.length > 0 || sources.selected !== "platform") && <label className="mb-2 block text-xs">
            {zh ? "当前字幕来源" : "Current subtitle source"}
            <select className="w-full rounded border bg-card p-2" value={sources.selected ?? ""} onChange={async e => {
              const id = e.target.value
              if (!allowSwitch()) return
              try {
                await localTranscripts.select(sources.ownerKey, id, sources.revision, undefined, sources.deleteGeneration)
                if (record) { switchMode(false); retrySources() }
              }
              catch { toast.error(unavailable) }
            }}>
              <option disabled value="">{zh ? "选择来源" : "Choose a source"}</option>
              <option value="platform">{zh ? "平台字幕" : "Platform subtitles"}</option>
              {sources.sources.map((source, index) => <option key={source.sourceId} value={source.sourceId}>
                {zh ? "本地" : "Local"} · {source.label} · {source.language ?? "—"} · {new Date(source.createdAt).toLocaleString(locale)} #{index+1}
              </option>)}
            </select>
          </label>}
          {videoTarget && importTarget && sources && <ImportSubtitles
            key={`${videoTarget.generation}/${importTarget.tabId}/${importTarget.video.contentKey}/${sources.deleteGeneration}/${sources.revision}/${workspaceController.captureEpoch()}`}
            sources={sources.sources}
            save={async (preview, active, existingId) => {
              if (!allowSwitch()) return
              const current = () => active() && ownsTarget(videoTarget)
              if (sources.ownerKey !== importTarget.video.contentKey || !await verifyTarget(videoTarget)) throw new StaleTranscriptError()
              if (existingId) {
                await localTranscripts.select(sources.ownerKey, existingId, sources.revision, current, sources.deleteGeneration)
              } else {
                await localTranscripts.save({...preview, ownerKey:sources.ownerKey}, sources.revision, current, sources.deleteGeneration)
              }
              if (record && viewingRecord.current) { switchMode(false); retrySources() }
            }}
            duration={duration} target={{...importTarget, ...videoTarget}} formatTime={formatTimestamp}
            jump={seconds => void jumpWithIdentity(importTarget.video, seconds)}
          />}
          {(standalone || (videoContext.contentKey && (!sources || sources.selected !== "platform"))) && !transcriptCues.length && !record ? null : <TranscriptTab
            standalone={standalone}
            documentFocus={documentFocus}
            key={`${transcriptIdentity?.contentKey}/${transcriptSnapshot.localSourceId}`}
            segments={transcriptCues}
            isLoading={isTranscriptLoading}
            errorMessage={transcriptError === TRANSCRIPT_TIMEOUT ? t("transcript.timeout") : transcriptError}
            canLoad={Boolean(platformSelected && activeTabId != null && videoContext.isReady && videoContext.contentKey)}
            isSupportedVideo={videoContext.pageType === "video"}
            metadataErrorCode={videoContext.metadataErrorCode}
            onRefreshContext={refreshCurrentVideo}
            rawVtt={rawVtt}
            onLoad={handleLoadTranscript}
            onCancelLoad={() => transcriptController.cancelLoad()}
            onDownload={handleDownload}
            onJump={handleTranscriptJump}
            formatTimestamp={formatTimestamp}
            focusTimestamp={transcriptFocusTimestamp}
          />}
        </>
        )}
        ask={(<>
          {selectedAskProvider && <p className="mb-2 text-xs [overflow-wrap:anywhere]">
            {selectedAskProvider.name} · {selectedAskModel} · {askEndpoint ?? (zh ? "地址无效" : "Invalid endpoint")}
            {!selectedAskProvider.hasApiKey && (zh ? " · 缺少密钥" : " · API key missing")}
            {local && <> · {local.label}</>}
            {zh ? " · 提问可能发送问题、字幕、时间、分析、对话及修复内容，可能计费。" : " · Ask may send questions, captions, timing, analysis, chat and repair content. Charges may apply."}</p>}
          {analysisView?.localSourceId && !localReady ? <p role="alert">{unavailable}</p> : <AskTab
            hasProvider={Boolean(selectedAskProvider)}
            providers={askProviders}
            selectedProviderId={selectedAskProviderId}
            selectedModel={selectedAskModel}
            onProviderChange={(providerId) => {
              const nextProvider = askProviders.find((item) => item.id === providerId)
              if (!nextProvider) return
              explicitSelection.current = { provider: true, model: false }
              displayedAsk.current = nextProvider
              const selection = { providerId, model: nextProvider.model }
              if (
                selection.providerId === askProviderSelectionRef.current.providerId
                && selection.model === askProviderSelectionRef.current.model
              ) return
              askProviderSelectionRef.current = selection
              askController.invalidateExecutionGeneration()
              setPendingAskProviderConsent(null)
              setSelectedAskProviderId(selection.providerId)
              setSelectedAskModel(selection.model)
            }}
            onModelChange={(model) => {
              explicitSelection.current.model = true
              const selection = { ...askProviderSelectionRef.current, model }
              if (selection.model === askProviderSelectionRef.current.model) return
              askProviderSelectionRef.current = selection
              askController.invalidateExecutionGeneration()
              setPendingAskProviderConsent(null)
              setSelectedAskModel(selection.model)
            }}
            hasAnalysis={Boolean(analysisView)}
            hasTranscript={hasMatchingAskTranscript}
            transcriptMismatch={hasAskTranscriptMismatch}
            question={askQuestion}
            answer={askAnswer}
            messages={qaMessages}
            threads={qaThreads}
            currentThreadId={qaThreadId}
            isAsking={isAsking}
            canAsk={canAsk}
            errorMessage={askError}
            providerConsentPrompt={pendingAskProviderConsent ? {
              kind: pendingAskProviderConsent.kind,
              providerName: pendingAskProviderConsent.currentProvider.name,
              sourceBaseUrl: pendingAskProviderConsent.sourceBaseUrl,
              targetBaseUrl: pendingAskProviderConsent.targetBaseUrl,
            } : null}
            isTranscriptLoading={isTranscriptLoading}
            onQuestionChange={(question) => {
              setPendingAskProviderConsent(null)
              setAskQuestion(question)
            }}
            onAsk={handleAsk}
            onContinueWithProvider={handleContinueWithAskProvider}
            onStartNewConversation={handleStartNewConversationFromConsent}
            onCancelProviderConsent={handleCancelAskProviderConsent}
            onFollowUp={(question) => {
              setPendingAskProviderConsent(null)
              setAskQuestion(question)
            }}
            onNewChat={handleNewQaChat}
            onOpenThread={handleOpenQaThread}
            onDeleteThread={handleDeleteQaThread}
            onJump={handleAnalysisJump}
            onOpenSettings={() => setActiveTab("settings")}
            onOpenOverview={() => setActiveTab("overview")}
            onLoadTranscript={handleLoadTranscript}
            onCancelLoad={() => transcriptController.cancelLoad()}
            formatTimestamp={formatTimestamp}
          />}
        </>)}
        settings={(
          <SettingsTab
            onProvidersChange={handleProvidersChange}
            onBack={() => setActiveTab(lastPrimaryTabRef.current)}
            onOpenOptions={openAllSettings}
          />
        )}
      />
      <Toaster
        position="bottom-center"
        visibleToasts={1}
        duration={2800}
        offset={activeTab === "ask" ? { bottom: 72 } : undefined}
        mobileOffset={activeTab === "ask" ? { bottom: 72 } : undefined}
      />
    </main>
  )
}

function SidePanel() {
  const [standalone, setStandalone] = useState(false)
  return (
    <I18nProvider standalone={standalone}>
      <AiConsentProvider>
        <ExtensionProviders surface="sidepanel">
          <SidepanelWorkspace standalone={standalone} setStandalone={setStandalone} />
        </ExtensionProviders>
      </AiConsentProvider>
    </I18nProvider>
  )
}

export default SidePanel
