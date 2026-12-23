import type { FetchLike } from "@/features/transcript/lib/transcript-schema"
import {
  isAllowedBilibiliResourceUrl,
  isAllowedBilibiliSubtitleUrl,
} from "@/features/platform/bilibili/bilibili-transport-policy"

export {
  isAllowedBilibiliResourceUrl,
  isAllowedBilibiliSubtitleUrl,
  isAllowedBilibiliTransport,
} from "@/features/platform/bilibili/bilibili-transport-policy"

export function normalizeBilibiliSubtitleUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null
  const raw = value.trim()
  const url = raw.startsWith("//") ? `https:${raw}` : raw
  return isAllowedBilibiliSubtitleUrl(url) ? url : null
}

type BilibiliSubtitleResource =
  | { kind: "direct"; url: string }
  | { kind: "intermediate" }
  | { kind: "invalid" }

export function classifyBilibiliSubtitleResource(...values: unknown[]): BilibiliSubtitleResource {
  for (const value of values) {
    const url = normalizeBilibiliSubtitleUrl(value)
    if (url) return { kind: "direct", url }
  }

  return values.some(isIntermediateSubtitleUrl) ? { kind: "intermediate" } : { kind: "invalid" }
}

function isIntermediateSubtitleUrl(value: unknown): boolean {
  if (typeof value !== "string") return false
  // Recognize the carrier by its exact HTTPS origin and opaque path.
  const match = /^(?:https:)?\/\/subtitle\.bilibili\.com(?::443)?\/((?:%[0-9a-f]{2}|[^\s\x00-\x1f\x7f/?#%\\])+)(?:\?[^#\s\x00-\x1f\x7f]*)?$/i
    .exec(value.trim())
  return Boolean(match && !/^(?:\.|%2e){1,2}$/i.test(match[1]))
}

export type BilibiliTransportResponse = {
  status: number
  body: string
  encoding?: "utf8" | "base64"
  retryAfter?: string
}

export type BilibiliTransportRequest = (
  url: string,
  signal?: AbortSignal,
) => Promise<BilibiliTransportResponse>

export async function readBilibiliResponseText(
  response: Response,
  maxBytes = 8 * 1024 * 1024,
  signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted()
  if (response.body) return new TextDecoder().decode(await readBilibiliResponseBytes(response, maxBytes, signal))
  const declaredLength = Number(response.headers.get("content-length"))
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new Error("Bilibili resource response exceeded the size limit.")
  }

  const text = await response.text()
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new Error("Bilibili resource response exceeded the size limit.")
  }
  return text
}

export async function readBilibiliResponseBytes(
  response: Response,
  maxBytes = 8 * 1024 * 1024,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  signal?.throwIfAborted()
  const declaredLength = Number(response.headers.get("content-length"))
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    void response.body?.cancel().catch(() => undefined)
    throw new Error("Bilibili resource response exceeded the size limit.")
  }
  if (!response.body) return new Uint8Array()

  const reader = response.body.getReader()
  const cancel = () => { void reader.cancel().catch(() => undefined) }
  signal?.addEventListener("abort", cancel, { once: true })
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      signal?.throwIfAborted()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        cancel()
        throw new Error("Bilibili resource response exceeded the size limit.")
      }
      chunks.push(value)
    }
  } finally {
    signal?.removeEventListener("abort", cancel)
    reader.releaseLock()
  }

  const bytes = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/** Creates the content-side fetch facade; the service worker owns the actual request. */
export function createBilibiliFetchTransport(request: BilibiliTransportRequest): FetchLike {
  return async (input, init) => {
    const url = String(input)
    if (!isAllowedBilibiliResourceUrl(url)) {
      throw new Error("Bilibili resource URL is not allowed.")
    }
    if (init?.method && init.method.toUpperCase() !== "GET") {
      throw new Error("Bilibili transport only permits GET requests.")
    }
    if (init?.body !== undefined || init?.headers !== undefined) {
      throw new Error("Bilibili transport does not accept request bodies or custom headers.")
    }

    const signal = init?.signal ?? undefined
    signal?.throwIfAborted()
    const response = await request(url, signal)
    signal?.throwIfAborted()
    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      statusText: response.status >= 200 && response.status < 300 ? "OK" : "Request failed",
      headers: {
        get(name: string) {
          return name.toLowerCase() === "retry-after" ? response.retryAfter ?? null : null
        },
      },
      text: async () => response.body,
      arrayBuffer: async () => response.encoding === "base64"
        ? decodeBase64(response.body)
        : new TextEncoder().encode(response.body).buffer,
    }
  }
}

function decodeBase64(value: string): ArrayBuffer {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes.buffer
}
