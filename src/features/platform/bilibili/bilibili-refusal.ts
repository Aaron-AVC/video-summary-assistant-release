export type BilibiliRefusalCode =
  | "bilibili_login_required"
  | "bilibili_access_denied"
  | "bilibili_rate_limited"

// These are local backoff controls, not a quota approved by the platform.
const DENIAL_COOLDOWN_MS = 30_000
const RATE_LIMIT_COOLDOWN_MS = 60_000

export function bilibiliRefusal(
  status: number,
  payload?: unknown,
  retryAfter?: string | null,
): { code: BilibiliRefusalCode; message: string; retryAt: number; httpStatus?: number } | null {
  const row = typeof payload === "object" && payload !== null ? payload as Record<string, unknown> : {}
  const code = String(row.code ?? "")
  const message = [row.message, row.msg].filter(value => typeof value === "string").join(" ")
  let kind: BilibiliRefusalCode | undefined
  if (status === 429) kind = "bilibili_rate_limited"
  else if (status === 401) kind = "bilibili_login_required"
  else if (status === 403) kind = "bilibili_access_denied"
  else if (["-509", "429"].includes(code)
    || /请求(?:过于)?频繁|访问(?:过于)?频繁|频率.*(?:过高|限制)|请求次数.*(?:上限|限制)|too[\s_]+many[\s_]+requests|rate[\s_-]*limit/i.test(message)) kind = "bilibili_rate_limited"
  else if (code === "-101"
    || /未登录|请(?:先)?登录|需要登录|登录后|登录失效|登录过期|not\s+logged\s+in|login\s+required|sign[\s-]?in\s+required|unauthenticated/i.test(message)) kind = "bilibili_login_required"
  else if (["-102", "-403", "-352", "-412", "403"].includes(code)
    || /权限不足|无(?:访问)?权限|没有(?:访问)?权限|访问(?:被)?拒绝|拒绝访问|访问受限|风控|access[\s_]+denied|permission[\s_]+denied|forbidden|insufficient[\s_]+permission/i.test(message)) kind = "bilibili_access_denied"
  if (!kind) return null
  return {
    code: kind,
    message: kind === "bilibili_login_required" ? "Bilibili 要求登录，已停止当前请求。请登录后稍后手动重试。"
      : kind === "bilibili_access_denied" ? "Bilibili 拒绝了访问，已停止当前请求，不会尝试其他接口或轨道。"
      : "Bilibili 请求受到频率限制，已停止当前请求。请等待冷却结束后手动重试。",
    retryAt: refusalRetryAt(retryAfter, kind === "bilibili_rate_limited"),
    ...([401, 403, 429].includes(status) ? { httpStatus: status } : {}),
  }
}

export function refusalRetryAt(retryAfter?: string | null, rateLimited = false): number {
  const now = Date.now()
  const minimum = now + (rateLimited ? RATE_LIMIT_COOLDOWN_MS : DENIAL_COOLDOWN_MS)
  return Math.max(minimum, parseRetryAfter(retryAfter, now) ?? 0)
}

function parseRetryAfter(value: string | null | undefined, now: number): number | null {
  if (!value?.trim()) return null
  const text = value.trim()
  if (/^\d+$/.test(text)) {
    const until = now + Number(text) * 1_000
    return Number.isSafeInteger(until) ? until : null
  }
  // HTTP-date, not JavaScript's permissive numeric/date parser.
  if (!/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(text)) return null
  const until = Date.parse(text)
  return Number.isFinite(until) && until > now ? until : null
}
