import Dexie from "dexie"
import { isDocumentKey } from "@/features/transcript/lib/document"
import type { DatabaseSchema } from "@/lib/db/schema"
import { computeTranscriptFingerprint } from "@/lib/persistence/cache-identity"
import { analysisRunSchema, localTranscriptSchema, type AnalysisCacheEntity, type QaAnswerEntity,
  type QaThreadEntity, type TranscriptCueEntity } from "@/lib/schemas/persistence"

export function sameCues(left: TranscriptCueEntity[], right: TranscriptCueEntity[]) {
  return left.length === right.length && left.every((cue, index) => {
    const expected = right[index]
    return cue.startSec === expected.startSec && cue.endSec === expected.endSec && cue.text === expected.text
  })
}

export async function verifiedDocumentSource(row: unknown, contentKey: string, fingerprint: string) {
  const source = localTranscriptSchema.safeParse(row).data
  if (!source || source.ownerKey !== contentKey || source.fingerprint !== fingerprint) return null
  // Web Crypto runs outside IndexedDB. Keep any active transaction alive until verification finishes.
  const digest = computeTranscriptFingerprint(source.cues)
  const actual = await (Dexie.currentTransaction ? Dexie.waitFor(digest) : digest)
  return actual === fingerprint ? source : null
}

export async function hasMatchingRun(
  database: Pick<DatabaseSchema, "analysisRuns" | "localTranscripts">,
  row: AnalysisCacheEntity | QaAnswerEntity | QaThreadEntity
) {
  const run = row.analysisRunId && await database.analysisRuns?.get(row.analysisRunId)
  const document = isDocumentKey(row.contentKey)
  if (document && (!row.localSourceId || !analysisRunSchema.safeParse(run).success)) return false
  // Legacy platform conversations and standalone cache entries can predate a saved run.
  if (!run) return row.localSourceId === undefined
  if (run.localSourceId !== row.localSourceId) return false
  if ((run.contentKey ?? `youtube:${run.videoId}`) !== row.contentKey) return false
  if (run.transcriptFingerprint && run.transcriptFingerprint !== row.transcriptFingerprint) return false
  if (!row.localSourceId) return true
  if (!run.contentKey || !run.transcriptFingerprint || run.status !== "completed") return false
  if ("videoId" in row && (row.videoId !== run.videoId || (row.partId ?? null) !== (run.partId ?? null) ||
    (run.platform && row.platform !== run.platform))) return false
  const source = await database.localTranscripts.get(row.localSourceId)
  if (document) return !!await verifiedDocumentSource(source, run.contentKey, run.transcriptFingerprint)
  return source?.ownerKey === run.contentKey && source.fingerprint === run.transcriptFingerprint
}
