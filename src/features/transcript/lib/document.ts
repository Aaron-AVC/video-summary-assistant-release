export type DocumentKey = `document:${string}`

export function isDocumentKey(key: unknown): key is DocumentKey {
  return typeof key === "string" && /^document:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key)
}

export function documentTitle(label: string) {
  return label.replace(/\.(srt|vtt)$/i, "").trim() || label
}

export type DocumentInfo = {
  contentKey: DocumentKey
  title: string
  videoId: null
  platform: null
  partId?: undefined
  canonicalUrl: null
  author: null
  durationSec: null
  thumbnailUrl: null
}

export function documentInfo(ownerKey: string, label: string): DocumentInfo {
  if (!isDocumentKey(ownerKey)) throw new Error("Invalid document key")
  return { contentKey: ownerKey, title: documentTitle(label), videoId: null, platform: null,
    canonicalUrl: null, author: null, durationSec: null, thumbnailUrl: null }
}
