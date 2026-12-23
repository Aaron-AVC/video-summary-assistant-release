import { db } from "@/lib/db"
import { hasMatchingRun } from "@/lib/db/run-association"
import { runWriteWithQuotaGuard } from "@/lib/db/errors"
import type { DatabaseSchema } from "@/lib/db/schema"
import {
  qaMessageSchema,
  qaThreadSchema,
  type QaMessageEntity,
  type QaThreadEntity
} from "@/lib/schemas/persistence"

export type CreateQaThreadInput = Omit<QaThreadEntity, "id" | "createdAt" | "updatedAt"> & {
  id?: string
  createdAt?: string
  updatedAt?: string
}

export type QaThreadProviderIdentity = Pick<
  QaThreadEntity,
  "providerProfileId" | "providerBaseUrl" | "providerModel"
>

export type UpdateQaThreadProviderIdentityInput = {
  threadId: string
  expectedIdentity: QaThreadProviderIdentity
  identity: QaThreadProviderIdentity
}

export type AppendQaMessageInput = Omit<QaMessageEntity, "id" | "sequence" | "createdAt"> & {
  id?: string
  sequence?: number
  createdAt?: string
}

export type QaConversationRepositoryOptions = {
  now?: () => Date
  runTransaction?: <T>(
    mode: "r" | "rw",
    tables: (keyof DatabaseSchema)[],
    callback: () => Promise<T>
  ) => Promise<T>
}

function sortNewest(left: QaThreadEntity, right: QaThreadEntity) {
  return right.updatedAt.localeCompare(left.updatedAt)
}

export function createQaConversationRepository(
  database = db,
  options: QaConversationRepositoryOptions = {}
) {
  const now = options.now ?? (() => new Date())
  const runTransaction: QaConversationRepositoryOptions["runTransaction"] = options.runTransaction ??
    ((mode, tables, callback) => database.transaction(mode, tables, callback))
  const threadTables: (keyof DatabaseSchema)[] = ["qaThreads", "analysisRuns", "localTranscripts"]
  const threads = (database as typeof database & { qaThreads?: typeof database.qaThreads }).qaThreads
  const messages = (database as typeof database & { qaMessages?: typeof database.qaMessages }).qaMessages

  async function readThreads() {
    if (!threads) return [] as QaThreadEntity[]
    const rows = await threads.toArray()
    return rows.flatMap((row) => {
      try { return [qaThreadSchema.parse(row)] } catch { return [] }
    })
  }

  async function readMessages() {
    if (!messages) return [] as QaMessageEntity[]
    const rows = await messages.toArray()
    return rows.flatMap((row) => {
      try { return [qaMessageSchema.parse(row)] } catch { return [] }
    })
  }

  async function readThread(threadId: string) {
    const thread = qaThreadSchema.safeParse(await threads?.get(threadId)).data
    return thread && await hasMatchingRun(database, thread) ? thread : null
  }

  async function threadMessages(thread: QaThreadEntity) {
    return (await readMessages())
      .filter(row => row.threadId === thread.id && row.localSourceId === thread.localSourceId)
      .sort((left, right) => left.sequence - right.sequence || left.createdAt.localeCompare(right.createdAt))
  }

  return {
    async createQaThread(input: CreateQaThreadInput, canWrite?: () => boolean) {
      const createdAt = input.createdAt ?? now().toISOString()
      const parsed = qaThreadSchema.parse({
        ...input,
        id: input.id ?? crypto.randomUUID(),
        createdAt,
        updatedAt: input.updatedAt ?? createdAt,
      })
      if (!threads) {
        if (parsed.localSourceId !== undefined) throw new Error("Local Ask storage unavailable")
        return parsed
      }
      return runWriteWithQuotaGuard(() => runTransaction("rw", threadTables, async () => {
        if (!await hasMatchingRun(database, parsed)) throw new Error("Ask thread analysis mismatch")
        const existing = await threads.get(parsed.id)
        if (existing && (existing.analysisRunId !== parsed.analysisRunId || existing.localSourceId !== parsed.localSourceId ||
          existing.contentKey !== parsed.contentKey || existing.transcriptFingerprint !== parsed.transcriptFingerprint)) {
          throw new Error("Cannot reassign an Ask thread")
        }
        await threads.put(parsed)
        if (canWrite && !canWrite()) throw new Error("Ask write cancelled")
        return parsed
      }))
    },

    async listQaThreadsForVideo(contentKey: string, analysisRunId?: string) {
      return runTransaction("r", threadTables, async () => {
        const rows = (await readThreads()).filter(row =>
          row.contentKey === contentKey && (!analysisRunId || row.analysisRunId === analysisRunId))
        const valid = await Promise.all(rows.map(row => hasMatchingRun(database, row)))
        return rows.filter((_, index) => valid[index]).sort(sortNewest)
      })
    },

    async getQaThread(threadId: string) {
      return runTransaction("r", threadTables, () => readThread(threadId))
    },

    async updateQaThreadProviderIdentity(input: UpdateQaThreadProviderIdentityInput, canWrite?: () => boolean) {
      if (!threads) return null
      return runWriteWithQuotaGuard(async () => runTransaction("rw", threadTables, async () => {
        const thread = await readThread(input.threadId)
        if (!thread) return null
        if (
          thread.providerProfileId !== input.expectedIdentity.providerProfileId
          || thread.providerBaseUrl !== input.expectedIdentity.providerBaseUrl
          || thread.providerModel !== input.expectedIdentity.providerModel
        ) return null

        const updated = qaThreadSchema.parse({
          ...thread,
          providerProfileId: input.identity.providerProfileId,
          providerBaseUrl: input.identity.providerBaseUrl,
          providerModel: input.identity.providerModel,
          updatedAt: now().toISOString(),
        })
        await threads.put(updated)
        if (canWrite && !canWrite()) throw new Error("Ask write cancelled")
        return updated
      }))
    },

    async getLatestQaThreadForVideo(contentKey: string, analysisRunId: string) {
      return (await this.listQaThreadsForVideo(contentKey, analysisRunId))[0] ?? null
    },

    async listQaMessages(threadId: string) {
      return runTransaction("r", [...threadTables, "qaMessages"], async () => {
        const thread = await readThread(threadId)
        return thread ? threadMessages(thread) : []
      })
    },

    async appendQaMessage(input: AppendQaMessageInput, canWrite?: () => boolean) {
      if (!messages || !threads) {
        if (input.localSourceId !== undefined) throw new Error("Local Ask storage unavailable")
        const fallback = qaMessageSchema.parse({
          ...input,
          id: input.id ?? crypto.randomUUID(),
          sequence: input.sequence ?? 0,
          createdAt: input.createdAt ?? now().toISOString(),
        })
        return fallback
      }
      return runWriteWithQuotaGuard(async () => runTransaction("rw", [...threadTables, "qaMessages"], async () => {
        const thread = await readThread(input.threadId)
        if (!thread) throw new Error("Cannot append a message to a missing Ask Video thread.")
        if (thread.localSourceId !== input.localSourceId) throw new Error("Ask message source mismatch")
        const existing = await threadMessages(thread)
        const sequence = input.sequence ?? (existing.at(-1)?.sequence ?? -1) + 1
        const message = qaMessageSchema.parse({
          ...input,
          id: input.id ?? crypto.randomUUID(),
          sequence,
          createdAt: input.createdAt ?? now().toISOString(),
        })
        const prior = input.id && await messages.get(input.id)
        if (prior && (prior.threadId !== thread.id || prior.localSourceId !== thread.localSourceId)) {
          throw new Error("Cannot reassign an Ask message")
        }
        await messages.put(message)
        const updatedAt = now().toISOString()
        await threads.put({ ...thread, updatedAt })
        if (canWrite && !canWrite()) throw new Error("Ask write cancelled")
        return message
      }))
    },

    async deleteQaThread(threadId: string) {
      if (!threads) return
      await runWriteWithQuotaGuard(async () => runTransaction("rw", ["qaThreads", "qaMessages"], async () => {
        const allMessages = messages ? await readMessages() : []
        const messageIds = allMessages.filter((message) => message.threadId === threadId).map((message) => message.id)
        if (messages && messageIds.length > 0) await messages.bulkDelete(messageIds)
        await threads.delete(threadId)
      }))
    },

    async clearAll() {
      await Promise.all([threads?.clear(), messages?.clear()])
    }
  }
}

export const qaConversationRepository = createQaConversationRepository()
