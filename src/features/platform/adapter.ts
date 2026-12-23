import type { FetchLike } from "@/features/transcript/lib/transcript-schema"
import type {
  YouTubeLivePlayerState,
  YouTubeTimedtextCandidate,
} from "@/features/platform/youtube/youtube-live-state"
import type {
  NativeChapter,
  VideoIdentity,
  VideoInfo,
  VideoPlatform,
  VideoTranscript,
} from "@/features/platform/types"

export type PlatformPageEnvironment = {
  document: Document
  location: URL
  fetch: FetchLike
  signal?: AbortSignal
  cachedTranscript?: VideoTranscript
  checkCurrent?: () => void
  /** Registers a logical dependency when a shared discovery result is reused. */
  trackResourceDependency?: (url: string | URL) => void
  /** Background DOM observations should not retry known incomplete metadata. */
  passiveObservation?: boolean
  /** Live URL probe used to reject asynchronous results after an SPA/part switch. */
  getCurrentUrl?: () => URL
  /** Bounded MAIN-world YouTube player/timedtext snapshot, injected by the runtime bridge. */
  readYouTubeLivePlayerState?: (expectedVideoId: string) => Promise<YouTubeLivePlayerState | null>
  /** One-shot bounded caption reload used only during an explicit transcript request. */
  refreshYouTubeCaptionResource?: (
    expectedVideoId: string,
    previousStartTime: number,
  ) => Promise<YouTubeTimedtextCandidate | null>
  diagnosticLoggingEnabled?: boolean
}

export interface VideoPlatformAdapter {
  readonly platform: VideoPlatform
  canHandle(url: URL): boolean
  getVideoIdentity(url: URL): VideoIdentity | null
  /** Optional registry-owned key for coalescing metadata context reads. */
  getMetadataObservationKey?(url: URL): string | null
  /** Whether runtime metadata context reads require a current background activity signal. */
  readonly requiresActivePageSignal?: boolean
  readVideoInfo(env: PlatformPageEnvironment): Promise<VideoInfo> | VideoInfo
  getTranscript(env: PlatformPageEnvironment): Promise<VideoTranscript>
  getNativeChapters(env: PlatformPageEnvironment): Promise<NativeChapter[]>
  getCurrentTime(env: PlatformPageEnvironment): number
  seek(env: PlatformPageEnvironment, seconds: number): boolean
  buildTimestampUrl(video: VideoInfo | VideoIdentity, seconds: number): string
}
