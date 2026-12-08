"""Tests for the source-mode safe updater (Plan A)."""

from __future__ import annotations

import sys
import zipfile
from pathlib import Path

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.kernel.updater import (  # noqa: E402
    apply_safe_zip_extract,
    build_github_url,
    is_newer_version,
    is_protected_relpath,
    parse_semver,
)


def test_semver_comparison() -> None:
    assert parse_semver("v0.2.1") == (0, 2, 1)
    assert is_newer_version("v0.2.0", "0.1.0") is True
    assert is_newer_version("0.1.10", "0.1.9") is True
    assert is_newer_version("0.1.0", "0.1.0") is False
    assert is_newer_version("0.0.9", "0.1.0") is False


def test_protected_paths() -> None:
    assert is_protected_relpath("app/download/课程/video.mp4") is True
    assert is_protected_relpath("app/engine/download/meta.json") is True
    assert is_protected_relpath("key.bin") is True
    assert is_protected_relpath(".env") is True
    assert is_protected_relpath("app/node_modules/pkg/index.js") is True
    assert is_protected_relpath("app/engine/.venv/Lib/site.py") is True
    assert is_protected_relpath("app/dist/index.html") is True
    assert is_protected_relpath("app/src/App.tsx") is False
    assert is_protected_relpath("app/engine/src/yanhe_engine/server.py") is False


def test_mirror_url_builder() -> None:
    raw = "https://github.com/u/r/archive/refs/heads/main.zip"
    assert build_github_url(raw, "") == raw
    assert build_github_url(raw, "https://ghproxy.net") == f"https://ghproxy.net/{raw}"
    assert build_github_url(raw, "https://ghproxy.net/") == f"https://ghproxy.net/{raw}"


def test_safe_zip_extract_preserves_user_data(tmp_path: Path) -> None:
    repo_root = tmp_path / "repo"
    (repo_root / "app" / "download" / "math").mkdir(parents=True)
    (repo_root / "app" / "src").mkdir(parents=True)
    (repo_root / "app" / "engine").mkdir(parents=True)

    user_video = repo_root / "app" / "download" / "math" / "lecture.mp4"
    user_video.write_bytes(b"USER_VIDEO_DATA")
    user_key = repo_root / "key.bin"
    user_key.write_bytes(b"SECRET_KEY_12345")
    pkg_json = repo_root / "app" / "package.json"
    pkg_json.write_text('{"version": "0.1.0"}', encoding="utf-8")
    pyproject = repo_root / "app" / "engine" / "pyproject.toml"
    pyproject.write_text('[project]\nname = "yanhe-engine"\n', encoding="utf-8")
    old_app = repo_root / "app" / "src" / "App.tsx"
    old_app.write_text("old-code", encoding="utf-8")

    zip_path = tmp_path / "update.zip"
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("yanhe-main/app/src/App.tsx", "new-code")
        zf.writestr("yanhe-main/app/package.json", '{"version": "0.2.0"}')
        # Malicious or protected entries that MUST be skipped:
        zf.writestr("yanhe-main/app/download/math/lecture.mp4", "OVERWRITTEN")
        zf.writestr("yanhe-main/key.bin", "OVERWRITTEN_KEY")
        zf.writestr("yanhe-main/../../outside.txt", "ZIP_SLIP")

    result = apply_safe_zip_extract(zip_path, repo_root)

    assert result["updated_files"] == 2
    assert result["skipped_files"] == 3
    assert result["npm_deps_changed"] is True
    assert result["py_deps_changed"] is False
    assert old_app.read_text(encoding="utf-8") == "new-code"
    assert user_video.read_bytes() == b"USER_VIDEO_DATA"
    assert user_key.read_bytes() == b"SECRET_KEY_12345"
    assert not (tmp_path / "outside.txt").exists()
