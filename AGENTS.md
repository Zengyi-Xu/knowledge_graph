# 项目开发记忆（给 AI 代理；改动本项目前先读这一页）

> 本页只放每次会话必需的索引级摘要，**务必保持短小**。展开细节、踩坑记录、回归测试口径都在
> [docs/DEV_MEMORY.md](docs/DEV_MEMORY.md)（按本页标题可检索）；改动相关行为时两处同步更新。

## 冻结单元（黑箱）

18 个单元由 `frozen.json` + `scripts/frozen-check.mjs` 锁定（清单与解冻流程：[docs/FROZEN.md](docs/FROZEN.md)）：
`ui-kit`、`csl-data`、`editor-runtime`、`md-parser`、`md-render`、`vault-format`、`vault-io`、`zotero-rules`、
`desktop-bridge`(`electron/**`+`types/desktop.d.ts`)、`vault-gate`、`note-store`、`md-import`、`math-pipeline`、
`lit-view-logic`、`citation-copy`、`pdf-source`、`ai-chat`、`capabilities`。

- 不读内部实现、不改；要能力查公开契约（Markdown 语法 → `docs/MARKDOWN_RENDERER.md`；vault 字段 → `docs/VAULT_FORMAT.md`；
  桌面能力 → `src/types/desktop.d.ts`）。看到 `FROZEN(...)` 标记就停手。
- 校验：`npm run frozen:check`（秒级）；`npm run test:frozen` = 校验 + 全部守护测试。必须改时：先 `test:frozen` 全绿，
  再 `npm run frozen:update -- "<单元> <理由>"` 显式解冻并同步契约文档。

## 常用命令

- 构建/类型：`npm run build`（tsc -b + vite build）。
- 回归测试：`npm run test:vault | test:vault-gate | test:use-notes | test:lit | test:lit-view | test:lit-dom |
  test:web | test:zotero | test:zotero-import | test:zotero-e2e | test:mobile | test:math | test:wysiwyg-e2e | test:organize |
  test:note-editor-dom`。
- 体积：`npm run budget:check`（先 `npm run budget:report` 刷 `perf/bundle-lanes.json`，否则哈希变了整片误报）、
  `npm run test:bundle-scenarios`。**别用 `manualChunks` 给懒加载 chunk 改名**（会被提升成静态 import，2.7MB citation
  chunk 上首屏）。口径见 `docs/BUNDLE_BUDGET.md`。
- Zotero 同步/去重/PDF 认回/主题建议等脚本用法与写盘安全约定 → `docs/DEV_MEMORY.md`「常用命令」。

## AI 研究助手（GUI 暂时撤下）

- 2026-11-11 曾新增「研究助手」；2026-11-18 应用户要求撤下顶栏与 PDF 工作台入口，并移除 App 的面板懒加载。当前 GUI 不显示或调用 AI 助手。
- `ResearchAssistantPanel`、检索/阅读/存储实现、历史会话与底层网关保留，旧「AI 统筹 / AI 更新 / 研究追问」入口也不恢复。
- 保留回归：`npm run test:research-assistant` + `test:research-assistant-dom`（合成数据、真实 PDF.js，不触真实库/模型）。实现边界见 `docs/DEV_MEMORY.md` 第 15 条。

## 文献数据模型（不变量）

1. `zoteroKeys` 是全部 key 并集，`zoteroKey` 是主 key（固定 `zoteroKeys[0]`）；去重后复跑同步必须 0 新建。
2. **分类只存 `literature.collections`**（完整路径树），不落「未分类」、不用「方向:」标签（已废弃，同步一律清）。
3. 写盘安全：dry-run 不落盘；`--apply` 先备份成单个 zip（`.backups/<动作>-<时间戳>.zip`）；删除数必须 0；
   未纳管 md 不碰；索引读不到文件 → 中止不丢索引。
4. 去重只做并集不丢数据；可疑组（标题近似）默认跳过。
5. 打开本地文件走 `explorer.exe` 不走 shell。
6. 文献表：侧栏只列非文献笔记；分类是折叠树（计数=子树唯一篇数）；视图层逻辑在 `src/components/literature/` 纯模块，
   别把分支写回组件。
7. PDF 打开链：`localPdf` → Zotero 多 key 回退 → 按标题兜底匹配（只内存）→ `zotero://select`。网页端 localPdf 必须在
   `--pdf-root` 白名单内。DOI/arXiv 导入和界面 Zotero 同步可自动下载 PDF 到附件：优先 DOI 出版方页面（桌面版内嵌浏览器可过 JS 挑战），OA 镜像回退；Zotero 本机已有 PDF 直接读、不复制。
   同步会新建缺失文献，复用 `zoteroImport` 规则。**任何写盘路径必须认识 front matter 字段**，老构建会静默丢字段。
8. 写入门禁（`vaultGate.ts` + 服务端 `vault-write-guard.mjs`）：声明超能力就只读；UI 按磁盘原文锁定并拦截修改/删除；
   回写必须保留不认识字段；服务端比对「新文本里字段还在不在」，丢了就整批拒绝。加字段 = 加能力（`CAPABILITY_FIELDS`）。
   同步 JSON 也必须全字段往返（含 Zotero/PDF/`aiGenerated`），覆盖前自检；回归在 `test:vault` I 组。
各功能点（PDF 阅读器、内嵌面板、图谱聚类/焦点、AI 研究助手、公式、WYSIWYG 编辑器、Zotero 标注、主题层）的
实现位置、踩坑与回归测试名 → `docs/DEV_MEMORY.md`「文献数据模型」第 9–19 条；
已撤下的「研究追问」本地助手（题库/单篇记录/ollama 路由/sidecar 存储）→ `docs/DEV_MEMORY.md`「研究追问」。

编辑器：末格 Tab 或单元格弹层增行列；上下标/高亮走 Vditor 原生 Markdown 开关（自定义按钮先删除旧选区再插入）；
别名/小节双链按真实标题解析；反链停止编辑 300ms 后刷新。
图谱浮层禁用 `backdrop-blur`（缩放时动态滤镜会闪烁）；缩放与控件稳定性回归并入 `test:mobile`。
PDF 主线程先补 Map/WeakMap upsert，worker 用官方 legacy（Qt 缺这些 API）；真实出图回归 `test:bundle-scenarios`。
PDF 工具栏选色，高亮每次打开默认关闭、须手动开启；普通划选总进入可折叠引用区，独立 `.quotes.json` 自动保存、关闭冲刷；复制走原生/浏览器/旧式回退，回归 `test:pdf-reading`。
Zotero 全库同步的 PDF 下载可选并记忆选择；单篇标注镜像无需本机 PDF，不自动改正文，兼容原 sidecar。
全库、单篇标注与 PDF 定位在 SQLite 锁库时自动走本机只读 API，无需退出 Zotero；关闭时仍可直读。
「双向同步笔记」通过 Zotero 10+ 本地 API 关联当前正文与一条条目笔记（需打开 Zotero），三向快照检测冲突，
PDF 引用转成 `zotero://open-pdf` 深链；回归增加 `test:zotero-note-sync`，并跑 `test:zotero-local-api` / `test:zotero-panel`。

## 真实数据环境

- 真实 vault：`D:\BaiduSyncdisk\Bibliotx\Vault`（1896 篇文献）。**Zotero 库用 `C:\Users\Administrator\Zotero\zotero.sqlite`**
  （Zotero 10 在用的）；D 盘 Baidu 副本是 2025-03 冻住的旧库，只剩归档价值，拿它当同步源必出「分类对不上」。
- 动真实库前：先在副本上 dry-run 核对数字；写入前必须用户明确同意；只有 v1.2.6+ 构建认识新字段，
  `release-archive/` 旧 EXE 禁止再用于真实 vault。
- 2026-10-16 事故教训：旧客户端回写抹掉 1792 篇 front matter 字段 → 已加客户端+服务端双层写入门禁。
- 历史操作记录（备份位置、同步数字）→ `docs/DEV_MEMORY.md`「真实数据环境」。

## 发行与启动器

- 打 `v*` tag → GitHub Actions 三端并行发 Release（Windows NSIS / macOS dmg+zip / Linux AppImage+deb）；
  Release 正文取根目录 `release-notes.md`。网页包：`npm run build` + `npm run release:web`。**不主动 push，用户明确要求才提交。**
- 开发目录唯一启动入口是 `启动网页端.pyw`，默认用 PySide6 Qt 内嵌窗口（不调用外部浏览器），自动授权 Zotero
  当前数据库与常用 PDF 目录；关窗停止本次启动的服务，`停止网页端.wsf` 只用于停止遗留服务。
  免安装包 `.cmd` 启动器必须 CRLF（LF 会被 cmd.exe 截断命令）；`启动知识图谱-Qt.pyw` 用 PySide6 内嵌现有网页，
  `启动知识图谱.pyw` 是默认浏览器回退，停止入口保留 `.wsf`（别改回 `.vbs`，中文会按 ACP 乱码）；
  停止脚本会杀本机所有本地服务实例，自动化清场用 `taskkill /PID <pid> /T`。回归 `npm run test:web-portable`（含 Qt）。

## 代理工作纪律

省 token：先 Grep 定位再局部读、输出先截断、合并工具调用、默认不派子代理（全局规则见 `~/.kimi-code/AGENTS.md`）。
验证顺序：先 `npx tsc -b` → 目标测试 → 最后 `npm run build`；同一结果不重复构建。
