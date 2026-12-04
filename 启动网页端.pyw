"""知识图谱唯一启动入口：在 Qt 桌面窗口中运行完整本地网页端。

双击 .pyw 时由 pythonw.exe 执行，不显示命令行或外部浏览器。
"""

from __future__ import annotations

import os
import runpy
import shutil
import subprocess
import time
from pathlib import Path


CREATE_NO_WINDOW = 0x08000000
CREATE_NEW_PROCESS_GROUP = 0x00000200


def show_error(message: str) -> None:
    try:
        from tkinter import messagebox

        messagebox.showerror("知识图谱网页端", message)
    except Exception:
        pass


def append_marker(log_path: Path) -> None:
    if log_path.exists() and log_path.stat().st_size > 256 * 1024:
        log_path.replace(log_path.with_suffix(".previous.log"))
    with log_path.open("a", encoding="utf-8") as log:
        log.write(f"\n=== kg-python-launch {time.strftime('%Y%m%d-%H%M%S')} ===\n")


def main() -> int:
    root = Path(__file__).resolve().parent
    log_path = root / "data" / "temp" / "web-server.log"
    log_path.parent.mkdir(parents=True, exist_ok=True)

    node = shutil.which("node")
    if not node:
        show_error("没有找到 Node.js。请先安装 Node.js，再运行此文件。")
        return 1

    append_marker(log_path)
    hidden = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    startup = None
    if os.name == "nt":
        startup = subprocess.STARTUPINFO()
        startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        startup.wShowWindow = 0

    if not (root / "dist" / "index.html").exists():
        npm = shutil.which("npm.cmd") or shutil.which("npm")
        if not npm:
            show_error("缺少 dist/index.html，并且没有找到 npm，无法自动构建。")
            return 1
        with log_path.open("ab", buffering=0) as log:
            result = subprocess.run(
                [npm, "run", "build"], cwd=root, stdin=subprocess.DEVNULL,
                stdout=log, stderr=subprocess.STDOUT, startupinfo=startup,
                creationflags=hidden, check=False,
            )
        if result.returncode:
            show_error(f"网页端构建失败。请查看日志：\n{log_path}")
            return result.returncode

    try:
        from PySide6 import QtWebEngineWidgets  # noqa: F401
    except ImportError:
        show_error(
            "缺少 PySide6。请先运行：\n\n"
            "python -m pip install -r build/web-portable/requirements-qt.txt"
        )
        return 1

    qt_launcher = root / "build" / "web-portable" / "启动知识图谱-Qt.pyw"
    qt_log = root / "data" / "temp" / "qt-web-server.log"
    try:
        runpy.run_path(str(qt_launcher), run_name="__main__")
    except SystemExit:
        raise
    except Exception as error:
        show_error(f"知识图谱桌面窗口没有成功启动：\n{error}\n\n日志：{qt_log}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
