import { askVideoAnswerSchema, type AskVideoCitation } from "@/features/analysis/lib/analysis-schema"
import { getTranscriptBounds, overlapsCue } from "@/features/analysis/lib/transcript-time"
import type { TranscriptSegment } from "@/features/platform/types"
import { canonicalJson, sha256Hex } from "@/lib/persistence/cache-identity"
import type { QaMessageEntity } from "@/lib/schemas/persistence"

export const MAX_QA_CONTEXT_MESSAGES = 6
export const MAX_QA_CONTEXT_CHARS = 12000

export type QaConversationContextMessage = {
  role: "user" | "assistant"
  content: string
}

export type QaHistoryCandidate =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; citations: AskVideoCitation[] }

/** A missing or unreadable row must never join two unrelated turns. */
export function selectQaHistoryCandidates(messages: QaMessageEntity[]) {
  const pairs: QaHistoryCandidate[] = []
  const users = new Map<string, QaMessageEntity>()
  for (const [i, message] of messages.entries()) {
    if (message.role === "user") {
      users.set(message.id, message)
      continue
    }
    // Only legacy answers may rely on adjacency. An unresolved link stays orphaned.
    const { replyToUserMessageId } = message
    const user = replyToUserMessageId === undefined ? messages[i - 1] : users.get(replyToUserMessageId)
    if (user?.role !== "user" || message.sequence <= user.sequence
      || (replyToUserMessageId === undefined && message.sequence !== user.sequence + 1)
      || message.threadId !== user.threadId || message.localSourceId !== user.localSourceId
      || !user.content.trim() || !message.content.trim()) continue
    const citations = askVideoAnswerSchema.shape.citations.safeParse(message.citations)
    if (!citations.success) continue
    users.delete(user.id)
    pairs.push(
      { role: "user", content: user.content.trim() },
      { role: "assistant", content: message.content.trim(), citations: citations.data },
    )
  }
  return pairs
}

export function groundQaConversationContext(
  history: QaHistoryCandidate[], cues: TranscriptSegment[], maxCitationSpanSec: number,
) {
  // Check evidence before budgeting so unsupported turns cannot displace valid ones.
  const bounds = getTranscriptBounds(cues)
  return boundPairs(history, MAX_QA_CONTEXT_MESSAGES, MAX_QA_CONTEXT_CHARS, assistant =>
    assistant.role === "assistant" && assistant.citations?.length > 0
    && assistant.citations.every(({ startSec, endSec }) =>
      startSec >= bounds.startSec && endSec <= bounds.endSec && endSec >= startSec
      && endSec - startSec <= maxCitationSpanSec
      && cues.some(cue => overlapsCue(cue, startSec, endSec) && cue.text.trim())))
}

export function boundQaConversationContext(
  messages: QaConversationContextMessage[],
  maxMessages = MAX_QA_CONTEXT_MESSAGES,
  maxChars = MAX_QA_CONTEXT_CHARS,
) {
  return boundPairs(messages, maxMessages, maxChars)
}

function boundPairs<T extends QaConversationContextMessage>(
  messages: T[], maxMessages: number, maxChars: number, acceptsAnswer?: (assistant: T) => boolean,
) {
  // Pair before trimming or budgeting so a blank or abandoned turn can
  // never borrow a later answer. Keep the newest whole turns that fit.
  const recent: QaConversationContextMessage[] = []
  let remaining = maxChars
  for (let i = messages.length - 1; i > 0 && recent.length + 2 <= maxMessages; i--) {
    const user = messages[i - 1]
    const assistant = messages[i]
    if (user.role !== "user" || assistant.role !== "assistant") continue
    const question = user.content.trim()
    const answer = assistant.content.trim()
    if (!question || !answer || (acceptsAnswer && !acceptsAnswer(assistant))) continue
    remaining -= question.length + answer.length
    if (remaining < 0) break
    recent.push({ role: "assistant", content: answer }, { role: "user", content: question })
  }
  return recent.reverse()
}

export async function computeConversationContextFingerprint(
  messages: QaConversationContextMessage[],
) {
  const bounded = boundQaConversationContext(messages)
  return computeBoundedConversationContextFingerprint(bounded)
}

/**
 * Hash the exact bounded history that will be sent to the provider.
 * Callers that already selected the provider history should use this helper
 * so the cache identity and transport payload cannot drift independently.
 */
export async function computeBoundedConversationContextFingerprint(
  boundedMessages: QaConversationContextMessage[],
) {
  if (boundedMessages.length === 0) return null
  return sha256Hex(canonicalJson({ version: 1, messages: boundedMessages }))
}

export function formatQaConversationContext(messages: QaConversationContextMessage[]) {
  const bounded = boundQaConversationContext(messages)
  if (bounded.length === 0) return "No previous conversation history."
  return bounded.map((message, index) => (
    `${index + 1}. ${message.role === "user" ? "User" : "Assistant"}: ${message.content}`
  )).join("\n")
}
