import { db } from "@/lib/db"
import { compareChapters } from "@/features/analysis/lib/normalize-video-analysis"
import { hasMatchingRun, sameCues, verifiedDocumentSource } from "@/lib/db/run-association"
import { parseContentKey } from "@/features/platform/content-key"
import { documentTitle, isDocumentKey } from "@/features/transcript/lib/document"
import { computeTranscriptFingerprint, matchesChapterOwner, matchesLocalAnalysisResult } from "@/lib/persistence/cache-identity"
import { runWriteWithQuotaGuard } from "@/lib/db/errors"
import { sanitizeProviderConfigForExport } from "@/lib/export/provider-config-export"
import type { DatabaseSchema } from "@/lib/db/schema"
import { sha256Hex } from "@/lib/persistence/cache-identity"
import { markTranscriptDeletion } from "./transcript-delete-generation"
import {
  RECENT_VIDEOS_RETENTION_LIMIT,
  TRANSCRIPT_RAW_VTT_RETENTION_DAYS
} from "@/lib/db/schema"
import {
  analysisRunSchema,
  segmentSummarySchema,
  analysisCacheSchema,
  knowledgeItemSchema,
  localTranscriptSchema,
  persistenceExportSchema,
  recentVideoSchema,
  qaAnswerSchema,
  qaMessageSchema,
  qaThreadSchema,
  transcriptCacheSchema,
  transcriptSelectionSchema,
  transcriptSnapshotSchema,
  videoRecordSchema
} from "@/lib/schemas/persistence"
import type {
  AnalysisCacheEntity,
  QaAnswerEntity,
  TranscriptCacheEntity,
  VideoRecordEntity
} from "@/lib/schemas/persistence"
import type {
  AnalysisRunEntity,
  PersistenceExport,
  RecentVideoEntity,
  SegmentSummaryEntity,
  TranscriptSnapshotEntity
} from "@/lib/schemas/persistence"

export type SaveAnalysisRunInput = {
  analysisRun: AnalysisRunEntity
  segments: SegmentSummaryEntity[]
  recentVideo: null | Omit<RecentVideoEntity, "updatedAt"> & {
    updatedAt?: string
  }
}

export type RunRepositoryTransaction = <T>(
  mode: "r" | "rw",
  tables: (keyof DatabaseSchema)[],
  callback: () => Promise<T>
) => Promise<T>

export type HistoryRepositoryOptions = {
  recentVideosRetentionLimit?: number
  transcriptRawVttRetentionDays?: number
  now?: () => Date
  runTransaction?: RunRepositoryTransaction
}

export type SavedAnalysisRunAggregate = {
  analysisRun: AnalysisRunEntity
  segments: SegmentSummaryEntity[]
  transcript: TranscriptSnapshotEntity | (TranscriptCacheEntity & { localSourceId?: never }) | null
  videoRecord: VideoRecordEntity | null
}

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000

function byNewest<T extends { updatedAt: string }>(items: T[]) {
  return [...items].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
}

function normalizeAnalysisRun(analysisRun: AnalysisRunEntity) {
  return analysisRunSchema.parse(analysisRun)
}

function isPlatformRow(row: object) {
  return !("contentKey" in row && isDocumentKey(row.contentKey)) &&
    (!("localSourceId" in row) || row.localSourceId === undefined)
}

function isYouTubeRow(row: TranscriptSnapshotEntity | AnalysisRunEntity) {
  return isPlatformRow(row) && (!row.platform || row.platform === "youtube") &&
    (!row.contentKey || row.contentKey === `youtube:${row.videoId}`)
}

function matchesOwner(row: { contentKey?: string; videoId: string | null; platform?: string | null; partId?: string | null }) {
  if (isDocumentKey(row.contentKey)) return row.videoId === null && row.platform === null && row.partId === null
  const owner = row.contentKey && parseContentKey(row.contentKey)
  return !!owner && owner.videoId === row.videoId && (!row.platform || owner.platform === row.platform) &&
    (row.partId ?? null) === (owner.platform === "bilibili" ? owner.partId : null)
}

async function matchesFingerprint(snapshot: TranscriptSnapshotEntity | TranscriptCacheEntity, run: AnalysisRunEntity) {
  const expected = run.transcriptFingerprint
  if (snapshot.fingerprint && expected && snapshot.fingerprint !== expected) return false
  // Older platform records may have no fingerprint or an opaque pre-v2 identifier.
  const digest = expected ?? snapshot.fingerprint
  if (!digest || !/^[a-f0-9]{64}$/.test(digest)) return isPlatformRow(run)
  return await computeTranscriptFingerprint(snapshot.cues) === digest
}

function normalizeSegments(segments: SegmentSummaryEntity[]) {
  return segments.map((segment) => segmentSummarySchema.parse(segment))
}

async function validateLocalExport(data: PersistenceExport) {
  const sources = new Map(data.localTranscripts?.map(source => [source.sourceId, source]))
  const runs = new Map(data.analysisRuns.map(run => [run.id, run]))
  const snapshots = new Map(data.transcriptSnapshots.map(row => [row.id, row]))
  const threads = new Map(data.qaThreads?.map(thread => [thread.id, thread]))
  function invalid(table: keyof PersistenceExport, id: string): never {
    throw new Error(`Invalid local evidence in export: ${table}/${id}`)
  }
  for (const source of sources.values()) {
    if (await computeTranscriptFingerprint(source.cues) !== source.fingerprint) invalid("localTranscripts", source.sourceId)
  }
  for (const { selected, ownerKey } of data.transcriptSelections ?? []) {
    if (selected && selected !== "platform" && sources.get(selected)?.ownerKey !== ownerKey) {
      invalid("transcriptSelections", ownerKey)
    }
  }
  for (const snapshot of data.transcriptSnapshots) {
    if (isPlatformRow(snapshot)) continue
    const source = sources.get(snapshot.localSourceId)
    if (!source || !matchesOwner(snapshot) || source.ownerKey !== snapshot.contentKey || source.fingerprint !== snapshot.fingerprint ||
      !sameCues(source.cues, snapshot.cues)) invalid("transcriptSnapshots", snapshot.id)
  }
  for (const run of data.analysisRuns) {
    const snapshot = snapshots.get(run.transcriptSnapshotId)
    if (isPlatformRow(run) && (!snapshot || isPlatformRow(snapshot))) continue
    const source = sources.get(run.localSourceId)
    if (!source || !matchesOwner(run) || source.ownerKey !== run.contentKey || source.fingerprint !== run.transcriptFingerprint ||
      (snapshot && snapshot.localSourceId !== run.localSourceId)) invalid("analysisRuns", run.id)
  }
  const segmentsByRun = new Map<string, SegmentSummaryEntity[]>()
  for (const segment of data.segmentSummaries) {
    const run = runs.get(segment.analysisRunId)
    if (!isDocumentKey(segment.contentKey) && (!run || isPlatformRow(run))) continue
    if (!run || !matchesChapterOwner(segment, run)) invalid("segmentSummaries", segment.id)
    const segments = segmentsByRun.get(run.id) ?? []
    segments.push(segment)
    segmentsByRun.set(run.id, segments)
  }
  for (const table of ["analysisCache", "qaAnswers", "qaThreads"] as const) {
    for (const row of data[table] ?? []) {
      const run = runs.get(row.analysisRunId)
      if (isPlatformRow(row) && (!run || isPlatformRow(run))) continue
      if (!run || run.status !== "completed" || run.contentKey !== row.contentKey ||
        run.localSourceId !== row.localSourceId || run.transcriptFingerprint !== row.transcriptFingerprint ||
        ("videoId" in row && !matchesOwner(row))) invalid(table, "id" in row ? row.id : row.cacheKey)
      if ("analysis" in row && row.localSourceId && row.analysis &&
        !matchesLocalAnalysisResult(row, run, segmentsByRun.get(run.id) ?? [])) {
        invalid("analysisCache", row.cacheKey)
      }
    }
  }
  for (const message of data.qaMessages ?? []) {
    const thread = threads.get(message.threadId)
    if (thread?.localSourceId !== message.localSourceId) invalid("qaMessages", message.id)
  }
}

function withoutTranscriptSourceUrl<T extends { sourceUrl?: string | null }>(
  row: T
): Omit<T, "sourceUrl"> & { sourceUrl: null } {
  return { ...row, sourceUrl: null }
}

type IndexedCollection<T> = {
  equals?: (key: unknown) => {
    reverse?: () => { first: () => Promise<T | undefined> }
    first?: () => Promise<T | undefined>
    toArray: () => Promise<T[]>
  }
  between?: (lower: unknown[], upper: unknown[]) => {
    reverse: () => { first: () => Promise<T | undefined> }
  }
}

async function queryLatestByCompoundIndex<T>(
  table: { where: (index: string) => IndexedCollection<T> },
  index: string,
  key: unknown,
): Promise<T | null> {
  const collection = table.where(index)
  const equals = collection.equals?.(key)
  if (equals?.reverse) return (await equals.reverse().first()) ?? null
  if (equals?.first) return (await equals.first()) ?? null
  return (await equals?.toArray?.())?.[0] ?? null
}

async function queryLatestByCompoundPrefix<T>(
  table: { where: (index: string) => IndexedCollection<T> },
  index: string,
  prefix: string,
): Promise<T | null> {
  const collection = table.where(index)
  if (!collection.between) return null
  return (await collection.between([prefix, ""], [prefix, "￿"]).reverse().first()) ?? null
}

export function createHistoryRepository(database = db, options: HistoryRepositoryOptions = {}) {
  const recentVideosRetentionLimit =
    options.recentVideosRetentionLimit ?? RECENT_VIDEOS_RETENTION_LIMIT
  const transcriptRawVttRetentionDays =
    options.transcriptRawVttRetentionDays ?? TRANSCRIPT_RAW_VTT_RETENTION_DAYS
  const now = options.now ?? (() => new Date())
  const runTransaction: RunRepositoryTransaction =
    options.runTransaction ?? ((mode, tables, callback) => {
      if (mode === "r" && !database.transaction) return callback()
      return database.transaction(mode, tables, callback)
    })

  async function guardedWrite<T>(tables: (keyof DatabaseSchema)[], canWrite: (() => boolean) | undefined,
    write: () => Promise<T>) {
    return runTransaction("rw", tables, async () => {
      if (canWrite && !canWrite()) throw new Error("History write cancelled")
      const result = await write()
      if (canWrite && !canWrite()) throw new Error("History write cancelled")
      return result
    })
  }

  async function requireSource(row: { localSourceId?: string; contentKey?: string }, fingerprint?: string | null) {
    if (!row.localSourceId) return
    const source = await database.localTranscripts.get(row.localSourceId)
    if (!source || source.ownerKey !== row.contentKey || !fingerprint || source.fingerprint !== fingerprint) {
      throw new Error("Local transcript unavailable")
    }
    if (isDocumentKey(row.contentKey)) {
      const verified = await verifiedDocumentSource(source, row.contentKey, fingerprint)
      if (!verified) throw new Error("Invalid document source")
      return verified
    }
    return source
  }

  async function latestPlatformRun(rows: AnalysisRunEntity[]) {
    for (const run of byNewest(rows)) {
      const snapshot = await database.transcriptSnapshots?.get(run.transcriptSnapshotId)
      if (!snapshot || isPlatformRow(snapshot)) return normalizeAnalysisRun(run)
    }
    return null
  }

  async function readSegments(run: AnalysisRunEntity) {
    if (run.localSourceId && !matchesOwner(run)) return null
    const rows = await database.segmentSummaries.where("analysisRunId").equals(run.id).toArray()
    const segments = segmentSummarySchema.array().safeParse(rows).data
    if (!segments || !segments.every(segment => matchesChapterOwner(segment, run))) return null
    return segments.sort(compareChapters)
  }

  function saveLinked<T extends AnalysisCacheEntity | QaAnswerEntity>(table: "analysisCache" | "qaAnswers",
    row: T, canWrite: (() => boolean) | undefined, put: () => Promise<unknown>) {
    return runWriteWithQuotaGuard(() => guardedWrite([table, "analysisRuns", "localTranscripts"], canWrite, async () => {
      if (!await hasMatchingRun(database, row)) throw new Error("Analysis run unavailable")
      await put()
      return row
    }))
  }

  const stores = database as typeof database & {
    videoRecords?: typeof database.videoRecords
    transcriptCache?: typeof database.transcriptCache
    analysisCache?: typeof database.analysisCache
    qaAnswers?: typeof database.qaAnswers
    qaThreads?: typeof database.qaThreads
    qaMessages?: typeof database.qaMessages
    knowledgeItems?: typeof database.knowledgeItems
  }

  type AnyRow = Record<string, any>
  type AnyTable = {
    toArray: () => Promise<AnyRow[]>
    bulkDelete?: (keys: string[]) => Promise<unknown>
    clear?: () => Promise<unknown>
  }

  async function rowsBy(
    table: AnyTable | undefined,
    predicate: (row: AnyRow) => boolean
  ): Promise<AnyRow[]> {
    if (!table) return []
    return (await table.toArray()).filter(predicate)
  }

  async function deleteRows(
    table: AnyTable | undefined,
    rows: AnyRow[],
    key: (row: AnyRow) => unknown
  ) {
    if (!table?.bulkDelete || rows.length === 0) return
    const keys = rows.map(key).filter((value): value is string => typeof value === "string")
    if (keys.length > 0) await table.bulkDelete(keys)
  }

  async function deleteQaForRun(
    analysisRunId: string,
    contentKey?: string,
    additionalRunIds: string[] = []
  ) {
    const matchesRun = (row: AnyRow) => (
      row.analysisRunId === analysisRunId
      || (typeof row.analysisRunId === "string" && additionalRunIds.includes(row.analysisRunId))
    )
    const answers = await rowsBy(stores.qaAnswers, (row) => (
      matchesRun(row) || (contentKey !== undefined && row.contentKey === contentKey)
    ))
    await deleteRows(stores.qaAnswers, answers, (row) => row.cacheKey)

    const threads = await rowsBy(stores.qaThreads, (row) => (
      matchesRun(row) || (contentKey !== undefined && row.contentKey === contentKey)
    ))
    const threadIds = threads.map((row) => row.id).filter((id): id is string => typeof id === "string")
    const messages = await rowsBy(stores.qaMessages, (row) => (
      typeof row.threadId === "string" && threadIds.includes(row.threadId)
    ))
    await deleteRows(stores.qaMessages, messages, (row) => row.id)
    await deleteRows(stores.qaThreads, threads, (row) => row.id)
  }

  async function savedTranscript(run: AnalysisRunEntity): Promise<SavedAnalysisRunAggregate["transcript"]> {
    const row = await database.transcriptSnapshots.get(run.transcriptSnapshotId)
    const snapshot = row && transcriptSnapshotSchema.safeParse(row).data
    if (row && (!snapshot || snapshot.localSourceId !== run.localSourceId || snapshot.videoId !== run.videoId)) {
      return null
    }
    if (run.localSourceId) {
      if (!run.contentKey || !matchesOwner(run) || !run.transcriptFingerprint) return null
      const source = localTranscriptSchema.safeParse(await database.localTranscripts.get(run.localSourceId)).data
      if (!source || source.ownerKey !== run.contentKey || source.fingerprint !== run.transcriptFingerprint ||
        await computeTranscriptFingerprint(source.cues) !== source.fingerprint) return null
      if (snapshot) {
        if (snapshot.contentKey !== source.ownerKey || !matchesOwner(snapshot) ||
          snapshot.fingerprint !== source.fingerprint || !sameCues(snapshot.cues, source.cues)) return null
        return { ...snapshot, rawVtt: null, sourceUrl: null }
      }
      const createdAt = new Date(source.createdAt).toISOString()
      return transcriptSnapshotSchema.parse({
        id: run.transcriptSnapshotId, localSourceId: source.sourceId, contentKey: source.ownerKey,
        videoId: run.videoId, platform: run.platform, partId: run.partId, fingerprint: source.fingerprint,
        cues: source.cues, language: source.language, rawVtt: null, sourceUrl: null, createdAt, updatedAt: createdAt
      })
    }

    const owner = run.contentKey ?? `youtube:${run.videoId}`
    if (snapshot) {
      if ((snapshot.contentKey ?? `youtube:${snapshot.videoId}`) !== owner ||
        (snapshot.platform && run.platform && snapshot.platform !== run.platform) ||
        (snapshot.partId ?? null) !== (run.partId ?? null) || !await matchesFingerprint(snapshot, run)) return null
      return withoutTranscriptSourceUrl(snapshot)
    }
    if (!run.contentKey || !stores.transcriptCache) return null
    const candidates = (await stores.transcriptCache.toArray()).filter(candidate =>
      isPlatformRow(candidate) && candidate.contentKey === owner && candidate.videoId === run.videoId &&
      (!run.transcriptFingerprint || candidate.fingerprint === run.transcriptFingerprint))
    for (const candidate of byNewest(candidates)) {
      const cached = transcriptCacheSchema.safeParse(candidate).data
      if (cached && await matchesFingerprint(cached, run)) return withoutTranscriptSourceUrl(cached)
    }
    return null
  }

  async function trimRecentVideos() {
    const allRecent = byNewest(await database.recentVideos.toArray())
    if (allRecent.length <= recentVideosRetentionLimit) {
      return
    }
    const stale = allRecent.slice(recentVideosRetentionLimit)
    const staleIds = stale.map((entry) => entry.videoId)
    await database.recentVideos.bulkDelete(staleIds)
  }

  async function shedOldRawVtt() {
    if (transcriptRawVttRetentionDays <= 0) {
      return
    }
    const cutoff = new Date(now().getTime() - transcriptRawVttRetentionDays * MILLISECONDS_PER_DAY)
    const cutoffIso = cutoff.toISOString()
    const allSnapshots = await database.transcriptSnapshots.toArray()
    const stale = allSnapshots.filter(
      (snapshot) => snapshot.rawVtt !== null && snapshot.updatedAt < cutoffIso
    )
    if (stale.length === 0) {
      return
    }
    await database.transcriptSnapshots.bulkPut(
      stale.map((snapshot) => ({ ...snapshot, rawVtt: null }))
    )
  }

  async function shedOldCachedRawVtt() {
    if (transcriptRawVttRetentionDays <= 0) return
    const cacheTable = (database as typeof database & { transcriptCache?: typeof database.transcriptSnapshots }).transcriptCache
    if (!cacheTable) return
    const cutoffIso = new Date(now().getTime() - transcriptRawVttRetentionDays * MILLISECONDS_PER_DAY).toISOString()
    const stale = (await cacheTable.toArray()).filter(
      (snapshot) => snapshot.rawVtt !== null && snapshot.updatedAt < cutoffIso
    )
    if (stale.length > 0 && typeof cacheTable.bulkPut === "function") {
      await cacheTable.bulkPut(stale.map((snapshot) => ({ ...snapshot, rawVtt: null })))
    }
  }

  return {
    async saveTranscriptSnapshot(snapshot: TranscriptSnapshotEntity, canWrite?: () => boolean) {
      const sanitized = withoutTranscriptSourceUrl(transcriptSnapshotSchema.parse(snapshot))
      if (sanitized.localSourceId) {
        sanitized.rawVtt = null
        if (!matchesOwner(sanitized) || await computeTranscriptFingerprint(sanitized.cues) !== sanitized.fingerprint) {
          throw new Error("Invalid local snapshot")
        }
      }
      return runWriteWithQuotaGuard(() => guardedWrite(["transcriptSnapshots", "localTranscripts"], canWrite, async () => {
        const source = await requireSource(sanitized, sanitized.fingerprint)
        if (sanitized.videoId === null && (!source || !sameCues(source.cues, sanitized.cues))) {
          throw new Error("Invalid document snapshot")
        }
        await database.transcriptSnapshots.put(sanitized)
        if (sanitized.videoId !== null) await shedOldRawVtt()
        return sanitized
      }))
    },
    async saveOrReuseTranscriptSnapshot(input: TranscriptCacheEntity, canWrite?: () => boolean) {
      if (!isPlatformRow(input)) throw new Error("Local transcripts cannot enter the platform cache")
      const parsed = withoutTranscriptSourceUrl(transcriptCacheSchema.parse(input))
      const cacheTable = (database as typeof database & { transcriptCache?: typeof database.transcriptSnapshots }).transcriptCache
      if (!cacheTable) return parsed
      return runWriteWithQuotaGuard(async () => {
        let existing: TranscriptCacheEntity | null = null
        if (parsed.fingerprint) {
          existing = await queryLatestByCompoundIndex(
            cacheTable as never,
            "[contentKey+fingerprint]",
            [parsed.contentKey, parsed.fingerprint],
          )
        }
        if (existing && !isPlatformRow(existing)) existing = null
        if (!existing) {
          for (const row of await cacheTable.toArray()) {
            if (isPlatformRow(row) && row.contentKey === parsed.contentKey && row.fingerprint === parsed.fingerprint) {
              existing = row
              break
            }
          }
        }
        const stored = { ...parsed, id: existing?.id ?? parsed.id }
        if (canWrite && !canWrite()) return null
        await cacheTable.put(stored)
        await shedOldCachedRawVtt()
        return stored
      })
    },
    async saveTranscriptCache(input: TranscriptCacheEntity, canWrite?: () => boolean) {
      return this.saveOrReuseTranscriptSnapshot(input, canWrite)
    },
    async getLatestTranscriptByContentKey(contentKey: string) {
      const cacheTable = (database as typeof database & { transcriptCache?: typeof database.transcriptSnapshots }).transcriptCache
      let cached: TranscriptCacheEntity | null = null
      if (cacheTable) {
        cached = await queryLatestByCompoundPrefix(
          cacheTable as never,
          "[contentKey+updatedAt]",
          contentKey,
        )
        if (!cached || !isPlatformRow(cached)) {
          const parsed: TranscriptCacheEntity[] = []
          for (const row of await cacheTable.toArray()) {
            if (row.contentKey !== contentKey || !isPlatformRow(row)) continue
            try { parsed.push(withoutTranscriptSourceUrl(transcriptCacheSchema.parse(row))) } catch { /* ignore corrupt cache rows */ }
          }
          cached = byNewest(parsed)[0] ?? null
        } else {
          try { cached = withoutTranscriptSourceUrl(transcriptCacheSchema.parse(cached)) } catch { cached = null }
        }
      }
      if (cached) return cached
      if (contentKey.startsWith("youtube:")) {
        const videoId = contentKey.slice("youtube:".length)
        const legacy = await this.getLatestTranscriptSnapshotByVideoId(videoId)
        if (legacy) {
          return {
            ...legacy,
            platform: "youtube" as const,
            contentKey,
            partId: null,
            fingerprint: null
          }
        }
      }
      return null
    },
    async getTranscriptSnapshotById(id: string) {
      const row = await database.transcriptSnapshots.get(id)
      return row ? withoutTranscriptSourceUrl(transcriptSnapshotSchema.parse(row)) : null
    },
    async saveVideoRecord(input: VideoRecordEntity, canWrite?: () => boolean) {
      const parsed = videoRecordSchema.parse(input)
      const table = (database as typeof database & { videoRecords?: typeof database.recentVideos }).videoRecords
      if (!table) return parsed
      return runWriteWithQuotaGuard(() => guardedWrite(["videoRecords"], canWrite, async () => {
        await table.put(parsed)
        return parsed
      }))
    },
    async saveAnalysisCache(input: AnalysisCacheEntity, canWrite?: () => boolean) {
      const parsed = analysisCacheSchema.parse(input)
      const table = (database as typeof database & { analysisCache?: typeof database.analysisRuns }).analysisCache
      if (!table) return parsed
      return saveLinked("analysisCache", parsed, canWrite, () => table.put(parsed))
    },
    async getAnalysisCache(cacheKey: string) {
      const table = (database as typeof database & { analysisCache?: typeof database.analysisRuns }).analysisCache
      if (!table) return null
      const row = await table.get(cacheKey)
      if (!row) return null
      const parsed = analysisCacheSchema.safeParse(row).data
      if (!parsed) return null
      parsed.analysis?.chapters.sort(compareChapters)
      if (!parsed.localSourceId || !parsed.analysis) return await hasMatchingRun(database, parsed) ? parsed : null
      if (!parsed.analysisRunId || parsed.cacheKey !== cacheKey) return null
      const run = analysisRunSchema.safeParse(await database.analysisRuns.get(parsed.analysisRunId)).data
      if (!run) return null
      const segments = await readSegments(run)
      if (!segments || !matchesLocalAnalysisResult(parsed, run, segments) || !await savedTranscript(run)) return null
      return parsed
    },
    async saveQaAnswer(input: QaAnswerEntity, canWrite?: () => boolean) {
      const parsed = qaAnswerSchema.parse(input)
      const table = (database as typeof database & { qaAnswers?: typeof database.analysisRuns }).qaAnswers
      if (!table) return parsed
      return saveLinked("qaAnswers", parsed, canWrite, () => table.put(parsed))
    },
    async getQaAnswer(cacheKey: string) {
      const table = (database as typeof database & { qaAnswers?: typeof database.analysisRuns }).qaAnswers
      if (!table) return null
      const row = await table.get(cacheKey)
      if (!row) return null
      const parsed = qaAnswerSchema.safeParse(row).data
      return parsed && await hasMatchingRun(database, parsed) ? parsed : null
    },
    async saveAnalysisRun(input: SaveAnalysisRunInput, canWrite?: () => boolean) {
      return runWriteWithQuotaGuard(async () => {
        const analysisRun = normalizeAnalysisRun(input.analysisRun)
        const segments = normalizeSegments(input.segments)
        if (!segments.every(segment => matchesChapterOwner(segment, analysisRun))) {
          throw new Error("Analysis chapter owner mismatch")
        }

        const isCanonical = Boolean(analysisRun.contentKey)
        if ((analysisRun.videoId === null) !== (input.recentVideo === null)) {
          throw new Error("Invalid recent video for analysis owner")
        }
        const recentVideo = input.recentVideo && {
          ...input.recentVideo, updatedAt: input.recentVideo.updatedAt ?? analysisRun.updatedAt
        }
        // Canonical runs do not write recentVideos. Validate the legacy write
        // before starting the transaction to avoid any partial persistence.
        const validatedRecentVideo = isCanonical
          ? null
          : recentVideoSchema.parse(recentVideo)
        const tables: (keyof DatabaseSchema)[] = ["analysisRuns", "segmentSummaries"]
        if (!isCanonical) tables.push("recentVideos")
        if (analysisRun.localSourceId) tables.push("localTranscripts", "transcriptSnapshots")
        await guardedWrite(tables, canWrite, async () => {
          if (analysisRun.localSourceId) {
            const source = await requireSource(analysisRun, analysisRun.transcriptFingerprint)
            const snapshot = transcriptSnapshotSchema.parse(await database.transcriptSnapshots.get(analysisRun.transcriptSnapshotId))
            if (!matchesOwner(analysisRun) || snapshot.localSourceId !== analysisRun.localSourceId ||
              (analysisRun.videoId === null && (!source || !sameCues(snapshot.cues, source.cues))) ||
              snapshot.contentKey !== analysisRun.contentKey || snapshot.fingerprint !== analysisRun.transcriptFingerprint) {
              throw new Error("Invalid local analysis association")
            }
          }
          await database.analysisRuns.put(analysisRun)
          await database.segmentSummaries.bulkPut(segments)
          if (validatedRecentVideo) await database.recentVideos.put(validatedRecentVideo)
        })

        if (!isCanonical) await trimRecentVideos()

        return {
          ...analysisRun,
          segments,
          recentVideo: validatedRecentVideo ?? recentVideo
        }
      })
    },
    /**
     * Returns the most recently-updated transcript snapshot for a video, or
     * null if none exist. Uses the [videoId+updatedAt] compound index so the
     * sort happens inside Dexie / IndexedDB rather than after a full
     * .toArray() into JS memory. Falls back gracefully to a JS sort when the
     * test fake (or any future stand-in) doesn't expose the indexed query.
     */
    async getLatestTranscriptSnapshotByVideoId(
      videoId: string
    ): Promise<TranscriptSnapshotEntity | null> {
      const collection = database.transcriptSnapshots
        .where("[videoId+updatedAt]")
      const indexedQuery: unknown = (
        collection as unknown as {
          between?: (lower: unknown[], upper: unknown[]) => {
            reverse: () => { first: () => Promise<TranscriptSnapshotEntity | undefined> }
          }
        }
      ).between
      if (typeof indexedQuery === "function") {
        const matches = database.transcriptSnapshots
          .where("[videoId+updatedAt]")
          .between([videoId, ""], [videoId, "￿"])
          .reverse()
        const result = await (matches.filter ? matches.filter(isYouTubeRow) : matches).first()
        if (!result) return null
        if (isYouTubeRow(result)) return withoutTranscriptSourceUrl(result)
      }

      // Fallback for the test fake which only implements where().equals().toArray().
      const matching = await database.transcriptSnapshots
        .where("videoId")
        .equals(videoId)
        .toArray()
      const sorted = matching
        .filter(isYouTubeRow)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      return sorted[0] ? withoutTranscriptSourceUrl(sorted[0]) : null
    },
    async getCurrentAnalysisByVideoId(videoId: string) {
      const analysisRuns = await database.analysisRuns
        .where("videoId")
        .equals(videoId)
        .toArray()
      const latestRun = await latestPlatformRun(analysisRuns.filter(isYouTubeRow))

      if (!latestRun) {
        return null
      }

      const segments = await readSegments(latestRun)
      return segments && { ...latestRun, segments }
    },
    async getCurrentAnalysisByContentKey(contentKey: string) {
      const analysisRuns = (await database.analysisRuns.toArray()).filter(
        (row) => isPlatformRow(row) && row.contentKey === contentKey
      )
      const latestRun = await latestPlatformRun(analysisRuns)
      if (latestRun) {
        const segments = await readSegments(latestRun)
        return segments && { ...latestRun, segments }
      }
      const table = (database as typeof database & { analysisCache?: typeof database.analysisRuns }).analysisCache
      if (!table) {
        if (contentKey.startsWith("youtube:")) {
          const legacy = await this.getCurrentAnalysisByVideoId(contentKey.slice("youtube:".length))
          return legacy ? {
            ...legacy,
            platform: "youtube" as const,
            contentKey,
            partId: null
          } : null
        }
        return null
      }
      const rows = (await table.toArray()).filter(
        (row) => isPlatformRow(row) && row.contentKey === contentKey
      )
      const parsed = rows.flatMap((row) => {
        try { return [analysisCacheSchema.parse(row)] } catch { return [] }
      })
      let latest: AnalysisCacheEntity | undefined
      for (const candidate of byNewest(parsed)) {
        if (candidate.analysis && await hasMatchingRun(database, candidate)) {
          latest = candidate
          break
        }
      }
      if (!latest?.analysis && contentKey.startsWith("youtube:")) {
        const legacy = await this.getCurrentAnalysisByVideoId(contentKey.slice("youtube:".length))
        return legacy ? {
          ...legacy,
          platform: "youtube" as const,
          contentKey,
          partId: null
        } : null
      }
      return latest?.analysis ? {
        id: latest.analysisRunId ?? latest.cacheKey,
        videoId: latest.videoId,
        contentKey: latest.contentKey,
        platform: latest.platform,
        partId: latest.partId,
        transcriptFingerprint: latest.transcriptFingerprint,
        analysisSchemaVersion: latest.analysisSchemaVersion,
        analysisPromptVersion: latest.analysisPromptVersion,
        analysisCacheKey: latest.cacheKey,
        providerProfileId: latest.providerProfileId,
        providerBaseUrl: latest.providerBaseUrl,
        providerModel: latest.providerModel,
        summary: latest.analysis.summary,
        keyPoints: latest.analysis.keyPoints,
        topics: [],
        segments: latest.analysis.chapters.map((chapter, index) => ({
          id: `${latest.cacheKey}:chapter:${index}`,
          analysisRunId: latest.analysisRunId ?? latest.cacheKey,
          videoId: latest.videoId,
          title: chapter.title,
          summary: chapter.summary,
          detail: chapter.detail,
          startSec: chapter.startSec,
          endSec: chapter.endSec,
          createdAt: latest.createdAt,
          updatedAt: latest.updatedAt
        })),
        transcriptSnapshotId: "",
        providerConfigId: latest.providerProfileId,
        status: "completed" as const,
        errorMessage: null,
        createdAt: latest.createdAt,
        updatedAt: latest.updatedAt,
        completedAt: latest.updatedAt
      } : null
    },
    async getAnalysisRunById(analysisRunId: string) {
      const row = await database.analysisRuns.get(analysisRunId)
      if (!row) return null
      const analysisRun = normalizeAnalysisRun(row)
      const segments = await readSegments(analysisRun)
      return segments && { ...analysisRun, segments }
    },
    async getSavedAnalysisRunById(analysisRunId: string): Promise<SavedAnalysisRunAggregate | null> {
      const row = await database.analysisRuns.get(analysisRunId)
      if (!row) return null
      const analysisRun = normalizeAnalysisRun(row)
      const segments = await readSegments(analysisRun)
      if (!segments) return null

      const transcript = await savedTranscript(analysisRun)

      let videoRecord: VideoRecordEntity | null = null
      const recordsTable = (database as typeof database & { videoRecords?: typeof database.recentVideos }).videoRecords
      if (recordsTable && analysisRun.contentKey && analysisRun.videoId !== null) {
        const keyed = await (recordsTable as typeof recordsTable & { get?: (key: string) => Promise<unknown> }).get?.(analysisRun.contentKey)
        if (keyed) {
          try { videoRecord = videoRecordSchema.parse(keyed) } catch { videoRecord = null }
        }
        if (!videoRecord) {
          const candidates = (await recordsTable.toArray()).flatMap((candidate) => {
            if (candidate.contentKey !== analysisRun.contentKey) return []
            try { return [videoRecordSchema.parse(candidate)] } catch { return [] }
          })
          videoRecord = candidates[0] ?? null
        }
      }

      return { analysisRun, segments, transcript, videoRecord }
    },
    async deleteAnalysisRun(analysisRunId: string): Promise<void> {
      await runTransaction(
        "rw",
        [
          "transcriptSnapshots",
          "analysisRuns",
          "segmentSummaries",
          "recentVideos",
          "analysisCache",
          "qaAnswers",
          "qaThreads",
          "qaMessages"
        ],
        async () => {
          const row = await database.analysisRuns.get(analysisRunId)
          if (!row) return
          const analysisRun = normalizeAnalysisRun(row)
          const segments = await database.segmentSummaries
            .where("analysisRunId")
            .equals(analysisRunId)
            .toArray()
          await deleteRows(database.segmentSummaries, segments, (segment) => segment.id)

          await database.analysisRuns.delete(analysisRunId)

          if (analysisRun.localSourceId) {
            const snapshotId = analysisRun.transcriptSnapshotId
            const snapshot = await database.transcriptSnapshots.get(snapshotId)
            if (snapshot?.localSourceId === analysisRun.localSourceId && snapshot.contentKey === analysisRun.contentKey &&
              !(await database.analysisRuns.where("transcriptSnapshotId").equals(snapshotId).count())) {
              await database.transcriptSnapshots.delete(snapshotId)
            }
          }

          const caches = await rowsBy(stores.analysisCache, (cache) => (
            (!cache.analysisRunId && cache.cacheKey === analysisRun.analysisCacheKey &&
              cache.localSourceId === analysisRun.localSourceId)
            || cache.analysisRunId === analysisRunId
          ))
          await deleteRows(stores.analysisCache, caches, (cache) => cache.cacheKey)
          await deleteQaForRun(analysisRunId)
          if (analysisRun.videoId === null) return

          // A legacy recentVideos row can otherwise resurrect deleted history
          // after canonical suppression is no longer present. Remove only rows
          // explicitly bound to this run; unrelated legacy rows remain intact.
          const legacyRows = await rowsBy(database.recentVideos, (recent) => (
            recent.analysisRunId === analysisRunId
          ))
          await deleteRows(database.recentVideos, legacyRows, (recent) => recent.videoId)
        }
      )
    },
    async deleteVideoData(contentKey: string): Promise<void> {
      if (isDocumentKey(contentKey)) throw new Error("Document deletion requires an exact source ID")
      const ownerHash = await sha256Hex(contentKey)
      await runTransaction(
        "rw",
        [
          "transcriptDeleteGenerations",
          "localTranscripts",
          "transcriptSelections",
          "analysisRuns",
          "segmentSummaries",
          "recentVideos",
          "transcriptSnapshots",
          "videoRecords",
          "transcriptCache",
          "analysisCache",
          "qaAnswers",
          "qaThreads",
          "qaMessages",
          "knowledgeItems"
        ],
        async () => {
          await stores.localTranscripts?.where("ownerKey").equals(contentKey).delete()
          await stores.transcriptSelections?.delete(contentKey)
          if (stores.transcriptDeleteGenerations) await markTranscriptDeletion(stores.transcriptDeleteGenerations, ownerHash)
          const belongsToVideo = (row: AnyRow) => row.contentKey === contentKey ||
            (!row.contentKey && contentKey === `youtube:${row.videoId}` && isPlatformRow(row))
          const runs = await rowsBy(database.analysisRuns, belongsToVideo)
          const runIds = runs.map((run) => run.id)
          for (const run of runs) {
            const segments = await database.segmentSummaries
              .where("analysisRunId")
              .equals(run.id)
              .toArray()
            await deleteRows(database.segmentSummaries, segments, (segment) => segment.id)
          }
          await deleteRows(database.analysisRuns, runs, (run) => run.id)

          const caches = await rowsBy(stores.analysisCache, (cache) => (
            cache.contentKey === contentKey || (typeof cache.analysisRunId === "string" && runIds.includes(cache.analysisRunId))
          ))
          await deleteRows(stores.analysisCache, caches, (cache) => cache.cacheKey)
          await deleteQaForRun("", contentKey, runIds)

          const transcriptCache = await rowsBy(stores.transcriptCache, (cache) => cache.contentKey === contentKey)
          await deleteRows(stores.transcriptCache, transcriptCache, (cache) => cache.id)
          const transcriptSnapshots = await rowsBy(database.transcriptSnapshots, belongsToVideo)
          await deleteRows(database.transcriptSnapshots, transcriptSnapshots, (snapshot) => snapshot.id)

          const videoRecords = await rowsBy(stores.videoRecords, (record) => record.contentKey === contentKey)
          await deleteRows(stores.videoRecords, videoRecords, (record) => record.contentKey)

          const recentRows = await rowsBy(database.recentVideos, (recent) => (
            recent.contentKey === contentKey
            || (typeof recent.analysisRunId === "string" && runIds.includes(recent.analysisRunId))
            || (
              contentKey.startsWith("youtube:")
              && !recent.contentKey
              && recent.videoId === contentKey.slice("youtube:".length)
            )
          ))
          await deleteRows(database.recentVideos, recentRows, (recent) => recent.videoId)

          // Knowledge is user-authored: only an explicit whole-video delete
          // removes it. Every narrower destructive path preserves it.
          const knowledgeItems = await rowsBy(stores.knowledgeItems, (item) => (
            item.contentKey === contentKey
          ))
          await deleteRows(stores.knowledgeItems, knowledgeItems, (item) => item.id)
        }
      )
    },
    async clearQaData(): Promise<void> {
      await runTransaction("rw", ["qaAnswers", "qaThreads", "qaMessages"], async () => {
        await Promise.all([
          stores.qaAnswers?.clear(),
          stores.qaThreads?.clear(),
          stores.qaMessages?.clear()
        ])
      })
    },
    async clearTranscriptCache(): Promise<void> {
      await runTransaction("rw", ["transcriptCache"], async () => {
        await stores.transcriptCache?.clear()
      })
    },
    async clearAnalysisHistory(): Promise<void> {
      await runTransaction(
        "rw",
        [
          "transcriptSnapshots",
          "analysisRuns",
          "segmentSummaries",
          "recentVideos",
          "analysisCache",
          "qaAnswers",
          "qaThreads",
          "qaMessages"
        ],
        async () => {
          if (database.transcriptSnapshots.filter) {
            await database.transcriptSnapshots.filter(row => !isPlatformRow(row)).delete()
          } else {
            const localSnapshots = await rowsBy(database.transcriptSnapshots, row => !isPlatformRow(row))
            await deleteRows(database.transcriptSnapshots, localSnapshots, row => row.id)
          }
          await Promise.all([
            database.analysisRuns.clear(),
            database.segmentSummaries.clear(),
            database.recentVideos.clear(),
            stores.analysisCache?.clear(),
            stores.qaAnswers?.clear(),
            stores.qaThreads?.clear(),
            stores.qaMessages?.clear()
          ])
        }
      )
    },
    async listRecentAnalyses(limit = 10, platformOnly = false) {
      const recordsTable = (database as typeof database & { videoRecords?: typeof database.recentVideos }).videoRecords
      const cacheTable = (database as typeof database & { analysisCache?: typeof database.analysisRuns }).analysisCache
      const canonicalRuns = (await database.analysisRuns.toArray())
        .map((row) => { try { return normalizeAnalysisRun(row) } catch { return null } })
        .filter((row): row is AnalysisRunEntity => Boolean(row && (!platformOnly || isPlatformRow(row)) && row.status === "completed" && row.contentKey))
      const records = recordsTable ? await recordsTable.toArray() : []
      const parsedRecords = records.flatMap((record) => {
        const parsedRecord = (() => { try { return videoRecordSchema.parse(record) } catch { return null } })()
        if (!parsedRecord) return []
        return [parsedRecord]
      })
      const caches = cacheTable
        ? (await cacheTable.toArray()).flatMap((row) => {
          try { return [analysisCacheSchema.parse(row)] } catch { return [] }
        })
        : []
      const canonicalEntries = (await Promise.all(canonicalRuns.map(async (run) => {
        const parsedRecord = parsedRecords.find((record) => record.contentKey === run.contentKey)
        const cache = run.localSourceId ? undefined : caches.find(row => row.analysisRunId === run.id && row.analysis &&
          row.contentKey === run.contentKey && row.localSourceId === run.localSourceId &&
          (!run.transcriptFingerprint || row.transcriptFingerprint === run.transcriptFingerprint))
        const segments = await readSegments(run)
        if (!segments) return []
        if (!parsedRecord && !cache && !run.localSourceId) return []
        const document = run.videoId === null
          ? await verifiedDocumentSource(await database.localTranscripts.get(run.localSourceId), run.contentKey, run.transcriptFingerprint)
          : null
        if (run.videoId === null && !document) return []
        const video = parsedRecord ?? {
          videoId: run.videoId,
          contentKey: run.contentKey!,
          platform: document ? null : run.platform ?? "youtube",
          partId: run.partId ?? null,
          title: document ? documentTitle(document.label) : run.videoId,
          channelTitle: null,
          thumbnailUrl: null,
          canonicalUrl: null,
          durationSec: null,
          openedAt: run.createdAt,
          updatedAt: run.updatedAt,
          analyzedAt: run.completedAt
        }
        return [{
          recentVideo: {
            videoId: video.videoId,
            analysisRunId: run.id,
            contentKey: video.contentKey,
            platform: video.platform,
            partId: video.partId,
            title: video.title,
            channelTitle: video.channelTitle,
            thumbnailUrl: video.thumbnailUrl,
            status: "completed" as const,
            updatedAt: run.updatedAt,
            openedAt: video.openedAt,
            analyzedAt: run.completedAt
          },
          analysis: {
            ...run,
            summary: cache?.analysis?.summary ?? run.summary,
            videoId: video.videoId,
            contentKey: video.contentKey,
            platform: video.platform,
            segments
          }
        }]
      }))).flat()
      const canonicalKeys = new Set(canonicalRuns.filter(isPlatformRow).map((run) => run.contentKey))
      const recentVideos = byNewest(await database.recentVideos.toArray())
        .filter((entry) => !entry.contentKey || !canonicalKeys.has(entry.contentKey))
        .slice(0, limit)
      const legacyEntries = await Promise.all(
        recentVideos.map(async (recentVideo) => ({
          recentVideo,
          analysis: await this.getCurrentAnalysisByVideoId(recentVideo.videoId)
        }))
      )
      return [...legacyEntries, ...canonicalEntries]
        .sort((left, right) => right.recentVideo.updatedAt.localeCompare(left.recentVideo.updatedAt))
        .slice(0, limit)
    },
    async exportLocalData(): Promise<PersistenceExport> {
      const [providerConfigs, transcriptSnapshots, analysisRuns, segmentSummaries, recentVideos,
        records, cachedTranscripts, cachedAnalyses, answers, threads, messages, knowledge, sources, selections] =
        await runTransaction("r", ["providerConfigs", "transcriptSnapshots", "analysisRuns", "segmentSummaries",
          "recentVideos", "videoRecords", "transcriptCache", "analysisCache", "qaAnswers", "qaThreads",
          "qaMessages", "knowledgeItems", "localTranscripts", "transcriptSelections"], () => Promise.all([
          database.providerConfigs.toArray(),
          database.transcriptSnapshots.toArray(),
          database.analysisRuns.toArray(),
          database.segmentSummaries.toArray(),
          database.recentVideos.toArray(),
          stores.videoRecords?.toArray(), stores.transcriptCache?.toArray(), stores.analysisCache?.toArray(),
          stores.qaAnswers?.toArray(), stores.qaThreads?.toArray(), stores.qaMessages?.toArray(),
          stores.knowledgeItems?.toArray(), stores.localTranscripts?.toArray(), stores.transcriptSelections?.toArray()
        ]))
      const videoRecords = (records ?? []).flatMap((row) => {
        try { return [videoRecordSchema.parse(row)] } catch { return [] }
      })
      const transcriptCache = (cachedTranscripts ?? []).flatMap((row) => {
        try { return [withoutTranscriptSourceUrl(transcriptCacheSchema.parse(row))] } catch { return [] }
      })
      const analysisCache = (cachedAnalyses ?? []).flatMap((row) => {
        if (!isPlatformRow(row)) return [analysisCacheSchema.parse(row)]
        try { return [analysisCacheSchema.parse(row)] } catch { return [] }
      })
      const qaAnswers = (answers ?? []).flatMap((row) => {
        if (!isPlatformRow(row)) return [qaAnswerSchema.parse(row)]
        try { return [qaAnswerSchema.parse(row)] } catch { return [] }
      })
      const qaThreads = (threads ?? []).flatMap((row) => {
        if (!isPlatformRow(row)) return [qaThreadSchema.parse(row)]
        try { return [qaThreadSchema.parse(row)] } catch { return [] }
      })
      const qaMessages = (messages ?? []).flatMap((row) => {
        if (!isPlatformRow(row)) return [qaMessageSchema.parse(row)]
        try { return [qaMessageSchema.parse(row)] } catch { return [] }
      })
      const knowledgeItems = (knowledge ?? []).flatMap((row) => {
        try { return [knowledgeItemSchema.parse(row)] } catch { return [] }
      })
      const exportPayload: PersistenceExport = {
        localTranscripts: (sources ?? []).map(row => localTranscriptSchema.parse(row)),
        transcriptSelections: (selections ?? []).map(row => transcriptSelectionSchema.parse(row)),
        providerConfigs: providerConfigs.map(sanitizeProviderConfigForExport),
        transcriptSnapshots: transcriptSnapshots.map(withoutTranscriptSourceUrl),
        analysisRuns: analysisRuns.map(normalizeAnalysisRun),
        segmentSummaries: normalizeSegments(segmentSummaries),
        recentVideos,
        videoRecords,
        transcriptCache,
        analysisCache,
        qaAnswers,
        qaThreads,
        qaMessages,
        knowledgeItems
      }
      // Validate the completed export before it reaches snapshot serialization.
      // Keep the original projection to preserve existing JSON shape and values.
      persistenceExportSchema.parse(exportPayload)
      await validateLocalExport(exportPayload)
      return exportPayload
    },
    async clearAll() {
      await runTransaction(
        "rw",
        [
          "transcriptDeleteGenerations",
          "localTranscripts",
          "transcriptSelections",
          "providerConfigs",
          "transcriptSnapshots",
          "analysisRuns",
          "segmentSummaries",
          "recentVideos"
          ,"videoRecords", "transcriptCache", "analysisCache", "qaAnswers", "qaThreads", "qaMessages"
          ,"knowledgeItems"
        ],
        async () => {
          await Promise.all([
            stores.localTranscripts?.clear(),
            stores.transcriptSelections?.clear(),
            stores.transcriptDeleteGenerations && markTranscriptDeletion(stores.transcriptDeleteGenerations),
            database.providerConfigs.clear(),
            database.transcriptSnapshots.clear(),
            database.analysisRuns.clear(),
            database.segmentSummaries.clear(),
            database.recentVideos.clear()
            ,(database as typeof database & { videoRecords?: typeof database.recentVideos }).videoRecords?.clear()
            ,(database as typeof database & { transcriptCache?: typeof database.transcriptSnapshots }).transcriptCache?.clear()
            ,(database as typeof database & { analysisCache?: typeof database.analysisRuns }).analysisCache?.clear()
            ,(database as typeof database & { qaAnswers?: typeof database.analysisRuns }).qaAnswers?.clear()
            ,(database as typeof database & { qaThreads?: typeof database.analysisRuns }).qaThreads?.clear()
            ,(database as typeof database & { qaMessages?: typeof database.analysisRuns }).qaMessages?.clear()
            ,(database as typeof database & { knowledgeItems?: typeof database.recentVideos }).knowledgeItems?.clear()
          ])
        }
      )
    }
  }
}

export const historyRepository = createHistoryRepository()
