import type { PlatformPageEnvironment } from "@/features/platform/adapter"
import type { VideoPlatformAdapter } from "@/features/platform/adapter"
import { currentPlayer } from "@/features/platform/current-player"
import type {
  NativeChapter,
  VideoIdentity,
  VideoInfo,
  VideoTranscript,
} from "@/features/platform/types"
import {
  buildBilibiliContentKey,
  buildCanonicalBilibiliUrl,
  extractBvid,
  extractPageIndex,
  isSupportedBilibiliVideoUrl,
  isValidBvid,
} from "@/features/platform/bilibili/bilibili-url"
import { classifyBilibiliSubtitleResource } from "@/features/platform/bilibili/bilibili-transport"
import { buildWbiSignedUrl, extractWbiKeys } from "@/features/platform/bilibili/wbi"
import {
  decodeSubtitleViewTracks,
  tryParseSubtitleViewJson,
  type SubtitleTrack,
  type SubtitleViewDiscovery,
} from "@/features/platform/bilibili/subtitle-view"
import type { WbiKeys } from "@/features/platform/bilibili/wbi"
import { bilibiliRefusal, refusalRetryAt, type BilibiliRefusalCode } from "@/features/platform/bilibili/bilibili-refusal"
import { createLogCollector } from "@/features/transcript/lib/transcript-log"
import { sha256Hex } from "@/lib/persistence/cache-identity"

export type BilibiliErrorCode =
  | BilibiliRefusalCode
  | "unsupported_bilibili_url"
  | "invalid_bv"
  | "invalid_page_index"
  | "invalid_timestamp"
  | "metadata_fetch_failed"
  | "metadata_api_rejected"
  | "bilibili_retry_cooldown_active"
  | "current_part_cid_missing"
  | "player_api_failed"
  | "player_api_rejected"
  | "no_subtitle_tracks"
  | "subtitle_login_required"
  | "subtitle_access_denied"
  | "unsupported_subtitle_resource_format"
  | "subtitle_api_failed"
  | "subtitle_api_rejected"
  | "subtitle_cdn_failed"
  | "captions_unavailable"
  | "stale_part_request"
  | "bilibili_session_restricted"

export class BilibiliAdapterError extends Error {
  readonly retryAt?: number
  readonly httpStatus?: number
  constructor(readonly code: BilibiliErrorCode, message: string, options?: { retryAt?: number; httpStatus?: number }) {
    super(message)
    this.name = "BilibiliAdapterError"
    this.retryAt = options?.retryAt
    this.httpStatus = options?.httpStatus
  }
}

export function isBilibiliRefusal(error: unknown): error is BilibiliAdapterError & {
  code: BilibiliRefusalCode | "bilibili_retry_cooldown_active" | "subtitle_login_required" | "subtitle_access_denied"
} {
  return error instanceof BilibiliAdapterError && [
    "bilibili_login_required", "bilibili_access_denied", "bilibili_rate_limited",
    "bilibili_retry_cooldown_active", "subtitle_login_required", "subtitle_access_denied",
  ].includes(error.code)
}

type BilibiliPage = {
  cid: string
  page: number
  part: string
  duration: number | null
}

type BilibiliMetadata = {
  aid: string
  bvid: string
  title: string
  author: string | null
  duration: number | null
  thumbnailUrl: string | null
  defaultCid: string | null
  pages: BilibiliPage[]
  pagesProvided: boolean
}

type BilibiliPageContext = {
  identity: VideoIdentity
  pageIndex: number
  cid: string
  pageTitle: string
  duration: number | null
  metadata: BilibiliMetadata
}

type DirectSubtitleTrack = SubtitleTrack & { url: string }

function accessibleDirectSubtitleTracks(tracks: SubtitleTrack[]): DirectSubtitleTrack[] {
  const loginRequiredUrls = new Set(tracks.filter((track) => track.requiresLogin).map((track) => track.url))
  return tracks.filter((track): track is DirectSubtitleTrack =>
    track.url !== null && !loginRequiredUrls.has(track.url),
  )
}

function assertSupportedSubtitleFormat(tracks: SubtitleTrack[]): void {
  if (tracks.some((track) => track.url === null)) {
    throw new BilibiliAdapterError(
      "unsupported_subtitle_resource_format",
      "当前视频提供的字幕资源格式暂不受此扩展支持。",
    )
  }
}

type MetadataEntry = {
  pending: Promise<BilibiliMetadata>
  missingParts: Set<number>
}
const metadataByDocument = new WeakMap<Document, Map<string, MetadataEntry>>()
// Same-identity callers may share a live in-flight read. Once its owner aborts,
// a new caller must start a fresh request instead of inheriting stale work.
const pendingOwners = new WeakMap<Promise<unknown>, AbortSignal>()
const MAX_REFUSALS_PER_DOCUMENT = 32
const refusedByDocument = new WeakMap<Document, { entries: Map<string, BilibiliAdapterError>; pauseUntil: number }>()

function resourceKey(url: string): string {
  const parsed = new URL(url)
  parsed.searchParams.delete("wts")
  parsed.searchParams.delete("w_rid")
  parsed.searchParams.sort()
  return parsed.toString()
}

// A cooldown controls NEW retries. A denial permanently invalidates in-flight
// readers of the same resource, even if their responses outlive the cooldown.
type Discovery = { dependencies: Set<string>; refused?: BilibiliAdapterError }
const discoveries = new WeakMap<Document, Set<Discovery>>()

function guardDiscovery<T>(read: (env: PlatformPageEnvironment) => Promise<T>) {
  return async (env: PlatformPageEnvironment): Promise<T> => {
    const readers = discoveries.get(env.document) ?? new Set<Discovery>()
    discoveries.set(env.document, readers)
    const operation: Discovery = { dependencies: new Set() }
    readers.add(operation)
    const trackResourceDependency = (input: string | URL) => {
      operation.dependencies.add(resourceKey(String(input)))
    }
    const checkCurrent = () => {
      env.checkCurrent?.()
      env.signal?.throwIfAborted()
      if (operation.refused) throw operation.refused
    }
    try {
      const result = await read({
        ...env,
        trackResourceDependency,
        fetch(input, init) {
          trackResourceDependency(String(input))
          return env.fetch(input, init)
        },
        checkCurrent,
      })
      // Every success, including a cached transport fallback, must still own
      // its resources when it leaves the discovery boundary.
      checkCurrent()
      return result
    } finally {
      readers.delete(operation)
    }
  }
}

async function fetchResource(env: PlatformPageEnvironment, url: string) {
  env.checkCurrent?.()
  env.signal?.throwIfAborted()
  const refused = activeRefusal(env.document, resourceKey(url), Date.now())
  if (refused) throw refused
  const response = await env.fetch(url, { method: "GET", credentials: "include", cache: "no-store", signal: env.signal })
  // Known HTTP refusals take precedence even when their body is unreadable.
  // Other error statuses may carry a terminal business code. Check that
  // envelope before any caller can classify this as a transport failure.
  assertNotRefused(env, url, response)
  if (!response.ok) {
    let payload: unknown
    try {
      // The Modern endpoint is transported as base64. Read decoded bytes
      // there as well as on text endpoints before inspecting a JSON error.
      const text = response.arrayBuffer
        ? new TextDecoder().decode(await response.arrayBuffer())
        : await response.text()
      if (text.length <= MAX_BODY_LENGTH) payload = JSON.parse(text)
    } catch {
      // Keep the original HTTP failure for non-JSON or unavailable bodies.
    }
    env.checkCurrent?.()
    env.signal?.throwIfAborted()
    assertNotRefused(env, url, response, payload)
  }
  return response
}

function pruneRefusals(cache: { entries: Map<string, BilibiliAdapterError>; pauseUntil: number }, now: number) {
  for (const [key, error] of cache.entries) {
    if (!error.retryAt || error.retryAt <= now) cache.entries.delete(key)
  }
  if (cache.pauseUntil <= now) cache.pauseUntil = 0
}

function activeRefusal(document: Document, key: string, now: number): BilibiliAdapterError | null {
  const cache = refusedByDocument.get(document)
  if (!cache) return null
  pruneRefusals(cache, now)
  const refusal = cache.entries.get(key)
  if (refusal) return refusal
  if (cache.pauseUntil > now) {
    return new BilibiliAdapterError(
      "bilibili_retry_cooldown_active",
      "Bilibili requests are temporarily paused while earlier retry intervals remain active. Wait before trying again.",
      { retryAt: cache.pauseUntil },
    )
  }
  return null
}

async function subtitleResourceKey(
  context: BilibiliPageContext,
  track: DirectSubtitleTrack,
): Promise<string> {
  return sha256Hex(JSON.stringify({
    bvid: context.identity.videoId,
    aid: context.metadata.aid,
    cid: context.cid,
    trackId: track.id,
    language: track.language,
    url: track.url,
  }))
}

function assertNotRefused(
  env: PlatformPageEnvironment, url: string,
  response: { status: number; headers?: Pick<Headers, "get"> }, payload?: unknown,
): void {
  const refusal = bilibiliRefusal(response.status, payload, response.headers?.get("retry-after"))
  if (!refusal) return
  throw rememberRefusal(env, url, refusal)
}

function rememberRefusal(
  env: PlatformPageEnvironment,
  url: string,
  refusal: { code: BilibiliRefusalCode | "subtitle_login_required"; message: string; retryAt: number; httpStatus?: number },
): BilibiliAdapterError {
  let cache = refusedByDocument.get(env.document)
  if (!cache) {
    cache = { entries: new Map(), pauseUntil: 0 }
    refusedByDocument.set(env.document, cache)
  }
  const now = Date.now()
  pruneRefusals(cache, now)
  const key = resourceKey(url)
  const previous = cache.entries.get(key)
  const error = new BilibiliAdapterError(refusal.code, refusal.message, {
    ...refusal,
    retryAt: Math.max(refusal.retryAt, previous?.retryAt ?? 0),
  })
  for (const reader of discoveries.get(env.document) ?? []) {
    if (reader.dependencies.has(key)) reader.refused ??= error
  }
  if (previous) {
    cache.entries.set(key, error)
    if (cache.pauseUntil > now) cache.pauseUntil = Math.max(cache.pauseUntil, error.retryAt ?? now)
  } else if (cache.pauseUntil > now) {
    cache.pauseUntil = Math.max(cache.pauseUntil, error.retryAt ?? now)
  } else if (cache.entries.size < MAX_REFUSALS_PER_DOCUMENT) {
    cache.entries.set(key, error)
  } else {
    cache.pauseUntil = Math.max(error.retryAt ?? now, ...[...cache.entries.values()].map(entry => entry.retryAt ?? now))
  }
  return error
}

function canReuse(pending: Promise<unknown>, env: PlatformPageEnvironment): boolean {
  const owner = pendingOwners.get(pending)
  return !owner || owner === env.signal || !owner.aborted
}
const API_BASE = "https://api.bilibili.com"
const MAX_BODY_LENGTH = 8 * 1024 * 1024
const WBI_KEY_TTL_MS = 10 * 60 * 1_000
let cachedWbiKeys: { keys: WbiKeys; expiresAt: number } | null = null
let pendingWbiKeys: Promise<WbiKeys> | null = null

export function resetWbiKeyCacheForTests(): void {
  cachedWbiKeys = null
  pendingWbiKeys = null
}

export const bilibiliAdapter: VideoPlatformAdapter = {
  platform: "bilibili",
  requiresActivePageSignal: true,

  canHandle(url) {
    return isSupportedBilibiliVideoUrl(url)
  },

  getVideoIdentity(url) {
    if (!isSupportedBilibiliVideoUrl(url)) return null
    const bvid = extractBvid(url)
    const pageIndex = extractPageIndex(url)
    if (!bvid || pageIndex === null) return null

    return {
      platform: "bilibili",
      videoId: bvid,
      partId: String(pageIndex),
      contentKey: buildBilibiliContentKey(bvid, pageIndex),
    }
  },

  getMetadataObservationKey(url) {
    return this.getVideoIdentity(url)?.contentKey ?? null
  },

  async readVideoInfo(env) {
    const context = await resolveBilibiliPageContext(env)
    assertCurrentPage(env, context)
    const partSuffix = context.pageTitle ? ` — ${context.pageTitle}` : ""

    return {
      ...context.identity,
      title: `${context.metadata.title}${partSuffix}`,
      author: context.metadata.author,
      durationSec: context.duration,
      thumbnailUrl: context.metadata.thumbnailUrl,
      canonicalUrl: buildCanonicalBilibiliUrl(context.identity.videoId, context.pageIndex),
    }
  },

  getTranscript: guardDiscovery(async env => {
    const context = await resolveBilibiliPageContext(env)
    assertCurrentPage(env, context)
    const collector = env.diagnosticLoggingEnabled
      ? createLogCollector(context.identity.videoId, env.location.href)
      : null
    const requestDetails = `endpoint=/x/player/wbi/v2; requested_bvid=${context.identity.videoId}; requested_cid=${context.cid}`
    const playerData = collector
      ? await collector.logStep("bilibili.wbi", () => fetchSignedPlayerData(env, context), requestDetails)
      : await fetchSignedPlayerData(env, context)
    assertCurrentPage(env, context)

    const playerTracks = mapSubtitleTracks(playerData.subtitle?.subtitles)
    let tracks = accessibleDirectSubtitleTracks(playerTracks)
    let selectedStrategy = "signed_wbi"
    let modernDiscovery: ModernSubtitleDiscovery | null = null
    if (tracks.length === 0) {
      assertSupportedSubtitleFormat(playerTracks)
      modernDiscovery = collector
        ? await collector.logStep(
          "bilibili.subtitle_view",
          () => fetchModernSubtitleTracks(env, context),
          `endpoint=/x/v2/subtitle/web/view; requested_bvid=${context.identity.videoId}; requested_cid=${context.cid}`,
        )
        : await fetchModernSubtitleTracks(env, context)
      assertCurrentPage(env, context)
      tracks = accessibleDirectSubtitleTracks(modernDiscovery.tracks)
      if (tracks.length === 0) assertSupportedSubtitleFormat(modernDiscovery.tracks)
      selectedStrategy = "modern_subtitle_view"
    }
    if (collector) {
      await collector.logStep(
        "bilibili.discovery.result",
        async () => true,
        `wbi_http_status=${playerData.httpStatus}; wbi_api_code=${playerData.apiCode ?? "n/a"}; modern_http_status=${modernDiscovery?.httpStatus ?? "n/a"}; modern_api_code=${modernDiscovery?.apiCode ?? "n/a"}; requested_bvid=${context.identity.videoId}; requested_cid=${context.cid}; returned_bvid=${playerData.identity.bvid ?? ""}; returned_cid=${playerData.identity.cid ?? ""}; subtitle_track_count=${tracks.length}; need_login_subtitle=${String(playerData.needLoginSubtitle ?? false)}; selected_strategy=${tracks.length > 0 ? selectedStrategy : "none"}`,
      )
    }
    if (tracks.length === 0) {
      collector?.finalize("all_failed")
      throw new BilibiliAdapterError("no_subtitle_tracks", "当前视频没有可用字幕。")
    }

    const selected = [...tracks].sort(compareSubtitleTracks)[0]
    if (!selected) {
      collector?.finalize("all_failed")
      throw new BilibiliAdapterError("no_subtitle_tracks", "当前视频没有可用字幕。")
    }
    const bilibiliResourceKey = await subtitleResourceKey(context, selected)
    assertCurrentPage(env, context)
    const cached = env.cachedTranscript
    const cachedResult = cached?.bilibiliResourceKey === bilibiliResourceKey && cached.segments.length > 0
      ? { segments: cached.segments, language: normalizeLanguage(selected.language), source: selected.source, bilibiliResourceKey }
      : null
    // Revalidate the CDN on each active acquisition, even in the same document.
    // fetchResource checks the current cooldown before any network call.
    let subtitleResponse
    try {
      subtitleResponse = await fetchResource(env, selected.url)
    } catch (error) {
      if (isBilibiliRefusal(error)) throw error
      env.checkCurrent?.()
      env.signal?.throwIfAborted()
      if (cachedResult) return cachedResult
      throw new BilibiliAdapterError("subtitle_cdn_failed", "Bilibili 字幕服务暂时无法读取字幕。")
    }
    if (!subtitleResponse.ok) {
      if (cachedResult) return cachedResult
      throw new BilibiliAdapterError(
        "subtitle_cdn_failed",
        `Bilibili 字幕服务请求失败（HTTP ${subtitleResponse.status}）。`,
      )
    }

    let payload: unknown
    try {
      const text = await subtitleResponse.text()
      env.checkCurrent?.()
      if (text.length > MAX_BODY_LENGTH) {
        throw new Error("response too large")
      }
      payload = JSON.parse(text)
      env.checkCurrent?.()
    } catch {
      env.checkCurrent?.()
      env.signal?.throwIfAborted()
      if (cachedResult) return cachedResult
      throw new BilibiliAdapterError("captions_unavailable", "字幕内容为空或格式无效。")
    }
    assertNotRefused(env, selected.url, subtitleResponse, payload)

    if (cachedResult) return cachedResult

    const segments = normalizeSubtitleBody((payload as { body?: unknown } | null)?.body)
    if (segments.length === 0) {
      collector?.finalize("all_failed")
      throw new BilibiliAdapterError("captions_unavailable", "当前视频没有可用字幕。")
    }

    assertCurrentPage(env, context)
    collector?.finalize("success", selectedStrategy === "signed_wbi" ? "bilibili.wbi" : "bilibili.subtitle_view")
    return {
      segments,
      language: normalizeLanguage(selected.language),
      source: selected.source,
      bilibiliResourceKey,
    }
  }),

  getNativeChapters: guardDiscovery(async env => {
    const context = await resolveBilibiliPageContext(env)
    assertCurrentPage(env, context)
    const playerData = await fetchSignedPlayerData(env, context)
    assertCurrentPage(env, context)
    return mapNativeChapters(playerData.view_points)
  }),

  getCurrentTime(env) {
    const video = currentPlayer(env.document, this.getVideoIdentity(env.location))
    const currentTime = Number(video?.currentTime)
    return Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0
  },

  seek(env, seconds) {
    if (!Number.isFinite(seconds)) return false
    const video = currentPlayer(env.document, this.getVideoIdentity(env.location))
    if (!video) return false
    try {
      video.currentTime = Math.max(0, seconds)
      return true
    } catch {
      return false
    }
  },

  buildTimestampUrl(video, seconds) {
    if (!Number.isFinite(seconds)) {
      throw new BilibiliAdapterError("invalid_timestamp", "Timestamp must be a finite number.")
    }
    const pageIndex = Number(video.partId ?? "1")
    if (!Number.isSafeInteger(pageIndex) || pageIndex < 1) {
      throw new BilibiliAdapterError("invalid_page_index", "Bilibili 分P编号无效。")
    }
    const canonical = buildCanonicalBilibiliUrl(video.videoId, pageIndex)
    const timestamp = Math.max(0, Math.round(seconds))
    return `${canonical}${pageIndex === 1 ? "?" : "&"}t=${timestamp}`
  },
}

export async function resolveBilibiliPageContext(
  env: PlatformPageEnvironment,
): Promise<BilibiliPageContext> {
  return readPageContext(env)
}

async function readPageContext(env: PlatformPageEnvironment): Promise<BilibiliPageContext> {
  const bvid = extractBvid(env.location)
  if (!bvid) {
    const hasBvidPath = env.location.protocol === "https:"
      && env.location.hostname === "www.bilibili.com"
      && /^\/video\/[^/]+\/?$/.test(env.location.pathname)
    if (hasBvidPath) {
      throw new BilibiliAdapterError("invalid_bv", "Bilibili BV ID 无效。")
    }
    throw new BilibiliAdapterError("unsupported_bilibili_url", "不支持此 Bilibili 页面。")
  }

  const pageIndex = extractPageIndex(env.location)
  if (pageIndex === null) {
    throw new BilibiliAdapterError("invalid_page_index", "Bilibili 分P编号无效。")
  }

  const identity = bilibiliAdapter.getVideoIdentity(env.location)
  if (!identity) {
    throw new BilibiliAdapterError("unsupported_bilibili_url", "不支持此 Bilibili 页面。")
  }

  const entry = getCachedMetadata(env, identity.videoId, pageIndex)
  const metadata = await entry.pending
  const selectedPage = metadata.pages.find((page) => page.page === pageIndex)

  let cid = selectedPage?.cid ?? ""
  if (!cid && !metadata.pagesProvided && pageIndex === 1) {
    cid = metadata.defaultCid ?? ""
  }
  if (!cid) {
    entry.missingParts.add(pageIndex)
    throw new BilibiliAdapterError(
      "current_part_cid_missing",
      `无法解析当前视频第 ${pageIndex} P 的 CID。`,
    )
  }

  const context: BilibiliPageContext = {
    identity,
    pageIndex,
    cid,
    pageTitle: selectedPage?.part ?? "",
    duration: selectedPage?.duration ?? (!metadata.pagesProvided ? metadata.duration : null),
    metadata,
  }
  assertCurrentPage(env, context)
  return context
}

function getCachedMetadata(
  env: PlatformPageEnvironment,
  bvid: string,
  pageIndex: number,
): MetadataEntry {
  let metadataByBvid = metadataByDocument.get(env.document)
  if (!metadataByBvid) {
    metadataByBvid = new Map()
    metadataByDocument.set(env.document, metadataByBvid)
  }

  const cached = metadataByBvid.get(bvid)
  if (cached && canReuse(cached.pending, env)
    && (env.passiveObservation || !cached.missingParts.has(pageIndex))) return cached

  const pending = fetchMetadata(env, bvid)
  const entry = { pending, missingParts: new Set<number>() }
  metadataByBvid.set(bvid, entry)
  if (env.signal) pendingOwners.set(pending, env.signal)
  void pending.then(() => pendingOwners.delete(pending), () => {
    if (metadataByBvid?.get(bvid) === entry) metadataByBvid.delete(bvid)
  })
  return entry
}

async function fetchMetadata(env: PlatformPageEnvironment, bvid: string): Promise<BilibiliMetadata> {
  const url = `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`
  let payload: unknown
  try {
    payload = await fetchJson(env, url, "metadata_fetch_failed", "metadata_api_rejected")
  } catch (error) {
    if (error instanceof BilibiliAdapterError) throw error
    throw new BilibiliAdapterError("metadata_fetch_failed", "无法读取 Bilibili 视频信息。")
  }

  const data = (payload as { data?: Record<string, unknown> } | null)?.data
  if (!data || !isValidBvid(data.bvid) || data.bvid !== bvid) {
    throw new BilibiliAdapterError("metadata_api_rejected", "Bilibili 视频信息与当前页面不匹配。")
  }

  const pages = Array.isArray(data.pages) ? data.pages.map(parsePage).filter(isPage) : []
  const pagesProvided = Array.isArray(data.pages) && data.pages.length > 0
  const owner = data.owner as { name?: unknown } | null | undefined
  const title = textValue(data.title)
  if (!title) {
    throw new BilibiliAdapterError("metadata_api_rejected", "Bilibili 视频信息缺少标题。")
  }

  const overallDuration = finiteNonnegative(data.duration)
  const pic = secureUrl(data.pic)
  return {
    aid: positiveIntegerString(data.aid) ?? "",
    bvid: data.bvid,
    title,
    author: textValue(owner?.name) || null,
    duration: overallDuration,
    thumbnailUrl: pic,
    defaultCid: positiveIntegerString(data.cid),
    pages,
    pagesProvided,
  }
}

function rememberSubtitleLogin(env: PlatformPageEnvironment, url: string, retryAfter?: string | null) {
  return rememberRefusal(env, url, {
    code: "subtitle_login_required",
    message: "Bilibili 当前字幕轨需要登录，未请求字幕正文。",
    retryAt: refusalRetryAt(retryAfter),
  })
}

async function fetchSignedPlayerData(
  env: PlatformPageEnvironment,
  context: BilibiliPageContext,
): Promise<{
  subtitle?: { subtitles?: unknown }
  view_points?: unknown
  identity: { aid?: string; bvid?: string; cid?: string }
  needLoginSubtitle?: boolean
  httpStatus: number
  apiCode: string | null
}> {
  if (!context.metadata.aid) {
    throw new BilibiliAdapterError("player_api_failed", "Bilibili 视频信息缺少 aid，无法读取字幕。")
  }
  const keys = await getWbiKeys(env)
  const url = buildWbiSignedUrl(
    `${API_BASE}/x/player/wbi/v2`,
    { aid: context.metadata.aid, cid: context.cid, bvid: context.identity.videoId },
    keys,
  )
  const { payload, status, apiCode, retryAfter } = await fetchJsonWithMetadata(
    env,
    url,
    "player_api_failed",
    "player_api_rejected",
  )
  const parsed = parsePlayerData(payload)
  validatePlayerIdentity(parsed.identity, context)
  if (parsed.needLoginSubtitle || hasLoginRequiredSubtitleTrack(parsed.data.subtitle?.subtitles)) {
    throw rememberSubtitleLogin(env, url, retryAfter)
  }
  return {
    ...parsed.data,
    identity: parsed.identity,
    needLoginSubtitle: parsed.needLoginSubtitle,
    httpStatus: status,
    apiCode,
  }
}

async function getWbiKeys(env: PlatformPageEnvironment): Promise<WbiKeys> {
  env.trackResourceDependency?.(`${API_BASE}/x/web-interface/nav`)
  if (cachedWbiKeys && cachedWbiKeys.expiresAt > Date.now()) return cachedWbiKeys.keys
  if (pendingWbiKeys && canReuse(pendingWbiKeys, env)) return pendingWbiKeys
  const pending = (async () => {
    const navPayload = await fetchWbiNav(env)
    env.checkCurrent?.()
    const keys = extractWbiKeys(navPayload)
    if (!keys) throw new BilibiliAdapterError("player_api_rejected", "Bilibili WBI 签名信息不可用。")
    cachedWbiKeys = { keys, expiresAt: Date.now() + WBI_KEY_TTL_MS }
    return keys
  })()
  pendingWbiKeys = pending
  if (env.signal) pendingOwners.set(pending, env.signal)
  try {
    return await pending
  } finally {
    if (pendingWbiKeys === pending) pendingWbiKeys = null
  }
}

async function fetchWbiNav(env: PlatformPageEnvironment): Promise<unknown> {
  let response
  try {
    response = await fetchResource(env, `${API_BASE}/x/web-interface/nav`)
  } catch (error) {
    if (isBilibiliRefusal(error)) throw error
    throw new BilibiliAdapterError("player_api_failed", "Bilibili WBI 签名信息请求失败。")
  }
  if (!response.ok) {
    throw new BilibiliAdapterError("player_api_failed", `Bilibili WBI 签名信息请求失败（HTTP ${response.status}）。`)
  }

  let payload: unknown
  try {
    const body = await response.text()
    if (body.length > MAX_BODY_LENGTH) throw new Error("response too large")
    payload = JSON.parse(body)
  } catch {
    throw new BilibiliAdapterError("player_api_rejected", "Bilibili WBI 签名信息为空或格式无效。")
  }

  const code = (payload as { code?: unknown } | null)?.code
  const refusal = bilibiliRefusal(response.status, payload, response.headers?.get("retry-after"))
  if (refusal) throw rememberRefusal(env, API_BASE + "/x/web-interface/nav", refusal)
  if (code !== 0) {
    throw new BilibiliAdapterError("player_api_rejected", `Bilibili WBI 签名信息被拒绝（错误码 ${String(code)}）。`)
  }
  return payload
}

function parsePlayerData(payload: unknown): {
  data: { subtitle?: { subtitles?: unknown }; view_points?: unknown }
  identity: { aid?: string; bvid?: string; cid?: string }
  needLoginSubtitle?: boolean
} {
  const data = (payload as { data?: unknown } | null)?.data
  if (!isRecord(data)) {
    throw new BilibiliAdapterError("player_api_rejected", "Bilibili 播放器 API 返回了无效数据。")
  }
  const subtitle = data.subtitle as { subtitles?: unknown } | null | undefined
  return {
    data: {
      subtitle: isRecord(subtitle) ? subtitle : undefined,
      view_points: data.view_points,
    },
    identity: parsePlayerIdentity(data),
    needLoginSubtitle: data.need_login_subtitle === true || data.needLoginSubtitle === true,
  }
}

function parsePlayerIdentity(data: Record<string, unknown>): { aid?: string; bvid?: string; cid?: string } {
  const identity: { aid?: string; bvid?: string; cid?: string } = {}
  for (const key of ["aid", "bvid", "cid"] as const) {
    if (!(key in data)) continue
    const value = key === "bvid"
      ? (isValidBvid(data[key]) ? data[key] : null)
      : positiveIntegerString(data[key])
    if (!value) {
      throw new BilibiliAdapterError("player_api_rejected", "Bilibili 播放器返回了无效的视频身份。")
    }
    identity[key] = value
  }
  return identity
}

function validatePlayerIdentity(
  returned: { aid?: string; bvid?: string; cid?: string },
  context: BilibiliPageContext,
): void {
  if (returned.aid && returned.aid !== context.metadata.aid) {
    throw new BilibiliAdapterError("player_api_rejected", "Bilibili 播放器返回了不匹配的视频。")
  }
  if (returned.bvid && returned.bvid !== context.identity.videoId) {
    throw new BilibiliAdapterError("player_api_rejected", "Bilibili 播放器返回了不匹配的视频。")
  }
  if (returned.cid && returned.cid !== context.cid) {
    throw new BilibiliAdapterError("player_api_rejected", "Bilibili 播放器返回了不匹配的分P。")
  }
}

async function fetchModernSubtitleTracks(
  env: PlatformPageEnvironment,
  context: BilibiliPageContext,
): Promise<ModernSubtitleDiscovery> {
  const url = new URL(`${API_BASE}/x/v2/subtitle/web/view`)
  url.searchParams.set("oid", context.cid)
  url.searchParams.set("pid", context.metadata.aid)
  url.searchParams.set("context_ext", JSON.stringify({ video_type: 1 }))
  url.searchParams.set("type", "1")
  url.searchParams.set("cur_production_type", "0")
  let response
  try {
    response = await fetchResource(env, url.toString())
  } catch (error) {
    if (isBilibiliRefusal(error)) throw error
    throw new BilibiliAdapterError("subtitle_api_failed", "Bilibili 字幕接口请求失败。")
  }
  if (!response.ok) {
    throw new BilibiliAdapterError(
      "subtitle_api_failed",
      `Bilibili 字幕接口请求失败（HTTP ${response.status}）。`,
    )
  }
  try {
    const bytes = response.arrayBuffer
      ? await response.arrayBuffer()
      : new TextEncoder().encode(await response.text()).buffer
    const envelope = readModernSubtitleEnvelope(bytes)
    if (envelope.apiCode !== null && envelope.apiCode !== "0") {
      const code = envelope.apiCode
      const refusal = bilibiliRefusal(response.status, {
        code: envelope.apiCode,
        message: envelope.message,
      }, response.headers?.get("retry-after"))
      if (refusal) throw rememberRefusal(env, url.toString(), refusal)
      const errorCode = code === "-101"
        ? "subtitle_login_required"
        : code === "-403"
          ? "subtitle_access_denied"
          : "subtitle_api_rejected"
      const message = errorCode === "subtitle_login_required"
        ? "Bilibili 字幕接口要求登录。"
        : errorCode === "subtitle_access_denied"
          ? "Bilibili 字幕接口拒绝了访问。"
          : `Bilibili 字幕接口拒绝了请求（错误码 ${code}）。`
      throw new BilibiliAdapterError(errorCode, message)
    }
    const refusal = bilibiliRefusal(response.status, envelope, response.headers?.get("retry-after"))
    if (refusal) throw rememberRefusal(env, url.toString(), refusal)
    const retryAfter = response.headers?.get("retry-after")
    if (envelope.needLoginSubtitle) throw rememberSubtitleLogin(env, url.toString(), retryAfter)
    const discovery = decodeSubtitleViewTracks(bytes)
    if (discovery.hasLoginRequiredTrack) throw rememberSubtitleLogin(env, url.toString(), retryAfter)
    return {
      ...discovery,
      httpStatus: response.status,
      apiCode: envelope.apiCode,
    }
  } catch (error) {
    if (error instanceof BilibiliAdapterError) throw error
    throw new BilibiliAdapterError("subtitle_api_failed", "Bilibili 字幕接口响应无法读取。")
  }
}

type ModernSubtitleDiscovery = SubtitleViewDiscovery & {
  httpStatus: number
  apiCode: string | null
}

async function fetchJson(
  env: PlatformPageEnvironment,
  url: string,
  fetchErrorCode: "metadata_fetch_failed" | "player_api_failed",
  apiErrorCode: "metadata_api_rejected" | "player_api_rejected",
): Promise<unknown> {
  return (await fetchJsonWithMetadata(env, url, fetchErrorCode, apiErrorCode)).payload
}

async function fetchJsonWithMetadata(
  env: PlatformPageEnvironment,
  url: string,
  fetchErrorCode: "metadata_fetch_failed" | "player_api_failed",
  apiErrorCode: "metadata_api_rejected" | "player_api_rejected",
): Promise<{ payload: unknown; status: number; apiCode: string | null; retryAfter?: string | null }> {
  let response
  try {
    response = await fetchResource(env, url)
  } catch (error) {
    if (isBilibiliRefusal(error)) throw error
    throw new BilibiliAdapterError(fetchErrorCode, "Bilibili 请求失败，请稍后重试。")
  }
  if (!response.ok) {
    throw new BilibiliAdapterError(fetchErrorCode, `Bilibili 请求失败（HTTP ${response.status}）。`)
  }

  let payload: unknown
  try {
    const body = await response.text()
    if (body.length > MAX_BODY_LENGTH) throw new Error("response too large")
    payload = JSON.parse(body)
  } catch {
    throw new BilibiliAdapterError(apiErrorCode, "Bilibili API 返回内容为空或格式无效。")
  }

  const code = (payload as { code?: unknown } | null)?.code
  const apiCode = typeof code === "string" || (typeof code === "number" && Number.isFinite(code))
    ? String(code)
    : null
  assertNotRefused(env, url, response, payload)
  if (code !== 0) {
    throw new BilibiliAdapterError(apiErrorCode, `Bilibili API 拒绝了请求（错误码 ${String(code)}）。`)
  }
  return { payload, status: response.status, apiCode, retryAfter: response.headers?.get("retry-after") }
}

function readModernSubtitleEnvelope(buffer: ArrayBuffer): {
  apiCode: string | null
  needLoginSubtitle: boolean
  message?: string
} {
  const payload = tryParseSubtitleViewJson(new Uint8Array(buffer))

  if (!isRecord(payload)) return { apiCode: null, needLoginSubtitle: false }
  const rawCode = payload.code
  if (rawCode !== undefined
    && rawCode !== null
    && !(typeof rawCode === "string" || (typeof rawCode === "number" && Number.isFinite(rawCode)))) {
    throw new BilibiliAdapterError("subtitle_api_rejected", "Bilibili 字幕接口返回了无效状态码。")
  }
  const apiCode = typeof rawCode === "string" || (typeof rawCode === "number" && Number.isFinite(rawCode))
    ? String(rawCode)
    : null
  const data = isRecord(payload.data) ? payload.data : null
  const needLoginSubtitle = isLoginRequiredFlag(payload)
    || (data !== null && isLoginRequiredFlag(data))
  const message = textValue(payload.message ?? payload.msg)
  return { apiCode, needLoginSubtitle, ...(message ? { message } : {}) }
}

function isLoginRequiredFlag(value: Record<string, unknown>): boolean {
  return value.need_login_subtitle === true || value.needLoginSubtitle === true
}

function hasLoginRequiredSubtitleTrack(value: unknown): boolean {
  return Array.isArray(value) && value.some((candidate) =>
    isRecord(candidate) && isLoginRequiredFlag(candidate),
  )
}

function mapSubtitleTracks(value: unknown): SubtitleTrack[] {
  if (!Array.isArray(value)) return []
  const tracks: SubtitleTrack[] = []

  value.forEach((candidate, order) => {
    if (!isRecord(candidate)) return
    const resource = classifyBilibiliSubtitleResource(
      candidate.subtitle_url, candidate.subtitleUrl, candidate.subtitle_url_v2, candidate.subtitleUrlV2,
    )
    if (resource.kind === "invalid") return
    const language = textValue(candidate.lan).toLowerCase().replaceAll("_", "-")
    tracks.push({
      id: textValue(candidate.id),
      language,
      label: textValue(candidate.lan_doc ?? candidate.lanDoc),
      url: resource.kind === "direct" ? resource.url : null,
      source: language.startsWith("ai-") ? "auto" : language ? "manual" : "unknown",
      order,
      ...(isLoginRequiredFlag(candidate) ? { requiresLogin: true } : {}),
    })
  })

  return tracks
}

function compareSubtitleTracks(left: SubtitleTrack, right: SubtitleTrack): number {
  const rank = (track: SubtitleTrack) => {
    const language = track.language.replace(/^ai-/, "")
    const label = track.label.toLowerCase()
    const isChinese = language.startsWith("zh") || label.includes("中文") || label.includes("chinese")
    const isEnglish = language.startsWith("en") || label.includes("英文") || label.includes("英语") || label.includes("english")
    const autoOffset = track.source === "auto" ? 1 : 0
    if (isChinese) return autoOffset
    if (isEnglish) return 2 + autoOffset
    return 4 + autoOffset
  }
  return rank(left) - rank(right) || left.order - right.order
}

function normalizeSubtitleBody(value: unknown) {
  if (!Array.isArray(value)) return []
  return value.flatMap((candidate) => {
    if (!isRecord(candidate)) return []
    const startSec = finiteNonnegative(candidate.from)
    const endSec = finiteNonnegative(candidate.to)
    const text = textValue(candidate.content)
    if (startSec === null || endSec === null || endSec < startSec || !text) return []
    return [{ startSec, endSec, text }]
  }).sort((left, right) => left.startSec - right.startSec)
}

function mapNativeChapters(value: unknown): NativeChapter[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const chapters = value.flatMap((candidate) => {
    if (!isRecord(candidate)) return []
    const title = textValue(candidate.content ?? candidate.title ?? candidate.label)
    const startSec = finiteNonnegative(candidate.from ?? candidate.start ?? candidate.start_time)
    if (!title || startSec === null) return []
    const end = finiteNonnegative(candidate.to ?? candidate.end ?? candidate.end_time)
    const endSec = end !== null && end >= startSec ? end : undefined
    const duplicateKey = `${startSec}|${title.toLowerCase()}`
    if (seen.has(duplicateKey)) return []
    seen.add(duplicateKey)
    return [{
      id: `bilibili-chapter-${startSec}`,
      title,
      startSec,
      ...(endSec === undefined ? {} : { endSec }),
      source: "bilibili" as const,
    }]
  })
  return chapters.sort((left, right) => left.startSec - right.startSec)
}

function assertCurrentPage(env: PlatformPageEnvironment, context: BilibiliPageContext): void {
  env.checkCurrent?.()
  let currentUrl: URL
  try {
    currentUrl = env.getCurrentUrl?.() ?? env.location
  } catch {
    throw new BilibiliAdapterError("stale_part_request", "Bilibili 分P已切换，已丢弃过期请求。")
  }
  const currentIdentity = bilibiliAdapter.getVideoIdentity(currentUrl)
  const resolvedCidStillBelongsToPart = !context.metadata.pagesProvided
    ? context.pageIndex === 1 && context.cid === context.metadata.defaultCid
    : context.metadata.pages.some((page) => page.page === context.pageIndex && page.cid === context.cid)
  if (
    currentIdentity?.contentKey !== context.identity.contentKey
    || !resolvedCidStillBelongsToPart
  ) {
    throw new BilibiliAdapterError("stale_part_request", "Bilibili 分P已切换，已丢弃过期请求。")
  }
}

function parsePage(value: unknown): BilibiliPage | null {
  if (!isRecord(value)) return null
  const page = positiveInteger(value.page)
  const cid = positiveIntegerString(value.cid)
  if (page === null || !cid) return null
  return {
    page,
    cid,
    part: textValue(value.part),
    duration: finiteNonnegative(value.duration),
  }
}

function isPage(value: BilibiliPage | null): value is BilibiliPage {
  return value !== null
}

function positiveInteger(value: unknown): number | null {
  const number = Number(value)
  return Number.isSafeInteger(number) && number > 0 ? number : null
}

function positiveIntegerString(value: unknown): string | null {
  const number = positiveInteger(value)
  return number === null ? null : String(number)
}

function finiteNonnegative(value: unknown): number | null {
  const number = typeof value === "number" || typeof value === "string" ? Number(value) : Number.NaN
  return Number.isFinite(number) && number >= 0 ? number : null
}

function secureUrl(value: unknown): string | null {
  if (typeof value !== "string") return null
  try {
    const url = new URL(value)
    return url.protocol === "https:" ? url.toString() : null
  } catch {
    return null
  }
}

function textValue(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : ""
}

function normalizeLanguage(language: string): string | null {
  const normalized = language.replace(/^ai-/, "").toLowerCase()
  if (!normalized) return null
  if (normalized.startsWith("zh")) return "zh"
  if (normalized.startsWith("en")) return "en"
  return normalized
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
