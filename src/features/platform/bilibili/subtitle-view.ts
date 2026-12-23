import { classifyBilibiliSubtitleResource } from "@/features/platform/bilibili/bilibili-transport"

export type SubtitleTrack = {
  id: string
  language: string
  label: string
  /** Null identifies a recognized intermediate resource. */
  url: string | null
  source: "manual" | "auto" | "unknown"
  order: number
  requiresLogin?: boolean
}

export type SubtitleViewDiscovery = {
  tracks: SubtitleTrack[]
  hasLoginRequiredTrack: boolean
}

const MAX_PROTOBUF_BYTES = 8 * 1024 * 1024
const MAX_PROTOBUF_FIELDS = 4096
const MAX_PROTOBUF_FIELD_NUMBER = 0x1fffffff
const MAX_JSON_DEPTH = 64
const MAX_JSON_VALUES = 4096

/**
 * Decodes the small subset of the subtitle/web/view response needed by V1.
 * The endpoint has shipped as protobuf, while a few deployments return JSON;
 * accepting both keeps the transport boundary deterministic without adding a
 * general protobuf dependency.
 */
export class SubtitleViewDecodeError extends Error {
  constructor(message = "Invalid modern subtitle response") {
    super(message)
    this.name = "SubtitleViewDecodeError"
  }
}

export function decodeSubtitleViewTracks(input: ArrayBuffer | Uint8Array | string): SubtitleViewDiscovery {
  if (typeof input === "string") {
    if (!isWithinJsonByteLimit(input)) throw new SubtitleViewDecodeError("Modern subtitle JSON exceeds the byte limit")
    try {
      return mapTrackCandidates(JSON.parse(input))
    } catch (error) {
      if (error instanceof SubtitleViewDecodeError) throw error
      throw new SubtitleViewDecodeError("Modern subtitle JSON is malformed")
    }
  }

  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_PROTOBUF_BYTES) {
    throw new SubtitleViewDecodeError("Modern subtitle response is empty or exceeds the byte limit")
  }
  const json = tryParseSubtitleViewJson(bytes)
  if (json !== undefined) {
    try {
      return mapTrackCandidates(json)
    } catch (error) {
      if (error instanceof SubtitleViewDecodeError) throw error
      throw new SubtitleViewDecodeError("Modern subtitle JSON is malformed")
    }
  }

  try {
    const fieldBudget = { count: 0 }
    const envelope = parseFields(bytes, fieldBudget)
    const dataMessages = envelope.filter((field) => field.fieldNumber === 1)
    if (dataMessages.length === 0) {
      throw new SubtitleViewDecodeError("Modern subtitle envelope has no recognized data message")
    }
    const tracks: SubtitleTrack[] = []
    for (const dataField of dataMessages) {
      if (dataField.wireType !== 2 || !(dataField.value instanceof Uint8Array)) {
        throw new SubtitleViewDecodeError("Modern subtitle envelope has an invalid data field")
      }
      const dataFields = parseFields(dataField.value, fieldBudget)
      for (const trackField of dataFields) {
        if (trackField.fieldNumber !== 3) continue
        if (trackField.wireType !== 2 || !(trackField.value instanceof Uint8Array)) {
          throw new SubtitleViewDecodeError("Modern subtitle list has an invalid track field")
        }
        const candidate = mapProtobufTrack(parseFields(trackField.value, fieldBudget), tracks.length)
        if (candidate) tracks.push(candidate)
      }
    }
    return { tracks: dedupeTracks(tracks), hasLoginRequiredTrack: false }
  } catch (error) {
    if (error instanceof SubtitleViewDecodeError) throw error
    throw new SubtitleViewDecodeError("Modern subtitle Protobuf is malformed")
  }
}

function mapProtobufTrack(fields: ProtoField[], order: number): SubtitleTrack | null {
  if (fields.some((field) =>
    (field.fieldNumber === 1 && field.wireType !== 0)
    || (field.fieldNumber === 2 && field.wireType !== 2)
  )) throw new SubtitleViewDecodeError("Subtitle track ID has an invalid protobuf wire type")

  const numericId = bigintField(fields, 1)
  const stringIdValue = rawStringField(fields, 2)
  const stringId = stringIdValue === null ? null : normalizeExactId(stringIdValue)
  if (stringIdValue !== null && stringId === null) return null
  if (numericId !== null && stringId !== null && stringId !== numericId.toString()) return null
  const id = stringId ?? (numericId === null ? String(order + 1) : numericId.toString())
  const language = stringField(fields, 3)
  const label = stringField(fields, 4) || stringField(fields, 8) || language
  const resource = classifyBilibiliSubtitleResource(stringField(fields, 5))
  if (resource.kind === "invalid") return null
  const subtitleType = bigintField(fields, 7)
  return {
    id,
    language,
    label,
    url: resource.kind === "direct" ? resource.url : null,
    source: subtitleType === 1n || isAutoSubtitle(language, label) ? "auto" : "manual",
    order,
  }
}

type ProtoField = {
  fieldNumber: number
  wireType: number
  value: string | Uint8Array | bigint | number
}

function parseFields(bytes: Uint8Array, budget: { count: number }): ProtoField[] {
  const fields: ProtoField[] = []
  let offset = 0
  while (offset < bytes.length) {
    if (budget.count >= MAX_PROTOBUF_FIELDS) throw new Error("protobuf field limit exceeded")
    budget.count += 1
    const key = readVarint(bytes, offset)
    offset = key.offset
    const fieldNumberValue = key.value >> 3n
    const wireTypeValue = key.value & 7n
    if (fieldNumberValue === 0n || fieldNumberValue > BigInt(MAX_PROTOBUF_FIELD_NUMBER)) {
      throw new Error("invalid protobuf field")
    }
    const fieldNumber = Number(fieldNumberValue)
    const wireType = Number(wireTypeValue)

    if (wireType === 0) {
      const value = readVarint(bytes, offset)
      offset = value.offset
      fields.push({ fieldNumber, wireType, value: value.value })
      continue
    }
    if (wireType === 1) {
      if (offset + 8 > bytes.length) throw new Error("truncated protobuf fixed64")
      offset += 8
      fields.push({ fieldNumber, wireType, value: 0 })
      continue
    }
    if (wireType === 2) {
      const length = readVarint(bytes, offset)
      offset = length.offset
      const available = bytes.length - offset
      if (length.value > BigInt(available)) throw new Error("truncated protobuf bytes")
      const byteLength = Number(length.value)
      const end = offset + byteLength
      const value = bytes.slice(offset, end)
      offset = end
      fields.push({
        fieldNumber,
        wireType,
        value: isPrintableUtf8(value) ? new TextDecoder().decode(value) : value,
      })
      continue
    }
    if (wireType === 5) {
      if (offset + 4 > bytes.length) throw new Error("truncated protobuf fixed32")
      offset += 4
      fields.push({ fieldNumber, wireType, value: 0 })
      continue
    }
    throw new Error("unsupported protobuf wire type")
  }
  return fields
}

function readVarint(bytes: Uint8Array, start: number): { value: bigint; offset: number } {
  let value = 0n
  let offset = start
  for (let index = 0; index < 10; index += 1) {
    if (offset >= bytes.length) throw new Error("truncated protobuf varint")
    const byte = bytes[offset++]!
    if (index === 9 && byte > 1) throw new Error("protobuf uint64 overflow")
    value |= BigInt(byte & 0x7f) << BigInt(index * 7)
    if ((byte & 0x80) === 0) return { value, offset }
  }
  throw new Error("invalid protobuf varint")
}

function rawStringField(fields: ProtoField[], fieldNumber: number): string | null {
  let value: string | null = null
  for (const candidate of fields) {
    if (candidate.fieldNumber === fieldNumber && candidate.wireType === 2 && typeof candidate.value === "string") {
      value = candidate.value
    }
  }
  return value
}

function stringField(fields: ProtoField[], fieldNumber: number): string {
  return rawStringField(fields, fieldNumber)?.trim() ?? ""
}

function bigintField(fields: ProtoField[], fieldNumber: number): bigint | null {
  let value: bigint | null = null
  for (const candidate of fields) {
    if (candidate.fieldNumber === fieldNumber && candidate.wireType === 0 && typeof candidate.value === "bigint") {
      value = candidate.value
    }
  }
  return value
}

function mapTrackCandidates(value: unknown): SubtitleViewDiscovery {
  const candidates: SubtitleTrack[] = []
  let foundSubtitleCollection = false
  let hasLoginRequiredTrack = false
  walkObjects(value, (record) => {
    if (Object.prototype.hasOwnProperty.call(record, "subtitles")) {
      if (!Array.isArray(record.subtitles)) {
        throw new SubtitleViewDecodeError("Modern subtitle JSON has an invalid subtitle collection")
      }
      foundSubtitleCollection = true
      if (record.subtitles.length > MAX_JSON_VALUES) {
        throw new SubtitleViewDecodeError("Modern subtitle JSON exceeds the value limit")
      }
      hasLoginRequiredTrack ||= record.subtitles.some((candidate) =>
        isRecord(candidate) && requiresSubtitleLogin(candidate),
      )
    }
    const resource = classifyBilibiliSubtitleResource(
      record.subtitle_url, record.subtitleUrl, record.url, record.subtitle_url_v2, record.subtitleUrlV2,
    )
    if (resource.kind === "invalid") return
    const language = textValue(record.lan ?? record.language ?? record.lang)
    const label = textValue(record.lan_doc ?? record.lanDoc ?? record.label ?? record.name)
    const id = normalizeJsonId(record.id, candidates.length + 1)
    if (id === null) return
    const requiresLogin = requiresSubtitleLogin(record)
    hasLoginRequiredTrack ||= requiresLogin
    candidates.push({
      id,
      language,
      label,
      url: resource.kind === "direct" ? resource.url : null,
      source: isAutoSubtitle(language, label) ? "auto" : "manual",
      order: candidates.length,
      ...(requiresLogin ? { requiresLogin: true } : {}),
    })
  })
  if (!foundSubtitleCollection) {
    throw new SubtitleViewDecodeError("Modern subtitle JSON has no recognized subtitle collection")
  }
  return { tracks: dedupeTracks(candidates), hasLoginRequiredTrack }
}

function requiresSubtitleLogin(record: Record<string, unknown>): boolean {
  return record.need_login_subtitle === true || record.needLoginSubtitle === true
}

function walkObjects(value: unknown, visitor: (record: Record<string, unknown>) => void): void {
  const pending: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }]
  let visited = 0
  while (pending.length > 0) {
    const current = pending.pop()!
    visited += 1
    if (visited > MAX_JSON_VALUES) throw new Error("JSON value limit exceeded")
    if (current.depth > MAX_JSON_DEPTH) throw new Error("JSON nesting limit exceeded")
    const enqueue = (child: unknown) => {
      if (visited + pending.length >= MAX_JSON_VALUES) {
        throw new Error("JSON value limit exceeded")
      }
      pending.push({ value: child, depth: current.depth + 1 })
    }
    if (Array.isArray(current.value)) {
      for (let index = current.value.length - 1; index >= 0; index -= 1) {
        enqueue(current.value[index])
      }
      continue
    }
    if (!isRecord(current.value)) continue
    visitor(current.value)
    for (const key in current.value) {
      if (Object.prototype.hasOwnProperty.call(current.value, key)) {
        enqueue(current.value[key])
      }
    }
  }
}

function dedupeTracks(tracks: SubtitleTrack[]): SubtitleTrack[] {
  const seen = new Set<string>()
  return tracks.filter((track) => {
    const key = `${track.url}|${track.language}|${track.label}|${track.requiresLogin === true}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function isAutoSubtitle(language: string, label: string): boolean {
  return /^ai[-_]/i.test(language)
    || /auto|ai|自动|机器|生成/i.test(`${language} ${label}`)
}

function looksLikeLanguage(value: string): boolean {
  return /^[a-z]{2,3}(?:[-_][a-z]{2,4})?$/i.test(value.trim())
    || /中文|英文|英语|日文|字幕|auto|自动|ai/i.test(value)
}

function isPrintableUtf8(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    return text.length > 0 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)
  } catch {
    return false
  }
}

export function tryParseSubtitleViewJson(bytes: Uint8Array): unknown {
  if (bytes.byteLength > MAX_PROTOBUF_BYTES) return undefined
  const text = new TextDecoder().decode(bytes).trimStart()
  if (!text.startsWith("{") && !text.startsWith("[")) return undefined
  try {
    return JSON.parse(text)
  } catch {
    // A protobuf length byte can look like a JSON delimiter after its 0x0a field key.
    return undefined
  }
}

const MAX_UINT64 = (1n << 64n) - 1n

function normalizeExactId(value: string): string | null {
  if (!/^(?:0|[1-9]\d{0,19})$/.test(value)) return null
  return BigInt(value) <= MAX_UINT64 ? value : null
}

function normalizeJsonId(value: unknown, fallback: number): string | null {
  if (value === undefined || value === null) return String(fallback)
  if (typeof value === "string") return normalizeExactId(value)
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value)
  return null
}

function isWithinJsonByteLimit(value: string): boolean {
  if (value.length > MAX_PROTOBUF_BYTES) return false
  return new TextEncoder().encode(value).byteLength <= MAX_PROTOBUF_BYTES
}

function textValue(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : ""
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
