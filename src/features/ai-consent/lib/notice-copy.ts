export type AiNoticeLocale = "en" | "zh-CN"

export type AiNoticeSection = {
  title: string
  paragraphs: string[]
  bullets?: string[]
}

export type AiNoticeCopy = {
  title: string
  intro: string
  sections: AiNoticeSection[]
  reminder: string
  accept: string
  close: string
  accepting: string
  error: string
}

const englishNotice: AiNoticeCopy = {
  title: "AI data use and consent",
  intro:
    "Video Summary Assistant runs AI requests only after you enable this notice. Read what may leave your browser, then decide whether to continue.",
  sections: [
    {
      title: "What may be sent",
      paragraphs: [
        "For video analysis, requests can include the timed transcript or local-document text, the video title in video mode, prompt and preset instructions, and the selected model. A long transcript may be sent across several requests.",
        "Requests can also include transcript chunks, summaries produced by earlier requests, generated final summaries, time ranges and identifiers, and one Repair request containing the original prompt, validation diagnostics, and the prior invalid Provider output. Chapters are part of the Analysis result and are displayed locally; there is no separate Chapters request.",
        "Ask can include your current question, the video title and normalized platform video ID, a bounded amount of prior chat, selected timed transcript text, and selected analysis details such as summaries, key points, and chapter details. A standalone local-document filename is not added as a separate prompt field.",
        "Ask Repair may resend the original Ask prompt and its supporting context, including the current question, video details, selected transcript text, and analysis content. It may also include validation diagnostics, the previous invalid output, and retained conversation history.",
        "A connection test sends the selected model and two fixed synthetic chat messages: system “You validate API connectivity.” and user “Reply with the single word \"pong\".” It sends no transcript text, video title, user question, or Ask history. Model discovery sends an authenticated model-list request. The API key is sent as authentication to the destination you configured.",
      ],
    },
    {
      title: "Provider choice and service terms",
      paragraphs: [
        "You choose the compatible provider, base URL, and model. The extension does not apply a developer allowlist, perform an independent provider audit, or guarantee a provider's security, availability, retention, or results.",
        "Your Provider may forward requests to another company. Check its privacy policy, data-processing terms and fees. The Provider and its upstream services may retain, log, review, or use requests for training, and may process them across regions according to its own terms. Requests may cost money and may be subject to limits or account charges.",
      ],
    },
    {
      title: "Keys, budget, and rights",
      paragraphs: [
        "You manage provider keys, account access, and budget. VSA does not put API keys in this notice, diagnostic logs, or exports, but you should still keep secrets out of transcripts, questions, prompts, and other content sent for analysis.",
        "Check that you have the right to send the subtitles, video details and third-party material to this Provider. This AI consent is separate from permission to access or use platform content. It grants no platform permission and no license to any video, transcript, or other content.",
      ],
    },
    {
      title: "Where requests run",
      paragraphs: [
        "The extension and its saved history are local to your browser. Loading platform captions or video metadata can still use the platform network. AI requests use the network to the destination you selected, so local-first does not mean fully offline.",
        "There is no default developer inference service. The extension does not silently choose a developer model when you have not configured one.",
      ],
    },
    {
      title: "Review AI output",
      paragraphs: [
        "AI output can be incomplete, wrong, unsafe, or misleading. Verify important conclusions, timestamps, quotations, and citations against the source before relying on them.",
      ],
    },
  ],
  reminder: "You can review or revoke this consent in Settings. Revoking cancels active AI tasks and blocks later AI requests. Data already sent to a third-party Provider cannot be recalled; any later processing or deletion follows that Provider's policies. Revoking does not delete local history.",
  accept: "Agree and enable AI features",
  close: "Close",
  accepting: "Enabling…",
  error: "AI consent is unavailable. No AI request will start until consent can be saved.",
}

const chineseNotice: AiNoticeCopy = {
  title: "AI 数据使用与同意",
  intro:
    "Video Summary Assistant 只有在你启用本说明后才会发起 AI 请求。请先了解哪些内容可能离开浏览器，再决定是否继续。",
  sections: [
    {
      title: "可能发送的内容",
      paragraphs: [
        "进行视频分析时，请求可能包含带时间点的转录或本地文稿、视频模式下的视频标题、提示词和预设说明，以及该操作选定的模型。长文稿可能分多次请求发送。",
        "请求还可能包含转录分块、前面请求生成的摘要、最终总结、时间范围和编号，以及一次 Repair 请求所需的原始提示、校验诊断和上一次无效的 Provider 输出。Chapters 属于 Analysis 结果并在本地展示；没有独立的 Chapters 请求。",
        "Ask 可能包含当前问题、视频标题和规范化的平台视频 ID、限定数量的历史对话、选定的带时间字幕，以及分析中的总结、要点和章节细节等上下文。独立本地文稿的文件名不会作为独立字段加入提示。",
        "Ask Repair 可能会再次发送原始 Ask 提示词及其上下文，包括当前问题、视频信息、选用的转录文本和分析内容；也可能包含校验诊断、上一次无效输出和保留的对话历史。",
        "连接测试会发送所选模型和两条固定的合成聊天消息：系统消息“You validate API connectivity.”，用户消息“Reply with the single word \"pong\".”。它不发送转录文本、视频标题、用户问题或 Ask 历史。模型列表会发送带认证的模型发现请求。API Key 会作为认证凭据发送到你配置的目的地。",
      ],
    },
    {
      title: "提供商选择与服务条款",
      paragraphs: [
        "兼容的提供商、基础 URL 和模型由你选择。扩展不使用开发者提供商白名单，不独立审计提供商，也不保证提供商的安全性、可用性、保留策略或结果。",
        "服务商可能将请求转发给其他公司。请先核对隐私政策、数据处理条款和收费规则。服务商及其上游可能按照各自的条款保留、记录、审查请求，或将请求用于训练，也可能跨地区处理。请求可能产生费用，并受到额度或账户计费规则限制。",
      ],
    },
    {
      title: "密钥、预算与权利",
      paragraphs: [
        "提供商密钥、账户访问权限和预算由你管理。VSA 不会把 API Key 放入本说明、诊断日志或导出文件；你仍不应把秘密密钥放入转录、问题、提示词或其他要发送分析的内容中。",
        "请确认你有权把字幕、视频相关信息和第三方材料发送给所选服务商。本 AI 同意独立于访问或使用平台内容的权限。它不授予任何平台许可，也不授予视频、转录或其他内容的许可证。",
      ],
    },
    {
      title: "请求在哪里运行",
      paragraphs: [
        "扩展及其保存的历史记录位于你的浏览器本地。加载平台字幕或视频元数据仍可能使用平台网络。AI 请求会通过网络发送到你选择的目的地，因此本地优先不等于完全离线。",
        "没有默认的开发者推理服务。未配置提供商时，扩展不会静默选择开发者模型。",
      ],
    },
    {
      title: "核验 AI 输出",
      paragraphs: [
        "AI 输出可能不完整、错误、不安全或具有误导性。依赖重要结论、时间点、引文和引用前，请对照来源核验。",
      ],
    },
  ],
  reminder: "你可以在设置中查看或撤回同意。撤回会取消正在运行的 AI 任务并阻止后续 AI 请求。已经发送给第三方 Provider 的数据无法通过撤回收回，后续处理和删除适用该服务商的相关政策。撤回不会删除本地历史记录。",
  accept: "同意并启用 AI 功能",
  close: "关闭",
  accepting: "正在启用…",
  error: "AI 同意暂时不可用。在同意可以保存前，不会启动 AI 请求。",
}

export function getAiNoticeCopy(locale: AiNoticeLocale): AiNoticeCopy {
  return locale === "zh-CN" ? chineseNotice : englishNotice
}
