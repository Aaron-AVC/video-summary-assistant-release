import type { TranscriptSegment, VideoIdentity } from "@/features/platform/types"
import type { DocumentInfo } from "@/features/transcript/lib/document"
import type { TranscriptCacheEntity } from "@/lib/schemas/persistence"
import { TranscriptOperation } from "@/lib/runtime/transcript-operation"
import {
  StaleTranscriptError,
  type CurrentTranscriptResult,
} from "@/sidepanel/lib/load-current-transcript"
import {
  acquireTranscript,
  type CachedTranscriptCandidate,
  type TranscriptAcquisitionRequest,
  type TranscriptSessionSnapshot,
} from "@/sidepanel/transcript/transcript-acquisition"
import {
  buildAnalysisTaskTranscriptCacheWrite,
  buildTranscriptCacheWrite,
  prepareAnalysisTaskTranscriptFinalization,
  prepareCurrentTranscriptFinalization,
  type AnalysisTaskTranscriptFinalizationPlan,
  type AnalysisTaskTranscriptSource,
} from "@/sidepanel/transcript/transcript-finalization"

export type TranscriptSnapshot = {
  localSourceId?: string
  cues: TranscriptSegment[]
  identity: VideoIdentity | DocumentInfo | null
  title: string | null
  fingerprint: string | null
  rawVtt: string | null
  error: string | null
  isLoading: boolean
}

export type TranscriptPublication = {
  localSourceId?: string
  cues: TranscriptSegment[]
  identity: TranscriptSnapshot["identity"]
  title: string | null
  fingerprint: string | null
  rawVtt: string | null
}

type TranscriptListener = () => void

export type TranscriptControllerDependencies = {
  readCached: (contentKey: string) => Promise<CachedTranscriptCandidate | null>
  loadRemote: (input: {
    operation: TranscriptOperation
    request: TranscriptAcquisitionRequest
    isCurrent: () => boolean
    cachedTranscript?: import("@/features/platform/types").VideoTranscript
  }) => Promise<CurrentTranscriptResult>
  saveCache: (input: TranscriptCacheEntity, canWrite?: () => boolean) => Promise<unknown>
  now?: () => string
}

export type LoadCurrentTranscriptInput = {
  request: TranscriptAcquisitionRequest
  forceReload: boolean
  isTargetCurrent: () => boolean
  onFingerprintChanged?: (change: {
    previousFingerprint: string
    fingerprint: string | null
  }) => void
  onPublished?: (snapshot: TranscriptSnapshot) => void
}

export type AcquireTranscriptForTaskInput = {
  signal?: AbortSignal
  request: TranscriptAcquisitionRequest
  session: TranscriptSessionSnapshot
  forceReload: boolean
  isTaskCurrent: () => boolean
}

export type PrepareTaskFinalizationInput = {
  result: CurrentTranscriptResult
  taskSource: AnalysisTaskTranscriptSource
}

export type SaveTaskCacheInput = Parameters<typeof buildAnalysisTaskTranscriptCacheWrite>[0]

function createInitialSnapshot(): TranscriptSnapshot {
  return {
    cues: [],
    identity: null,
    title: null,
    fingerprint: null,
    rawVtt: null,
    error: null,
    isLoading: false,
  }
}

function cloneSnapshot(snapshot: TranscriptSnapshot): TranscriptSnapshot {
  return {
    ...snapshot,
    cues: snapshot.cues.map((cue) => ({ ...cue })),
    identity: snapshot.identity ? { ...snapshot.identity } : null,
  }
}

function sameIdentity(left: TranscriptSnapshot["identity"], right: TranscriptSnapshot["identity"]): boolean {
  if (left === right) return true
  if (!left || !right) return false
  return left.platform === right.platform
    && left.videoId === right.videoId
    && left.partId === right.partId
    && left.contentKey === right.contentKey
}

function sameCues(left: TranscriptSegment[], right: TranscriptSegment[]): boolean {
  if (left === right) return true
  if (left.length !== right.length) return false
  return left.every((cue, index) => {
    const other = right[index]
    return cue.startSec === other.startSec
      && cue.endSec === other.endSec
      && cue.text === other.text
  })
}

function checkTranscriptIdentity(request: TranscriptAcquisitionRequest, result: CurrentTranscriptResult) {
  if (!sameIdentity(request.video, result.video)) throw new StaleTranscriptError()
}

function sameSnapshot(left: TranscriptSnapshot, right: TranscriptSnapshot): boolean {
  return sameCues(left.cues, right.cues)
    && sameIdentity(left.identity, right.identity)
    && left.localSourceId === right.localSourceId
    && left.title === right.title
    && left.fingerprint === right.fingerprint
    && left.rawVtt === right.rawVtt
    && left.error === right.error
    && left.isLoading === right.isLoading
}

export class TranscriptController {
  private snapshot = createInitialSnapshot()
  private loadEpoch = 0
  private manual?: TranscriptOperation
  private readonly listeners = new Set<TranscriptListener>()

  constructor(private readonly dependencies: TranscriptControllerDependencies) {}

  getSnapshot(): TranscriptSnapshot {
    return cloneSnapshot(this.snapshot)
  }

  subscribe(listener: TranscriptListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  beginLoadEpoch(): number {
    this.manual?.abort(new StaleTranscriptError())
    this.loadEpoch += 1
    return this.loadEpoch
  }

  invalidateLoadEpoch(): number {
    const epoch = this.beginLoadEpoch()
    if (this.manual) this.setLoading(false)
    return epoch
  }

  cancelLoad(): void {
    this.manual?.cancel()
  }

  captureLoadEpoch(): number {
    return this.loadEpoch
  }

  isLoadEpochCurrent(epoch: number): boolean {
    return this.loadEpoch === epoch
  }

  async loadCurrent({
    request,
    forceReload,
    isTargetCurrent,
    onFingerprintChanged,
    onPublished,
  }: LoadCurrentTranscriptInput): Promise<CurrentTranscriptResult> {
    const epoch = this.beginLoadEpoch()
    const operation = new TranscriptOperation()
    this.manual = operation
    const ownsTarget = () => this.isLoadEpochCurrent(epoch) && isTargetCurrent()
    const isCurrent = () => !operation.signal.aborted && ownsTarget()
    const check = () => {
      operation.check()
      if (!ownsTarget()) throw new StaleTranscriptError()
    }

    this.setLoading(true)
    this.setError(null)

    try {
      const currentSnapshot = this.getSnapshot()
      const session: TranscriptSessionSnapshot = {
        identity: currentSnapshot.identity?.platform ? currentSnapshot.identity : null,
        segments: currentSnapshot.cues,
        rawVtt: currentSnapshot.rawVtt,
      }
      const result = await operation.wait(() => acquireTranscript({
        request,
        session,
        forceReload,
        isCurrent,
        readCached: this.dependencies.readCached,
        loadRemote: input => this.dependencies.loadRemote({ ...input, operation }),
      }))
      check()
      checkTranscriptIdentity(request, result)
      const previousFingerprint = this.snapshot.fingerprint
      const finalization = await operation.wait(() => prepareCurrentTranscriptFinalization({
        result,
        previousFingerprint,
        isCurrent,
      }))
      check()

      if (finalization.shouldInvalidateAsk && previousFingerprint) {
        onFingerprintChanged?.({
          previousFingerprint,
          fingerprint: finalization.fingerprint,
        })
      }

      check()
      this.publish({
        ...finalization.publication,
        fingerprint: finalization.fingerprint,
      })
      onPublished?.(this.getSnapshot())

      const now = this.dependencies.now?.() ?? new Date().toISOString()
      check()
      await operation.wait(() => this.dependencies.saveCache(buildTranscriptCacheWrite({
        result,
        fingerprint: finalization.fingerprint,
        now,
      }), () => isCurrent() && Date.now() < operation.deadlineAt))
      check()
      return result
    } catch (error) {
      if (ownsTarget() && !(error instanceof DOMException && error.name === "AbortError")) {
        this.setError(error instanceof Error ? error.message : "Unknown transcript error.")
      }
      throw error
    } finally {
      operation.dispose()
      if (this.manual === operation) this.manual = undefined
      if (this.isLoadEpochCurrent(epoch)) this.setLoading(false)
    }
  }

  async acquireForTask({
    signal,
    request,
    session,
    forceReload,
    isTaskCurrent,
  }: AcquireTranscriptForTaskInput): Promise<CurrentTranscriptResult> {
    const operation = new TranscriptOperation(undefined, signal)
    try {
      const result = await operation.wait(() => acquireTranscript({
        request,
        session,
        forceReload,
        isCurrent: () => !operation.signal.aborted && isTaskCurrent(),
        readCached: this.dependencies.readCached,
        loadRemote: input => this.dependencies.loadRemote({ ...input, operation }),
      }))
      checkTranscriptIdentity(request, result)
      return result
    } finally {
      operation.dispose()
    }
  }

  async prepareTaskFinalization({
    result,
    taskSource,
  }: PrepareTaskFinalizationInput): Promise<AnalysisTaskTranscriptFinalizationPlan> {
    return prepareAnalysisTaskTranscriptFinalization({ result, taskSource })
  }

  async saveTaskCache(input: SaveTaskCacheInput, canWrite?: () => boolean): Promise<void> {
    await this.dependencies.saveCache(buildAnalysisTaskTranscriptCacheWrite(input), canWrite)
  }

  publish(publication: TranscriptPublication): TranscriptSnapshot {
    return this.commit({
      ...this.snapshot,
      cues: publication.cues.map((cue) => ({ ...cue })),
      identity: publication.identity ? { ...publication.identity } : null,
      localSourceId: publication.localSourceId,
      title: publication.title,
      fingerprint: publication.fingerprint,
      rawVtt: publication.rawVtt,
    })
  }

  setFingerprint(fingerprint: string | null): TranscriptSnapshot {
    return this.commit({ ...this.snapshot, fingerprint })
  }

  setError(error: string | null): TranscriptSnapshot {
    return this.commit({ ...this.snapshot, error })
  }

  setLoading(isLoading: boolean): TranscriptSnapshot {
    return this.commit({ ...this.snapshot, isLoading })
  }

  reset(): TranscriptSnapshot {
    return this.commit(createInitialSnapshot())
  }

  private commit(next: TranscriptSnapshot): TranscriptSnapshot {
    if (sameSnapshot(this.snapshot, next)) return this.getSnapshot()
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
    return this.getSnapshot()
  }
}
