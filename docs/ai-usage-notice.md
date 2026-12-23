# AI 功能使用须知

版本：`2026-12-21`

这份须知适用于 Video Summary Assistant 的 Analysis、Chapters 和 Ask 功能，以及连接测试和模型列表读取。首次执行这些功能前，必须主动同意当前版本。关闭、取消或不同意不会发送 AI 请求，也不会创建空的分析记录。字幕导入、阅读、搜索、时间定位、已保存历史的阅读与导出不需要同意。

## 会发送什么

VSA 使用你配置的兼容 AI Provider、API Base URL 和模型。实际请求会把 API Key 作为认证凭据发送到你配置的目标地址；VSA 的请求正文使用当前 Provider 协议和当前实现生成。

Analysis 可能分多次请求，具体取决于字幕长度和分析预算。请求可能包含：

- 带开始/结束时间的字幕或本地文稿文本、文本分块编号、视频标题（视频模式）以及提示词和分析预设；
- 前面请求生成的分块摘要、缩减摘要、时间范围和编号；
- 最终总结所需的视频标题和保留下来的摘要；
- 当初始结果无法通过结构校验时，原始提示、校验诊断和上一次无效的 Provider 输出，用于一次 Repair 请求；
- Summary、Key Points 和 Chapters 都由 Analysis 结果生成。Chapters 的展示和定位在本地完成，没有另一个独立的 Chapters 请求。

Ask 可能包含当前问题、视频标题、规范化的平台视频 ID、全部或选定的带时间字幕、当前分析中的总结/要点/章节标题和细节，以及有限的已完成问答历史。历史会按当前实现限制在最多六条消息和约 12,000 个字符，并可能因预算进一步缩短。Ask Repair 可能会再次发送原始 Ask 提示词及其上下文，包括当前问题、视频信息、选用的转录文本和分析内容；也可能包含校验诊断、上一次无效输出和保留的对话历史。独立本地文稿的文件名不会作为独立字段加入这些提示。

连接测试会发送所选模型和两条固定的合成聊天消息：system `You validate API connectivity.`，user `Reply with the single word "pong".`。它不发送转录文本、视频标题、用户问题或 Ask 历史。模型列表功能会向配置的目标地址发送带认证的模型发现请求。以上操作可能产生 Provider 费用或消耗免费额度。

## Provider 由你选择

你可以自行配置兼容的 Provider、API Base URL 和模型。VSA 不替你审核、批准或维护 Provider 白名单，也不保证第三方 Provider 的安全性、可靠性、合规性、可用性或收费方式。Provider 可能由其他公司运营，也可能把请求转发给上游服务。

Provider 或上游服务的适用条款和配置可能允许或要求记录、保留、人工或自动审查、训练复用、滥用检测、跨地区处理或其他处理方式。VSA 无法替你确认这些条件。使用前请自行核对服务商及其上游的隐私政策、数据处理条款、地域安排、删除规则和费用规则。

API Key、预算和额度由你管理。VSA 只保存运行所需的本地 Provider 配置和秘密映射；设置、数据库和组合导出不包含 API Key，诊断错误也会对常见认证信息做脱敏。你仍应避免把密钥放入字幕、问题、提示词、日志或导出的内容中，并应在 Provider 端管理轮换、撤销和预算。

## 内容与权利

你应确认自己有权把提交的字幕、视频相关信息、问题、分析内容和问答历史发送给所选 Provider，并自行评估平台内容、字幕、视频和第三方材料的使用权限。接受本须知只表示你启用了 VSA 的 AI 功能，不表示获得任何平台访问许可、字幕使用许可、视频许可或内容版权许可。

## 产品边界

VSA 是本地浏览器扩展。读取平台字幕和页面信息本身可能需要访问视频平台；本地字幕导入、阅读、搜索和定位可以在本地完成。VSA 不运营默认的 AI 推理服务，也不替你选择 Provider。AI 输出可能错误、遗漏、误读时间范围或生成没有依据的内容；请核对重要结论、时间点和引用。

撤回同意会取消正在运行的 AI 任务并阻止后续请求。已经发送给第三方 Provider 的数据无法通过撤回同意收回；其后续处理和删除适用服务商相关政策。撤回不会删除字幕、分析历史、Ask 会话或其他本地数据。重新同意后，需要重新触发你想使用的功能。

## 同意记录

VSA 仅在你点击明确的同意按钮后，在本地保存当前须知版本、同意时间和随机授权修订号。它不收集身份信息，不向服务器发送同意记录。你可以在 Settings 或 Options 查看当前须知、查看同意状态和时间，并撤回同意。

---

# AI Feature Usage Notice (English)

Version: `2026-12-21`

This notice covers Analysis, Chapters, and Ask in Video Summary Assistant, plus connection tests and model-list discovery. You must actively accept the current version before using those functions for the first time. Closing, cancelling, or declining sends no AI request and creates no empty analysis record. Subtitle import, reading, search, timestamp navigation, and reading or exporting saved history do not require acceptance.

## What may be sent

VSA uses the compatible AI Provider, API Base URL, and model that you configure. The API key is sent as an authentication credential to the configured destination. Request bodies are built from the current Provider protocol and implementation.

Analysis may use several requests depending on transcript size and the analysis budget. Requests may include:

- subtitle or local-document text with start and end times, chunk identifiers, the video title in video mode, and prompt or preset instructions;
- chunk summaries and reduction summaries produced by earlier requests, with their ranges and identifiers;
- the video title and surviving summaries needed for the final result;
- the original prompt, validation diagnostics, and the previous invalid Provider output for one structured Repair request when the initial result fails validation;
- Summary, Key Points, and Chapters from the Analysis result. Chapters are displayed and navigated locally; there is no separate Chapters generation request.

Ask may include the question, video title, normalized platform video ID, all or selected timed captions, summary/key-point/chapter details from the current analysis, and a bounded history of completed exchanges. The current implementation bounds that history to at most six messages and about 12,000 characters and may reduce it further for budget reasons. Ask Repair may resend the original Ask prompt and its supporting context, including the current question, video details, selected transcript text, and analysis content. It may also include validation diagnostics, the previous invalid output, and retained conversation history. A standalone local document filename is not added as a separate prompt field.

A connection test sends the selected model and two fixed synthetic chat messages: system `You validate API connectivity.` and user `Reply with the single word "pong".` It sends no transcript text, video title, user question, or Ask history. Model discovery sends an authenticated model-list request to the configured destination. These operations may incur charges or consume free quota.

## You choose the Provider

You may configure any compatible Provider, API Base URL, and model. VSA does not review, approve, or maintain a Provider allowlist, and it does not guarantee the security, reliability, compliance, availability, or pricing of a third-party Provider. A Provider may be operated by another company or may forward requests to upstream services.

The applicable terms and configuration of a Provider or upstream service may allow or require logging, retention, human or automated review, training reuse, abuse detection, cross-region processing, or other handling. VSA cannot confirm those conditions for you. Before use, review the Provider's and relevant upstream services' privacy policies, data-processing terms, regional arrangements, deletion terms, and pricing rules.

You manage your API key, budget, and quota. VSA stores only the local Provider configuration and secret mapping needed to run the extension; Settings, database, and combined exports omit the API key, and diagnostic errors redact common credential material. You should still keep secrets out of subtitles, questions, prompts, logs, and exported content, and manage rotation, revocation, and budget controls with the Provider.

## Content and rights

You should confirm that you have the right to send the submitted subtitles, video-related information, questions, analysis material, and conversation history to the Provider you choose. You are responsible for evaluating permissions for platform content, subtitles, videos, and third-party material. Accepting this notice enables VSA's AI features; it does not grant platform access, subtitle-use permission, video permission, or copyright permission.

## Product boundaries

VSA is a local browser extension. Reading platform captions and page information may require access to the video platform; local subtitle import, reading, search, and navigation can run locally. VSA does not operate a default AI inference service and does not choose a Provider for you. AI output can be wrong, incomplete, misread timestamps, or add unsupported material. Check important conclusions, timestamps, and citations.

Revoking acceptance cancels active AI tasks and blocks later requests. Data already sent to a third-party Provider cannot be recalled through revocation; later processing and deletion are governed by the Provider's policies. Revoking does not delete subtitles, analysis history, Ask conversations, or other local data. After accepting again, trigger the desired function again.

## Acceptance record

Only an explicit acceptance action saves the current notice version, acceptance time, and a random authorization revision locally. VSA does not collect identity information or send the acceptance record to a server. Settings and Options let you view the current notice, see the status and time, and revoke acceptance.
