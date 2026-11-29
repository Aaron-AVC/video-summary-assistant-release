# Video Summary Assistant 隐私说明 / Privacy Notice

适用版本 / Applies to: V1.1.0 (extension version 2026.8.22)

## 简体中文

### 数据处理与本地存储

扩展读取当前受支持视频页面的信息与可用字幕，以提供字幕展示、总结、Ask Video、搜索、历史、书签、笔记和 Markdown 导出。字幕、分析、缓存、历史、Ask 会话、书签及笔记保存在浏览器本机的 IndexedDB。Provider 设置和独立 API Key 映射保存在扩展本地存储。API Key 不包含在设置或数据库导出、缓存身份、历史和诊断日志中。

本项目没有独立账户服务或云同步后端。浏览器本地存储依赖浏览器和设备本身的安全机制。

### AI 服务与视频平台

在你配置并使用 AI 功能时，扩展会向你授权的 Provider 发送所需请求。请求可能包含 API Key（用于认证）、模型 ID、视频标题、字幕或摘录、相关分析内容、当前问题及相关历史消息。获取模型列表和测试连接也会向配置的服务发出认证请求。Provider 对请求数据的留存、使用和计费适用该服务自己的政策和设置。

已有 Provider 配置会以保存的规范化地址建立初始凭据绑定。当密钥将被复用到不同地址时，扩展会提示确认；将已有 Ask 对话迁移到其他地址时，也会提示相关上下文的发送风险。聊天请求不自动跟随重定向，模型列表请求使用浏览器默认重定向行为。请仅授权你信任的服务。

扩展还需访问受支持的视频平台和相关字幕服务。Bilibili 请求可能使用浏览器正常登录会话。扩展不主动读取、复制、存储或记录 Cookie 值。

### 诊断、导出与删除

可选诊断日志在开启后记录字幕读取的步骤和错误等信息，可能包含视频标识和页面地址。你可在设置中清除诊断日志和本地产品数据。你也可按产品支持的范围导出设置、历史或当前视频内容；导出文件可能包含字幕、摘要、对话及笔记，请妥善保存。

你可以停止使用 AI 功能、删除本地数据或卸载扩展。已导出的文件及第三方服务已经接收或保留的数据，需要你自行处理或按该服务的政策申请删除。

### 联系方式

可通过发行仓库的 GitHub Issues 联系维护者。请勿在公开 Issue 中提交密钥、账户信息、私人视频内容或其他敏感数据。

---

## English

### Data processing and local storage

The extension reads information and available captions from the supported video page you open to provide transcripts, summaries, Ask Video, search, history, bookmarks, notes, and Markdown export. Transcripts, analyses, cache data, history, Ask conversations, bookmarks, and notes are stored in local browser IndexedDB. Provider settings and a separate API-key map are stored in extension-local storage. API keys are excluded from settings and database exports, cache identities, history, and diagnostic logs.

The project has no separate account service or cloud synchronization backend. Local storage relies on the security mechanisms of your browser and device.

### AI providers and video platforms

When you configure and use AI features, requests are sent to your authorized provider. Requests may include an API key for authentication, model ID, video title, captions or excerpts, relevant analysis, your current question, and related conversation history. Model discovery and connection tests also send authenticated requests to the configured provider. The provider's own policies and settings govern retention, use, and billing.

Existing provider configurations receive an initial binding to their saved normalized address. The extension asks for confirmation before reusing a credential at a different address and warns about context transfer when moving an existing Ask conversation to another address. Chat requests do not automatically follow redirects; model-list requests use browser-default redirect behavior. Authorize only services you trust.

The extension also accesses supported video platforms and related caption services. Bilibili requests may use the normal browser session. The extension does not itself read, copy, store, or log cookie values.

### Diagnostics, exports, and deletion

Optional diagnostic logging records caption retrieval steps and errors when enabled. It may include video identifiers and page addresses. You can clear diagnostic logs and other local product data in Settings. Supported exports may include settings, transcripts, summaries, conversations, and notes. Keep exported files secure.

You can stop using AI features, delete local data, or uninstall the extension. Exported files and data already received or retained by a third-party provider must be managed separately or through that provider's deletion process.

### Contact

Contact the maintainer through the release repository's GitHub Issues. Do not post API keys, account information, private video content, or other sensitive data in public issues.
