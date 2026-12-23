import { MAX_TRANSCRIPT_CUES } from "@/lib/schemas/container-limits"
import { computeTranscriptFingerprint } from "@/lib/persistence/cache-identity"
import type { TranscriptCue } from "./transcript-schema"

type Format = "srt" | "vtt"

const messages = {
  extension: ["请选择 .srt 或 .vtt 字幕文件。", "Choose an .srt or .vtt subtitle file."],
  header: ["请核对扩展名。VTT 需要 WEBVTT 首行和随后的空行。", "Check the extension. VTT requires a WEBVTT header followed by a blank line."],
  timestampMap: ["请使用带独立时间轴的字幕文件。", "Choose a standalone subtitle file without X-TIMESTAMP-MAP."],
  metadata: ["请将 STYLE 和 REGION 放在第一条字幕前。", "Move STYLE and REGION before the first cue."],
  size: ["文件超过 8 MiB，请选择较小的文件。", "File exceeds 8 MiB. Choose a smaller file."],
  encoding: ["字幕编码无效。请去除空字符并另存为 UTF-8。", "Invalid encoding. Remove NUL characters and save as UTF-8."],
  read: ["无法完整读取字幕，请重新选择文件。", "Could not read the entire subtitle file. Choose it again."],
  timeout: ["字幕处理超过 15 秒，请重试或选择较小的文件。", "Subtitle processing exceeded 15 seconds. Retry or choose a smaller file."],
  hash: ["字幕摘要计算失败，请重新导入。", "Could not hash the subtitles. Import the file again."],
  count: ["字幕超过 50,000 条，请拆分文件。", "More than 50,000 cues. Split the file and try again."],
  empty: ["没有找到字幕，请检查文件内容。", "No subtitles found. Check the file contents."],
  timing: ["时间行格式有误，请核对文件扩展名、时间格式和箭头两侧的空格。", "Invalid timing line. Check the extension, time format and spaces around the arrow."],
  range: ["分、秒必须在 00–59 之间，请修改后重试。", "Set minutes and seconds to 00–59 and try again."],
  precision: ["时间过大，请缩短时间以保留毫秒精度。", "Use a smaller timestamp to preserve millisecond precision."],
  duration: ["结束时间必须晚于开始时间。请修改后重试。", "The end time must be later than the start time. Edit the file and try again."],
  order: ["开始时间早于上一条，请按开始时间排序。", "Start time precedes the previous cue. Sort cues by start time."],
  body: ["缺少正文，请补充字幕文字。", "Missing cue text. Add the subtitle text."],
  boundary: ["请在两条字幕之间插入空行。", "Insert a blank line between cues."],
}

export type LocalSubtitleErrorCode = keyof typeof messages

export class LocalSubtitleError extends Error {
  constructor(
    readonly code: LocalSubtitleErrorCode,
    readonly line?: number,
    readonly block?: number,
  ) {
    super(messages[code][1])
    this.name = "LocalSubtitleError"
  }

  describe(zh: boolean): string {
    const message = messages[this.code][zh ? 0 : 1]
    if (this.line === undefined) return message
    return zh ? `第 ${this.block} 块，第 ${this.line} 行，${message}` : `In block ${this.block}, line ${this.line}: ${message}`
  }
}

type Position = { line: number, block: number, format: Format }

function seconds(token: string, position: Position) {
  const { line, block } = position
  const pattern = position.format === "srt"
    ? /^(\d{2,}):(\d\d):(\d\d),(\d{3})$/
    : /^(?:(\d{2,}):)?(\d\d):(\d\d)\.(\d{3})$/
  const match = pattern.exec(token)
  if (!match) throw new LocalSubtitleError("timing", line, block)
  const [, h = "0", m, s, ms] = match
  if (+m > 59 || +s > 59) throw new LocalSubtitleError("range", line, block)
  const millis = ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(ms)
  const result = millis / 1000
  if (!Number.isSafeInteger(millis) || Math.round(result * 1000) !== millis) {
    throw new LocalSubtitleError("precision", line, block)
  }
  return result
}

function parseTiming(text: string, position: Position, previousStart: number) {
  const { line, block } = position
  const match = /^([^ \t]+)[ \t]+-->[ \t]+([^ \t]+)(?:[ \t]+(.*))?$/.exec(text)
  if (match?.[3] && (position.format === "srt" || match[3].includes("-->"))) {
    throw new LocalSubtitleError("timing", line, block)
  }
  if (!match) throw new LocalSubtitleError("timing", line, block)
  const startSec = seconds(match[1], position)
  const endSec = seconds(match[2], position)
  if (endSec <= startSec) throw new LocalSubtitleError("duration", line, block)
  if (startSec < previousStart) throw new LocalSubtitleError("order", line, block)
  return { startSec, endSec }
}

const entities: Record<string, string> = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&nbsp;": "\u00a0",
  "&lrm;": "\u200e", "&rlm;": "\u200f", "&quot;": '"', "&#39;": "'",
}

const batchSize = 64 * 1024

// Work on bounded spans, but match tokens against the original line. A token
// starting in this span can consume characters from the next one exactly once.
function* plainText(raw: string, vtt: boolean) {
  const token = /&(?:amp|lt|gt|nbsp|lrm|rlm|quot|#39);|<\/?([ibu]|c|v|lang|ruby|rt)(?:[. \t][^<>]*)?>|<(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}>/y
  let offset = 0
  while (offset < raw.length) {
    const end = Math.min(offset + batchSize, raw.length)
    const span = raw.slice(offset, end)
    const start = offset
    const markers = /[<&]/g
    let output = ""
    let marker: RegExpExecArray | null
    while ((marker = markers.exec(span))) {
      const index = start + marker.index
      token.lastIndex = index
      const match = token.exec(raw)
      if (!match) continue
      const [source, tag] = match
      if (!vtt && source[0] === "<" && tag !== "i" && tag !== "b" && tag !== "u") continue
      output += raw.slice(offset, index)
      if (source[0] === "&") output += entities[source]
      offset = token.lastIndex
      markers.lastIndex = offset - start
    }
    yield output + raw.slice(offset, end)
    offset = Math.max(offset, end)
  }
}

function* lines(text: string) {
  const breaks = /\r\n?|\n/g
  let start = 0
  let next: RegExpExecArray | null
  while ((next = breaks.exec(text))) {
    yield text.slice(start, next.index)
    start = breaks.lastIndex
  }
  yield text.slice(start)
  yield "" // Flush the last block at EOF.
}

async function parse(text: string, format: Format, deadline: Deadline, progress: (count: number) => void) {
  const cues: TranscriptCue[] = []
  const vtt = format === "vtt"
  let block = 0
  let line = 0
  let state: "header" | "start" | "skip" | "id" | "body" = vtt ? "header" : "start"
  let timing: ReturnType<typeof parseTiming> | undefined
  let timingLine = 0
  let body = ""
  let processed = 0
  let reported = 0
  async function pause() {
    deadline.check()
    processed = 0
    reported = cues.length
    progress(reported)
    await deadline.yieldTask()
  }
  for (const raw of lines(text)) {
    processed += raw.length + 1
    if (processed >= batchSize || cues.length - reported >= 500) await pause()
    line++
    if (vtt && line === 1) {
      if (!/^WEBVTT(?:[ \t].*)?$/.test(raw) || raw.includes("-->")) {
        throw new LocalSubtitleError("header", 1, 1)
      }
      continue
    }
    if (vtt && state !== "skip" && state !== "body" && /^X-TIMESTAMP-MAP\b/.test(raw)) {
      throw new LocalSubtitleError("timestampMap", line, block + 1)
    }
    if (/^[ \t]*$/.test(raw)) {
      if (state === "id") throw new LocalSubtitleError("timing", line - 1, block)
      if (timing) {
        if (!body) throw new LocalSubtitleError("body", timingLine, block)
        cues.push({ ...timing, text: body })
        timing = undefined
        body = ""
      }
      state = "start"
      continue
    }
    if (state === "header") throw new LocalSubtitleError("header", line, 1)
    if (state === "skip") continue
    if (state === "start") {
      if (vtt && /^(?:STYLE|REGION)[ \t]*$/.test(raw)) {
        if (cues.length) throw new LocalSubtitleError("metadata", line, block + 1)
        state = "skip"
        continue
      }
      if (vtt && /^NOTE(?:[ \t]|$)/.test(raw)) {
        state = "skip"
        continue
      }
      block++
      if (block > MAX_TRANSCRIPT_CUES) throw new LocalSubtitleError("count", line, block)
      if (vtt ? !raw.includes("-->") : /^\d+$/.test(raw)) {
        state = "id"
        continue
      }
    }
    if (state !== "body") {
      timingLine = line
      timing = parseTiming(raw, { line, block, format }, cues.at(-1)?.startSec ?? 0)
      state = "body"
      continue
    }
    if (/^[ \t]*\d+:\d+(?::\d+)?[.,]\d+[ \t]*-->/.test(raw)) {
      throw new LocalSubtitleError("boundary", line, block)
    }
    let cleaned = ""
    for (const part of plainText(raw, vtt)) {
      cleaned += part
      if (raw.length > batchSize) await pause()
    }
    const clean = cleaned.trim()
    if (clean) body += (body ? " " : "") + clean
  }
  if (!cues.length) throw new LocalSubtitleError("empty")
  return cues
}

const byteLimit = 8 * 1024 * 1024

const deadlineMs = 15_000

// Only one read or digest is outstanding. Detach its rejection hook after each
// await so that many small chunks do not accumulate pending race handlers.
function importDeadline(signal: AbortSignal) {
  const expires = performance.now() + deadlineMs
  let interrupt: ((reason: Error) => void) | undefined
  let expired = false
  const abortError = () => new DOMException("Subtitle import cancelled", "AbortError")
  const abort = () => interrupt?.(abortError())
  const timer = setTimeout(() => {
    expired = true
    interrupt?.(new LocalSubtitleError("timeout"))
  }, deadlineMs)
  signal.addEventListener("abort", abort)

  function check() {
    if (signal.aborted) throw abortError()
    if (expired || performance.now() >= expires) throw new LocalSubtitleError("timeout")
  }

  async function wait<T>(operation: Promise<T>): Promise<T> {
    try {
      return await new Promise<T>((resolve, reject) => {
        interrupt = reject
        operation.then(resolve, reject)
        check()
      })
    } finally {
      interrupt = undefined
      check()
    }
  }

  function dispose() {
    clearTimeout(timer)
    signal.removeEventListener("abort", abort)
  }

  // Check every batch, but avoid paying the platform timer delay for each
  // cheap batch. Always yield the first one so even a single huge cue can abort.
  let lastYield = -Infinity
  async function yieldTask() {
    check()
    if (performance.now() - lastYield < 6) return
    let timer: ReturnType<typeof setTimeout>
    try {
      await wait(new Promise<void>(resolve => { timer = setTimeout(resolve, 0) }))
    } finally {
      clearTimeout(timer!)
      lastYield = performance.now()
    }
  }
  return { check, wait, yieldTask, dispose }
}

type Deadline = ReturnType<typeof importDeadline>

async function readBytes(file: File, deadline: Deadline, progress?: (bytes: number, cues: number) => void) {
  if (file.size > byteLimit) throw new LocalSubtitleError("size")
  if (file.size === 0) throw new LocalSubtitleError("empty")
  let bytes = new Uint8Array(file.size)
  const reader = file.stream().getReader()
  let total = 0
  let chunks = 0
  try {
    while (true) {
      const { value, done } = await deadline.wait(reader.read())
      deadline.check()
      if (done) break
      const next = total + value.byteLength
      if (next > byteLimit) throw new LocalSubtitleError("size")
      if (next > bytes.length) {
        const expanded = new Uint8Array(byteLimit)
        expanded.set(bytes)
        bytes = expanded
      }
      bytes.set(value, total)
      total = next
      if (chunks % 256 === 0 || next === file.size || value.byteLength >= batchSize) progress?.(total, 0)
      // A stream of already-available chunks can otherwise starve the abort event.
      if (++chunks % 256 === 0) await deadline.yieldTask()
      deadline.check()
    }
    if (total !== file.size) throw new LocalSubtitleError("read")
    return bytes
  } catch (error) {
    // A source can leave cancel() pending. Release the lock independently.
    void reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
}

function decode(bytes: Uint8Array) {
  let text: string
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    throw new LocalSubtitleError("encoding")
  }
  if (text.startsWith("\ufeff") || text.includes("\0")) throw new LocalSubtitleError("encoding")
  return text
}

export async function readLocalSubtitle(
  file: File,
  signal: AbortSignal,
  onProgress?: (bytes: number, cues: number) => void,
): Promise<{ format: Format, cues: TranscriptCue[], fileSha256: string, fingerprint: string }> {
  const deadline = importDeadline(signal)
  try {
    deadline.check()
    const format = file.name.split(".").at(-1)?.toLowerCase()
    if (!file.name.includes(".") || (format !== "srt" && format !== "vtt")) {
      throw new LocalSubtitleError("extension")
    }
    const bytes = await readBytes(file, deadline, onProgress)
    deadline.check()
    const cues = await parse(decode(bytes), format, deadline, count => onProgress?.(bytes.length, count))
    deadline.check()
    onProgress?.(bytes.length, cues.length)
    deadline.check()
    try {
      const digest = await deadline.wait(crypto.subtle.digest("SHA-256", bytes))
      deadline.check()
      const fileSha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")
      const fingerprint = await deadline.wait(computeTranscriptFingerprint(cues))
      deadline.check()
      return { format, cues, fileSha256, fingerprint }
    } catch {
      deadline.check()
      throw new LocalSubtitleError("hash")
    }
  } catch (error) {
    deadline.check()
    if (error instanceof LocalSubtitleError) throw error
    throw new LocalSubtitleError("read")
  } finally {
    deadline.dispose()
  }
}
