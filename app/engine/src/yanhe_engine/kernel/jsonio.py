"""Tolerant text/JSON reading: UTF-8 BOM, legacy GBK files, and human-friendly Chinese errors.

Why this module exists
----------------------
Windows editors (Notepad) silently prepend a UTF-8 BOM (``\\xef\\xbb\\xbf``) when saving a file
as UTF-8. Decoding such a file with plain ``utf-8`` leaves a stray ``\\ufeff`` character in front
of the first ``{``, which makes ``json.loads`` fail and surfaces as an opaque HTTP 500 in the UI.
``utf-8-sig`` strips the BOM automatically and behaves identically for BOM-less files, which is
the de-facto standard fix used by most Python projects.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, TypeVar

T = TypeVar("T")

# ``utf-8-sig`` first (handles both plain UTF-8 and UTF-8-with-BOM); ``gb18030`` catches files
# re-saved by legacy Chinese Windows tools as ANSI/GBK.
_FALLBACK_ENCODINGS: tuple[str, ...] = ("utf-8-sig", "gb18030")


class JsonReadError(RuntimeError):
    """A JSON file could not be decoded or parsed; ``message`` is user-facing Chinese."""

    def __init__(self, path: Path | str, reason: str) -> None:
        self.path = Path(path)
        self.reason = reason
        super().__init__(self.message)

    @property
    def message(self) -> str:
        return (
            f"文件读取失败：{self.path}\n"
            f"具体原因：{self.reason}\n"
            "怎么办：用记事本打开这个文件，另存为「UTF-8」编码后再试；"
            "如果内容已经损坏，可以把它改名备份，软件会自动重建一份默认内容。"
        )


def read_text_flexible(path: Path | str) -> str:
    """Read a text file, auto-stripping a UTF-8 BOM and falling back to GBK for legacy files."""
    raw = Path(path).read_bytes()
    for encoding in _FALLBACK_ENCODINGS:
        try:
            return raw.decode(encoding).lstrip("\ufeff")
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace").lstrip("\ufeff")


def load_json(path: Path | str) -> Any:
    """Load JSON tolerantly; raises :class:`JsonReadError` with a Chinese explanation."""
    text = read_text_flexible(path)
    if not text.strip():
        raise JsonReadError(path, "文件是空的（0 字节或只有空白字符）")
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise JsonReadError(
            path,
            f"第 {exc.lineno} 行第 {exc.colno} 列不是合法的 JSON 内容（{exc.msg}）",
        ) from exc


def load_json_or(path: Path | str, default: T) -> T:
    """Load JSON but never raise: returns ``default`` when the file is missing or broken."""
    target = Path(path)
    if not target.exists():
        return default
    try:
        return load_json(target)
    except (OSError, JsonReadError):
        return default


def backup_broken_file(path: Path | str, *, prefix: str | None = None) -> Path | None:
    """Rename an unreadable file aside instead of deleting it; returns the backup path."""
    target = Path(path)
    if not target.exists():
        return None
    stamp = time.strftime("%Y%m%d-%H%M%S")
    stem = prefix or target.stem
    backup = target.with_name(f"{stem}.broken-{stamp}{target.suffix}")
    try:
        target.replace(backup)
    except OSError:
        return None
    return backup
