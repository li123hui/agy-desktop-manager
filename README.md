# Antigravity CLI 会话管理器 (agy-desktop-manager)

面向 Windows 与 macOS 的 **Antigravity CLI (`agy`) 本地只读会话浏览器与一键终端启动器**，基于 **Tauri v2 + Rust** 构建原生无边框桌面应用，零第三方前端框架依赖。

---

## 核心功能

- **项目与会话树（左侧栏）**
  - 只读扫描本机 `~/.gemini/antigravity-cli/`（Windows 为 `%USERPROFILE%\.gemini\antigravity-cli\`）下的 `conversation_summaries.db`（带 2s SQLite `busy_timeout` 防并发写锁）、`history.jsonl` 与 `conversations/*.pb`。
  - 自动过滤 Subagent 子代理会话与已终止/不可恢复记录，步数统计读取 `transcript.jsonl` 末尾 `step_index + 1`，与 `agy` CLI 状态栏完全对齐。
  - **快捷新建会话**：支持在每个项目分组右侧点击 `+` 直接在对应目录新建会话，也支持通过原生文件选择器选取任意新目录发起临时会话。
  - **本地侧边元数据（不修改原厂 DB）**：支持给任意会话设置**自定义备注名**、**置顶星标（★）**、以及在管理器内**软隐藏测试会话**（侧栏底部可随时切换显示）。
  - **异步全局搜索（`Ctrl + K`）**：Rust 后台异步扫描 + 基于文件 `mtime + size` 的增量全文检索缓存，支持搜索项目名、路径、备注名与 `transcript.jsonl` 全文。
  - **自动监听刷新**：后台轻量监听本地会话变更，自动无感刷新左侧列表与当前对话。
- **只读会话浏览器（右侧主区）**
  - **CLI 风格合并过程折叠**：将连续的思考过程（`thinking`）与工具调用/执行输出自动合并为单条「执行过程」折叠块，支持二级嵌套展开明细。
  - **会话 Token 与上下文遥测条**：自动统计当前会话的轮次、累计 Token、缓存命中率与最近上下文占用（384K 橙色提示 / 512K 红色预警，与状态栏口径一致）。
  - **对话内搜索（`Ctrl + F`）**：实时高亮关键字并支持 `Enter` / `Shift+Enter` 上下跳转。
  - **提问大纲导航（Outline）**：右侧可折叠抽屉列出所有用户提问轮次，长对话一键直达。
  - **一键导出 Markdown（`.md`）**：可选是否包含 AI 思考过程与工具调用输出。
  - 区分用户消息气泡与 AI 回复卡片，支持 Markdown、表格、轻量代码高亮、代码块一键复制与向上滑动分批懒加载。
- **一键终端与目录操作（底部悬浮 Dock）**
  - **一键继续会话 / 在此目录新建会话**：支持在设置中选择「当前终端新标签页（`wt.exe -w 0 new-tab` / macOS Terminal）」或「独立新窗口」，并支持 Shell 自动探测降级（Windows: `pwsh` → `powershell.exe` → `cmd.exe`；macOS: `zsh` / `bash`）。
  - **代理环境变量预注入**：支持在设置或底部 Dock 一键开关代理，拉起会话前自动向终端注入 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` / `NO_PROXY`（含大小写，兼容 WT 新标签页与独立窗口）。
  - **用 IDE 打开**：自动探测 `antigravity` 或 `code` 打开当前项目目录。
  - **打开文件夹**：调用系统文件管理器打开项目目录；顶部路径与 Session ID 支持点击复制。
- **5 套主题、动态背景、全屏 Token 统计中心与 MCP 管理**
  - **5 套主题 + 字号调节**：支持「晴空晨曦」「极简白」「液态深蓝」「OLED 纯黑」「北欧护眼」一键切换与 `12px–18px` 对话字号缩放。
  - **开屏动画与半透明动态背景**：内置星芒线条开屏动画（时长 `0.5s–10s` 可调）、星轨微光动态背景，并支持通过原生选择器绑定本地 `.mp4` 开屏/循环动态壁纸（自动禁用 WebView2 媒体播放器弹窗）。
  - **全屏 Token 用量统计中心**：
    - 4 项核心 KPI（总会话/轮次、累计 Token、平均缓存命中率、峰值上下文）。
    - **近 26 周按天热力图**：点击任意日期格即可精准下钻筛选当天明细。
    - **堆叠柱状图 & 按模型环形图**：展示新输入 / 缓存读取 / 输出拆分与按天精确模型分布（未写入模型的系统/旧版步骤归入「未记录模型」）。
    - **项目排行、Top 5 高耗能会话 & CSV 导出**：支持按时间范围（7/30/90 天/全部）与项目筛选并导出明细报表。
  - **Git 分支与变更状态徽章**：顶部自动展示当前项目的 Git 分支名、未提交改动数与领先/落后提交数。
  - **MCP 服务器可视化管理**：直接查看、添加、编辑或删除本机 Antigravity CLI 的 `mcpServers`（支持远程 HTTP/SSE 自定义 `Authorization` 请求头及本地 Stdio 命令）。
  - **键盘流操作**：`Ctrl+K` 全局搜索、`Ctrl+F` 对话内搜索、`↑`/`↓` 切换会话、`Enter` 直接在终端继续会话、`Esc` 关闭弹窗。
- **单实例唤醒、无边框窗口与系统托盘**
  - **单实例限制与窗口唤醒**：基于本地端口锁实现，二次打开程序时自动唤起已最小化或隐藏在系统托盘中的主窗口并置顶聚焦。
  - 自定义透明标题栏，支持拖拽、最小化、最大化/还原与托盘常驻，亦可使用 `stop.bat` 手动兜底清理进程。

---

## 目录结构

```text
agy-desktop-manager/
├── agy-desktop-manager.exe   # 编译好的单文件 Windows 可执行程序（已配置 git ignore）
├── build-win.bat / .ps1      # Windows 一键拉取最新代码、编译并覆盖根目录 exe 脚本
├── build-mac.sh              # macOS 一键打包 .app 与 .dmg 脚本
├── public/                   # 前端静态资源（内嵌打包进 exe）
│   ├── index.html            # 主界面、全屏统计视图、设置/备注/导出/MCP 弹窗
│   ├── styles.css            # 5 套主题样式、动态背景适配与图表排版
│   ├── app.js                # 交互逻辑（兼容 Tauri IPC 与本地 HTTP 服务）
│   ├── markdown.js           # 零依赖 Markdown 与代码高亮渲染器
│   └── assets/               # 应用内图标资源
├── src-tauri/                # Tauri v2 + Rust 原生后端（主力）
│   ├── Cargo.toml
│   ├── build.rs
│   ├── tauri.conf.json
│   ├── capabilities/
│   ├── icons/                # Windows (.ico) / macOS (.icns) / PNG 图标
│   └── src/
│       ├── main.rs           # 单实例唤醒、异步 Tauri 命令、rfd 原生弹窗、终端启动与托盘
│       └── agy_data.rs       # SQLite / JSONL 流式扫描、搜索缓存与按天 Token/模型统计
├── .github/workflows/        # GitHub Actions 自动构建 Windows & macOS 产物
├── server.js                 # 可选的轻量 Node.js HTTP 备用后端
├── lib/                      # Node.js 备用后端模块（agy-data.js / launcher.js）
├── package.json
├── stop.bat                  # 强制停止进程兜底脚本
└── .gitignore
```

---

## 使用与构建

### 直接运行

双击根目录下的 `agy-desktop-manager.exe` 即可启动（可右键发送到桌面快捷方式）。

### Windows 一键更新并编译（推荐）

仓库根目录已提供一键脚本，会自动结束旧进程、`git pull` 拉取最新代码、执行 Release 编译并覆盖根目录 `agy-desktop-manager.exe`：

```powershell
# 直接双击 build-win.bat，或在 PowerShell 运行：
.\build-win.ps1
```

### 手动从源码编译（需要 Rust 工具链）

```powershell
# 编译 Release 版本
cargo build --release --manifest-path src-tauri/Cargo.toml

# 运行单元测试
cargo test --manifest-path src-tauri/Cargo.toml
```

### macOS 编译与云端构建

- **本机 Mac 一键打包（生成 `.app` 和 `.dmg`）**：
  ```bash
  ./build-mac.sh
  ```
- **无 Mac 时云端编译**：仓库已内置 `.github/workflows/build.yml`，推送到 GitHub `master`/`main` 或打 `v*` 标签即可自动编译 Windows `.exe` 及 macOS（Apple Silicon + Intel）`.dmg`/`.app`。

### 备用模式：Node.js 本地服务（需要 Node.js >= 22.5.0）

```powershell
node server.js
```

启动后在浏览器访问 `http://127.0.0.1:3847`。
