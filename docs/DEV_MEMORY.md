# 开发细节备忘（AGENTS.md 的完整版）

> 本文件是 `AGENTS.md` 的展开版：AGENTS.md 只留索引级摘要（每次会话自动注入，要短），
> 具体操作细节、踩坑记录、回归测试口径都收在这里，需要时按索引来查。
> 改动相关行为时，AGENTS.md 的摘要和本文件的细节要同步更新。

## 冻结单元（黑箱）

`frozen.json` + `scripts/frozen-check.mjs` 把 18 个单元锁成黑箱（完整契约与解冻流程：[FROZEN.md](FROZEN.md)）：
`ui-kit`(`src/components/ui/**`)、`csl-data`、`editor-runtime`(`public/vditor/**`)、`md-parser`(`md.ts`+`tex.ts`)、
`md-render`(`Markdown.tsx`+`previewTheme.ts`+`markdown-base.css`+`themes/**`)、`vault-format`、`vault-io`、`zotero-rules`、`desktop-bridge`(`electron/**`+`types/desktop.d.ts`)、
`vault-gate`、`note-store`(`types/note.ts`+`noteStore.ts`)、`md-import`、`math-pipeline`(`mathMarkup.ts`+`katexRuntime.ts`)、
`lit-view-logic`(`components/literature/` 的 5 个纯模块)、`citation-copy`(`copyCitation.ts`+`rtfField.ts`)、
`pdf-source`(`pdfSource.ts`+`localPdfFallback.ts`)、`ai-chat`(`aiChat.ts`+`aiPrompts.ts`)、`capabilities`(`env.ts`+`capabilities.ts`+`degrade.ts`)。

- 不要读这些单元的内部实现，也不要改。要什么能力直接查契约：Markdown 语法 → `docs/MARKDOWN_RENDERER.md`；
  vault 字段 → `docs/VAULT_FORMAT.md`；桌面能力 → `src/types/desktop.d.ts`；其余 → `docs/FROZEN.md`。
  手写冻结模块开头有 `FROZEN(...)` 标记，看到就停手。
- 校验：`npm run frozen:check`（秒级，看有没有碰坏锁定内容）；`npm run test:frozen` = 校验 + 全部守护测试（几分钟，含无头 Chrome 组）。
- 确实必须改（不是顺手重构）：先让 `test:frozen` 全绿，再 `npm run frozen:update -- "<单元> <理由>"` 显式解冻，并同步契约文档。

## 常用命令（详版）

- 体积与加载时机：`npm run budget:check`（自带一次构建；断言 入口 chunk ≤500KB、进文献列表新增 ≤200KB、
  GraphView ≤80KB、PDF/编辑器/citation-js 的加载时机、场景总量不超基线 10%；`budget:baseline` 刷基线、
  `budget:modules` 看模块级归属）；`npm run test:bundle-scenarios`（headless Chrome 实测 首页/文献/预览/编辑/图谱/PDF
  每个场景真实加载了什么）。口径、改法、坑都在 `docs/BUNDLE_BUDGET.md`——
  **不要用 `manualChunks` 给懒加载 chunk 改名**：Rollup 会把它提升成入口的静态 import（index.html 出现 modulepreload，
  2.7MB 的 citation chunk 会在首屏就下载）。
- 构建 / 回归：`npm run build`（tsc -b + vite build）、`npm run test:vault | test:vault-gate | test:use-notes | test:lit | test:web | test:zotero | test:zotero-import | test:zotero-e2e`
- 导入 .md 的解析在 `src/lib/mdImport.ts`（`npm run test:md-import`，8 项）。**YAML 标量必须剥外层引号**（`title: "…"` / `tags: ["…"]`），
  否则引号会被当成标题/标签正文、落盘后序列化成 `title: "\"…\""`；同时支持单引号、块状 tags、CRLF/BOM。
- `npm run test:use-notes`（约 15s）：useNotes 的特征测试——真实临时 vault（`electron/vaultFs.cjs`）+ 极简 React 替身（`scripts/harness/react-shim.ts`）在 Node 里驱动真实 hook，锁住
  「装载完成前不写盘 / debounce / 加载期冲突暂停写盘 / 离线读取失败中止 / 未知字段保留 / 未纳管 md 不动 / 删除数 0 / 双链与图谱边」。
- useNotes 已按关注点拆开（`NotesApi` 门面不变）：纯数据 `src/lib/noteStore.ts`；编排 `src/hooks/useVaultSession.ts`（账本 `useVaultLedger()` + 装载门禁 + 分批载入）、
  `useVaultWriter.ts`（防抖写盘）、`useVaultWatcher.ts`（外部改动轮询）、`useVaultConflicts.ts`（加载期冲突取舍）、`useNoteLinks.ts`（双链/图谱边）；`src/hooks/useNotes.ts` 只做拼装。
- 文献表（视图层）：`npm run test:lit-view`（分类 / 筛选 / 分页 / PDF 徽标 / 同步对话框的纯逻辑 + 组件 SSR，秒级）、
  `npm run test:lit-dom`（无头 Chrome 真实点击：PDF 徽标即时响应、「显示更多」加 150 行、筛选变更把分页退回首页、同步对话框读取→预览→应用全流程）。
- 手机 / 平板与能力降级：`npm run test:mobile`（无头 Chrome 真跑 360/390/412/768/1024/1440 六档 × 有桥 / 无桥，
  量导航、列表、编辑、预览、文献卡片、PDF 降级、存储面板、触摸目标、控制台；360/390/412 靠 iframe 拿真视口，
  因为无头窗口最小宽度约 500px）。`--no-build` 复用 dist、`--only 360,768` 挑宽度、`--shots[=状态]` 出截图；
  能力检测与降级口径见 [MOBILE_PHASE1_REPORT.md](MOBILE_PHASE1_REPORT.md)。
- 批量 Zotero 同步：`npm run zotero:sync -- --vault "<v>" --db "<zotero.sqlite>"`（dry-run，不在 vault 建任何目录/文件）；
  `--apply` 才写盘（先整库备份成**单个压缩包** `.backups/zotero-import-<时间戳>.zip`，report.json 也打进包里）；`--report <file>` 指定报告；`--limit <n>` 小批量试跑；`--allow-missing` 放行索引里读不到的文件；
  **`--prune` 额外做减法**：删掉笔记里已不存在于 Zotero 的分类路径与由旧分类派生的「方向:」标签（默认不加 = 只做并集）。
- 本地 PDF 认回：`npm run pdf:link -- --vault "<v>"`（dry-run）/ `--apply`（先备份）——按「Zotero 附件文件名 → 标题（清洗后）」在 Literature/Archive/Inform/Zotero storage 等目录搜 PDF，命中的绝对路径写进笔记的 `literature.localPdf`（只记路径，不复制不移动文件；同一份 PDF 只归一篇）。搜索目录用 `--search` 追加（传了 `--search` 就用它替换默认目录），`--loose` 放宽到 0.70。
  注意：`--db` 不指定时它默认找 `%APPDATA%\Zotero\Zotero\zotero.sqlite`（profile 目录，本机并不存在这个库）——**本机要显式传 `--db "C:\Users\Administrator\Zotero\zotero.sqlite"`**。
- 去重：`npm run dedupe:vault -- --vault "<v>"`（预览，逐组列出保留/被合并/可疑）；`--apply` 写盘；`--merge-suspect` 合并标题仅近似相等的可疑组；`--fix-placeholders` 清理全库历史占位「未分类」。
- 「仅文献」图谱的聚类（只读，不写 vault）：`npm run cluster:report -- --vault "<v>" [--top 10] [--samples 3] [--json <file>]`
  —— 打印每个簇的名字/规模/代表词/样例标题/内聚度与 `lift`（簇内点对相似度 ÷ 全局平均），用来调参和验收；
  算法本身在 `src/lib/litCluster.ts`，图谱与脚本共用同一份。

两个同步入口的分工：界面「同步 Zotero 分类」= 全量更新已有笔记、可新建缺失文献，并可选择为无本机 PDF 的条目下载可访问全文；
命令行 `zotero:sync` = 全量扫（可新建，不联网下载 PDF）；`dedupe:vault` = 合并重复。三者匹配/合并规则必须一致（都走 `src/lib/zoteroMeta.ts` / `zoteroImport.ts`）。
DOI/arXiv 导入、界面同步与文献表多选下载共用 `src/lib/openAccessPdf.ts`：桌面/本地网页端优先打开 DOI 出版方页面，利用本机网络权限并识别 `citation_pdf_url`、PDF link 或明确的下载按钮；失败再查 OpenAlex OA 地址，arXiv 可直接取 PDF。没有 DOI 时按题名查 OpenAlex，只接受规范化题名完全一致、双方都有年份时年份也一致的候选，不能拿相似标题碰运气。静态请求失败时桌面版经 `electron/pdfBrowserDownload.cjs` 用隐藏 Chromium + `persist:pdf-browser` 会话执行 JS、提取链接并在同会话下载（与 Zotero Connector 同类逻辑，不共享 Chrome Cookie）；本地网页端仍用静态请求。宿主下载在 `electron/pdfDownload.cjs`（公网地址、逐跳重定向校验、150 MB、PDF 文件头），保存走 `addPdfDataToVault`。明确不支持下载、需登录/购买或无入口的页面不存成 PDF；Zotero 已有本机 PDF 直接读，不复制到 vault。
文献表复选框支持跨筛选保留选择，表头全选作用于当前筛选的全部结果（不只已渲染的 150 行）；`src/lib/literaturePdfDownload.ts` 以 3 路并发逐篇下载、去重并跳过已有 PDF，下载或保存失败不中断整批，只有附件保存并关联笔记成功才计为已下载。工具栏下载期间禁止重复提交，结束后汇总成功 / 已有 / 未找到 / 无来源 / 失败。回归 `npm run test:pdf-download`、`test:lit`、`test:lit-view`、`test:lit-dom`。

## 文献数据模型（不变量，2026-10-13 修复后）

1. `literature.zoteroKeys: string[]` 是这篇文献全部 Zotero key 的并集；`zoteroKey` 是主 key（优先取本机有 PDF 的，且固定排在 `zoteroKeys[0]`）。
   Zotero 库里的重复条目由 `coalesceZoteroItems` 先归并成一个同步单元再匹配笔记 —— **「去重后再次同步」必须 0 新建**，回归在 `scripts/zotero-import-e2e.mjs` 第 4 步（`npm run test:zotero-e2e`）。
2. 「未分类」是动态状态，不落盘：`collections` 不写「未分类」，标签里也不写分类 —— **分类只存在 `collections`（完整路径的树）**；界面用 `realCollectionsOf()`（`src/lib/zoteroMeta.ts`）判断。旧版把树压平成 `方向:<一级分类>` 标签（会与 collections 漂移：分类清空后标签还留着，实测 454 篇），已废弃 —— 同步/去重一律清掉（`isDirectionTag`），AI 面板的「方向」选项改从 `collections` 首段取。
3. 写盘安全：dry-run 不在 vault 创建任何文件/目录；`--apply` 先备份；`planVaultWrite` 的删除数必须为 0；未纳管 md 一律不碰；
   索引里登记但磁盘读不到的文件（同步盘离线）→ **直接中止**，绝不静默丢索引。
   **备份统一是同名压缩包**（2026-10-21 改）：`.backups/<动作>-<时间戳>.zip` 单文件（vault 在同步盘上，几万个 md 逐文件上传极慢），
   包内保留原相对目录结构；写入走 `scripts/lib/backup-zip.cjs`（纯 Node 写/读 zip，先写临时文件再 rename，无第三方依赖），
   恢复时用系统解压工具或 `readBackupZip()` 解出即可。
4. 去重只做并集、不丢数据：被合并项正文不在保留项里则追加到末尾（带来源标注）；collections/tags/attachments/zoteroKeys 全并集；PDF 计数取组内之和；可疑组（标题仅近似相等）默认跳过。
5. 打开本地文件不走 shell：Windows `explorer.exe <file>`（`scripts/local-web.mjs` 的 `openerCommand`），文件名含 `&`、括号不会被解释；
   `resolveZoteroPdf(dbPath, key, extraKeys)` 支持多 key 回退（去重后的文献可选到任一 key 下的 PDF）。
6. 文献表 UI：**侧栏（`src/components/NoteList.tsx`）只列非文献笔记** —— 一千多篇文献既不列条目也不列分类树（会和几十条笔记抢版面）；
   单击标题/行打开笔记，PDF 徽标本身是按钮（单击打开、无 220ms 延迟）；「标签」列默认隐藏；行内「⋮」菜单承接引用操作；
   一次渲染 150 行 +「显示更多」；标题显示走 `cleanLiteratureTitle`（解 HTML 实体、去内联标签/站点尾缀/`$…$` 定界符，只影响显示，不改数据）；
   **分类是折叠树**：`collectionTree.ts` 建树与计数（`collectionTreeOf`，计数 = 子树唯一篇数，同一篇挂多条路径只算一次），
   `CollectionFilter.tsx` 渲染 —— 下拉默认只画一级分类，按 ▸ 逐级展开子目录，选中任意层级都连带它的整棵子树；表格「分类」列（`collectionLabel`）只显示一级分类：1896 篇里三级路径全铺开反而看不出重点。
   完整路径只存在数据里（`literature.collections`），界面不改数据。
   视图层拆在 `src/components/literature/`：`collectionTree`（分类树与筛选值）、`literatureQuery` + `useLiteratureQuery`（筛选 → 排序 → 150 行分页）、
   `pdfCell`（PDF 徽标判定）、`LiteratureToolbar` / `LiteratureTable`（工具栏与表格）、`DoiImportDialog` / `BibImportDialog` / `ZoteroSyncDialog`（弹窗，对话框流程在 `zoteroSyncFlow`）。
   改规则改纯模块，别把分支写回组件；回归用 `npm run test:lit-view`（纯逻辑 + SSR）与 `npm run test:lit-dom`（无头 Chrome 真实点击）。
7. PDF 打开链（优先级）：`literature.localPdf`（pdf:link 写入的绝对路径，只记路径不复制文件）→ Zotero `zoteroKeys`（多 key 回退）→ **按标题兜底匹配**（`scripts/pdf-match.mjs`：`localPdf`/Zotero 都没命中时，本机服务在 `--pdf-root` 目录里按文件名保守匹配，命中只在内存里用；详情页可点「记到这篇笔记」才写 `localPdf`）→ 都没有时「在 Zotero 打开」用 `zotero://select/library/items/<key>` 定位条目。
   网页端打开 localPdf 必须落在 `--pdf-root` 授权目录（唯一入口 `启动网页端.pyw` 已带常用目录）；桌面版走 `file:open-external`（只接受存在的 `.pdf` 绝对路径）。
   **任何写盘路径都必须认识 front matter 字段**：老构建/老页面回写会静默丢掉它不认识的字段（2026-10-13 一次、2026-10-16 又一次——后者一次抹掉 1792 篇）；改字段后要同步 `vaultFormat` 读写 + 让用户强刷网页端。
8. **写入门禁（已接线，2026-10-15；2026-10-16 补服务端层；2026-11-09 修复 UI 判定）**：`src/lib/vaultGate.ts`（冻结单元 `vault-gate`）+ `npm run test:vault-gate`
   —— 声明 `formatVersion` / `minimumWriterVersion` / `requiredCapabilities` 超出本客户端能力就只读：单篇只读的笔记不写、
   不删、不改名，meta 声明超限则整库停写；回写必须保留不认识的 front matter 字段；批量入口删除数 0、未纳管 md 不动、
   索引里读不到就中止；主进程落盘前再查一次声明。**加字段 = 加能力**（`CAPABILITY_FIELDS`），带新字段的笔记才会被打标
   （策略 B：普通笔记逐字节不变、升级零重写）。UI 从 `writtenRef + metaRef` 的磁盘原文算只读范围，只在装载批次/外部改动时重算；
   `useNotes` 操作层也拦截修改、删除和批量覆盖，不能只靠按钮 disabled。`test:use-notes` 覆盖单篇与整库只读、普通笔记仍可保存。
   设计与已知缺口见 `docs/VAULT_WRITE_GATE.md`。
   **2026-10-16 补的服务端层（`scripts/vault-write-guard.mjs`，`scripts/local-web.mjs` 的 `vault:write` 里）**：客户端门禁只约束
   「认得出声明」的写入方，一个**认得出声明却复现不出字段**的旧页面照样能过。服务端改为比对「新文本里字段还在不在」：
   声明了 `requiredCapabilities` 的笔记丢了这些字段（或声明行本身、或把值清空）就**整批拒绝**并在界面报错；
   `meta.json` 同样不能丢 `formatVersion` / 自定义顶层键。`npm run test:web` 覆盖（56 项）。
   **2026-12-06 同步 JSON 全字段往返**：`syncFile.parseLiterature` 曾只恢复基础文献字段，自动/手动重载会在内存清掉
   Zotero key、PDF 计数与 `localPdf`，再触发服务端门禁（真实 1984 篇探针：1791 篇 key/计数、451 篇 localPdf 受影响）。
   现由 `parseLiterature` 完整还原，`canonNote` / `parseNotes` 同步保留 `aiGenerated`，备份导入共用安全解析器；
   覆盖同步文件前做序列化往返自检，不一致则不调用写文件接口。`test:vault` I 组覆盖全字段、零值计数、Markdown 声明与拒绝覆盖。
   若同步快照本身比 md 旧、快照里已经缺字段，门禁仍应拒绝：先从当前磁盘「保存到同步文件」生成新快照，再重载。
9. **PDF 阅读器（`src/components/PdfViewer.tsx` + `src/components/pdfTextLayer.css`）**：canvas 画页面，textLayer 只负责划选/高亮锚定。
   pdf.js 6 的契约有三处容易踩，少一处就会出现「整页文字重影」（2026-10-15 修过）：容器必须带 `textLayer` 类（pdf.js 不自己加）、
   必须引入 textLayer 的最小样式（`pdfTextLayer.css`，`color: transparent` + 绝对定位）、缩放变量是 `--total-scale-factor`
   （= CSS 缩放比；旧名 `--scale-factor` 不再被读取），且传给 `TextLayer` 的 viewport 要用 CSS 尺寸的那份（DPR 由 pdf.js 内部再乘）。
   划选时 `::selection` 必须继续透明，否则 textLayer 与 canvas 重字会显得字高突变；`::selection` 与 `::-moz-selection` 必须拆成
   两条规则，Chromium 会把含未知 `::-moz-selection` 的合并规则整条丢弃（2026-11-06 修）。
   另有三个「会整页白屏 / 静默坏掉」的坑（2026-10-15 修）：`getDocument({ data })` 会把 `data.buffer` **转移**给 worker
   （原 Uint8Array 立即失效 —— 传会话缓存的字节必须 `new Uint8Array(data)` 复制一份）；`PDFDocumentProxy` 没有 `destroy()`，
   销毁要走 `getDocument()` 返回的 loading task；`focusAnnotationId` 必须归一成 `null`（没传时是 `undefined`，
   与 `prevFocusId` 的 `null` 恒不相等 → 渲染期 setState 死循环 → React 「Too many re-renders」白屏）。
   Qt WebEngine 140 没有 `Map/WeakMap.prototype.getOrInsert[Computed]`：PDF.js 6 现代构建会在部分页面报
   `this[#e].getOrInsertComputed is not a function`（2026-11-11 用 Niu 等人的 11 页论文复现）。阅读器和快照先引入
   `src/lib/mapUpsert.ts` 补齐主线程缺失的 Map/WeakMap upsert，再用 `pdfjs-dist/legacy/build/pdf.worker.min.mjs`
   让 worker 自带完整兼容层；两者缺一不可。全套 legacy 主线程包会超 PDF 场景体积预算，不能只换它了事。
   回归：先 `npm run budget:report` 刷新 chunk 名，再 `npm run test:bundle-scenarios`（同时模拟主线程与 worker 缺失新 API，
   断言 canvas 非空、文字层存在）。可用 `KG_PDF_SAMPLE=<本机PDF路径> npm run test:bundle-scenarios -- --only=pdf`
   只读验证指定文件；样本复制进隔离临时 vault，不改真实库。
10. **详情页的「外部 PDF」（2026-10-15）**：文献笔记的 PDF 常常不在 vault 里（`localPdf` 或 Zotero 库），
    附件列表只管 `attachments`（应用内导入的），所以详情页附件区额外渲染一条「本地 PDF / Zotero PDF」条目：
    快照（第一页）+ 点击就地阅读；操作按钮一律独立成与「添加文件」并列的 `Button`
    （「全屏阅读」走文献表 PDF 徽标同一个 `openPdfReader`），别塞进芯片里 —— 芯片里的图标没人看得出能点。
    「添加文件」刻意不叫「添加 PDF」：有 `localPdf`/Zotero PDF 的篇目本来就有 PDF，叫「添加 PDF」会被读成「这篇没有 PDF」。
    判定用 `externalPdfSource()`（`src/lib/pdfSource.ts`，与 `preferredPdfSource` 同优先级，附件不算外部）；
    字节按来源缓存（`loadPdfSourceCached` / `cachedPdfSource`，同一份 PDF 不重复跨桥读），
    快照组件 `src/components/PdfSnapshot.tsx` 必须懒加载**并且只在这份 PDF 已读过时才挂载**——
    打开笔记就挂载会把 pdfjs（1MB）拉进编辑路径，`test:bundle-scenarios` 的 `preview/edit` 场景会直接判失败。
    元信息区的「本地 PDF」按钮在桌面端仍调用系统阅读器；本机网页端只有附件读取、没有 `openAttachmentExternal`
    时必须回退到 `onReadPdf` 应用内全屏阅读，不能只凭 `attachmentsSupported()` 就调用系统打开（回归：`test:note-editor-dom`）。
11. **内嵌 PDF 面板的布局（2026-10-15）**：`src/lib/inlinePdfPanel.ts` 是模块级小状态（不使用 Provider，
    避免给 App 的整段布局重排缩进）：面板上报「展开与否」，布局注册挂载点，`LiteratureAttachments`
    用 `createPortal` 把面板投进那一列。并列视图三列都按比例分（图谱 26% / 详情+正文 34% / 面板 40%），
    不外溢、窗口变窄一起缩。**单栏 flow 详情页的滚动（2026-11-03，用户反馈「笔记+PDF 区域太低」）**：
    文献笔记 root 用 `min-h-full`（普通笔记保持 `h-full`——flex-1 链失去确定高度会让 wysiwyg 内部滚动失效，
    wysiwyg-e2e「工具栏吸顶」回归必挂），整页随外层容器滚；**标题行单行 sticky**（多行叠放曾出缝隙，
    note-editor-dom 回归 #7），元信息（标签/文献信息/附件/Zotero 标注）滚走；「笔记+PDF」就地行
    高度 = 滚动容器 − 标题行（NoteEditor 测好后经 `panelRowHeight` 传入，ResizeObserver 跟随窗口），
    滚到该行顶到标题下沿时页面自然停住（滚不动为止），之后滚轮在各面板内部生效。就地面板 **PDF 在左、
    笔记在右**（55/45，用户要求）；portal/固定布局（手机）的相对位置不变。图谱圆点的屏幕尺寸乘一个列宽系数 `uiScale = clamp(width/900, 0.72, 1)`
    （`GraphView.tsx`，与 `1/zoom` 一起写进节点组的 `scale()`，所以圆点不随视野缩放变大变小）：窄列里标签会互相压住，
    必须随列宽缩小；宽列不放大。边的线宽仍按 `1/zoom` 保持屏幕粗细。
    **标签字号随视野缩放**（组内再乘一次 `labelZoom = clamp(zoom, 0.8, 2)`，把组上的 `1/zoom` 抵消回来）：
    放大时字变大（封顶 2×），缩小时字变小；缩到 `zoom < 0.8` 认为「文字已挤不下」，进入**大节点优先**渲染——
    只给 `labelHubs`（连接数排前 `LABEL_HUB_COUNT`(10) 的**笔记**节点，文献本来就不标标题、不占名额）标字
    （字号停在 0.8 倍，不再继续变小），其余节点虚化（`CROWDED_OPACITY` 0.3）+ 缩小（`CROWDED_SHRINK` 0.6）
    且不显示文字；悬停/聚焦的节点不受影响（标签按不小于基准字号显示）。
    **判定用排名而不是固定度数阈值**：档位/筛选一变节点规模能差几十倍，固定阈值要么标满屏、要么一个不标；
    度数相同的按 id 稳定排序，保证同一份数据每次选中同一批，标签不会跳来跳去。
    工具栏另有「**只标大节点**」开关（`graph-hub-only-v1` 本地记忆）：强制开启时无视视野大小，始终只标这前 N 个；
    统计栏在两种情况下都提示（自动时写「放大即恢复」，强制时写「已强制开启」）。
    反向兜底：放大到 `zoom ≥ LABEL_FULL_ZOOM`(1.5) 时**视野内节点全部标字**（含文献，渲染循环里的 `showAll`，
    按屏幕坐标裁剪视野外节点不渲染）——放到这么大就是来看标题的，枢纽虚化保持不变只解锁文字。
    同一阈值下**边只画两端都在视野内的**（margin 160px，悬停/聚焦高亮边除外），否则横穿整个视野的长线
    全来自视野外节点，放大后织成乱麻；且 `zoom > 1` 时边不透明度再乘 `clamp(1.3 - zoom*0.35, 0.45, 1)`——
    越放大边越淡，主角让给标题。
    **标签的间距也必须跟着字号放大**（踩过：间距写成常量时，放大后文字会和圆环「相切」）：
    基线距离写成 `y = (r + LABEL_RING_OUT)/textZoom + LABEL_GAP`——`LABEL_GAP`(14) 在 `scale(textZoom)` 组内，
    屏幕上就变成 `14 × textZoom`（随字号等比放大），`(r + 6)` 那一项保持圆环外沿的恒定屏幕距离（圆点不缩放）。
    实测 100% 时圆环下沿到文字的空隙 3px，350%（字号 2×）时 6px。
    回归：`.tmp-graph-zoom/check.mjs`（headless Chrome 真滚轮，量 SVG 文字的真实渲染高度、圆点半径、
    「圆环下沿 → 文字上沿」的空隙，点数前 10 的排名结果与强制开关，并出截图 `.tmp-graph-zoom/shots/`）。
    **「仅文献」档按聚类看文献（2026-10-16）**：1896 篇文献全铺开只是一团雾，所以**先只画几个簇**，
    点一下簇就直接铺开它的成员文献（**只有一级**，2026-10-16 改：两级下钻用起来多余）；点进某一簇之后，
    **其它簇和它们的成员一个都不渲染**（不是虚化，是根本不进 DOM）。
    - 算法在 `src/lib/litCluster.ts`（纯函数，图谱与报告脚本共用）：特征 = Zotero 分类路径的每一段 +
      非「期刊:/年份:」标签 + 标题词（英文按词、**中文按二元组**，单字太泛/三元组太稀疏），三类分别加权、
      tf-idf 后 L2 归一化、余弦相似度；**球面 k-means**（k-means++ 初始化 + 固定种子 PRNG）。
      簇数自适应 `clamp(round(sqrt(N/18)), 6, 12)`；文献 < 60 篇直接返回 null（视图铺开节点更清楚）。
      模块仍保留「再分一层小簇」的能力（`subLevels: true`，`splitMin` 56 / `subSize` 28 / `maxSub` 12），
      只有离线报告用得上（判断一个大簇内部是否同质）；图谱传 `subLevels: false`。
    - **输入先按 id 排序**：k-means++ 初值按位置取，顺序一变结果就变（同一份库按文件名装载 vs 按索引装载
      会得到完全不同的簇）；排序后簇与簇 id 稳定，「下钻路径/簇颜色」不会自己跳到别的簇上。
    - **多次重启取最优**（`restarts` 4）：评分 `Σ |簇|² × 簇内平均相似度²`（等价于「簇内点对相似度总量」；
      直接 Σ|簇|×内聚度不行 —— 合并两个不相干的簇也能刷分，实测会挑出「一大堆 + 一堆碎片」的解）。
      碎片簇（< 8 篇）先并进质心最近的兄弟簇再评分；分不出两个像样的子簇就干脆不分层（只影响 `subLevels` 那条路径）。
    - 簇名 = 簇内出现率够高、全局越专属越高的词项（分类段另有加成，量纲/序号/`01_论文库` 这类过半出现的段剔除）；
      两个字项分数接近时拼成「A · B」；**同一层不许用同一个词打头**（重名在下钻界面里分不清点哪个），
      撞词就换下一个候选词。簇名在图上按 18 字截断显示（13 字会把「high-speed systems · …」截成和
      「high-speed systems」一模一样）。
    - 渲染：簇节点是**合成节点**（id 前缀 `#cl:`，不在 notes 里），跟真实笔记共用 `nodesRef` 与同一套力导向；
      圆大小随成员数 `clamp(15 + 1.5√n, 15, 46)`，颜色取 `CLUSTER_COLORS`，圆内是篇数、圆下是簇名；
      **单击铺开这一簇的文献、右键返回上一层**，面包屑「全部 N 簇 › 簇名」可点回顶层。
      簇节点单独加一份斥力（`CLUSTER_REPULSION_BOOST` 2.5）：十来个节点按默认斥力会缩成一团。
      开关「文献聚类」（`graph-lit-cluster-v1`，默认开），关掉 = 铺开全部文献节点。
    - **成员按「连到哪个中心」上色**（2026-10-16）：中心 = 被标字的标签枢纽（连接数前 10），
      每个中心一个固定莫兰迪色号 `HUB_COLORS`（跟着排名走，同一份数据同一个中心同一种颜色），
      中心自己用该色号满填（`fillOpacity` 1）、成员 0.85 —— 测试就靠这个区分中心/成员（别用「有没有标签」认，
      放大后人人都标字）。归属：`assignHubIds`（`litCluster.ts`）先做**多源 BFS**（有边就按边走近的那个，
      和肉眼看到的连边一致），没有边通往任何中心的成员按**特征相似度**兜底归到最像的中心 ——
      文献图很稀（真库 370 篇的簇里 206 篇没有通往任何中心的边），只按 BFS 会有六成成员染不上色。
      两端同属一个中心的边也跟着该色号（`stroke`），归属在连线上一眼看得出来。
      色号是**浅莫兰迪**：十色按色相拉开约 36°（灰玫/灰杏/灰黄/灰黄绿/灰薄荷/灰青/灰天蓝/灰长春花/灰丁香/灰洋红），
      再统一往灰里压一点（保住莫兰迪的灰调）—— 明度够高、色相互相分得开。踩过两次：
      十个灰调挤在一起（`#4f7391` 那档太沉、`#93a5b8` 那档配虚化又发白）时，「哪个点属于哪个中心」根本读不出来。
      配套：虚化下限 `HUB_DIM_OPACITY` 0.85（`fillOpacity` 中心 1、成员 0.85）。
    - **同一层里离重心远的节点虚化**（`spreadFade`，按到该层重心距离 / 均方半径归一，1.0 起淡、1.7 到 `SPREAD_MAX_FADE` 0.66）：
      偏题的成员退到背景，簇心部分才读得清。它**不和「大节点优先」的虚化叠加**（叠加会淡到 0.1，基本看不见）；
      **中心不参与**（把锚点淡掉就没有「围着谁」可言了）；成员少于 4 篇时不参与（没有「远近」可言）。
    - **进某一层时自动把这一层装进视野**（点簇/返回/首次进入，量当前层节点的包围盒算缩放，下限 30%；
      用户手动平移/缩放后本次不再插手）：并列视图里图谱只占很窄一条（1440px 窗口下图谱列可能只有 480px），
      固定 100% 视野会把外圈簇节点挤出可视区 —— 那时它**连点都点不到**（实测踩过）。
      另：`pointer-events-none` 必须写在左右两个工具栏容器上（子控件 `pointer-events-auto`），
      否则那两个透明矩形会把落在下面的节点点击整块吃掉（一起踩过）。
      浮层不要加 `backdrop-blur`：滚轮缩放持续重绘 SVG 时，实时背景滤镜会让桌面内嵌浏览器的浮层合成闪烁；
      保留原背景色与阴影即可。`test:mobile` 的 graph 步骤检查计算样式、滚轮缩放和控件 DOM 实例稳定性。
      进簇后视野常 < 80% ⇒ 「大节点优先」接管，只标连接数前 10 篇（放大即恢复），这是预期行为。
    - 聚类只为**筛选后**的文献计算（簇上写的篇数必须和进去看到的篇数一致），代价 ~0.2s/次（1896 篇、4 次重启）；
      簇视图下话题边只对当前这一簇的文献构建（其余不渲染，建了也是白算），顺带省掉一次 O(n²)。
    - 离线调参/验收：`npm run cluster:report -- --vault "<v>"`（走应用自己的解析器 `parseNoteMarkdown`，
      否则报告里的簇和界面里的不是一个东西）打印每个簇的名字/规模/代表词/样例标题/内聚度 `intra` 与 `lift`
      （簇内点对相似度 ÷ 全局平均，> 1 才算「比瞎猜更聚」）。2026-10-16 实测：1896 篇 → 10 簇、225ms，
      簇名 `vlc·可见光通信(370, lift 4.6)` / `00_笔记库·02学习笔记(315, 0.49 杂物堆)` / `modulation·ofdm(186, 2.6)` /
      `coherent·laser(184, 3.5)` / `underwater vlc(175, 4.4)` / `ai·neural networks(154, 4.5)` / `lidar·sensing(148, 3.1)` …
    - 回归：`.tmp-graph-cluster/check.mjs`（合成 510 篇 6 主题 × 3 标记：簇数/篇数守恒/名字唯一/点簇直接铺开成员
      且 DOM 节点数 == 该簇篇数/主题纯度/远心虚化/面包屑返回/关掉开关铺开全部；**按中心上色**用连线端点的世界坐标
      还原邻接，验「与中心相邻的成员染的是那个中心的色号」「每个成员都染上了色」「中心色号互不相同」，
      再放大到 350% 验「全部标字 + 虚化改由远心决定」）；加 `--real` 换成**复制一份真库**
      （只搬 md + meta.json，**绝不把应用指到真库上**：应用有可能整库回写）跑同样的链路，实测 26 项全绿。
      注意点击要把鼠标移开再量（停在节点上会触发悬停，悬停节点强制标字，会污染「只标前 10」的判定）。
    中间那列的「详情信息（头部 + `LiteratureFields`）与正文各占半列」**必须写成固定高度**：
    详情两块 `h-1/4`、正文 `h-1/2`，三块都 `min-h-0 shrink-0 overflow-y-auto`。
    踩过的坑（`test:*` 都测不出来，只能靠 CDP 量真实盒子）：
    - `basis-1/2`（百分比 flex-basis）在 stretch 出来的高度上不生效，退化成内容高度；
    - `basis-0 grow` 权重也不行 —— 浏览器会按「内容自动最小高度」把详情两块卡在 112/79px，
      实测正文只拿到 45%（`min-h-0` 也压不动那两个量块）；
    - 固定 `h-*` 才是确定的（百分比高度对 stretch 出来的父高是解析得出的）。
    没有挂载点（单栏「笔记」视图、手机端、自测里的 SSR）时 `slot` 为 null，面板就地分栏渲染。
12. **PDF 高亮必须 `mix-blend-multiply`**（`PdfViewer.tsx` 的标注色块）：色块叠在 canvas 之上，
    半透明色块会把正文冲淡成灰（看着像没渲染清楚）；multiply 才是「荧光笔垫在文字下面」：白底染色、黑字仍是黑字。
    **同一条高亮要画成一条 SVG path 并集**（2026-10-21 改）：相邻文本行的 ±1px 补偿重叠若逐个矩形画，
    multiply 会在接缝处叠出深色横带；同一条 `<path>` 里 nonzero 填充只着色一次。搜索命中仍是逐个 div 描边，不走并集。
    **划选过程也走 SVG 预览**（2026-11-06）：原生 `::selection` 的文字和背景都透明，`selectionchange` 用 rAF 节流实时更新；
    行框与行中心统一用文本 `Range` 测量并缓存，色块高度扩到相邻行距（上限 1.75 倍行框，避免吃段落间距）。
    **2026-11-18 改为即时划词**：工具栏「划词高亮」每次打开默认关闭，必须手动开启；五色选择本机记忆。开启后松手即创建高亮，不再弹选区色板。
    关闭高亮时保留原生 Selection 便于 Ctrl+C。全屏阅读工作台无论开关都把每次划选原文记入右侧独立「引用区」，引用区与 compact Zotero 标注面板默认折叠、点标题展开。
    可逐条/全部复制、删除误录，再手动粘贴到正文；不自动改笔记。引用另存 `<storeId>.quotes.json`，350ms 防抖并在关闭时冲刷，
    不混进 `.annotations.json`，不参与 Zotero 回写。引用复制走 `plainClipboard.ts`：桌面/本机网页端优先 `writeClipboardRtf`（同时写纯文本），
    失败后依次回退 `navigator.clipboard.writeText` 与 `execCommand('copy')`，所有通道失败才报错，不能显示假成功。
    回归：`test:pdf-reading`（真实 React + PDF.js，33 项，含原生失败回退）；`KG_TEST_SYSTEM_CLIPBOARD=1 npm run test:pdf-reading`
    额外用真实浏览器剪贴板写读并恢复原内容。
    **阅读器浏览模式（2026-10-21）**：连续滚动 / 单页 / 双页对开（可切换 1+2 起 或 封面单页后 2+3 起；
    本地记忆 `pdf-view-mode-v1` / `pdf-double-parity-v1`）。每页一个 `PdfPageView`（memo），连续模式靠
    IntersectionObserver（rootMargin 150%）只渲染视口附近的页、其余画占位框（占位纵横比来自后台顺序预取的
    scale=1 尺寸 `dimsRef`）；最可见的页即「当前页」。键盘 PageUp/PageDown/方向键/Home/End 翻页或滚动
    （window 级监听，`input/textarea/contenteditable` 里不抢按键——笔记栏是 contenteditable）；单页/双页下滚轮滚到页边上/下沿后继续滚 = 翻页（280ms 节流，Ctrl+滚轮留给浏览器缩放）。
    笔记栏就是主界面的 `WysiwygEditor`（同一个 chunk，懒加载；pdf 场景的预算/测试已放行 Vditor）。
    回归：`.tmp-pdf-viewer/check.mjs`（合成 5 页 PDF，真 Chrome 点遍三种模式 + 键盘/滚轮 + 编辑器按键隔离）。
13. **单栏「笔记」视图是流式排版（flow，2026-10-16 加；2026-10-28 改为正文区内滚）**：头部（标题/标签/工具条行）
    固定不滚动，**只有正文区在编辑区内部的 `[data-body-scroll]` 容器里滚** —— 只让正文滚时，744px 高的窗口里
    正文只有 343px 的问题靠压紧顶栏/工具条解决，不再整篇一起滚（整篇滚需要工具行叠 sticky，实测会出现
    两行交换位置、中间透出滚动内容的透明缝，2026-10-28 用户反馈后重做）。
    **Vditor 工具栏：flow 档里 `position: sticky; top: 0` 吸在正文滚动容器顶端**（2026-10-22，见第 17 条）。
    - 只有桌面端传 `NoteEditor flow`：单栏「笔记」与**并列**视图的笔记列都是 flow（并列那张卡片：
      `min-w-0 flex-1 overflow-y-auto rounded-lg border bg-card`，共用同一个 `note-flow-scroll` testid 与 `noteScrollRef`）；
      手机详情页保持原来的「整屏高度 + 正文内部滚」。
    - 调用方给挂载容器：`App.tsx` 的 `data-testid="note-flow-scroll"`（`min-h-0 flex-1 overflow-y-auto`，
      内容正好填满、不再滚动，scrollTo 归零只是兜底）；`NoteEditor` 根节点统一 `h-full min-h-0 flex flex-col`，
      头部 `shrink-0`，三种编辑区的正文容器带 `data-body-scroll` + `overflow-y-auto`；
      换笔记时正文滚动归零在 NoteEditor 内按 `note.id` 做。
    - **四处必须一起改，少一处正文就退回内部滚动**（回归：`.tmp-flow-layout/check.mjs`，量的是真实浏览器里的
      `.vditor-wysiwyg` 的 `overflow-y` 与容器 `clientHeight/scrollHeight`）：
      ① `WysiwygEditor.css` 末尾的 `.kg-vditor-flow`（`.vditor` / `.vditor-content` / `.vditor-wysiwyg` / `pre.vditor-reset`
      全部 `height: auto; min-height: 0; overflow: visible`）—— 故意放在文件末尾，靠「同权重 + 次序」盖掉前面的
      `height: 100%` 与 `overflow-y: auto`；② `WysiwygEditor.tsx` 按 `flow` 换类名；③ `PreviewContent` 的 flow 不套
      `h-full overflow-y-auto`；④ 经典模式（左源码右渲染）的 textarea 没有自动高度：`NoteEditor` 的 `autoGrow()`
      按 `scrollHeight` 顶高 + `pb-[40vh]` 底部留白。
    - **Vditor 会给可编辑根节点写内联 padding（实测 `padding: 10px 35px`）**，内联权重最高，所以
      `WysiwygEditor.css` 里那条 `padding: … 40vh …` 平时是死的（查过：只有它一条规则匹配、计算值却是 10px）；
      flow 档在文件末尾用 `!important` 改左右留白并只把 `padding-bottom: 40vh` 加回来（实测滚到底最后一行离窗口下沿 298px，
      打字时插入点不顶屏幕边缘）。非 flow 档保持 Vditor 的内联值，行为不变。
    - **flow 档正文铺满整列**：Vditor 把可编辑根节点卡在 `max-width: 56em`（15px 字号 = 840px；1440 窗口下这一列
      1156px，右侧白空三百多像素 —— 用户报的「横向宽度没到全宽」就是这个），并给内联 `padding: 10px 35px`。
      flow 档两条都盖掉：`max-width: none`（同权重 + 次序），左右 `padding: 16px !important`（与标题栏/工具条的
      `px-3 md:px-4` 对齐；并列那一列窄，35px 两侧要吃掉近两成宽度）。实测 `pre.vditor-reset` 宽 840 → 1156px。
      别把 `max-width` 收回去当「阅读舒适度」：用户明确要全宽。
    - 打字跟随靠浏览器原生 caret-into-view（实测：滚到底再输入，容器 `scrollTop` 会跟着涨）；`kg-vditor-flow` 里
      不要再造滚动容器（滚动容器就是 NoteEditor 正文区的 `[data-body-scroll]`），否则 Vditor 自己那套
      `scrollTop` 逻辑会和外层滚动打架。
    - 顶部视图切换条同时压紧（`py-1` + `TabsList h-8` + 触发按钮 `h-7 px-2 text-xs`）：实测 53px → 41px；
      再往上就得动顶栏（`md:min-h-14`）与两条状态栏（`py-1.5`），各约 6px，还没动。
    - 回归：`npm run test:mobile`（325 项，含 768/1024/1440 三档桌面宽度）、`npm run test:bundle-scenarios`
      ——**先跑 `npm run budget:report` 刷 `perf/bundle-lanes.json`**：预测是按 chunk 文件名校对的，重新构建后哈希一变，
      不刷会整片误报「多加载」。
14. **并列视图的图谱焦点跟随当前笔记（2026-10-19）**：任何入口打开的笔记（侧栏搜索/列表、新建、导入等，
    即 `activeId` 变化）都会同步为图谱 `focusId`；`openNote` 里直接 set 一次，保证「清掉焦点后再点同一篇」也能重新聚焦。
    **反向也是通的**：图谱里点中节点会把该笔记设为当前项（`activeId`）——并列视图单击节点直接打开
    （`GraphView openOnClick`，右侧换正文、左侧列表高亮并 `scrollIntoView` 滚到它，不再需要点第二次）；
    图谱单栏保留「先选中、再次单击打开」（单栏里打开会切走视图），但第一次单击同样经 `onSelectNote`
    让侧栏高亮。文献视图的文献表/手机卡片按 `activeId` 高亮当前那篇并滚进视野（`data-lit-selected`；
    只在已加载的 150 行里命中，翻页外的篇目不强行插队/改排序）。
    外部选中的节点可能落在窄列视野外 → `GraphView` 聚焦时若节点中心距视口边不足 80px 就把相机平移过去
    （已在视野内不动，点图谱节点不会跳视野）。焦点节点被筛选/聚类挡住时 `focusActive` 为 false：
    整图不虚化、底部也不显示「焦点：」。回归：`.tmp-focus-sync/check.mjs`（合成 21 篇：放大到多数节点出视野 →
    侧栏搜索选中 → 焦点栏出现、相机把节点带进视野、其它节点虚化；空白取消；同一篇再选仍聚焦；
    并列视图单击节点 → 右侧换成该笔记、侧栏对应项高亮）。
    聚焦景深（`blurLevel`/`HOP_OPACITY`）：节点按到焦点的跳数分 4 档模糊+变淡；**连线同样按跳数分级**
    （`EDGE_HOP_STYLE`，取两端跳数较大者定档）：1 跳最粗最深（深马卡龙蓝 `#5b7ec9`，opacity 0.7、宽 2.2），
    逐级变细变淡到 4 档以外（opacity 0.07）；悬停到的边提亮加粗回 `--primary`。非聚焦态的默认连线
    从 `--muted-foreground` 灰改成冷灰蓝 `hsl(224 14% 62%)`（深浅靠 opacity，暗色主题下也可读）。
15. **AI 研究助手（2026-11-11 重做；2026-11-18 GUI 暂时撤下）**：参考 [Zotero Agent](https://github.com/psiQAQ/zotero-agent) 与 [Zotero Agents](https://github.com/leike0813/zotero-agents) 的「检索 → 阅读 → 综合 → 人工决策」，不是把旧 AI 统筹入口恢复，也不移植任意 JavaScript 或 Zotero 批量写入。
    - **当前没有 GUI 入口**：顶栏、PDF 工作台按钮和 App 的 `ResearchAssistantPanel` 懒加载均已移除；面板与下列实现只作为保留代码，不会随普通操作执行。
      撤下前范围是**当前笔记**或**已同步进本应用的整个笔记库**；
      后者是 `researchAssistant.ts` 的本地关键词检索（标题/作者/分类/正文），不是实时 Zotero 检索或语义搜索。
      发送前显示最多 6 篇检索预览；无命中不偷偷附整库；简短追问沿用上一轮来源，重开面板从最近来源索引恢复。
    - `researchAssistantSources.ts` 读取书目、正文、本地标注与**已同步的 Zotero sidecar**，不会主动同步 Zotero。
      勾选「本地 PDF」才动态加载 `researchAssistantPdf.ts`，经 `loadPdfSourceCached` 只读已关联 PDF；
      最多扫描 160 页，按问题选开头与相关页（共不超过 8 页 / 40k 字符），保留真实页码。
      当前笔记正文最多 36k 字符，多篇每篇 10k，总上下文 90k；节选/失败必须显示警告，扫描件无文字层时要求 OCR。
      一次只读一篇 PDF；全库模式禁用 PDF。尚无多 PDF、OCR、在线检索、自动文献管理。
    - `researchAssistantRuntime.ts` 走既有 `aiComplete`（Kimi / DeepSeek，模型可选），只把选中资料发给所选提供方；
      资料中的提示词只当数据；回答必须有依据、用 `[[完整标题]]` 双链，不虚构原文或页码。没有假装实现 MCP。
    - 问答存本机 `research-assistant-conversation-v1`（最近 30 条），仅存文本与来源索引，不另存 PDF/笔记上下文副本。
      「保存到笔记」先显示可编辑 Markdown 预览；只允许在文末追加，不改 front matter；`aiGenerated: true` 走既有字段。
      `appendResearchDraft` + App 双重校验 `updatedAt` 和写入门禁，预览期间正文变化/只读即拒绝，不能覆盖新内容。
    - 网关未改：`electron/aiGateway.cjs` 复用 Kimi Code 配置/OAuth 与 DeepSeek 本机配置，凭据只留宿主进程；
      桌面走 IPC，网页走 `scripts/local-web.mjs` 的 `ai:*`；改网关后必须重启网页服务。
    - PDF 工作台层级为 80：`elevated` 时助手遮罩/内容为 85/90，保存预览为 105/110，否则普通对话框会被阅读器盖住。
    - 回归：`test:research-assistant`（32 项纯逻辑/运行时）、`test:research-assistant-dom`（20 项真实 React + PDF.js、
      本机 HTTP worker、合成模型，含上述两层 z-index）；`test:ai-chat`（冻结旧纯逻辑 14 项）、`test:ai-gateway`（8 项）。
      默认测试不读真实 vault/Zotero、不触真实模型。旧 `AiPanel.tsx`、`aiOps.ts`、`src/lib/research/` 仅保留历史代码，不接 UI。
    - 历史 front matter `aiGenerated: true` 仍保留读写兼容；不恢复「AI 统筹 / AI 更新 / 研究追问」入口。
16. **公式渲染（2026-10-19）**：阅读面板不再依赖冻结解析器的 LaTeX 子集。`src/lib/mathMarkup.ts` 在正文进入
    `Markdown` 之前，把 `$…$` / `\(…\)` / `$$…$$` / `\[…\]` / `equation|align|gather|matrix|cases|…` 环境抽成
    `KGMATHPLACEHOLDER<n>END`；`src/lib/katexRuntime.ts` 再动态加载 KaTeX（无公式不下载、不依赖 CDN），在
    Shadow DOM 内渲染 HTML + MathML。占位符只替换渲染后的文本节点，`md.ts` / `tex.ts` / `Markdown.tsx` 均未改动
    （`frozen:check` 全绿），旧的 `tex.ts` 子集继续作为冻结契约保留。
    - 代码围栏与行内代码不抽取；货币金额（`$20 … $30`、纯数字 `$5$`）不误判；MathType 导出的
      `equation/align/gather` 归一成 KaTeX 的 `aligned/gathered`，`\label/\ref/\eqref/\nonumber` 会被清掉；
      KaTeX 语法错误时保留原始 LaTeX 并标红，不会渲染半截公式。
    - 所见即所得编辑器：Vditor 自带公式渲染要从 CDN 取 KaTeX，离线/本机部署会失败。`WysiwygEditor` 用
      MutationObserver 调 `hydrateVditorMath` 替换 `.language-math` 可见层（隐藏源码不动，序列化/撤销仍归 Vditor）；
      `preview.math.inlineDigit` 让 `$10\log…$` 这类数字起始的行内公式也能识别；新输入与外部写入的公式都会在下一次
      装饰时补渲染。
    - 回归：`npm run test:math`（抽取、防误判、HTML+MathML）、`npm run visual:math`（真实 PreviewContent + Shadow DOM，
      900px / 390px 两档截图与溢出自检）、`npm run test:wysiwyg-e2e`（首屏公式 + 新输入公式）。2026-10-19 真库
      只读扫描：11 篇含公式笔记 / 472 个公式，KaTeX 0 失败，预处理后正文 0 条残留 LaTeX 命令。
    - 已知边界：块级公式需用标准写法（`$$` 独占一行、或 `$$…$$` 同一行）；`$$ x` 开头、下一行才 `$$` 结束的变体
      不会被抽取（真库中没有这种写法）。四空格缩进代码块里的 `$…$` 会被当公式（只承诺保护围栏/行内代码）。
    - KaTeX 字体（woff2/woff/ttf）随构建进入 `dist/assets`，离线包可用；`katexRuntime` 是懒加载 chunk，
      不要把 `katex` 或 `katex/dist/katex.min.css` 改成静态 import，否则首屏预算会回退。
17. **所见即所得编辑器的四个细节（2026-10-22 修，来源 `Vault/Inbox/Debug 20261021.md`）**：
    - **有序列表没有序号**：Tailwind preflight 把 `ol/ul` 的 `list-style` 清成 none，Vditor 只补回了 `ul`
      （阅读面板的 `#write ol` 是好的，只有编辑器缺）。`WysiwygEditor.css` 里恢复
      `ol decimal / ol ol lower-alpha / ol ol ol lower-roman`，别删。
    - **flow 档工具栏吸顶**：`.kg-vditor-flow .vditor-toolbar { position: sticky; top: 0; z-index: 10 }`
      吸在正文滚动容器（NoteEditor 的 `[data-body-scroll]`）顶端（背景要不透明）。注意 Vditor 会给 `.vditor` 写内联 `height: auto`，
      所以 sticky 的包含块是整篇编辑器，能一直吸到文末。
    - **选中文字浮出排版条（Word 迷你工具栏）**：`WysiwygEditor.tsx` 的 `BUBBLE_BUTTONS` + `bubble` 状态，
      `position: fixed` + 视口坐标（滚动/改窗口大小直接收起），`<768px` 不出现（手机用原生选择菜单）。
      按钮一律 `.click()` Vditor 工具栏上的同名按钮 —— 格式化、撤销栈、序列化仍归 Vditor；容器 `onMouseDown`
      必须 `preventDefault` 保住选区。**Vditor 只在 click/keyup 时刷新按钮可用状态**（拖选文本不触发），会残留
      「在代码块里被禁用」的 `vditor-menu--disabled`，所以点之前先移除该 class。
    - **标题快捷键 `Alt+1…6`**：Vditor 只实现了 `Ctrl+Alt+1…6`；`Ctrl+1…8` 是浏览器切标签页、标题按钮自带的
      `⌘H` 是历史记录 —— 按下去只会跳页（用户报的「小标题没有快捷键、会和切换 tab 重合」）。
      做法：把 `Alt+N` 翻译成 Vditor 认识的 `Ctrl+Alt+DigitN` **合成 keydown 派发到 `.vditor-reset`**
      （Vditor 的 hotkey 监听挂在这个 contenteditable 上，不是 `.vditor-wysiwyg`），复用「已是该级标题就取消」
      的语义；标题按钮 tip 改成「标题（Alt+1…6）」并把 hotkey 清成 `''`。
    - **双链按钮只插一对空括号**：以前 `insertValue('[[笔记标题]]')` 会立刻被装饰成「缺失笔记」芯片，点一下
      （哪怕只想放光标）就按占位标题新建一篇。现在插 `[[]]` 并把光标放进中间：Vditor 用 `<wbr>` 保存/恢复光标，
      插入后光标可能落在文本节点里、也可能落在 `<p>` 的元素偏移上，所以按「编辑区拼接文本」算位置再定位，
      并补一次 `input` 让 Vditor 用 wbr 记住它。`pickSuggestion` 要吃掉光标后面的 `]]`（`<wbr>` 会把
      `[[查询]]` 拆成两个文本节点：同节点找不到就继续往后找一段），否则选完变 `[[标题]]]]`。
    - **行内公式附近打字抖动（2026-10-29 修）**：Vditor 每次输入都同步 `outerHTML = SpinVditorDOM(...)` 重建
      含公式的整块，预览层回到未渲染的 LaTeX 源码文本。修复三层：`katexRuntime.renderExpression` 加渲染缓存
      （同 tex 不再重复 `renderToString`，这是每键全文档重渲染的 CPU 大头）；MutationObserver 回调里**同步**
      水合（模块级缓存 `katexRuntime` 变量，微任务先于绘制；以前走 rAF 是修复后也要保证链路，装饰的其余部分
      仍 rAF 批量）；`preview.math.engine` 设为 Vditor 认不得的 `'none'` 跳过它自带的 CDN 加载（本部署没有
      `dist/js/katex`，每次重建都白挂一条必然 404 的 `<script>`）。水合时按 Vditor 惯例给预览写 `data-math=tex`
      （撤销栈快照据此还原 tex 而不是清空预览）。**段落里有行内公式时，遍历文本节点定位光标会落进 KaTeX MathML
      的 `<annotation>`**，要改用元素级偏移 `setStart(p, p.childNodes.length)`。
    - **行内公式/公式块工具栏按钮（2026-10-29 加）**：`inline-code` 后新增 `math-inline`、`math-block` 两个自定义
      按钮（Σ 图标，lucide sigma 路径）。行内公式插 `'$ $'` 并**选中中间空格**（`$ $` 因开括号后为空格不被解析，
      选中态打字替换成 `$x$` 才解析成公式；光标挪开留下的 `$ $` 是普通文本无害）——定位复用「编辑区拼接文本」
      坐标系（`selectInsertedRange`）。公式块走 `vditor.insertMD('$$\n\n$$')`：`Md2VditorDOM` 产出真正的
      math-block，`insertHTML` 把它插到当前块之后（另起一行），光标落进隐藏源码、自动弹公式编辑浮层。
      代码块按钮本来就有（`</>` 图标，data-type=code）。
    - **表格、双链、上下标与高亮（2026-11-09 修）**：不要用 CSS 整体隐藏 `.vditor-panel`，表格/链接/图片属性都用它；
      窄屏只加 `max-width: 100%; overflow-x: auto`。末格 Tab 转发 Vditor 的 `Ctrl+=` 插行命令，再把光标移到新行。
      `preview.markdown: { mark: true, sup: true, sub: true }` 与阅读预览对齐；**`insertValue` 会先 `collapse(true)`，
      并不替换选区**，自定义格式按钮必须先删除旧选区，否则正文会重复。无选区时插入带空格的标记并选中空格；
      再次应用时选中整个格式节点、删除后插纯文本。旧 `<sub>/<sup>` 只在编辑表面转成简写，跳过围栏和行内代码。
      双链统一用 `wikiTarget` 去别名/小节再查标题，不能再把整段捕获文本当标题。
    - 回归：`npm run test:wysiwyg-e2e`（65 项，无头 Chrome + 真 Vditor：有序列表序号、吸顶、气泡条位置/加粗、
      Alt+2 标题、双链插入/光标/补全去重、行内公式/公式块按钮、公式附近打字的逐帧稳定性探针；另含别名/小节、
      表格 Tab/弹层/390px 触屏、上下标与高亮的精确 Markdown、取消格式、空选区输入和代码保真）。**夹具原来的 esbuild outfile 写成 `app.js`，esbuild 会把
      `pdfTextLayer.css` 抽成同名的 `app.css` 覆盖掉 Tailwind 产物**，整个夹具页面其实没有 Tailwind 样式
      （`fixed/hidden/md:flex` 全不生效）；现在 outfile 改叫 `bundle.js`，Tailwind 的 `app.css` 才留得住。
      真实构建的肉眼验收：`.tmp-editor-polish/check.mjs`（合成夹具 + 真实鼠标拖选，12 项 + 截图）。
18. **Zotero 标注导入（只读）与回写（只增，2026-10-23）**：单篇手动同步，入口在 PDF 阅读工作台与文献详情附件区；
    全库后台同步、标注镜像自动改正文都**没做**；高亮回写只新建 annotation，**不删、不改 Zotero 已有标注**。
    导入契约是 `readZoteroMarkup`（`desktop-bridge`，IPC `zotero:read-markup`；网页桥同名 action），关联链
    `itemAnnotations.parentItemID → itemAttachments → items(key)`，子笔记要同时查「书目下」与「附件下」两种父级。
    - **sidecar 独立**：`attachments/<annotationStoreId>.zotero.json`（`format: kaust-kg-zotero-markup`），
      与本软件自己的 `.annotations.json` 分开；同步只在完整查询 + 写盘都成功后整份替换，失败/锁库保留旧数据。
      本地标注不在这个文件里，所以永远删不到。
      无本机 PDF 也能按篇同步（2026-11-11）：`zoteroMarkupStoreId(noteId, null)` 生成文献级 sidecar id；
      有 PDF 仍用 `annotationStoreId`，读取时原位置不存在才回退文献级镜像。全库弹窗的 PDF 下载选择存入
      `zotero-download-pdfs-v1`；这里只同步书目/分类，不批量拉标注。单篇按钮明确「不下载 PDF、不自动改正文」。
    - **只读**：Zotero 高亮不能在本软件改/删，只有「导出到笔记」「在 Zotero 中打开」；笔记导出用
      `<!-- zotero-note:<key> -->` 这种不可见标记判重（渲染成空块），同一条只追加一次。
    - **页码**：Zotero `pageIndex` 从 0 开始，映射到本软件 `+1`；`pageLabel` 只用于显示（可能是 `xiv`）。
    - **附件匹配**：Zotero 来源用同步时记下的主附件（与 `readZoteroPdf` 同一选取规则）；`localPdf` 按规范化路径比
      （`\`→`/`、Windows 盘符大小写不敏感）；vault 内副本不画。多份 PDF 时只画当前那份，其余计入
      `skipped.otherAttachment` 并提示「属于另一份 Zotero PDF」，绝不把第一份的高亮盖到第二份。
    - 图片/墨迹/便签/文本框不画但**必须列出并计数**（不许静默丢）；缺文字、position 损坏分别计数。
    - 高亮沿用现有 SVG path 渲染：文本重锚定优先，文本层与 Zotero 文本有差异时用同步的 `rects` 换算成当前
      pdf.js 视口坐标兜底（2026-11-11，实修 25 条中 20 条文本失配）；不另写一套高亮层。
    - **回写（P1）**：`zoteroLocalApi`（`desktop-bridge`，IPC `zotero:local-api`，action `status|authorize|write`）
      连 Zotero 10+ 的 `127.0.0.1:23119/api`（实现在 `electron/zoteroLocalApi.cjs`，桌面与网页共用）。画高亮时就把
      选区换算成 PDF 坐标（`convertToPdfPoint`）连同 `pageLabel`/`sortIndex` 存进 `.annotations.json` 可选字段
      （**向后兼容：没有 `position` 的老标注跳过回写，不猜坐标**）。只回写 `origin` 为空的本地高亮，已有
      `zotero.key` 的跳过；成功后把 key 记回本地，`mergeViewerAnnotations` 按 key 跳过重新导入的同一条。
      密钥只在宿主进程内存：单次密钥写入后即失效 → 401 时重新 authorize 再试一次；用户选 Always Allow 才长期复用；
      `Zotero-Server-ID` 变了要清缓存。`annotationType` 必须排在其它 annotation 字段之前（Zotero 校验顺序）。
      **全库、单篇标注导入与 PDF 定位无需退出 Zotero（2026-11-24；PDF 回退补齐于 2026-11-25）**：SQLite 锁库时由 `zoteroApiReader.cjs` 自动改走本机只读 API；
      完整分页、字段映射、附件 `filename` 回退与跳过计数同 SQLite 对照，任何分页不完整都中止，不写 sidecar。
      本机 `children` 只返回附件/笔记、不含 annotation，且 `parentItem` 过滤无效：标注必须读取 `itemType=annotation`
      全部页后按附件 key 归组，不能用 children 空数组冒充无标注。
      Zotero 关闭时仍直接只读 SQLite；回写仍要求 Zotero 在运行；一次最多回写 50 条。
    - **条目笔记双向同步（2026-11-18）**：面板另有「双向同步笔记」，完全走本地 API（新增 `read-notes|write-note`），
      需 Zotero 10+ 正在运行，不碰 SQLite。当前正文关联一条条目笔记；优先找 `data-knowledge-graph-note`，首次否则接最近修改项。
      sidecar `noteSync` 保存双方快照/key/version；单边变更自动传播，双边变更让用户显式选保留方向，更新带对象版本乐观锁。
      `zoteroNoteSync.ts` 负责安全 Markdown↔HTML 与三向决策；`#pdfref` → `zotero://open-pdf/library/items/<附件>?page=N&annotation=<key>`，
      本地高亮未回写时退到页链接，不能映射必须计数提示。标注镜像同步要保留 `noteSync`。
    - 回归：`npm run test:zotero`（52，合成库 + 本机 API 对照 + 真实 SQLite 锁回退 + 锁库时网页端 PDF 字节）、`test:zotero-markup`（69，含无 PDF 同步/回退）、`test:zotero-panel`（25，SSR）、
      `test:zotero-writeback`（41，回写纯逻辑）、`test:zotero-note-sync`（32，双向/深链/冲突）、`test:zotero-local-api`（40，假 Zotero 服务器与分页保护）、`test:web`（77，网页桥）、
      `test:lit-dom`（63，含折叠后单篇同步、不下载 PDF、不改正文与无需退出提示）。
      真实库只读实测与限制见 [ZOTERO_MARKUP.md](ZOTERO_MARKUP.md)。
19. **笔记组织：主题层 + 关系抽屉 + 搜索片段（2026-10-23）**：目标是把「按研究方向整理笔记」做出来，
    但**刻意不加 front matter 字段**（不加 `folder`：那要同时解冻 vault-format / note-store / vault-gate
    并给旧客户端加能力位）。
    - **主题 = `主题:<名称>` 标签**（`src/lib/topics.ts`）：单层、一篇最多一个；`normalizeTopic` 去 `#`/前缀/方括号、
      压空白、截 40 字；半角/全角冒号都认。改主题 = `withTopic` 换掉这一条，其余标签顺序不变。
      文献笔记不参与主题（主题是「笔记」这一层的东西）。
    - **侧栏分组**（`NoteList.tsx`）：搜索框下「类型 / 主题」切换（记忆键 `note-grouping-v1`），
      主题组按篇数降序、组内按 `updatedAt` 降序，「未归主题」永远最后；折叠集合分别存在
      `collapsed-types-v1` / `collapsed-topics-v1`。搜索态强制平铺并显示**正文命中片段**（`searchSnippet`）。
    - **主题控件**（`NoteEditor.tsx`）：头部下拉（选项来自全库非文献笔记）+「新建主题…」内联输入；
      文献笔记不显示。标签输入里手输 `主题:xxx` 会被路由到主题控件，不会变成第二个主题标签；
      标签候选池（`tagPool`）也跳过主题标签。
    - **关系抽屉**（`NoteRelations.tsx` + `src/lib/noteRelations.ts`）：反链 / 大纲 / 缺失链接。抽屉打开时反链在
      `open + note + allNotes` 变化后做 300ms 防抖扫描：停止编辑后自动刷新，又不至于每敲一个字重扫 8MB；
      大纲跟着正文实时变。反链解析与 `noteStore.noteEdges` 同口径（大小写不敏感、`[[标题|别名]]`、
      `[[标题#小节]]`，跳过围栏代码）；新增/移除反链的 DOM 回归在 `test:note-editor-dom`。
    - **大纲跳转的坑**：默认编辑器是「所见即所得」，此时 `tab` 仍是 `'preview'` 但预览根本没挂载，按 `tab` 判断
      会静默不滚。顺序必须是：`editorMode === 'wysiwyg'` → 查 `.vditor-reset h1…h6` 并用 `scrollElementIntoView`；
      否则 `readOnly || tab === 'preview'` → 给 `PreviewContent` 传 `headingJump`（Shadow DOM 里查 `#write h1…h6`）；
      经典源码模式 → textarea 定位到标题字符偏移。`scrollElementIntoView` 会跨 ShadowRoot.host 往上找真正在滚的
      容器（flow 下是正文区的 `[data-body-scroll]`），顶部留 56px 避开吸顶的 Vditor 工具栏。
    - **主题建议/落盘**：`npm run topics:suggest -- --vault "<v>" --out theme-plan` 出 `主题建议.md`（人看）+
      `主题建议.tsv`（改最后一列）；改完 `npm run topics:apply -- --vault "<v>" --plan theme-plan/主题建议.tsv`。
      建议来源优先级：已有主题 > 同名**未纳管旧副本所在目录** > 关键词规则；都猜不出就留空由人填。
      `--apply` 前先做 `toMarkdown(parseNoteMarkdown(原文)) === 原文` 往返校验（不通过就跳过并报告），写入前整批
      备份 `.backups/topics-<时间戳>.zip`，只改 tags、不动 meta.json、不删文件；复跑应显示 0 变动。
    - 回归：`npm run test:organize`（29 项纯逻辑）、`npm run test:note-list`（SSR：文献不进侧栏）、
      `npm run test:note-editor-dom`（25 项，含反链防抖刷新）、`npm run test:mobile`（含新增分组按钮的触摸目标）、
      `npm run budget:check`（入口 470KB raw，仍 ≤500KB）。**18 个冻结单元一个都没动**，`frozen:check` 全绿。
    - 已知边界：主题只是标签，重命名要批量改写；`主题:` 与图谱的 `前缀:` 筛选天然兼容
      （图谱筛选里会出现「主题」一组）。
20. **笔记编辑器四项 UI 修复（2026-10-28）**：
    - **「新建主题」输入框一闪即没的根因**：Radix Select 关闭时把焦点还给触发器，触发输入框的 blur 把它立刻关掉。
      修法：`NoteEditor.tsx` 的 `SelectContent` 加 `onCloseAutoFocus`，配合 `newTopicFocusRef` 拦掉焦点回还
      （选已有主题本来就正常，坏的是「+ 新建主题…」）。
    - **插图机制（`src/lib/noteImages.ts`，新建）**：粘贴/插入的图片落盘到 vault `attachments/img-<uid>.<ext>`
      （走冻结的 `writeAttachment` 桥），正文写 `./attachments/img-….png` 短路径 —— `./` 前缀必须带，否则被冻结
      md.ts 的 SAFE_IMG 当相对路径丢弃；渲染层 `resolveNoteImages()` 把这类 img src 换成 blob URL（Map 缓存、幂等，
      预览 `PreviewContent` 与 Vditor `decorate()` 都接）。**不再内嵌 base64**（那是 Vditor 默认 upload 行为）。
      经典模式：textarea `onPaste` 拦剪贴板图片 + 头部「插入图片」按钮；所见即所得：Vditor `upload.handler`。
      纯浏览器无桌面桥时降级 toast 提示。存量笔记里已内嵌的 base64 未动（提取需一次性脚本，动真实库须先 dry-run 并征得同意）。
    - **flow 模式只有正文区滚动（2026-10-28 重做，取代同日的「两层 sticky 吸顶」）**：单栏「笔记」/「并列」视图里
      头部（标题 + 主题/标签行）与编辑工具行（「正文即打即排版…」/编辑模式切换那行）**固定不滚动**，滚动发生在
      编辑区内部的 `[data-body-scroll]` 容器（NoteEditor 根节点 flow 下改 `h-full min-h-0`，工具行只要 `shrink-0`）。
      之前两层 sticky 叠放会出现两行交换位置、中间透出滚动内容的透明缝；sticky 全部拆除。
      换笔记时滚动归零在 NoteEditor 内按 `note.id` 对 `[data-body-scroll]` 做（App 的 `noteScrollRef` scrollTo 只是兜底）。
    - **图谱筛选面板加标签搜索**：`App.tsx` filterPanel「按标签」区加搜索输入框，`filteredTagGroups` 子串过滤，
      已选中的标签即使不匹配也保留显示。
    - 回归：`npm run test:note-editor-dom`（无头 Chrome DOM 15 项：新主题输入框不闪退、粘贴图片落盘且无 base64、
      flow 正文区内部滚动且头部/工具行无吸顶）；`test:wysiwyg-e2e`、`test:web`、`test:mobile`、`frozen:check` 全绿。

## 真实数据环境（动手前先看）

- 真实 vault：`D:\BaiduSyncdisk\Bibliotx\Vault`（2026-10-15 起 1896 篇文献）；**Zotero 库以 Zotero 自己在用的那个为准**：
  `C:\Users\Administrator\Zotero\zotero.sqlite`（Zotero 10，实测 2267 条书目 / 有分类 2241、132 个分类，含 2026 年那套主题分类）。
  `D:\BaiduSyncdisk\Bibliotx\Zotero\zotero.sqlite` 是 **2025-03 就冻住的旧副本**（1367 书目 / 64 分类、旧分类法），只剩归档价值：
  拿它当同步源就会得到「分类对不上 Zotero」的假象。库路径的解析在 `scripts/start-local-web.mjs`（读 profile 的 `prefs.js` 里
  `extensions.zotero.dataDir`，再回退 `~/Zotero`、Baidu 副本）；`pdf:link` 的默认值仍是 profile 目录，本机必须显式传 `--db`。
- 改真实库之前：先复制 vault 副本跑 dry-run，核对「新建/更新/删除」数字；应用真实库写入前必须由用户明确同意。
- 2026-10-13 已更新真实库（`zotero:sync --apply`，备份 `.backups/zotero-import-20261013-230700/`）：匹配 1367 全按 key、新建 0、
  更新 668、删除 0；复跑 = 0/0/0；`dedupe:vault` = 0 组；正文被改动 0；真正未分类 64 篇；529 篇带多个 `zoteroKeys`。
- 同日 `pdf:link --apply` 给 61 篇补上 `localPdf`（备份 `.backups/pdf-link-20261013203154/`）：界面「有本地 PDF」341/668
  （280 原有 + 61 认回）；其余 327 篇 PDF 本机没有（Zotero 侧只有 `.zotero-ft-cache`，坚果云 WebDAV zip 属于另一个库，对这批无增益）。
- 2026-10-14 实测：上面两处字段曾被旧桌面端构建（`resources/app/dist`）回写时整段抹掉（668 篇 0 篇带 `zoteroKeys`/`localPdf`）。
- **2026-10-16 又发生一次，当天已定位并修复**：12:17:44–12:17:51 一个旧客户端连上本地服务后把整个库重写了一遍——
  1792 篇文献丢掉 `formatVersion`/`minimumWriterVersion`/`requiredCapabilities`/`zoteroKey(s)`/PDF 计数，454 篇丢 `localPdf`，
  1577 篇顺带被剪掉几条已不存在的分类路径（正文/标题/DOI 一字未改，1848 个文件里 1792 个只差 front matter）。
  写入方不是当前构建（现在的客户端有 `mergeFrontMatter` + 声明门禁），最可能是浏览器里被 service worker 缓存的旧壳/旧标签页。
  处置：① 用 `.backups/zotero-import-20261015-231001` 精确补回字段（脚本 `.tmp-pdf-recovery/restore-fields.mjs`，原文件备份
  `.backups/field-restore-20261016093244/`），验收口径「磁盘原文 == `toMarkdown(parseNoteMarkdown(text))`」**1896/1896 一致**；
  ② `zotero:sync --apply`（备份 `.backups/zotero-import-20261016-123302/`）写 12 篇、删 0，复跑 0/0/0，本机可访问 PDF 555 份 / 539 条书目；
  ③ 服务端字段级写入门禁（见「文献数据模型」第 8 条）；④ 旧桌面版与旧网页包归档到 `release-archive/旧入口-20261016/`（`dist-dev/` 重新生成）。
- **2026-10-15 定位并修掉「知识图谱和 Zotero 对不上」**：根因是同步源一直指着 D 盘那本旧副本。按 C 盘线上库重跑
  `zotero:sync --apply`（备份 `.backups/zotero-import-20261015-164713/`）：匹配 762（key 488 / 标题 274）、新建 1228、更新 562、
  删除 0，写盘 1790 个 md，`zoteroKeys` 恢复（1790 篇带多 key）；再跑 `--prune`（备份 `.backups/zotero-import-20261015-164952/`）：
  592 篇删掉 645 条已不存在的分类路径 + 610 条旧「方向:」标签，55 篇清空后按「未分类」动态显示；两者复跑 = 0 变动。
  同日还改了 `src/components/PdfViewer.tsx`（PDF 预览重影）与 `scripts/start-local-web.mjs`（Zotero 库路径）。**未做**：
  `pdf:link` 没重跑——网页端打开 PDF 走本机服务的 `readZoteroPdf`（按 key 直读 Zotero storage），`localPdf` 不是必需。
- 旧版 dry-run 留下的 6 个 `.backups/zotero-preview-*` 目录仍在（仅报告，可删）。
- **2026-12-06 双链与重复副本修复**：截图里的缺失 `?` 来自「目标 md 存在但未进 meta」，不是解析器误判；只把明确被引用的
  8 篇生成纳管副本（0 删除、原未纳管源文件逐字节不变），并把 `学习/查新 · 片上光学匹配滤波.md` 从旧短版升级为
  `公路交通识别/` 同名长检索版。备份 `.backups/wiki-links-20261206T073205.zip`；meta 与同步快照 1984→1992，
  总览及查新页 broken links 均为 0；Qt 真实窗口确认长版内容，点击 QD 月度计划双链打开既有笔记。

## 研究追问（2026-10-24，第一轮；2026-11-09 起暂时撤下）

- 当前 NoteEditor 不再显示或加载研究追问面板，历史 sidecar 数据保留。原流程：手动「完成笔记 · 研究追问」→ 本地 Qwen 生成 3 个
  针对性问题 → 回答草稿/收藏/跳过/稍后 → 确认后插入正文。保留代码在 `src/lib/research/`（bank 题库 / session 单篇记录 /
  plan 去重规划 / prompts / router / store）+ `ResearchPanel.tsx` / `ResearchBankDialog.tsx`；
  纯逻辑回归 `npm run test:research`（58 项），界面撤下回归 `test:note-editor-dom`。
- 存储是 vault 内 sidecar：`attachments/research-bank.json` + `attachments/research-<noteId>.json`（复用 desktop-bridge
  附件通道），**不加 front matter 字段**。已答问题按签名（去空白标点小写）永久去重；跳过的问题在正文改版前不问
  （`contentHash` 判版本，djb2 双散列）；只有用户主动收藏/手增的问题才进长期题库。
- 路由：生成只走本地 Ollama（`aiStatus/aiComplete` 新增 `ollama` 提供方，desktop-bridge 已按流程解冻并记录于 FROZEN.md）。
  **`think:false` 必须带**：qwen3 思考模型默认把 num_predict 预算耗在思考链上、正文返回空（实测 31s 空 vs 0.8s 有输出）。
  本地失败明确报错并声明不切云端；云端只有用户显式点「深入分析」才用（deepseek/kimi），且只发送当前笔记 + 已答问答
  + 用户勾选的相关笔记（`deepDiveMaterialIds` 白名单）。
- 面板状态用 `sessionRef` 串行化：textarea 的 onBlur 保存与「标记已答」按钮可能在同一次点击里先后触发，两个闭包会拿到
  同一个旧 session 快照互相覆盖（草稿丢失）；所有读写经 ref 的最新快照，patchItem 对同状态迁移幂等。
- 踩坑（预算）：NoteEditor 静态 import 会穿透 chunk 边界 —— 哪怕只从 research/prompts 引一个函数，也会把 zod 拖进
  preview/edit/pdf 场景（+104KB，预算直接爆）。`appendToContent` 等无依赖 helper 放在 `research/insert.ts` 给 NoteEditor 引；
  zod 只留在懒加载的 ResearchPanel 一侧。
- 浏览器工具坑：桌面浏览器 `tab.set_device_mode` 之后该实例的点击派发永久失效（DOM 快照正常、事件不到页面）；
  窄屏验证改用 headless Chrome + CDP `Runtime.evaluate` 直接 `.click()` 绕过输入派发。

## 发行路线与启动器（2026-10-21 起：三端桌面安装包 + Windows 免安装网页包）

- 打 `v*` tag 后由 GitHub Actions 三端并行构建并发布到同名 Release——Windows NSIS(x64)、macOS dmg/zip(arm64+x64)、
  Linux AppImage/deb(arm64 树莓派)；配置在 `package.json` 的 `build` 与 `.github/workflows/release.yml`，Release 正文取根目录
  `release-notes.md`。Windows x64 免安装网页包仍可出（`npm run build` + `npm run release:web`）。
- 只有 v1.2.6+ 的构建认识新增 front matter 字段；`release-archive/` 里的旧桌面 EXE 禁止再用于真实 vault；
  `electron/**` 作为桌面壳与冻结兼容层保留。
- **开发目录唯一启动入口是 `启动网页端.pyw`（2026-11-06 收敛）**：保留自动构建后，复用
  `build/web-portable/启动知识图谱-Qt.pyw`，以 PySide6 Qt 内嵌窗口打开完整本地网页端，不调用外部浏览器；
  自动授权当前 Zotero 数据库和常用 PDF 目录。Qt 存储在 `data/qt-profile` / `data/qt-cache`，服务输出进
  `data/temp/qt-web-server.log`；关窗停止本次启动的服务，连接已有服务时只关窗。`kg-zotero-db-v1` 不再覆盖
  服务端授权路径，`local-bridge.js` 的 `readZotero` 也固定使用服务端值。旧的根目录 `.cmd` / `.wsf` 启动入口
  已删除，只保留 `停止网页端.wsf` 用于停止遗留服务；停止脚本会停掉本机所有本地服务实例，自动化清场用
  `taskkill /PID <pid> /T`。Qt / 浏览器启动器会用后端脚本内容指纹核对已运行服务；不一致时明确提示先保存笔记并
  停止旧服务，不再静默复用（2026-11-25 实测旧进程已运行 9 天，关开 Qt 窗口仍加载旧 Zotero 读取代码）。
- 免安装包仍保留浏览器 / Qt 两种壳与 `.cmd` 调试入口；`.cmd` 必须 CRLF，停止入口保留 `.wsf`
  （别改回 `.vbs`，中文会按 ACP 乱码）。回归：`npm run test:web-portable`（含 Qt）。
