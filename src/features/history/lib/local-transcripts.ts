import { db, runWriteWithQuotaGuard } from "@/lib/db"
import Dexie, { liveQuery } from "dexie"
import { sameCues } from "@/lib/db/run-association"
import { isDocumentKey } from "@/features/transcript/lib/document"
import { computeTranscriptFingerprint, sha256Hex } from "@/lib/persistence/cache-identity"
import { readDeleteGeneration } from "./transcript-delete-generation"
import {
  localTranscriptSchema, transcriptSelectionSchema, type LocalTranscriptEntity
} from "@/lib/schemas/persistence"

export type LocalTranscript = LocalTranscriptEntity
export type LocalTranscriptInput = Omit<LocalTranscript, "sourceId" | "createdAt" | "parserVersion">
type TranscriptState = {
  sources: LocalTranscript[]
  revision: number
  selected: string | null
  deleteGeneration?: string
}

const identitySchema = localTranscriptSchema.pick({ sourceId: true, ownerKey: true, createdAt: true, parserVersion: true })
const displaySchema = localTranscriptSchema.pick({ label: true, format: true, language: true })
type RunRef = { id: string; updatedAt: string }
type Activity = { sourceId: string; createdAt: number; updated: number; runs: RunRef[] }
type RecordItem = Activity & Pick<LocalTranscript, "label" | "format" | "language">
type RecordSummary = { ownerKey: string; items: RecordItem[]; selected?: string | null; updated: number }

// Dexie types keys() as scalar parts even for compound indexes.
function* compoundKeys(keys: readonly unknown[]): Generator<readonly unknown[]> {
  for (const key of keys) if (Array.isArray(key)) yield key
}

function rankGroups(identities: readonly unknown[], runKeys: readonly unknown[]) {
  const bySource = new Map<string, Activity & { ownerKey: string }>()
  for (const [sourceId, ownerKey, createdAt, parserVersion] of compoundKeys(identities)) {
    const parsed = identitySchema.safeParse({ sourceId, ownerKey, createdAt, parserVersion })
    if (parsed.success) bySource.set(parsed.data.sourceId, { ...parsed.data, updated: parsed.data.createdAt, runs: [] })
  }
  for (const [sourceId, ownerKey, updatedAt, id] of compoundKeys(runKeys)) {
    if (typeof sourceId !== "string" || typeof updatedAt !== "string" || typeof id !== "string") continue
    const item = bySource.get(sourceId)
    if (!item || item.ownerKey !== ownerKey) continue
    const updated = Date.parse(updatedAt)
    if (!Number.isFinite(updated)) continue
    item.updated = Math.max(item.updated, updated)
    item.runs.push({ id, updatedAt })
  }
  const groups = new Map<string, Activity[]>()
  const ranked = [...bySource.values()].sort((a, b) => b.updated - a.updated || b.createdAt - a.createdAt)
  for (const item of ranked) {
    const group = groups.get(item.ownerKey)
    if (group) group.push(item)
    else groups.set(item.ownerKey, [item])
  }
  return groups
}

async function verifyFingerprint(source: LocalTranscript) {
  if (await computeTranscriptFingerprint(source.cues) !== source.fingerprint) {
    throw new Error("Local transcript fingerprint mismatch")
  }
  return source
}

function prepareSource(input: LocalTranscriptInput) {
  return verifyFingerprint(localTranscriptSchema.parse({
    ...input, sourceId: crypto.randomUUID(), createdAt: Date.now(), parserVersion: 1
  }))
}

function reuse(existing: LocalTranscript, source: LocalTranscript) {
  const saved = localTranscriptSchema.parse(existing)
  if (saved.fingerprint !== source.fingerprint || !sameCues(saved.cues, source.cues)) {
    throw new Error("Inconsistent local transcript")
  }
  return saved
}

// A corrupt neighbour must not make healthy revisions or the platform picker inaccessible.
// Exact reads and JSON export still validate strictly.
function readable(rows: LocalTranscript[]) {
  return rows.flatMap(row => {
    const parsed = localTranscriptSchema.safeParse(row)
    return parsed.success ? [parsed.data] : []
  })
}

export function createLocalTranscripts(database = db) {
  const sources = database.localTranscripts
  const selections = database.transcriptSelections
  const generations = database.transcriptDeleteGenerations

  async function checkSelection(ownerKey: string, ownerHash: string, revision: number, generation?: string) {
    if ((await selection(ownerKey)).revision !== revision ||
      await readDeleteGeneration(generations, ownerHash) !== generation) throw new Error("Stale transcript selection")
  }

  async function selection(ownerKey: string) {
    const current = await selections.get(ownerKey)
    return transcriptSelectionSchema.parse(current ?? { ownerKey, revision: 0, selected: "platform" })
  }

  // Keep lookup and insert in the same write transaction across windows.
  function documentByHash(fileSha256: string) {
    return sources.where("[fileSha256+ownerKey]")
      .between([fileSha256, "document:"], [fileSha256, "document:\uffff"])
      .and(row => isDocumentKey(row.ownerKey)).first()
  }

  async function get(ownerKey: string, sourceId: string) {
    const row = await sources.get(sourceId)
    if (!row || row.ownerKey !== ownerKey) throw new Error("Local transcript unavailable")
    return verifyFingerprint(localTranscriptSchema.parse(row))
  }

  // Null languages have no IndexedDB index entry. Use a separate sparse index
  // so a missing language never hides the other fields of a valid transcript.
  async function readDisplay(owners: string[]) {
    const ranges = owners.map(owner => [[owner], [owner, Dexie.maxKey]] as const)
    const [displayKeys, languageKeys] = await Promise.all([
      sources.where("[ownerKey+sourceId+label+format]").inAnyRange(ranges).keys(),
      sources.where("[ownerKey+sourceId+language]").inAnyRange(ranges).keys()
    ])
    const languages = new Map<unknown, unknown>()
    for (const [, id, language] of compoundKeys(languageKeys)) languages.set(id, language)
    const display = new Map<string, Pick<LocalTranscript, "label" | "format" | "language">>()
    for (const [, id, label, format] of compoundKeys(displayKeys)) {
      const fields = displaySchema.safeParse({ label, format, language: languages.get(id) ?? null })
      if (typeof id === "string" && fields.success) display.set(id, fields.data)
    }
    return display
  }

  // A new analysis can promote any old revision. Rank on small index keys across
  // all owners, then fetch display fields for one page plus a lookahead group.
  async function listRecordPage(limit: number) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid record limit")
    const { analysisRuns } = database
    return database.transaction("r", sources, selections, analysisRuns, async () => {
      const [identities, runKeys] = await Promise.all([
        sources.orderBy("[sourceId+ownerKey+createdAt+parserVersion]").keys(),
        analysisRuns.orderBy("[localSourceId+contentKey+updatedAt+id]").keys()
      ])
      const groups = rankGroups(identities, runKeys)
      const owners = [...groups.keys()]
      const records: RecordSummary[] = []
      for (let offset = 0; offset < owners.length; offset += limit + 1) {
        const batch = owners.slice(offset, offset + limit + 1)
        const display = await readDisplay(batch)
        for (const ownerKey of batch) {
          const items = groups.get(ownerKey)!.flatMap(({ sourceId, createdAt, updated, runs }) => {
            const fields = display.get(sourceId)
            if (!fields) return []
            runs.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
            return [{ sourceId, createdAt, updated, runs, ...fields }]
          })
          if (items.length) records.push({ ownerKey, items, updated: items[0].updated })
        }
        // A damaged label can drop a whole group or demote it below the next page.
        records.sort((a, b) => b.updated - a.updated)
        const nextOwner = owners[offset + batch.length]
        if (records.length > limit && (!nextOwner || groups.get(nextOwner)![0].updated <= records[limit - 1].updated)) break
      }
      const visible = records.slice(0, limit)
      const videos = visible.filter(row => !isDocumentKey(row.ownerKey))
      const choices = await selections.bulkGet(videos.map(row => row.ownerKey))
      videos.forEach((row, index) => { row.selected = choices[index]?.selected })
      return { records: visible, hasMore: records.length > limit }
    })
  }

  function subscribeRecordPage(limit: number, onPage: (page: Awaited<ReturnType<typeof listRecordPage>> | null) => void) {
    const query = liveQuery(() => listRecordPage(limit))
    const subscribe = () => query.subscribe({ next: onPage, error: () => onPage(null) })
    let subscription = subscribe()
    // A failed open leaves liveQuery without a mutation listener. Only restart
    // on a reopen, since ready also fires on the normal first open.
    let needsRestart = database.hasFailed()
    const onClose = () => { needsRestart = true }
    const onReady = () => {
      if (!needsRestart || subscription.closed) return
      needsRestart = false
      subscription.unsubscribe()
      subscription = subscribe()
    }
    database.on("close", onClose)
    database.on("ready", onReady, true)
    return () => {
      database.on.ready.unsubscribe(onReady)
      database.on.close.unsubscribe(onClose)
      subscription.unsubscribe()
    }
  }

  async function remove(ownerKey: string, sourceId: string): Promise<void> {
    const { analysisRuns, transcriptSnapshots, segmentSummaries, analysisCache, qaThreads,
      qaAnswers, qaMessages, recentVideos } = database
    await runWriteWithQuotaGuard(() => database.transaction("rw", [sources, selections, analysisRuns,
      transcriptSnapshots, segmentSummaries, analysisCache, qaThreads, qaAnswers, qaMessages, recentVideos], async () => {
      if ((await sources.get(sourceId))?.ownerKey !== ownerKey) throw new Error("Local transcript unavailable")
      const document = isDocumentKey(ownerKey)
      const runs = await analysisRuns.where("localSourceId").equals(sourceId).toArray()
      const runIds = new Set(runs.map(run => run.id))
      const linked = (row: { localSourceId?: string; analysisRunId?: string | null }) =>
        row.localSourceId === sourceId || runIds.has(row.analysisRunId ?? "")
      const threadIds = new Set(await qaThreads.filter(linked).primaryKeys())
      await qaMessages.filter(row => row.localSourceId === sourceId || threadIds.has(row.threadId)).delete()
      await qaThreads.bulkDelete([...threadIds])
      await qaAnswers.filter(linked).delete()
      await analysisCache.filter(linked).delete()
      await segmentSummaries.where("analysisRunId").anyOf([...runIds]).delete()
      if (!document) await recentVideos.filter(row => runIds.has(row.analysisRunId ?? "")).delete()
      await analysisRuns.bulkDelete([...runIds])
      await transcriptSnapshots.where("localSourceId").equals(sourceId).delete()
      await sources.delete(sourceId)
      if (document) return
      const { revision, selected } = await selection(ownerKey)
      await selections.put({ ownerKey, revision: revision + 1, selected: selected === sourceId ? null : selected })
    }))
  }

  return {
    get,
    listRecordPage,
    subscribeRecordPage,
    remove,
    async findDocument(fileSha256: string): Promise<LocalTranscript | null> {
      const row = await documentByHash(fileSha256)
      return row ? verifyFingerprint(localTranscriptSchema.parse(row)) : null
    },
    async saveDocument(input: Omit<LocalTranscriptInput, "ownerKey">, saveAs: boolean,
      canWrite: () => boolean): Promise<LocalTranscript> {
      const source = await prepareSource({ ...input, ownerKey: `document:${crypto.randomUUID()}` })
      return runWriteWithQuotaGuard(() => database.transaction("rw", sources, async () => {
        if (!canWrite()) throw new Error("Stale document import")
        const existing = saveAs ? undefined : await documentByHash(source.fileSha256)
        const saved = existing ? reuse(existing, source) : source
        if (!existing) await sources.add(saved)
        if (!canWrite()) throw new Error("Stale document import")
        return saved
      }))
    },
    async state(ownerKey: string): Promise<TranscriptState> {
      // Keep liveQuery's observation context across the non-Dexie crypto operation.
      const ownerHash = await Dexie.waitFor(sha256Hex(ownerKey))
      return database.transaction("r", sources, selections, generations, async () => {
        const rows = await sources.where("ownerKey").equals(ownerKey).toArray()
        if (isDocumentKey(ownerKey)) {
          return { sources: readable(rows), revision: 0, selected: rows[0]?.sourceId ?? null }
        }
        const { revision, selected } = await selection(ownerKey)
        const deleteGeneration = await readDeleteGeneration(generations, ownerHash)
        return { sources: readable(rows), revision, selected, ...(deleteGeneration && { deleteGeneration }) }
      })
    },
    async list() {
      return readable(await sources.toArray())
        .sort((a, b) => b.createdAt - a.createdAt)
    },
    async save(input: LocalTranscriptInput, expectedRevision: number, canWrite: () => boolean, expectedDeleteGeneration?: string) {
      if (isDocumentKey(input.ownerKey)) throw new Error("Use saveDocument for documents")
      const source = await prepareSource(input)
      const { ownerKey, fileSha256 } = source
      const ownerHash = await sha256Hex(ownerKey)
      return runWriteWithQuotaGuard(() => database.transaction("rw", sources, selections, generations, async () => {
        await checkSelection(ownerKey, ownerHash, expectedRevision, expectedDeleteGeneration)
        if (!canWrite()) throw new Error("Stale transcript selection")
        const existing = await sources.where("[ownerKey+fileSha256]").equals([ownerKey, fileSha256]).first()
        const saved = existing ? reuse(existing, source) : source
        if (!existing) await sources.add(saved)
        await selections.put({ ownerKey, revision: expectedRevision + 1, selected: saved.sourceId })
        if (!canWrite()) throw new Error("Stale transcript selection")
        return saved
      }))
    },
    async select(ownerKey: string, sourceId: string | null, expectedRevision: number, canWrite = () => true, expectedDeleteGeneration?: string): Promise<void> {
      const local = sourceId !== null && sourceId !== "platform"
      if (local) await get(ownerKey, sourceId)
      const ownerHash = await sha256Hex(ownerKey)
      await runWriteWithQuotaGuard(() => database.transaction("rw", sources, selections, generations, async () => {
        await checkSelection(ownerKey, ownerHash, expectedRevision, expectedDeleteGeneration)
        if (!canWrite()) throw new Error("Stale transcript selection")
        if (local && (await sources.get(sourceId))?.ownerKey !== ownerKey) {
          throw new Error("Local transcript unavailable")
        }
        await selections.put({ ownerKey, revision: expectedRevision + 1, selected: sourceId })
        if (!canWrite()) throw new Error("Stale transcript selection")
      }))
    }
  }
}

export const localTranscripts = createLocalTranscripts()
