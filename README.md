# Antigravity CLI 会话管理器 (agy-desktop-manager)

面向 Windows 的 **Antigravity CLI (`agy`) 本地只读会话浏览器与一键终端启动器**，基于 **Tauri v2 + Rust** 构建原生无边框液态玻璃（Liquid Glass）桌面应用，零第三方前端框架依赖。

---

## 核心功能

- **项目与会话树（左侧栏）**
  - 只读扫描本机 `%USERPROFILE%\.gemini\antigravity-cli\` 下的 `conversation_summaries.db`、`history.jsonl` 与 `conversations/*.db`。
  - 自动过滤 Subagent 子代理会话与已终止/不可恢复记录，与 `agy /resume` 列表保持一致。
  - 按最近活跃时间倒序展示项目文件夹，展开后显示首条提问摘要、相对时间与步数。
  - 支持全局搜索（快捷键 `Ctrl + K`）：同时检索项目名、目录路径、会话标题与 `transcript.jsonl` 对话全文。
- **只读会话浏览器（右侧主区）**
  - 区分用户消息气泡与 AI 回复卡片，支持 Markdown、表格与轻量代码高亮渲染。
  - 每个代码块自带一键「复制」按钮；AI 思考过程（`thinking`）与工具调用/执行输出默认折叠，可按需展开。
  - 长对话优化：点击会话默认定位到最新消息底部，向上滑动或点击顶部提示可分批懒加载更早消息。
- **一键终端与目录操作（底部悬浮 Dock）**
  - **一键继续会话**：调用 `wt.exe -d "<项目路径>" pwsh -NoExit -Command "agy -r <sessionId>"` 精确恢复对应会话。
  - **在此目录新建会话**：调用 `wt.exe -d "<项目路径>" pwsh -NoExit -Command "agy"`。
  - **打开文件夹**：调用 `explorer.exe` 打开项目目录；顶部路径与 Session ID 支持点击复制。
- **原生无边框窗口与系统托盘**
  - 自定义透明液态玻璃标题栏，支持拖拽、最小化、最大化/还原与关闭。
  - 支持系统托盘常驻：点击设置（⚙️）可选择点击 `×` 时「最小化到系统托盘」或「直接关闭并退出服务」；右键托盘图标可真退出，亦可使用 `stop.bat` 手动兜底清理进程。

---

## 目录结构

```text
agy-desktop-manager/
├── agy-desktop-manager.exe   # 编译好的单文件 Windows 可执行程序（已配置 git ignore）
├── public/                   # 前端静态资源（内嵌打包进 exe）
│   ├── index.html            # 主界面与设置弹窗
│   ├── styles.css            # Apple Liquid Glass 深色玻璃样式
│   ├── app.js                # 交互逻辑（兼容 Tauri IPC 与本地 HTTP 服务）
│   └── markdown.js           # 零依赖 Markdown 与代码高亮渲染器
├── src-tauri/                # Tauri v2 + Rust 原生后端
│   ├── Cargo.toml
│   ├── build.rs
│   ├── tauri.conf.json
│   ├── capabilities/
│   ├── icons/
│   └── src/
│       ├── main.rs           # Tauri 命令注册、系统托盘与窗口事件
│       └── agy_data.rs       # SQLite / JSONL 数据扫描、过滤与解析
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

### 从源码编译（需要 Rust 工具链）

```powershell
# 编译 Release 版本
cargo build --release --manifest-path src-tauri/Cargo.toml

# 运行单元测试
cargo test --manifest-path src-tauri/Cargo.toml
```

编译产物位于 `src-tauri/target/release/agy-desktop-manager.exe`，可复制到项目根目录使用。

### 备用模式：Node.js 本地服务（需要 Node.js >= 22.5.0）

```powershell
node server.js
```

启动后在浏览器访问 `http://127.0.0.1:3847`。
