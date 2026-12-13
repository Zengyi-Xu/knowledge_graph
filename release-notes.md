KnowledgeGraph 1.2.8：Windows、macOS 与 Linux 桌面版。

## 本次更新

- **跨电脑同步保留完整文献**：普通笔记与文献笔记都包含在同步 JSON 中；文献正文、作者、期刊、DOI、Zotero 分类、
  Zotero key、附件 id、PDF 路径与数量、AI 来源标记均可逐字段往返。覆盖同步文件前增加序列化自检，
  发现字段丢失会拒绝写入，不再用不完整快照覆盖笔记库。
- **PDF 阅读与划词引用**：修复部分 PDF.js 渲染兼容问题；划词摘录自动进入可折叠引用区并保存，
  高亮须从工具栏手动开启，复制增加多通道回退。
- **Zotero 同步**：书目同步可选择是否下载 PDF；支持选中文献批量下载、单篇标注同步；
  Zotero 锁库时通过本机只读 API 访问，减少 database is locked 问题。
- **编辑器与双链**：补充表格增删行列、上下标操作；改进别名与小节双链、反向链接刷新。
- AI 助手入口暂时从 GUI 撤下，保留底层能力，避免干扰当前笔记工作流。

## 文献与 PDF 的同步边界

- `sync/notes.json` 包含全部普通笔记和文献笔记及其元数据，但不内嵌 PDF 二进制。
- 同步整个 Vault 时，文献的 `.md`、索引以及 `attachments/` 中由本应用下载的 PDF 会随文件夹一起同步。
- Zotero 自有附件仍由 Zotero 同步；`localPdf` 是本机绝对路径，Windows 路径在 Mac 上不会直接有效，
  Mac 可重新匹配本地 PDF 或从 Zotero 打开。

## 下载

| 平台 | 文件 |
| --- | --- |
| macOS Apple 芯片（M 系列） | `KnowledgeGraph-1.2.8-mac-arm64.dmg` |
| macOS Intel | `KnowledgeGraph-1.2.8-mac-x64.dmg` |
| Windows x64 | `KnowledgeGraph-1.2.8-win-x64.exe` |
| Linux arm64（树莓派 64 位） | `KnowledgeGraph-1.2.8-linux-arm64.deb` / `KnowledgeGraph-1.2.8-linux-arm64.AppImage` |

macOS 同时提供对应架构的 ZIP；DMG 适合常规安装。

## Mac 升级与同步

1. 主电脑等待笔记落盘后点一次「保存到同步文件」，等待同步盘在两端都完成同步。
2. Mac 完全退出旧版（⌘Q），下载与芯片对应的新 DMG，打开后把 `KnowledgeGraph` 拖进「应用程序」并选择「替换」。
3. 选择已同步的 Vault；如需从 JSON 恢复，使用「重新载入」读取该 Vault 的 `sync/notes.json`，不要导入外层旧副本。
4. 首次打开若提示「无法验证开发者」，右键 App →「打开」；若提示「已损坏」，
   执行 `xattr -cr /Applications/KnowledgeGraph.app` 后再打开。

替换 App 不会主动迁移或覆盖笔记库；升级与重载前仍建议备份 Vault。两端不要同时写入同一份同步文件。
