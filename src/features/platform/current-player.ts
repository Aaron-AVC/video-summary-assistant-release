import type { VideoIdentity } from "./types"

function ownerAttribute(video: HTMLVideoElement, name: string): string | undefined {
  return video.closest?.(`[${name}]`)?.getAttribute(name)?.trim() || undefined
}

/** During SPA navigation the old player and unrelated previews can remain mounted. */
export function currentPlayer(document: Document, identity: VideoIdentity | null): HTMLVideoElement | null {
  if (!identity) return null
  const videos = Array.from(document.querySelectorAll?.("video") ?? [])
  if (!videos.length) {
    const single = document.querySelector("video")
    if (single) videos.push(single)
  }

  const youtube = identity.platform === "youtube"
  const primarySelectorTiers = youtube
    ? ["#movie_player video.html5-main-video", "#movie_player video"]
    : [".bpx-player-video-wrap video", "#bilibili-player video"]
  const compatible = videos.filter(video => {
    const videoId = ownerAttribute(video, youtube ? "video-id" : "data-bvid")
    const part = youtube ? undefined : ownerAttribute(video, "data-page")
    return (!videoId || videoId === identity.videoId) && (!part || part === identity.partId)
  })
  let main: HTMLVideoElement[] = []
  for (const selector of primarySelectorTiers) {
    main = compatible.filter(video => video.matches?.(selector))
    if (main.length) break
  }
  if (main.length === 1) return main[0]
  if (videos.length === 1) return compatible[0] ?? null

  // An unidentified leftover is not a safe fallback when other nodes were rejected.
  const matches = (main.length ? main : compatible).filter(video =>
    ownerAttribute(video, youtube ? "video-id" : "data-bvid") === identity.videoId,
  )
  return matches.length === 1 ? matches[0] : null
}
