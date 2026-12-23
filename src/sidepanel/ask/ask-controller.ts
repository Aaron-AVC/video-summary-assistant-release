import { withAiConsentForLocalWrite } from "@/features/ai-consent/lib/ai-consent"
import type { AskVideoAnswer, VideoAnalysis } from "@/features/analysis/lib/analysis-schema"
import { HARD_REPAIR_THRESHOLD_SEC, planAskContext } from "@/features/analysis/lib/ask-video"
import { ASK_CONTEXT_STRATEGY_VERSION } from "@/features/analysis/lib/ask-context"
import type { AskTaskSnapshot } from "@/features/analysis/lib/ask-task-controller"
import {
  groundQaConversationContext,
  selectQaHistoryCandidates,
  type QaHistoryCandidate,
  computeBoundedConversationContextFingerprint,
  type QaConversationContextMessage,
} from "@/features/analysis/lib/qa-conversation-context"
import type { TranscriptSegment } from "@/features/platform/types"
import { isDocumentKey } from "@/features/transcript/lib/document"
import type { ResolvedProvider } from "@/features/settings/lib/settings-storage"
import {
  canonicalJson,
  canonicalTranscriptCues,
  computeQaCacheKey,
  isLocalSourceId,
  normalizeCacheBaseUrl,
  sha256Hex,
  VIDEO_QA_PROMPT_VERSION,
  VIDEO_QA_SCHEMA_VERSION,
} from "@/lib/persistence/cache-identity"
import type {
  QaAnswerEntity,
  QaMessageEntity,
  QaThreadEntity,
} from "@/lib/schemas/persistence"
import { normalizeProviderCredentialDestination } from "@/features/settings/lib/provider-schema"
import {
  isExactCredentialDestinationConsent,
  matchesDisplayedProvider,
  type ProviderCredentialDestinationConsent,
} from "@/features/settings/lib/settings-storage"
import type {
  ProviderCredentialAuthorizationRunner,
  ProviderCredentialRequest,
  ProviderCredentialRequestRunner,
} from "@/features/settings/lib/settings-storage"
import type { ProviderCredentialRequestGuard } from "@/features/analysis/lib/openai-compatible-client"
import {
  getFrozenQaProviderRequest,
  matchesQaThreadIdentity,
} from "@/sidepanel/lib/ask-conversation-identity"
import {
  type AskTranscriptIdentity,
  filterQaThreadsByTranscript,
  resolveAskTranscriptFingerprint,
  resolveAskTranscriptRequestIdentity,
} from "@/sidepanel/lib/ask-transcript-identity"

const DOCUMENT_QA_PROMPT_VERSION = "document-qa-v1"

function askPromptVersion(contentKey: string) {
  return isDocumentKey(contentKey) ? DOCUMENT_QA_PROMPT_VERSION : VIDEO_QA_PROMPT_VERSION
}

function validAskSource(source: Pick<QaThreadEntity, "contentKey" | "localSourceId" | "platform" | "videoId" | "partId">) {
  const { contentKey, localSourceId, platform, videoId, partId } = source
  if (contentKey.startsWith("document:")) {
    return isDocumentKey(contentKey) && isLocalSourceId(localSourceId)
      && platform === null && videoId === null && partId === null
  }
  return platform != null && videoId != null && (localSourceId === undefined || isLocalSourceId(localSourceId))
}

/** New-thread payload the Ask thread boundary persists. */
export type CreateAskThreadInput = {
  localSourceId?: string
  contentKey: string
  platform: QaThreadEntity["platform"]
  videoId: string | null
  partId: string | null
  title: string
  analysisRunId: string
  transcriptFingerprint: string
  providerProfileId: string
  providerBaseUrl: string
  providerModel: string
}

/** Narrow pre-task user message the Ask turn boundary persists. */
export type AskUserMessageInput = {
  localSourceId?: string
  threadId: string
  role: "user"
  content: string
}

/** Narrow assistant message the Ask execution boundary persists. */
export type AskAssistantMessageInput = {
  localSourceId?: string
  threadId: string
  role: "assistant"
  replyToUserMessageId: string
  content: string
  citations: AskVideoAnswer["citations"]
  suggestedJumps: AskVideoAnswer["suggestedJumps"]
  followUps: AskVideoAnswer["followUps"]
  contextLimited?: boolean
}

/**
 * Exact provider call the Ask execution boundary needs. It mirrors the
 * `askVideo` option surface without exposing the client injection hook.
 */
export type AskVideoExecutionInput = {
  provider: AskProviderRequest
  consentRevision?: string
  credentialRequestGuard?: ProviderCredentialRequestGuard
  question: string
  transcript: {
    videoId: string | null
    title: string | null
    cues: TranscriptSegment[]
  }
  analysis: VideoAnalysis
  conversationHistory: QaConversationContextMessage[]
  signal: AbortSignal
  onRepairStart: () => void
}

/**
 * Narrow repository/settings surface the Ask conversation boundary needs.
 * The controller never imports the qaConversationRepository or settingsStorage
 * singleton, React, chrome, toast, or any task controller; the root wires these in.
 */
export type AskControllerDependencies = {
  listQaThreadsForVideo: (
    contentKey: string,
    analysisRunId: string,
  ) => Promise<QaThreadEntity[]>
  getQaThread: (threadId: string) => Promise<QaThreadEntity | null>
  listQaMessages: (threadId: string) => Promise<QaMessageEntity[]>
  deleteQaThread: (threadId: string) => Promise<void>
  createQaThread: (input: CreateAskThreadInput, canWrite?: () => boolean) => Promise<QaThreadEntity>
  updateQaThreadProviderIdentity: (
    input: UpdateAskThreadProviderIdentityInput, canWrite?: () => boolean,
  ) => Promise<QaThreadEntity | null>
  resolveProvider: (providerId: string) => Promise<ResolvedProvider>
  withAuthorizedProviderCredential: ProviderCredentialAuthorizationRunner
  runWithProviderCredential?: ProviderCredentialRequestRunner
  appendQaMessage: (input: AskUserMessageInput, canWrite?: () => boolean) => Promise<QaMessageEntity>
  getQaAnswer: (cacheKey: string) => Promise<QaAnswerEntity | null>
  saveQaAnswer: (input: QaAnswerEntity, canWrite?: () => boolean) => Promise<unknown>
  runAskVideo: (input: AskVideoExecutionInput) => Promise<{ answer: AskVideoAnswer }>
  appendAssistantMessage: (input: AskAssistantMessageInput, canWrite?: () => boolean) => Promise<QaMessageEntity>
  now?: () => string
}

/** Read model restored for a workspace (history restore / analysis completion). */
export type AskConversationSnapshot = {
  threads: QaThreadEntity[]
  currentThreadId: string | null
  messages: QaMessageEntity[]
  answer: AskVideoAnswer | null
}

/** Read model produced by opening one existing thread. Threads list is not touched. */
export type AskOpenedThread = {
  threadId: string
  messages: QaMessageEntity[]
  answer: AskVideoAnswer | null
}

export type AskRestoreConversationRequest = {
  localSourceId?: string
  contentKey: string
  analysisRunId: string | null | undefined
  transcriptFingerprint?: string | null
  isCurrent: () => boolean
}

export type AskOpenThreadRequest = {
  localSourceId?: string
  threadId: string
  contentKey: string | null | undefined
  analysisRunId: string | null | undefined
  transcriptFingerprint: string | null | undefined
  isCurrent: () => boolean
}

export type AskDeleteThreadRequest = {
  threadId: string
}

export type AskOpenThreadMismatchReason =
  | "missing-thread"
  | "content-key-mismatch"
  | "analysis-run-mismatch"
  | "transcript-fingerprint-missing"
  | "transcript-fingerprint-mismatch"

export type AskRestoreConversationResult =
  | { kind: "stale" }
  | { kind: "ready"; snapshot: AskConversationSnapshot }

export type AskOpenThreadResult =
  | { kind: "stale" }
  | { kind: "mismatch"; reason: AskOpenThreadMismatchReason }
  | { kind: "ready"; thread: AskOpenedThread }

export type AskDeleteThreadResult = { kind: "deleted" }

export type AskExecutionThreadRequest = {
  consentRevision: string
  localSourceId?: string
  requestedThreadId: string | null
  contentKey: string
  analysisRunId: string
  transcriptFingerprint: string
  platform: QaThreadEntity["platform"]
  videoId: string | null
  partId: string | null
  question: string
  selectedProviderId: string
  displayedProvider?: ResolvedProvider["profile"]
  selectedModel?: string
  providerMigrationConsent?: AskProviderMigrationConsent
  credentialDestinationConsent?: ProviderCredentialDestinationConsent
  isCurrent: () => boolean
}

export type AskProviderMigrationConsent = {
  threadId: string
  sourceProviderProfileId: string
  sourceBaseUrl: string
  sourceModel: string
  targetProviderProfileId: string
  targetBaseUrl: string
  targetModel: string
  credentialRevision: string
  credentialBaseUrl: string | null
}

export type UpdateAskThreadProviderIdentityInput = {
  threadId: string
  expectedIdentity: Pick<QaThreadEntity, "providerProfileId" | "providerBaseUrl" | "providerModel">
  identity: Pick<QaThreadEntity, "providerProfileId" | "providerBaseUrl" | "providerModel">
}

/**
 * Temporary execution capability for one Ask request. It is never stored in
 * React state, a controller snapshot, a task snapshot, or persistence.
 */
export type AskProviderRequest = {
  displayedProvider?: ResolvedProvider["profile"]
  baseUrl: string
  apiKey: string
  model: string
  generationTimeoutSec: number
  providerProfileId: string
  credentialRevision: string
  credentialBaseUrl: string | null
  allowCredentialDestinationMismatch?: boolean
  credentialConsent?: ProviderCredentialDestinationConsent
}

export type AskCurrentProvider = {
  id: string
  name: string
  baseUrl: string
  model: string
  credentialRevision: string
  credentialBaseUrl: string | null
}

function isExactAskProviderMigrationConsent(
  consent: AskProviderMigrationConsent | undefined,
  expected: AskProviderMigrationConsent,
): boolean {
  if (
    !consent
    || consent.threadId !== expected.threadId
    || consent.sourceProviderProfileId !== expected.sourceProviderProfileId
    || consent.sourceModel !== expected.sourceModel
    || consent.targetProviderProfileId !== expected.targetProviderProfileId
    || consent.targetModel !== expected.targetModel
    || consent.credentialRevision !== expected.credentialRevision
    || consent.credentialBaseUrl !== expected.credentialBaseUrl
  ) return false

  try {
    return normalizeProviderCredentialDestination(consent.sourceBaseUrl)
        === normalizeProviderCredentialDestination(expected.sourceBaseUrl)
      && normalizeProviderCredentialDestination(consent.targetBaseUrl)
        === normalizeProviderCredentialDestination(expected.targetBaseUrl)
  } catch {
    return false
  }
}

export type AskExecutionThreadResult =
  | { kind: "provider-changed" }
  | { kind: "stale" }
  | {
      kind: "credential-mismatch"
      currentProvider: AskCurrentProvider
      consent: ProviderCredentialDestinationConsent
    }
  | {
      kind: "provider-mismatch"
      thread: QaThreadEntity
      currentProvider: AskCurrentProvider
      consent: AskProviderMigrationConsent
    }
  | {
      kind: "ready"
      thread: QaThreadEntity
      created: boolean
      providerRequest: AskProviderRequest
    }

/** Exact user-facing error when the selected provider cannot be resolved. */
export const ASK_THREAD_PROVIDER_UNAVAILABLE_MESSAGE =
  "The current provider is unavailable. Select an available provider or start a new chat."

export type AskExecutionTurnRequest = {
  consentRevision: string
  localSourceId?: string
  isCurrent?: () => boolean
  threadId: string
  question: string
}

/**
 * Prior pairs retain their citations until the transcript is available.
 */
export type AskExecutionTurnResult = {
  conversationHistory: { userMessageId: string; candidates: QaHistoryCandidate[] }
  userMessage: QaMessageEntity
}

/**
 * Everything the root already captured for one Ask request, before the task
 * starts. The controller derives cache identity and the frozen task inputs from
 * this snapshot; it never starts, observes, or cancels the task itself.
 */
export type AskExecutionTaskInputRequest = {
  localSourceId?: string
  thread: QaThreadEntity

  requestedContentKey: string
  requestedAnalysisRunId: string

  question: string

  /** Transient execution capability; never persisted or published. */
  providerRequest: AskProviderRequest

  platform: QaThreadEntity["platform"]
  videoId: string | null
  partId: string | null
  videoTitle: string | null
  analysis: VideoAnalysis

  transcriptCues: TranscriptSegment[]
  conversationHistory: AskExecutionTurnResult["conversationHistory"]
}

/**
 * Frozen task inputs plus the QA cache identity they belong to. `taskSnapshot`
 * is the exact value the root passes to `AskTaskController.start`, minus the
 * task id and start time that the controller owns.
 */
export type AskExecutionTaskInputResult = {
  qaCacheKey: string
  taskSnapshot: Omit<AskTaskSnapshot, "taskId" | "startedAt"> & { userMessageId: string }
  providerRequest: AskProviderRequest
  taskAnalysis: VideoAnalysis
  taskTranscriptCues: TranscriptSegment[]
  taskConversationHistory: QaConversationContextMessage[]
}

/**
 * One Ask execution run, fed by the frozen inputs of the previous preparation
 * step plus the task lifecycle capabilities the root still owns. The controller
 * consumes these; it never starts, observes, or cancels the task.
 */
export type AskExecutionTaskRequest = AskExecutionTaskInputResult & {
  consentRevision: string
  signal: AbortSignal
  isTaskCurrent: () => boolean
  verifyDispatch?: () => Promise<void>
  setPhase: (phase: "repairing" | "finalizing") => void
}

/** Domain result of one Ask execution run. No UI intent, no toast text. */
export type AskExecutionTaskResult = {
  answer: AskVideoAnswer
  assistantMessage: QaMessageEntity
}

/**
 * Ask-specific transcript preflight inputs. The root captures every value; the
 * controller owns only the domain resolution, never the load epoch, the
 * generation, or the React state around it.
 */
export type AskExecutionTranscriptIdentityRequest = AskTranscriptIdentity & {
  transcriptCues: TranscriptSegment[]
  contentMatches: boolean
}

/**
 * Exact union the transcript-identity helper already produces. The controller
 * re-exports it so the root keeps the same reason strings without importing the
 * helper directly.
 */
export type AskExecutionTranscriptIdentityResult =
  | { ok: true; transcriptFingerprint: string }
  | { ok: false; reason: "transcript-unavailable" | "transcript-mismatch" }

/** Inputs for resolving the fingerprint an open-thread request compares against. */
export type AskOpenThreadTranscriptRequest = {
  currentFingerprint: string | null | undefined
  transcriptCues: TranscriptSegment[]
}

export type AskController = {
  restoreConversation: (
    request: AskRestoreConversationRequest,
  ) => Promise<AskRestoreConversationResult>
  openThread: (request: AskOpenThreadRequest) => Promise<AskOpenThreadResult>
  deleteThread: (request: AskDeleteThreadRequest) => Promise<AskDeleteThreadResult>
  prepareExecutionThread: (
    request: AskExecutionThreadRequest,
  ) => Promise<AskExecutionThreadResult>
  prepareExecutionTurn: (
    request: AskExecutionTurnRequest,
  ) => Promise<AskExecutionTurnResult>
  prepareExecutionTaskInput: (
    request: AskExecutionTaskInputRequest,
  ) => Promise<AskExecutionTaskInputResult>
  runExecutionTask: (
    request: AskExecutionTaskRequest,
  ) => Promise<AskExecutionTaskResult>
  prepareExecutionTranscriptIdentity: (
    request: AskExecutionTranscriptIdentityRequest,
  ) => Promise<AskExecutionTranscriptIdentityResult>
  resolveOpenThreadTranscriptFingerprint: (
    request: AskOpenThreadTranscriptRequest,
  ) => Promise<string | null>
  /**
   * Ask request-local execution generation. Invalidates Ask transcript-preflight
   * and Ask execution currentness. Independent from the thread-load generation.
   */
  captureExecutionGeneration: () => number
  beginExecutionGeneration: () => number
  invalidateExecutionGeneration: () => number
  isExecutionGenerationCurrent: (generation: number) => boolean
  /**
   * Ask request-local thread-load generation. Serializes competing open-thread
   * requests. Independent from the execution generation.
   */
  beginThreadLoadGeneration: () => number
  invalidateThreadLoadGeneration: () => number
  isThreadLoadGenerationCurrent: (generation: number) => boolean
}

/**
 * Current Ask answer projection. An assistant message only produces an answer
 * when it carries citations; content alone is not enough.
 */
export function projectAskAnswer(messages: QaMessageEntity[]): AskVideoAnswer | null {
  const latestAssistant = [...messages].reverse().find((message) => message.role === "assistant")
  if (!latestAssistant?.citations) return null
  return {
    answer: latestAssistant.content,
    citations: latestAssistant.citations.map((citation) => ({
      text: citation.text,
      startSec: citation.startSec,
      endSec: citation.endSec ?? citation.startSec,
    })),
    followUps: latestAssistant.followUps ?? [],
    suggestedJumps: latestAssistant.suggestedJumps ?? [],
  }
}

export function createAskController(dependencies: AskControllerDependencies): AskController {
  const {
    listQaThreadsForVideo,
    getQaThread,
    listQaMessages,
    deleteQaThread,
    createQaThread,
    resolveProvider,
    appendQaMessage,
    getQaAnswer,
    saveQaAnswer,
    runAskVideo,
    appendAssistantMessage,
  } = dependencies
  const now = dependencies.now ?? (() => new Date().toISOString())

  // Request-local control-plane tokens. They are never persisted, never part of
  // any published snapshot, and never derive from the workspace epoch, runtime
  // content, display selection, or the transcript load epoch.
  let executionGeneration = 0
  let threadLoadGeneration = 0

  function createEmptySnapshot(): AskConversationSnapshot {
    return { threads: [], currentThreadId: null, messages: [], answer: null }
  }

  async function readSourceMessages(threadId: string, localSourceId?: string) {
    return (await listQaMessages(threadId)).filter(message => message.localSourceId === localSourceId
      && message.threadId === threadId)
  }

  async function restoreConversation(
    request: AskRestoreConversationRequest,
  ): Promise<AskRestoreConversationResult> {
    const { contentKey, analysisRunId, transcriptFingerprint, localSourceId, isCurrent } = request
    if (!analysisRunId) {
      if (!isCurrent()) return { kind: "stale" }
      return { kind: "ready", snapshot: createEmptySnapshot() }
    }
    const threads = filterQaThreadsByTranscript(
      await listQaThreadsForVideo(contentKey, analysisRunId),
      transcriptFingerprint ?? null,
      localSourceId,
    ).filter(thread => thread.contentKey === contentKey && thread.analysisRunId === analysisRunId && validAskSource(thread))
    const current = threads[0] ?? null
    const messages = current ? await readSourceMessages(current.id, localSourceId) : []
    if (!isCurrent()) return { kind: "stale" }
    return {
      kind: "ready",
      snapshot: {
        threads,
        currentThreadId: current?.id ?? null,
        messages,
        answer: projectAskAnswer(messages),
      },
    }
  }

  async function openThread(request: AskOpenThreadRequest): Promise<AskOpenThreadResult> {
    const { threadId, contentKey, analysisRunId, transcriptFingerprint, isCurrent } = request
    const thread = await getQaThread(threadId)
    if (!thread) return { kind: "mismatch", reason: "missing-thread" }
    if (thread.contentKey !== contentKey || !validAskSource(thread)) {
      return { kind: "mismatch", reason: "content-key-mismatch" }
    }
    if (thread.analysisRunId !== analysisRunId) {
      return { kind: "mismatch", reason: "analysis-run-mismatch" }
    }
    if (!transcriptFingerprint) {
      return { kind: "mismatch", reason: "transcript-fingerprint-missing" }
    }
    if (thread.localSourceId !== request.localSourceId || thread.transcriptFingerprint !== transcriptFingerprint) {
      return { kind: "mismatch", reason: "transcript-fingerprint-mismatch" }
    }
    const messages = await readSourceMessages(threadId, request.localSourceId)
    if (!isCurrent()) return { kind: "stale" }
    return {
      kind: "ready",
      thread: { threadId, messages, answer: projectAskAnswer(messages) },
    }
  }

  async function deleteThread(
    request: AskDeleteThreadRequest,
  ): Promise<AskDeleteThreadResult> {
    await deleteQaThread(request.threadId)
    return { kind: "deleted" }
  }

  async function prepareExecutionThread(
    request: AskExecutionThreadRequest,
  ): Promise<AskExecutionThreadResult> {
    const {
      requestedThreadId,
      localSourceId,
      contentKey,
      analysisRunId,
      transcriptFingerprint,
      platform,
      videoId,
      partId,
      question,
      selectedProviderId,
      isCurrent,
    } = request
    if (!validAskSource(request)) return { kind: "stale" }
    let thread = requestedThreadId ? await getQaThread(requestedThreadId) : null
    if (thread && !validAskSource(thread)) return { kind: "stale" }
    const identity = { contentKey, analysisRunId, transcriptFingerprint }
    const canReuseThread = thread?.localSourceId === localSourceId && matchesQaThreadIdentity(thread, identity)

    // First currentness guard: after the thread read and the reuse decision,
    // before any provider resolution or new-thread creation.
    if (!isCurrent()) return { kind: "stale" }

    let resolvedProvider: ResolvedProvider
    let created = false
    try {
      resolvedProvider = await resolveProvider(selectedProviderId)
    } catch (error) {
      if (!isCurrent()) return { kind: "stale" }
      if (request.displayedProvider) return { kind: "provider-changed" }
      if (canReuseThread) throw new Error(ASK_THREAD_PROVIDER_UNAVAILABLE_MESSAGE)
      throw error
    }
    if (!isCurrent()) return { kind: "stale" }
    if (request.displayedProvider && !matchesDisplayedProvider(request.displayedProvider, resolvedProvider.profile)) {
      return { kind: "provider-changed" }
    }
    const selectedModel = request.selectedModel?.trim()
    if (selectedModel) {
      resolvedProvider = {
        ...resolvedProvider,
        profile: { ...resolvedProvider.profile, model: selectedModel },
      }
    }

    if (canReuseThread && thread) {
      const sourceBaseUrl = normalizeProviderCredentialDestination(thread.providerBaseUrl)
      const targetBaseUrl = normalizeProviderCredentialDestination(resolvedProvider.profile.baseUrl)
      const credentialBaseUrl = resolvedProvider.credentialBaseUrl
      const destinationNeedsConsent = sourceBaseUrl !== targetBaseUrl
        || credentialBaseUrl !== targetBaseUrl
      const expectedConsent: AskProviderMigrationConsent = {
        threadId: thread.id,
        sourceProviderProfileId: thread.providerProfileId,
        sourceBaseUrl: thread.providerBaseUrl,
        sourceModel: thread.providerModel,
        targetProviderProfileId: resolvedProvider.profile.id,
        targetBaseUrl: resolvedProvider.profile.baseUrl,
        targetModel: resolvedProvider.profile.model,
        credentialRevision: resolvedProvider.credentialRevision,
        credentialBaseUrl,
      }

      if (
        destinationNeedsConsent
        && !isExactAskProviderMigrationConsent(request.providerMigrationConsent, expectedConsent)
      ) {
        return {
          kind: "provider-mismatch",
          thread,
          consent: expectedConsent,
          currentProvider: {
            id: resolvedProvider.profile.id,
            name: resolvedProvider.profile.name,
            baseUrl: resolvedProvider.profile.baseUrl,
            model: resolvedProvider.profile.model,
            credentialRevision: resolvedProvider.credentialRevision,
            credentialBaseUrl,
          },
        }
      }

      if (!isCurrent()) return { kind: "stale" }
      const identityBaseUrl = sourceBaseUrl === targetBaseUrl
        ? thread.providerBaseUrl
        : resolvedProvider.profile.baseUrl
      const identity = {
        providerProfileId: resolvedProvider.profile.id,
        providerBaseUrl: identityBaseUrl,
        providerModel: resolvedProvider.profile.model,
      }
      if (
        thread.providerProfileId !== identity.providerProfileId
        || thread.providerBaseUrl !== identity.providerBaseUrl
        || thread.providerModel !== identity.providerModel
      ) {
        const updateIdentity = () => dependencies.updateQaThreadProviderIdentity({
          threadId: thread.id,
          expectedIdentity: {
            providerProfileId: thread.providerProfileId,
            providerBaseUrl: thread.providerBaseUrl,
            providerModel: thread.providerModel,
          },
          identity,
        }, isCurrent)
        const credentialDestinationConsent: ProviderCredentialDestinationConsent = {
          providerId: resolvedProvider.profile.id,
          sourceBaseUrl: resolvedProvider.credentialBaseUrl,
          targetBaseUrl: resolvedProvider.profile.baseUrl,
          credentialRevision: resolvedProvider.credentialRevision,
        }
        const credentialDestinationChanged =
          resolvedProvider.credentialBaseUrl !== targetBaseUrl
        const authorizationRequest: ProviderCredentialRequest = {
          displayedProvider: request.displayedProvider,
          ...credentialDestinationConsent,
          ...(credentialDestinationChanged
            ? {
                allowCredentialDestinationMismatch: true,
                consent: credentialDestinationConsent,
              }
            : {}),
        }
        const updated = await withAiConsentForLocalWrite(request.consentRevision, () =>
          dependencies.withAuthorizedProviderCredential(authorizationRequest, () => {
            if (!isCurrent()) return Promise.resolve(null)
            return updateIdentity()
          }),
        )
        if (!updated) return { kind: "stale" }
        thread = updated
      }
    } else {
      const targetBaseUrl = normalizeProviderCredentialDestination(resolvedProvider.profile.baseUrl)
      const expectedCredentialConsent: ProviderCredentialDestinationConsent = {
        providerId: resolvedProvider.profile.id,
        sourceBaseUrl: resolvedProvider.credentialBaseUrl,
        targetBaseUrl: resolvedProvider.profile.baseUrl,
        credentialRevision: resolvedProvider.credentialRevision,
      }
      if (
        resolvedProvider.credentialBaseUrl !== targetBaseUrl
        && !isExactCredentialDestinationConsent(
          request.credentialDestinationConsent,
          expectedCredentialConsent,
        )
      ) {
        return {
          kind: "credential-mismatch",
          consent: expectedCredentialConsent,
          currentProvider: {
            id: resolvedProvider.profile.id,
            name: resolvedProvider.profile.name,
            baseUrl: resolvedProvider.profile.baseUrl,
            model: resolvedProvider.profile.model,
            credentialRevision: resolvedProvider.credentialRevision,
            credentialBaseUrl: resolvedProvider.credentialBaseUrl,
          },
        }
      }
      thread = await withAiConsentForLocalWrite(request.consentRevision, () => createQaThread({
        ...(localSourceId === undefined ? {} : { localSourceId }),
        contentKey,
        platform,
        videoId,
        partId,
        title: question.slice(0, 60),
        analysisRunId,
        transcriptFingerprint,
        providerProfileId: resolvedProvider.profile.id,
        providerBaseUrl: resolvedProvider.profile.baseUrl,
        providerModel: resolvedProvider.profile.model,
      }, isCurrent))
      created = true
    }

    // A new-thread write or provider-identity compare-and-update is also
    // asynchronous, so do not report a ready result after the request stales.
    if (!isCurrent()) return { kind: "stale" }

    if (!matchesQaThreadIdentity(thread, identity) || thread.localSourceId !== localSourceId || !validAskSource(thread)) {
      return { kind: "stale" }
    }
    const providerRequest = getFrozenQaProviderRequest(thread, resolvedProvider)
    const targetBaseUrl = normalizeProviderCredentialDestination(providerRequest.baseUrl)
    const allowCredentialDestinationMismatch = resolvedProvider.credentialBaseUrl !== targetBaseUrl
    const credentialConsent = canReuseThread
      ? {
          providerId: resolvedProvider.profile.id,
          sourceBaseUrl: resolvedProvider.credentialBaseUrl,
          targetBaseUrl: providerRequest.baseUrl,
          credentialRevision: resolvedProvider.credentialRevision,
        }
      : request.credentialDestinationConsent
    return {
      kind: "ready",
      thread,
      created,
      providerRequest: {
        ...providerRequest,
        ...(request.displayedProvider && { displayedProvider: request.displayedProvider }),
        providerProfileId: resolvedProvider.profile.id,
        credentialRevision: resolvedProvider.credentialRevision,
        credentialBaseUrl: resolvedProvider.credentialBaseUrl,
        ...(allowCredentialDestinationMismatch
          ? {
              allowCredentialDestinationMismatch: true,
              credentialConsent,
            }
          : {}),
      },
    }
  }

  /**
   * Capture pairs before appending the current question. Apply the history
   * budget only after checking citations against the task's transcript.
   */
  async function prepareExecutionTurn(
    request: AskExecutionTurnRequest,
  ): Promise<AskExecutionTurnResult> {
    const { threadId, question, isCurrent, localSourceId } = request
    const checkTurn = () => {
      if (isCurrent && !isCurrent()) throw new DOMException("Ask turn superseded.", "AbortError")
    }
    const previousMessages = await readSourceMessages(threadId, localSourceId)
    checkTurn()
    const candidates = selectQaHistoryCandidates(previousMessages)
    const userMessage = await withAiConsentForLocalWrite(request.consentRevision, () => appendQaMessage({
      ...(localSourceId === undefined ? {} : { localSourceId }),
      threadId,
      role: "user",
      content: question,
    }, isCurrent))
    checkTurn()
    return { conversationHistory: { userMessageId: userMessage.id, candidates }, userMessage }
  }

  /**
   * Derive the QA cache identity and freeze the task inputs the runner reads.
   *
   * Cache identity is authoritative over the persisted thread for provider
   * identity and analysis run, while the task snapshot keeps the requested
   * analysis run and the captured analysis view for source metadata. The
   * transient provider request only travels as execution capability: it never
   * reaches the snapshot, the cache key, React state, or persistence.
   */
  async function prepareExecutionTaskInput(
    request: AskExecutionTaskInputRequest,
  ): Promise<AskExecutionTaskInputResult> {
    const { localSourceId } = request
    if (request.thread.localSourceId !== localSourceId) throw new Error("Ask transcript source mismatch.")
    if (!validAskSource({ ...request, contentKey: request.requestedContentKey })) {
      throw new Error("Ask transcript identity mismatch.")
    }
    if (localSourceId !== undefined) {
      request = {
        ...request,
        thread: { ...request.thread },
        providerRequest: structuredClone(request.providerRequest),
        transcriptCues: canonicalTranscriptCues(request.transcriptCues),
        analysis: structuredClone(request.analysis),
        conversationHistory: structuredClone(request.conversationHistory),
      }
      const { thread } = request
      if (thread.contentKey !== request.requestedContentKey
        || thread.analysisRunId !== request.requestedAnalysisRunId
        || thread.platform !== request.platform || thread.videoId !== request.videoId || thread.partId !== request.partId
        || thread.transcriptFingerprint !== await resolveAskTranscriptFingerprint({
          currentFingerprint: thread.transcriptFingerprint, transcriptCues: request.transcriptCues,
        })) throw new Error("Ask transcript identity mismatch.")
    }
    const {
      thread,
      requestedContentKey,
      requestedAnalysisRunId,
      question,
      providerRequest,
      platform,
      videoId,
      partId,
      analysis,
      transcriptCues,
      conversationHistory: { userMessageId, candidates },
    } = request

    const videoTitle = isDocumentKey(requestedContentKey) ? null : request.videoTitle
    const boundedHistory = groundQaConversationContext(candidates, transcriptCues, HARD_REPAIR_THRESHOLD_SEC)
    const contextPlan = planAskContext({
      question, videoId, videoTitle, transcriptCues, analysis, conversationHistory: boundedHistory,
    })
    const contextFingerprint = await sha256Hex(canonicalJson({
      strategy: ASK_CONTEXT_STRATEGY_VERSION, mode: contextPlan.mode, messages: contextPlan.messages,
    }))
    const conversationContextFingerprint = await computeBoundedConversationContextFingerprint(
      contextPlan.prompt.boundedHistory,
    )

    const qaCacheKey = await computeQaCacheKey({
      promptVersion: askPromptVersion(requestedContentKey),
      localSourceId,
      contentKey: requestedContentKey,
      transcriptFingerprint: thread.transcriptFingerprint,
      analysisRunId: thread.analysisRunId,
      providerProfileId: thread.providerProfileId,
      baseUrl: thread.providerBaseUrl,
      model: thread.providerModel,
      question,
      conversationContextFingerprint,
      contextFingerprint,
    })

    const taskSnapshot: AskExecutionTaskInputResult["taskSnapshot"] = {
      userMessageId,
      ...(localSourceId === undefined ? {} : { localSourceId }),
      contentKey: requestedContentKey,
      analysisRunId: requestedAnalysisRunId,
      transcriptFingerprint: thread.transcriptFingerprint,
      threadId: thread.id,
      platform,
      videoId,
      partId,
      videoTitle,
      question,
      providerProfileId: thread.providerProfileId,
      providerBaseUrl: thread.providerBaseUrl,
      providerModel: thread.providerModel,
      generationTimeoutSec: providerRequest.generationTimeoutSec ?? 600,
    }

    return {
      qaCacheKey,
      taskSnapshot,
      providerRequest: { ...providerRequest },
      taskAnalysis: analysis,
      taskTranscriptCues: [...transcriptCues],
      taskConversationHistory: boundedHistory,
    }
  }

  /**
   * Ask-specific transcript preflight. It delegates to the existing helper so
   * fingerprint computation and matching policy stay in one place; the root
   * keeps the load-epoch, generation, and UI-mapping guards around this call.
   */
  async function prepareExecutionTranscriptIdentity(
    request: AskExecutionTranscriptIdentityRequest,
  ): Promise<AskExecutionTranscriptIdentityResult> {
    return resolveAskTranscriptRequestIdentity(request)
  }

  /**
   * Fingerprint an open-thread request should be validated against. Delegates to
   * the shared resolver so the cue fingerprint remains the authority.
   */
  async function resolveOpenThreadTranscriptFingerprint(
    request: AskOpenThreadTranscriptRequest,
  ): Promise<string | null> {
    const { currentFingerprint, transcriptCues } = request
    return resolveAskTranscriptFingerprint({ currentFingerprint, transcriptCues })
  }

  /**
   * Execute one Ask task: QA cache lookup, optional model call, cache write,
   * and assistant-message persistence.
   *
   * Finalizing prevents user cancellation. A local source can still be
   * superseded or deleted between the two writes.
   */
  async function runExecutionTask(
    request: AskExecutionTaskRequest,
  ): Promise<AskExecutionTaskResult> {
    const {
      qaCacheKey,
      taskSnapshot,
      providerRequest,
      taskAnalysis,
      taskTranscriptCues,
      taskConversationHistory,
      consentRevision,
      signal,
      isTaskCurrent,
      setPhase,
    } = request

    const ensureTaskActive = () => {
      if (!isTaskCurrent()) throw new Error("Ask Video task is no longer active.")
      if (signal.aborted) {
        throw new DOMException("The Ask Video request was cancelled.", "AbortError")
      }
    }

    ensureTaskActive()
    if (!validAskSource(taskSnapshot)) throw new Error("Ask transcript identity mismatch.")
    const row = await getQaAnswer(qaCacheKey)
    ensureTaskActive()
    const { localSourceId } = taskSnapshot
    const local = localSourceId !== undefined
    const promptVersion = askPromptVersion(taskSnapshot.contentKey)
    const cachedAnswer = row && row.localSourceId === localSourceId
      && row.cacheKey === qaCacheKey && row.contentKey === taskSnapshot.contentKey
      && row.transcriptFingerprint === taskSnapshot.transcriptFingerprint
      && row.analysisRunId === taskSnapshot.analysisRunId
      && row.providerProfileId === taskSnapshot.providerProfileId
      && row.providerModel.trim() === taskSnapshot.providerModel.trim()
      && normalizeCacheBaseUrl(row.providerBaseUrl) === normalizeCacheBaseUrl(taskSnapshot.providerBaseUrl)
      && row.question.trim() === taskSnapshot.question.trim()
      && row.schemaVersion === VIDEO_QA_SCHEMA_VERSION && row.promptVersion === promptVersion
      ? row : null

    let answer: AskVideoAnswer
    if (cachedAnswer) {
      answer = cachedAnswer.answer
    } else {
      const result = await runAskVideo({
        provider: { ...providerRequest },
        consentRevision,
        ...(dependencies.runWithProviderCredential
          ? {
              credentialRequestGuard: async (start) => {
                await request.verifyDispatch?.()
                return dependencies.runWithProviderCredential!({
                  providerId: providerRequest.providerProfileId,
                  displayedProvider: providerRequest.displayedProvider,
                  sourceBaseUrl: providerRequest.credentialBaseUrl,
                  targetBaseUrl: providerRequest.baseUrl,
                  credentialRevision: providerRequest.credentialRevision,
                  ...(providerRequest.allowCredentialDestinationMismatch
                    ? {
                        allowCredentialDestinationMismatch: true,
                        consent: providerRequest.credentialConsent!,
                      }
                    : {}),
                } satisfies ProviderCredentialRequest, (apiKey) => {
                  ensureTaskActive()
                  return start(apiKey)
                })
              },
            }
          : {}),
        question: taskSnapshot.question,
        transcript: {
          videoId: taskSnapshot.videoId,
          title: taskSnapshot.videoTitle,
          cues: taskTranscriptCues,
        },
        analysis: taskAnalysis,
        conversationHistory: taskConversationHistory,
        signal,
        onRepairStart: () => {
          if (local) ensureTaskActive()
          setPhase("repairing")
        },
      })
      answer = result.answer
    }

    ensureTaskActive()
    setPhase("finalizing")
    if (local) ensureTaskActive()

    if (!cachedAnswer) {
      const timestamp = now()
      await withAiConsentForLocalWrite(consentRevision, () => saveQaAnswer({
        ...(local ? { localSourceId } : {}),
        cacheKey: qaCacheKey,
        contentKey: taskSnapshot.contentKey,
        transcriptFingerprint: taskSnapshot.transcriptFingerprint,
        analysisRunId: taskSnapshot.analysisRunId,
        providerProfileId: taskSnapshot.providerProfileId,
        providerBaseUrl: taskSnapshot.providerBaseUrl,
        providerModel: taskSnapshot.providerModel,
        question: taskSnapshot.question,
        schemaVersion: VIDEO_QA_SCHEMA_VERSION,
        promptVersion,
        answer,
        createdAt: timestamp,
        updatedAt: timestamp,
      }, () => isTaskCurrent() && !signal.aborted))
      if (local) ensureTaskActive()
    }

    const assistantMessage = await withAiConsentForLocalWrite(consentRevision, () => appendAssistantMessage({
      replyToUserMessageId: taskSnapshot.userMessageId,
      ...(local ? { localSourceId } : {}),
      threadId: taskSnapshot.threadId,
      role: "assistant",
      content: answer.answer,
      citations: answer.citations,
      suggestedJumps: answer.suggestedJumps,
      followUps: answer.followUps,
      ...(planAskContext({
        question: taskSnapshot.question, videoId: taskSnapshot.videoId,
        videoTitle: taskSnapshot.videoTitle, transcriptCues: taskTranscriptCues,
        analysis: taskAnalysis, conversationHistory: taskConversationHistory,
      }).mode !== "full" ? { contextLimited: true } : {}),
    }, () => isTaskCurrent() && !signal.aborted))

    if (local) ensureTaskActive()
    return { answer, assistantMessage }
  }

  /**
   * Execution generation commands. `capture` never mutates; `begin` and
   * `invalidate` each advance the counter exactly once and return the new value.
   */
  function captureExecutionGeneration(): number {
    return executionGeneration
  }

  function beginExecutionGeneration(): number {
    executionGeneration += 1
    return executionGeneration
  }

  function invalidateExecutionGeneration(): number {
    executionGeneration += 1
    return executionGeneration
  }

  function isExecutionGenerationCurrent(generation: number): boolean {
    return executionGeneration === generation
  }

  function beginThreadLoadGeneration(): number {
    threadLoadGeneration += 1
    return threadLoadGeneration
  }

  function invalidateThreadLoadGeneration(): number {
    threadLoadGeneration += 1
    return threadLoadGeneration
  }

  function isThreadLoadGenerationCurrent(generation: number): boolean {
    return threadLoadGeneration === generation
  }

  return {
    restoreConversation,
    openThread,
    deleteThread,
    prepareExecutionThread,
    prepareExecutionTurn,
    prepareExecutionTaskInput,
    runExecutionTask,
    prepareExecutionTranscriptIdentity,
    resolveOpenThreadTranscriptFingerprint,
    captureExecutionGeneration,
    beginExecutionGeneration,
    invalidateExecutionGeneration,
    isExecutionGenerationCurrent,
    beginThreadLoadGeneration,
    invalidateThreadLoadGeneration,
    isThreadLoadGenerationCurrent,
  }
}
