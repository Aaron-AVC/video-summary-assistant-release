import {
  AnalysisInputBudgetExceededError,
  deriveAnalysisInputBudget,
  deriveRepairInputBudget,
  ReductionCannotProgressError,
  type AnalysisBudgetPolicy
} from "@/features/analysis/lib/analysis-budget"
import {
  createTranscriptChunk,
  type TranscriptChunk
} from "@/features/analysis/lib/chunk-transcript"
import type { AnalysisPresetStrategy } from "@/features/analysis/lib/analysis-preset"
import {
  buildChunkAnalysisPrompt,
  buildDirectAnalysisPrompt,
  buildFinalAnalysisPrompt,
  buildSummaryReductionPrompt,
  type AnalysisPrompt,
  type EvidenceSummary
} from "@/features/analysis/lib/prompts"
import { estimateChatPromptTokens } from "@/features/analysis/lib/token-estimate"
import type { TranscriptCue } from "@/features/transcript/lib/transcript-schema"

export type AnalysisStrategy = "single-pass" | "map-reduce"

export function promptMessages(prompt: AnalysisPrompt) {
  return [
    { role: "system" as const, content: prompt.systemPrompt },
    { role: "user" as const, content: prompt.userPrompt }
  ]
}

export function promptFitsBudget(prompt: AnalysisPrompt, policy: AnalysisBudgetPolicy): boolean {
  return estimateChatPromptTokens(promptMessages(prompt)) <= deriveAnalysisInputBudget(policy)
}

export function repairPromptFitsBudget(
  prompt: AnalysisPrompt,
  policy: AnalysisBudgetPolicy
): boolean {
  return estimateChatPromptTokens(promptMessages(prompt)) <= deriveRepairInputBudget(policy)
}

type TranscriptPlanInput = {
  document?: boolean
  videoTitle?: string | null
  cues: TranscriptCue[]
  budgetPolicy: AnalysisBudgetPolicy
  preset?: AnalysisPresetStrategy | null
}

export function selectAnalysisStrategy(input: TranscriptPlanInput): AnalysisStrategy {
  const prompt = buildDirectAnalysisPrompt({
    document: input.document,
    videoTitle: input.videoTitle,
    cues: input.cues,
    preset: input.preset
  })
  return promptFitsBudget(prompt, input.budgetPolicy) ? "single-pass" : "map-reduce"
}

export function planTranscriptChunks(input: TranscriptPlanInput): TranscriptChunk[] {
  const plan = transcriptPlanSteps(input)
  let step = plan.next()
  while (!step.done) step = plan.next()
  return step.value
}

export async function planTranscriptChunksCooperatively(
  input: TranscriptPlanInput,
  yieldToInput: () => Promise<void>
): Promise<TranscriptChunk[]> {
  await yieldToInput()
  const plan = transcriptPlanSteps(input)
  let sliceStart = performance.now()
  let step = plan.next()
  while (!step.done) {
    if (performance.now() - sliceStart >= 8) {
      await yieldToInput()
      sliceStart = performance.now()
    }
    step = plan.next()
  }
  return step.value
}

// The timed lines only append and fence nonces never lose digits. The source
// range can shrink (e.g. a fractional end replaced by an integer). Probe before
// a drop larger than the new line's minimum contribution ("\n2. 0s-0s: ")
// so binary search cannot skip a failing prefix.
function nextProbeEnd(cues: TranscriptCue[], start: number, accepted: TranscriptChunk): number {
  const from = start + accepted.cues.length
  const limit = Math.min(cues.length, from + accepted.cues.length)
  let { startSec, endSec } = accepted
  let width = String(startSec).length + String(endSec).length
  let addedChars = 0
  for (let i = from; i < limit; i++) {
    const cue = cues[i]
    startSec = Math.min(startSec, cue.startSec)
    endSec = Math.max(endSec, cue.endSec)
    const nextWidth = String(startSec).length + String(endSec).length
    if (i > from && width - nextWidth > "\n2. 0s-0s: ".length) return i
    width = nextWidth
    // Don't materialize a whole window of unexpectedly large cues in one probe.
    addedChars += cue.text.length
    if (addedChars >= 32_768) return i + 1
  }
  return limit
}

function* transcriptPlanSteps(input: TranscriptPlanInput): Generator<void, TranscriptChunk[]> {
  const chunks: TranscriptChunk[] = []
  const { cues, document, videoTitle, preset, budgetPolicy } = input
  for (let start = 0; start < cues.length;) {
    let accepted: TranscriptChunk | undefined
    let end = start + 1
    let rejected: number | undefined
    while (true) {
      const chunk = createTranscriptChunk(chunks.length, cues.slice(start, end))
      const prompt = buildChunkAnalysisPrompt({ document, videoTitle, preset, chunk })
      if (promptFitsBudget(prompt, budgetPolicy)) accepted = chunk
      else rejected = end
      yield

      if (!accepted) break
      const low = start + accepted.cues.length
      if (low === cues.length || rejected === low + 1) break
      // Double until the first rejection, then narrow that window to one cue.
      end = rejected === undefined
        ? nextProbeEnd(cues, start, accepted)
        : Math.floor((low + rejected) / 2)
    }
    if (!accepted) {
      throw new AnalysisInputBudgetExceededError(
        "A single transcript segment exceeds the safe analysis input budget."
      )
    }
    chunks.push(accepted)
    start += accepted.cues.length
  }
  return chunks
}

export function finalAnalysisPromptFits(input: {
  document?: boolean
  videoTitle?: string | null
  summaries: EvidenceSummary[]
  budgetPolicy: AnalysisBudgetPolicy
  preset?: AnalysisPresetStrategy | null
}): boolean {
  return promptFitsBudget(
    buildFinalAnalysisPrompt({
      document: input.document,
      videoTitle: input.videoTitle,
      chunkSummaries: input.summaries,
      preset: input.preset
    }),
    input.budgetPolicy
  )
}

export function planReductionGroups(input: {
  document?: boolean
  level: number
  summaries: EvidenceSummary[]
  budgetPolicy: AnalysisBudgetPolicy
  preset?: AnalysisPresetStrategy | null
}): EvidenceSummary[][] {
  const groups: EvidenceSummary[][] = []
  let current: EvidenceSummary[] = []

  for (const summary of input.summaries) {
    const candidate = [...current, summary]
    const candidatePrompt = buildSummaryReductionPrompt({
      document: input.document,
      level: input.level,
      summaries: candidate,
      preset: input.preset
    })
    if (promptFitsBudget(candidatePrompt, input.budgetPolicy)) {
      current = candidate
      continue
    }

    if (current.length === 0) {
      throw new AnalysisInputBudgetExceededError(
        "A partial analysis exceeds the safe reduction input budget."
      )
    }

    groups.push(current)
    current = [summary]
    const singleSummaryPrompt = buildSummaryReductionPrompt({
      document: input.document,
      level: input.level,
      summaries: current,
      preset: input.preset
    })
    if (!promptFitsBudget(singleSummaryPrompt, input.budgetPolicy)) {
      throw new AnalysisInputBudgetExceededError(
        "A partial analysis exceeds the safe reduction input budget."
      )
    }
  }

  if (current.length > 0) groups.push(current)
  if (groups.every((group) => group.length === 1)) {
    throw new ReductionCannotProgressError()
  }
  return groups
}
