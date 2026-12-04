# 知识图谱免安装网页端

适用于 Windows x64。压缩包已附带 Node 与 SQLite，不需要安装 Node、npm、Electron 或管理员权限。Qt 桌面窗口需要 Python 3 与 PySide6；原浏览器入口不需要 PySide6。

## 第一次使用

1. 从 GitHub 最新 Release 下载 `knowledge-graph-web-<版本>-windows-x64.zip`（本版本即 `1.2.1`）。
2. 完整解压到一个可写的固定文件夹，不能直接在压缩包内运行。
3. 使用 Qt 桌面窗口：在程序目录运行 `python -m pip install -r requirements-qt.txt`，再用 Python 3 运行 `启动知识图谱-Qt.pyw`。推荐关联到 `pythonw.exe`，不会出现命令窗口；网页 UI 原样显示在 Qt 窗口中，本地服务输出写进 `data/temp/qt-web-server.log`。关闭 Qt 窗口会停止本次启动的服务；若连接的是已有服务，则不会停止它。
4. 使用默认浏览器：用 Python 3 运行 `启动知识图谱.pyw`，打开 `http://127.0.0.1:4173`。服务输出写进 `data/temp/web-server.log`。没有 PySide6 时可始终使用这个入口。
5. 关闭浏览器版服务：双击 `停止知识图谱.wsf`（本机所有知识图谱本地服务进程都会停）。
   想看实时输出或排查启动问题时，双击 `启动知识图谱.cmd`（窗口版，行为与以前一致，关窗口即停止）。

首次启动使用程序文件夹中的 `data/vault` 保存笔记。顶栏可选择已有笔记目录；配置文件中也可以设置固定路径。
Qt 的浏览器存储位于 `data/qt-profile`，缓存位于 `data/qt-cache`；它们与原浏览器入口的设置互不共用，笔记正文仍都在 vault 中。
程序本体可分享给其他人；分享前不要把自己的 `data` 文件夹或个人配置一起发出。

## Zotero、PDF 与已有笔记

编辑 `配置.json` 后重启程序。例如（请替换为自己的路径）：

```json
{
  "vaultDir": "D:/MyNotes",
  "zoteroDb": "C:/Users/YourName/Zotero/zotero.sqlite",
  "pdfRoots": ["D:/Papers"],
  "port": 4173,
  "openBrowser": true
}
```

留空 `zoteroDb` 时尝试查找当前用户的默认 Zotero 库；数据库只读访问。
Zotero storage 自动授权，其他本地 PDF 目录加入 `pdfRoots` 后即可在内置阅读器打开。
没有 Zotero 也能使用普通笔记、图谱与手动文献记录。

## 更新和常见问题

- 更新时先双击 `停止知识图谱.wsf` 停止旧服务，再将新版本解压到新文件夹。保留旧 `data/vault`，在新 `配置.json` 中指向它，或复制自己的笔记目录和配置；不要用空目录覆盖笔记。
- 已运行同端口且后端内容指纹一致的服务会被复用。如需另开一份应用，将 `port` 改为其他未占用端口。
  指纹不一致时启动器会拒绝连接旧后端；先保存笔记，再用停止脚本结束旧服务后重开，不要继续用旧服务编辑。
- 旧版 `.wsf` 是 Windows Script Host 脚本，部分系统会在每次启动时弹出安全警告；新版默认改用 Python `.pyw` 启动器。
  如果 `.pyw` 尚未关联程序，请选择本机 Python 安装目录里的 `pythonw.exe`；没有 Python 时仍可双击 `启动知识图谱.cmd`，
  功能一样，只是会保留一个命令窗口。
- 浏览器设置按浏览器和端口分别保存；笔记正文仍是本地 Markdown 文件。
- 如果浏览器显示旧界面，按 Ctrl+F5 强制刷新。请先关闭旧桌面版，避免旧版本回写不认识的字段。
- 若 Windows 弹出 `node.exe` 错误 `0xc0000142`，先把整个目录移到不含中文的短路径（例如 `D:\KnowledgeGraph`）再启动；不要只移动 `node.exe`。
  这个错误码表示 DLL 初始化失败，除了路径，**目录本身的权限/受控状态**也会触发（企业安全软件、受控文件夹访问、
  受限沙箱或只允许读取的盘）。判别方法：把 `runtime\node.exe` 复制到 `%TEMP%` 下执行 `--version`；
  能打印版本号说明文件本身没坏，问题在原来那个目录，换个可执行目录解压即可（不必重装、也不必换版本）。
- 这是本地网页，不是公共在线站点。`127.0.0.1` 只在本机有效。
- 普通笔记、PDF 和图谱在本机工作；在线文献检索和 DOI/arXiv 导入需要网络。内置 AI 暂时撤下，AI 辅助请使用外部桌面应用。

校验下载文件时可运行 `Get-FileHash <ZIP文件> -Algorithm SHA256`，与 Release 的 `SHA256SUMS.txt` 比较。

## 开发者重打包

先运行 `npm run build`，再运行 `npm run release:web`。打包脚本复用 `dist`，不重复构建。
可用 `--node <node.exe>` 和 `--node-license <LICENSE>` 指定要随包分发的 Node 及对应官方许可证。
构建清单记录应用版本、Node 版本、平台、源码提交和文件哈希。

同一版本要重新打包（本地验收）时加 `--replace`：已有目录包与 ZIP 会改名为 `*.superseded-<时间戳>` 保留，
不会删除；脚本始终拒绝把含 `data/` 的目录打成 ZIP，避免把用户笔记发出去。
