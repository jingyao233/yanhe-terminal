"""项目铁律一键收工安检脚本（对应 GEMINI.md 铁律 5、7、10、12、17）。

用法：
  1. 手动快速体检：app\\engine\\.venv\\Scripts\\python.exe tests\\check_rules.py
  2. 全量测试验收：app\\engine\\.venv\\Scripts\\python.exe tests\\check_rules.py --full
  3. 自动钩子模式：由 .agents/hooks.json 在 Stop 事件时通过 --hook-stop 调用
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT_JUNK_EXACT = {
    "temp",
    "tmp",
    "backup",
    "old",
    "test1.py",
    "old.py",
    "debug.py",
    "scratch.py",
}
ROOT_JUNK_SUFFIXES = (".tmp", ".bak", ".old", ".log")
ROOT_JUNK_PREFIXES = ("temp_", "tmp_", "old_", "backup_")

PLACEHOLDER_PATTERNS = [
    (re.compile(r"\bTODO\b"), "发现 TODO 占位符"),
    (re.compile(r"\bFIXME\b"), "发现 FIXME 占位符"),
    (re.compile(r"\bNotImplementedError\b"), "发现未实现的 NotImplementedError"),
    (re.compile(r"其余代码不变|此处省略|略去其余"), "发现偷懒省略注释"),
]

CODE_PREFIXES = ("app/src/", "app/electron/", "app/engine/src/")
DOC_SYNC_FILES = {"ARCHITECTURE.md", "HANDOFF.md"}


def _run_cmd(cmd: list[str], cwd: Path) -> tuple[int, str, str]:
    proc = subprocess.run(
        cmd,
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    return proc.returncode, proc.stdout, proc.stderr


def check_root_cleanliness(root: Path) -> list[str]:
    """铁律 12：检查根目录是否残留临时文件或测试脚本。"""
    errors: list[str] = []
    for entry in root.iterdir():
        name_lower = entry.name.lower()
        if name_lower in ROOT_JUNK_EXACT:
            errors.append(f"根目录残留临时项：{entry.name}（应移入 tests/ 或清理）")
        elif name_lower.endswith(ROOT_JUNK_SUFFIXES):
            errors.append(f"根目录残留临时文件：{entry.name}")
        elif name_lower.startswith(ROOT_JUNK_PREFIXES):
            errors.append(f"根目录残留临时前缀项：{entry.name}")
    return errors


def check_diff_placeholders(root: Path) -> list[str]:
    """铁律 5：扫描本轮新增代码行中的 TODO / 省略号等偷懒写法。"""
    errors: list[str] = []
    for diff_cmd in (["git", "diff", "-U0"], ["git", "diff", "--cached", "-U0"]):
        code, out, _ = _run_cmd(diff_cmd, root)
        if code != 0 or not out:
            continue
        current_file = ""
        for line in out.splitlines():
            if line.startswith("+++ b/"):
                current_file = line[6:].strip()
                continue
            if not line.startswith("+") or line.startswith("+++"):
                continue
            if current_file == "tests/check_rules.py":
                continue
            added_text = line[1:]
            for pattern, label in PLACEHOLDER_PATTERNS:
                if pattern.search(added_text):
                    errors.append(f"{current_file}: {label} -> {added_text.strip()[:80]}")
    return errors


def check_release_bloat(root: Path) -> list[str]:
    """铁律 17：检查 app/release/ 是否有临时解压目录或堆积过多旧包。"""
    warnings: list[str] = []
    release_dir = root / "app" / "release"
    if not release_dir.is_dir():
        return warnings

    if (release_dir / "win-unpacked").exists():
        warnings.append("app/release/win-unpacked/ 临时解压目录尚未清理")

    exe_files = [p.name for p in release_dir.iterdir() if p.is_file() and p.suffix.lower() == ".exe"]
    if len(exe_files) > 1:
        warnings.append(f"app/release/ 存在 {len(exe_files)} 个安装包（建议仅保留最新一版）：{', '.join(exe_files)}")
    return warnings


def check_doc_sync(root: Path) -> list[str]:
    """铁律 7 & 10：若业务代码有改动，检查活地图或交接单是否同步更新。"""
    code, out, _ = _run_cmd(["git", "status", "--porcelain"], root)
    if code != 0:
        return []

    changed_paths: list[str] = []
    for raw in out.splitlines():
        if len(raw) < 4:
            continue
        path_part = raw[3:].strip()
        if " -> " in path_part:
            path_part = path_part.split(" -> ", 1)[1].strip()
        changed_paths.append(path_part.replace("\\", "/"))

    has_code_change = any(p.startswith(CODE_PREFIXES) for p in changed_paths)
    has_doc_sync = any(p in DOC_SYNC_FILES for p in changed_paths)

    if has_code_change and not has_doc_sync:
        return ["检测到 app/ 下业务代码有改动，但 ARCHITECTURE.md 和 HANDOFF.md 均未同步更新"]
    return []


def run_full_tests(root: Path) -> list[tuple[str, bool, str]]:
    """可选全量验收：后端 pytest + 前端核心单测 + 下载器单测 + 前端构建。"""
    python_exe = root / "app" / "engine" / ".venv" / "Scripts" / "python.exe"
    py_cmd = str(python_exe) if python_exe.exists() else sys.executable

    suites: list[tuple[str, list[str], Path]] = [
        ("后端全量 pytest", [py_cmd, "-m", "pytest", "-q"], root),
        ("前端核心逻辑单测", ["node", "--experimental-strip-types", "--test", "tests/test_frontend_logic.mjs"], root),
        ("分片下载器单测", ["node", "--test", "tests/test_chunk_downloader.cjs"], root),
        ("前端编译打包检查", ["npm.cmd", "run", "build"], root / "app"),
    ]

    results: list[tuple[str, bool, str]] = []
    for title, cmd, cwd in suites:
        code, out, err = _run_cmd(cmd, cwd)
        summary = (out or err).strip().splitlines()
        tail = summary[-1] if summary else f"exit={code}"
        results.append((title, code == 0, tail))
    return results


def run_static_audit(root: Path) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    errors.extend(check_root_cleanliness(root))
    errors.extend(check_diff_placeholders(root))
    errors.extend(check_doc_sync(root))
    warnings = check_release_bloat(root)
    return errors, warnings


def handle_stop_hook(default_root: Path) -> int:
    raw_stdin = sys.stdin.read().strip()
    payload: dict = {}
    if raw_stdin:
        try:
            payload = json.loads(raw_stdin)
        except json.JSONDecodeError:
            payload = {}

    if payload.get("terminationReason") != "NO_TOOL_CALL" or payload.get("continuationActive"):
        print("{}")
        return 0

    cwd_str = payload.get("cwd")
    root = Path(cwd_str) if cwd_str else default_root
    if not (root / "GEMINI.md").exists():
        root = default_root

    errors, _ = run_static_audit(root)
    if errors:
        detail = "；".join(errors)
        result = {
            "decision": "continue",
            "reason": f"【自动安检拦截】发现未通过项，请先处理再结束本轮：{detail}",
        }
        print(json.dumps(result, ensure_ascii=False))
        return 0

    print("{}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="延河终端铁律收工安检脚本")
    parser.add_argument("--full", action="store_true", help="顺带运行全部前后端测试与前端构建")
    parser.add_argument("--hook-stop", action="store_true", help="Antigravity Stop 钩子模式")
    args = parser.parse_args()

    root = Path(__file__).resolve().parent.parent
    if args.hook_stop:
        return handle_stop_hook(root)

    errors, warnings = run_static_audit(root)
    print("=== 延河终端 · 铁律收工安检 ===")
    if errors:
        print(f"[不通过] 发现 {len(errors)} 项必须处理的问题：")
        for item in errors:
            print(f"  - {item}")
    else:
        print("[通过] 根目录整洁 / 无新增占位符 / 活地图同步检查全部正常")

    if warnings:
        print(f"[提醒] 发现 {len(warnings)} 项清理建议：")
        for item in warnings:
            print(f"  - {item}")

    has_failure = bool(errors)
    if args.full:
        print("\n=== 全量测试与构建验收 ===")
        for title, ok, tail in run_full_tests(root):
            tag = "PASS" if ok else "FAIL"
            print(f"  [{tag}] {title}: {tail}")
            if not ok:
                has_failure = True

    return 1 if has_failure else 0


if __name__ == "__main__":
    raise SystemExit(main())
