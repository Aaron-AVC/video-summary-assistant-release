# Video Summary Assistant · 隐私说明 / Privacy notice

## 简体中文

**页面与网络。** 扩展在支持的视频页观察页面、播放器和导航变化，识别当前视频和分 P。即使未使用 AI，也可能自动向 Bilibili 查询视频元数据。主动加载、刷新，或分析与提问需要补取字幕时，扩展可能读取 YouTube 页面、字幕轨道、字幕正文和转录面板，或请求 Bilibili 视频、播放器及字幕 CDN。浏览器可附带当前登录会话。扩展不提取或转发 Cookie 字符串。平台会按各自规则处理请求。字幕缓存命中时仍可能联网核对访问状态。

**本地数据。** 可预览并确认导入 SRT/WebVTT，绑定视频或作为独立文稿。导入、阅读、搜索和定位本身不向 AI 服务发送文本。扩展在本地存储设置、授权版本、时间及修订标识，单独保存 API Key 映射，使用 IndexedDB 保存视频或文稿、字幕、分析、Ask 历史、书签、笔记及缓存。没有开发者云同步服务。共用浏览器配置时请留意他人对本地记录的访问。可在数据管理中删除记录和缓存或清除扩展数据。诊断信息可能含视频标识、网址和错误，分享前请检查。

**AI 请求。** 请阅读[使用须知](https://github.com/Aaron-AVC/video-summary-assistant-release/blob/v1.2.0/docs/ai-usage-notice.md)。首次使用需主动同意当前版本，然后再次发起操作。由你选择兼容服务、地址和模型，目标变化需确认。认证会把密钥发送至配置地址。模型列表请求带认证，连接测试发送固定测试消息。Analysis 可分块并多次发送文本、时间、标题、提示和中间摘要，Chapters 来自分析结果。Ask 可发送视频标识、问题、相关或全部字幕、分析和有限对话历史。修复或重试可能再次发送上下文、错误信息和先前输出。请确认有权处理和外发这些内容，勿把密钥写入文本。

**你的选择。** 请自行核对服务及上游的费用、留存、审查、训练复用、处理地区及删除规则。扩展不运营默认推理服务或代理。撤回会取消进行中的 AI 任务并阻止后续请求，重新同意不会恢复旧任务。已发送数据无法收回，第三方副本请向相应服务管理。撤回不清空本地历史。Markdown 和 JSON 导出由你发起，可能含原文及对话，设置和数据库导出排除密钥映射。请自行保管或删除已导出的文件。

## English

**Pages and network.** On supported pages, the extension observes navigation and player state to identify the video and part. Bilibili metadata may be requested automatically even with AI disabled. Loading, refreshing or filling a transcript gap for analysis or a question can read YouTube page data, tracks, captions and the transcript panel, or contact Bilibili video, player and subtitle CDN services. The browser may use the existing signed-in session. The extension does not extract or forward cookie strings. Platform policies govern their requests. Access checks may require network requests even with cached captions.

**Local data.** Preview and confirm SRT or WebVTT files for a video or as a standalone document. Importing, reading, searching and navigating alone do not send text to AI. Extension storage holds settings, the notice version, acceptance time and revision, with a separate key mapping. IndexedDB holds video and document details, captions, analyses, Ask conversations, bookmarks, notes and caches. There is no developer cloud sync. Other users of a shared browser profile may see local data. Delete records and caches in data management or clear extension data. Check diagnostic logs for IDs, URLs and errors before sharing.

**AI requests.** Read the [usage notice](https://github.com/Aaron-AVC/video-summary-assistant-release/blob/v1.2.0/docs/ai-usage-notice.md). Accept the current version explicitly and start a new action. You choose a compatible service, endpoint and model. Confirm destination changes. Your key authenticates requests to that endpoint. Discovery uses authenticated requests and connection tests send fixed messages. Analysis can send multiple chunks, timings, titles, prompts and intermediate summaries. Chapters come from analysis. Ask may include video IDs, questions, selected or complete captions, analysis and limited chat history. Repair and retry can resend context, validation errors and earlier output. Confirm your right to process and transmit the content. Keep credentials out of your text.

**Your controls.** Review charges, retention, review, training reuse, processing regions and deletion with the service and its upstreams. The developer runs no default inference service or proxy. Withdrawal cancels active AI tasks and blocks further requests. Reaccepting does not resume old tasks. Data already sent cannot be recalled. Manage third-party copies with the service. Withdrawal preserves local history. User-initiated Markdown and JSON exports may contain transcripts and conversations. Settings and database exports exclude the key mapping. Manage exported files separately.
