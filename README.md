# Video Summary Assistant

**[简体中文](README.zh-CN.md) | English**

A free, local-first Chromium Manifest V3 extension for captioned YouTube and Bilibili videos. Use your own OpenAI-compatible AI provider to create structured summaries, chapters, and timestamp-linked notes. No project account or cloud sync is required.

## Install

Download `Video-Summary-Assistant-v1.1.0-chromium.zip` from [Releases](https://github.com/Aaron-AVC/video-summary-assistant-release/releases), not GitHub's automatic Source code archives. Optionally verify the SHA-256 in `SHA256SUMS.txt`. Extract the ZIP to a permanent directory. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge), enable Developer mode, choose **Load unpacked**, and select the folder containing `manifest.json`. Open a supported video and the extension side panel, then configure your API Base URL, Model ID and API key. Model discovery is optional. This is a manual-install release, not a browser-store version. For updates, replace the files in the same directory and reload the existing extension after backing up important local data.

## V1.1 features and limitations

- Summary, key points, chapters, timestamp jumps, transcript search, and Ask Video for the current analysis.
- Standard / Concise / Detailed analysis presets, local history, bookmarks, notes, local search, and Markdown export.
- Multiple Provider Profiles, destination-aware API key confirmation, and consent before moving an Ask conversation to another service.
- Eligible long-video final-stage retry without repeating completed chunk analyses; retry can incur API charges.
- English and Simplified Chinese interfaces.

Supported desktop URLs: YouTube watch pages and Bilibili BV video pages, including supported multi-part pages. Captions are required; Bilibili availability can vary. No ASR/Whisper fallback, vision, Shorts, bangumi, cross-video Ask, full-history transcript search, cloud sync, mobile or Firefox support. Long videos may require multiple sequential AI calls. Use only providers you trust; chat requests do not automatically follow redirects. The extension is free; provider usage is subject to the provider's own terms and charges.

## Build from source

The public snapshot includes the product source, source tests and build configuration; internal qualification tooling and audit history are kept separately. Install Bun 1.2.5 and use:

```sh
bun install --frozen-lockfile
bun run test
bun run typecheck
bun run build
```

Load `build/chrome-mv3-prod` in a development browser profile. Use the reviewed download for the official release. The public snapshot is not the private qualification worktree; the private packaging commands and audit-dependent tests are not included. See [source provenance](SOURCE-PROVENANCE.md). Avoid exposing a development server to untrusted web pages.

## Privacy, license and feedback

See [Privacy notice](PRIVACY.md), [LICENSE](LICENSE), [mixed-license scope](licenses/LICENSE-SCOPE.md), [third-party notices](THIRD_PARTY_NOTICES.md), and [contribution terms](CONTRIBUTING.md). Project-owned or authorized material uses VSA-CL 1.0 (source-available, not OSI-approved); third-party rights remain intact. Report bugs and commercial authorization inquiries via the [public Issues](https://github.com/Aaron-AVC/video-summary-assistant-release/issues). This is the public contact route for the maintainer; the unchanged LICENSE also contains the original engineering repository URL. Do not post credentials or private transcripts/logs.
