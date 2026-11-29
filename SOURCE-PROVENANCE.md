# Source provenance / 源码来源

## Source lineage

This independent public source snapshot corresponds to V1.1.0. It was prepared from the reviewed private engineering commit `3e2d19afc61a6dfaae820fd2a901b90d201ab13a`, tree `75283da516246b23ccfb29db703446a0f6d23914`. The reviewed private production build was created from source commit `d955c5c2392871e4ae8c2d6a209dd8189a6e0066`.

The public repository has a new, independent Git history. Its initial public snapshot commit is the commit that adds this file and the complete public source tree. Its exact identity is reported in the local validation evidence and is available from the checkout with `git rev-parse HEAD` and `git rev-parse HEAD^{tree}`. No private Git history is included. The commit does not embed its own hash in this file.

All 291 product source files were compared byte for byte with Git objects from the fixed private engineering commit. The 163 production-mapped source files match the reviewed production source map. A total of 345 of the 381 snapshot files are unchanged from that private tree. The stand-alone public links and development scripts, checkout attributes, and user-facing documentation account for intended adaptations. Production dependencies, development dependencies, `bun.lock`, manifest configuration, extension version, project license terms, and original third-party legal materials are preserved.

## Public-source validation

Using Bun 1.2.5, frozen-lockfile dependency installation, the product source suite, TypeScript type checking, and the independent production build all completed with exit code 0. The product suite passed 1,657 tests across 120 files. Installation left `bun.lock` unchanged.

The build generated the expected 14 production files. Thirteen match the official reviewed installation archive byte for byte. The only differing file is `manifest.json`, whose `homepage_url` points to the public release repository instead of the private engineering repository. All other Manifest fields, including extension version, permissions, host permissions, and content-script declarations, match. The build output contained no unexpected additional or missing production files. No cross-environment binary-identical rebuild is claimed.

The official `Video-Summary-Assistant-v1.1.0-chromium.zip` remains the original reviewed artifact, SHA-256 `3051adaef68c47a3602e09698f459a7ba4b7230e8da9dccf25bab016be6113ae`. The independent source-validation build does not replace that archive. `SHA256SUMS.txt` records the official artifact hash.

The private candidate's 1,875-test result and isolated-Chromium smoke checks apply to the reviewed private production candidate. The public snapshot's source test count and build results are reported separately above. The local validation evidence preserves command output and exit codes without including private qualification history in this public repository.

## 简体中文

此独立公开源码快照对应 V1.1.0。源码来自已审查的私有工程提交 `3e2d19afc61a6dfaae820fd2a901b90d201ab13a`，Tree 为 `75283da516246b23ccfb29db703446a0f6d23914`。已审查的私有生产构建来自源码提交 `d955c5c2392871e4ae8c2d6a209dd8189a6e0066`。

公开仓库使用全新的独立 Git 历史。公开快照提交是加入本文件及完整公开源码树的初始提交。其准确身份记录在本地验证证据中，也可通过 `git rev-parse HEAD` 和 `git rev-parse HEAD^{tree}` 查看。此文件不包含自身提交哈希，未导入私有 Git 历史。

全部 291 个产品源码文件均与固定私有工程提交中的 Git 对象逐字节比较。163 个生产映射源码文件与已审查的生产源码映射一致。381 个快照文件中有 345 个与私有树原字节一致。公开链接、开发命令、checkout 属性和面向用户的文档作了独立仓库所需的适配。生产及开发依赖、`bun.lock`、Manifest 配置、扩展内部版本、项目许可条款和原始第三方法律材料均保持一致。

使用 Bun 1.2.5 完成冻结锁文件安装、产品源码测试、TypeScript 类型检查和独立生产构建，所有命令退出码均为 0。产品源码测试通过 120 个文件中的 1,657 项。安装未修改 `bun.lock`。

独立构建生成预期的 14 个生产文件。其中 13 个与正式验收安装包逐字节相同。唯一差异是 `manifest.json` 中的 `homepage_url`，现指向公开发行仓库。扩展版本、权限、主机权限、内容脚本声明及其余 Manifest 字段均相同，没有缺少或多出的生产文件。本文不声称跨环境二进制完全一致。

正式 `Video-Summary-Assistant-v1.1.0-chromium.zip` 保持为原始验收字节，SHA-256 为 `3051adaef68c47a3602e09698f459a7ba4b7230e8da9dccf25bab016be6113ae`。独立源码验证构建没有替换此文件。`SHA256SUMS.txt` 记录正式安装包哈希。

私有候选的 1,875 项测试结果和隔离 Chromium Smoke 属于已审查的私有生产候选。公开快照的源码测试及构建结果在上文单独记录。本地验证证据保留命令输出和退出码，不将私有资格审查历史放入此公开仓库。