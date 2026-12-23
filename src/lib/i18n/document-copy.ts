import type { TranslationKey } from "./en"
import { interpolate, type AppLocale, type TranslationParams, translate } from "./i18n"

const copy: Partial<Record<TranslationKey, [string, string]>> = {
  "ask.video": ["Ask about this transcript", "文稿问答"],
  "ask.placeholder": ["Ask about this transcript", "询问这份文稿的内容"],
  "ask.ariaQuestion": ["Ask AI about this transcript", "向 AI 询问这份文稿的内容"],
  "ask.typeQuestion": ["Type a question to start.", "输入问题后即可提问。"],
  "ask.configureDescription": ["Save a provider in Settings to ask questions about the transcript.", "请先在设置中保存提供商，再就文稿提问。"],
  "ask.generateDescription": ["Analyze the transcript before asking a question.", "请先分析文稿，再提问。"],
  "ask.transcriptChangedDescription": ["Analyze this transcript again to continue.", "请重新分析这份文稿再继续提问。"],
  "ask.loadDescription": ["Answers use the transcript for this analysis.", "回答基于本次分析使用的文稿。"],
  "ask.contextLimited": ["This answer used selected excerpts and may not cover the entire transcript.", "本次回答仅使用部分片段，可能未覆盖整篇文稿。"],
  "ask.threadProviderConsentWarning": ["Continuing sends the saved API key to {provider} and may send chat history, transcript excerpts and analysis.", "继续会将已保存的 API 密钥发送给{provider}，也可能发送会话历史、文稿片段和分析。"],
  "ask.credentialProviderContextNote": ["Your question, relevant transcript text and analysis will also be sent to this service.", "当前问题、相关文稿内容和分析也会发送到此服务。"],
  "ask.newConversationContextNote": ["A new conversation sends your question, transcript text and analysis to the current provider.", "新会话会将问题、文稿内容和分析发送给当前提供商。"],
  "export.description": ["Copy or download selected sections of this transcript as Markdown.", "将文稿的所选部分复制或下载为 Markdown。"],
  "export.unavailable": ["Open a saved transcript with verified text to export Markdown.", "请打开正文可验证的已保存文稿，再导出 Markdown。"],
  "export.noAvailableSections": ["No selected section has content for this transcript.", "当前文稿的所选部分没有可导出的内容。"],
  "overview.emptyDescription": ["Analyze this transcript to create a summary, key points and chapters.", "分析这份文稿，生成摘要、要点和章节。"],
  "overview.runSummary": ["Analyze this transcript to generate a summary.", "分析这份文稿以生成摘要。"],
  "toolbar.presetHint": ["This global default applies to new analyses only. It does not affect a running analysis.", "此全局默认设置仅用于新分析，不影响正在进行的分析。"],
  "runtime.statusAnalyzing": ["Analyzing transcript…", "正在分析文稿…"],
  "finalResume.identityChanged": ["The transcript or provider changed. This checkpoint no longer applies.", "文稿或提供商已变化，检查点不再适用。"],
  "toast.askCancelled": ["Question cancelled.", "已取消提问。"],
  "toast.anotherAsk": ["Another question is in progress.", "正在回答其他问题。"],
  "toast.unknownAskError": ["Could not answer this question.", "无法回答此问题。"],
}

export function translateDocument(locale: AppLocale, key: TranslationKey, params?: TranslationParams) {
  const pair = copy[key]
  return pair ? interpolate(pair[locale === "zh-CN" ? 1 : 0], params) : translate(locale, key, params)
}
