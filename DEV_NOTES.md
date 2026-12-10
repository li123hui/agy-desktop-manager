# 开发与交接笔记（DEV_NOTES）

> 本文档为普通开发笔记，不会被 AI CLI 自动加载到每次对话上下文。新会话需要接手开发时，让 AI 先读此文件即可。

## 1. 项目定位与技术栈
- **项目**：Antigravity CLI 桌面会话管理器与终端启动器（Windows 11 & macOS 双端）。
- **架构**：Tauri v2（Rust 后端 `src-tauri/`）+ 原生 HTML/CSS/JS 前端（`public/`）+ Node 备用服务（`server.js`、`lib/`）。
- **单实例端口**：`127.0.0.1:47891`（与 CodeBuddy 管理器 `47892` 错开以便双开共存）。
- **终端命令**：继续会话 `agy -r <conversationId>`，新建会话 `agy`。

## 2. Antigravity 本地数据来源与解析机制
根目录默认 `~/.gemini/antigravity-cli`（Windows 为 `%USERPROFILE%\.gemini\antigravity-cli`，支持环境变量 `AGY_HOME` 覆盖）：

1. **左侧会话列表**（`src-tauri/src/agy_data.rs`）：
   - `conversation_summaries.db`（SQLite）：会话标题、预览、项目目录 `workspace_uris`、修改时间。
   - `history.jsonl`：补充工作目录、首条输入和最后活跃时间。
   - `conversations/<id>.db`：校验会话是否真实存在。
2. **右侧对话正文与统计**：
   - 骨架与遥测来自 `brain/<id>/.system_generated/logs/transcript.jsonl`（含 `model`、`input_tokens`、`cache_read_tokens`、`output_tokens`、`tool_calls`、检查点与修改文件追踪）。
   - **长回复截断补全（关键）**：Antigravity CLI 写 `transcript.jsonl` 时会对长内容插入 `<truncated N bytes>`。`src-tauri/src/db_transcript.rs` 在 `main.rs` 的 `get_transcript` 中以只读模式打开 `conversations/<id>.db`，按 `steps.idx == step_index` 解码原生未压缩 Protobuf `step_payload` 补齐正文与思考过程：
     - `step_type = 14`（`USER_INPUT`）：顶层字段 `19` → 字段 `2`（空时兜底读重复字段 `3` → `1`）。
     - `step_type = 15`（`PLANNER_RESPONSE`）：顶层字段 `20` → 优先字段 `8`（`modified_response`），否则字段 `1`（`response`）；思考过程为字段 `3`。
     - 兜底：若会话缺少 `transcript.jsonl`，直接按 `idx` 排序从 `.db` 渲染全部问答。

## 3. 前端与 Markdown 渲染要点
- `public/markdown.js`：轻量手写渲染器，已支持带前导缩进的 ```` ``` ```` / `~~~` 代码块（渲染时自动剥离外层缩进）、缩进标题（`#{1,6}`）与引用块、表格与基础语法高亮。
- `public/app.js` 体积约 121 KB，通过 GitHub MCP 远程增量修改时，若仅需小型全局逻辑优先拆独立脚本或小模块，避免整文件重写超限。

## 4. 跨平台开发红线（切勿破坏）
- **macOS `rfd` 文件/目录弹窗**：必须在 `app.run_on_main_thread` 中调用（见 `main.rs` 的 `pick_folder` / `pick_video_file`），否则触发 AppKit 崩溃。
- **macOS Dock 恢复窗口**：保留 `tauri::RunEvent::Reopen` 监听调用 `show_main_window`。
- **双端本地构建脚本**：保留 `build-win.bat` / `build-win.ps1` 与 `build-mac.command` / `build-mac.sh` 可用。

## 5. CI、Git 与协作约定
- **Git 提交信息**：统一使用**简体中文**（例如 `fix: 修复 xxx`、`feat: 新增 xxx`）。
- **GitHub Actions**：`.github/workflows/build.yml` 仅保留 Windows 构建（`windows-latest`，原 `macos-13` 已被 GitHub 下线），并改为手动触发（`workflow_dispatch`），避免每次 push 自动触发构建。
- **GitHub MCP 限制**：
  - 无法修改 `.github/workflows/*.yml`（OAuth 缺少 `workflow` 权限会报 `403`），需在 GitHub 网页端或本地修改。
  - 无法推送二进制文件（如 `src-tauri/icons/*`、`public/assets/*.png`），仅用于纯文本源码增量提交。
- **镜像仓库**：Gitee 源仓库为 `hui1245/agy-desktop-manager`，GitHub 私有仓库为 `li123hui/agy-desktop-manager`（默认分支 `main`）。
