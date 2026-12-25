"""Source-mode in-app updater (Plan A): checks GitHub & safely syncs source files."""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Any

from yanhe_engine.kernel.progress import broadcast_progress

# Paths that must NEVER be overwritten or deleted during source-mode updates.
PROTECTED_PREFIXES: tuple[str, ...] = (
    ".git/",
    "app/download/",
    "app/engine/download/",
    "download/",
    "app/node_modules/",
    "app/engine/.venv/",
    "app/engine/venv/",
    "app/dist/",
    "app/dist-electron/",
    "app/release/",
    ".mypy_cache/",
    ".pytest_cache/",
    ".ruff_cache/",
)

PROTECTED_EXACT: tuple[str, ...] = (
    "key.bin",
    ".env",
)

PROTECTED_SUFFIXES: tuple[str, ...] = (
    ".env",
    ".db",
    ".sqlite",
    ".sqlite3",
)


def get_app_dir() -> Path:
    """Resolve the `app/` directory containing package.json and engine/."""
    # updater.py -> kernel -> yanhe_engine -> src -> engine -> app
    return Path(__file__).resolve().parents[4]


def get_project_root() -> Path:
    """Resolve the repository root (parent of `app/`)."""
    return get_app_dir().parent


def read_local_package_meta() -> dict[str, Any]:
    """Read local version and default GitHub repo from app/package.json."""
    pkg_file = get_app_dir() / "package.json"
    if not pkg_file.exists():
        return {"version": "0.1.0", "repo": ""}
    try:
        data = json.loads(pkg_file.read_text(encoding="utf-8"))
        version = str(data.get("version") or "0.1.0").strip()
        publish = data.get("build", {}).get("publish", {})
        owner = str(publish.get("owner") or "").strip()
        repo_name = str(publish.get("repo") or "").strip()
        repo = ""
        if owner and repo_name and owner != "your-github-username":
            repo = f"{owner}/{repo_name}"
        return {"version": version, "repo": repo}
    except Exception:
        return {"version": "0.1.0", "repo": ""}


def parse_semver(ver: str) -> tuple[int, ...]:
    """Parse version strings like 'v0.2.1' or '0.2.1-beta' into comparable integer tuples."""
    clean = ver.strip().lstrip("vV")
    core = clean.split("-", 1)[0].split("+", 1)[0]
    parts: list[int] = []
    for seg in core.split("."):
        digits = "".join(ch for ch in seg if ch.isdigit())
        parts.append(int(digits) if digits else 0)
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts)


def is_newer_version(remote_ver: str, local_ver: str) -> bool:
    """Return True if remote_ver is strictly newer than local_ver."""
    if not remote_ver.strip():
        return False
    return parse_semver(remote_ver) > parse_semver(local_ver)


def build_github_url(raw_url: str, mirror_prefix: str = "") -> str:
    """Prefix a GitHub download/raw URL with an optional mirror prefix."""
    prefix = mirror_prefix.strip()
    if not prefix or prefix == "auto":
        return raw_url
    if not prefix.endswith("/") and not raw_url.startswith("/"):
        prefix = prefix + "/"
    return f"{prefix}{raw_url}"


_SOURCE_MIRROR_CANDIDATES: tuple[str, ...] = (
    "https://ghfast.top/",
    "https://gh-proxy.com/",
    "https://github.akams.cn/",
    "https://githubproxy.cc/",
    "",
)


def _get_system_proxy_url() -> str | None:
    """Read Windows/OS system proxy via urllib when HTTP(S)_PROXY env vars are unset."""
    import urllib.request

    for key in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "HTTP_PROXY", "http_proxy"):
        val = (os.environ.get(key) or "").strip()
        if val:
            return val
    try:
        proxies = urllib.request.getproxies()
    except Exception:
        return None
    for key in ("https", "http", "all"):
        val = (proxies.get(key) or "").strip()
        if val:
            return val
    return None


def _race_mirror_json(
    raw_url: str,
    preferred: str,
    headers: dict[str, str],
    timeout_sec: float = 5.5,
) -> tuple[str, dict[str, Any] | None]:
    """Probe mirror candidates concurrently and return `(winning_prefix, json_data)`."""
    import httpx
    from concurrent.futures import ThreadPoolExecutor, as_completed

    wanted = preferred.strip()

    def _try_pool(candidates: list[str]) -> tuple[str, dict[str, Any]] | None:
        if not candidates:
            return None

        def _try_one(prefix: str) -> tuple[str, dict[str, Any]]:
            url = build_github_url(raw_url, prefix)
            proxy_url = _get_system_proxy_url()
            with httpx.Client(timeout=timeout_sec, follow_redirects=True, headers=headers, proxy=proxy_url) as c:
                r = c.get(url)
                r.raise_for_status()
                raw_text = getattr(r, "text", "")
                if isinstance(raw_text, str) and raw_text.lstrip().startswith("<"):
                    raise ValueError("html hijack response")
                data = r.json()
                if not isinstance(data, dict):
                    raise ValueError("invalid json")
                return prefix, data

        pool = ThreadPoolExecutor(max_workers=len(candidates))
        try:
            futs = [pool.submit(_try_one, p) for p in candidates]
            for fut in as_completed(futs):
                try:
                    return fut.result()
                except Exception:
                    continue
            return None
        finally:
            pool.shutdown(wait=False, cancel_futures=True)

    if wanted and wanted != "auto":
        res = _try_pool([wanted])
        if res is not None:
            return res
        fallback = [p for p in _SOURCE_MIRROR_CANDIDATES if p != wanted]
        res = _try_pool(fallback)
        return res if res is not None else (wanted, None)

    res = _try_pool(list(_SOURCE_MIRROR_CANDIDATES))
    return res if res is not None else ("", None)


def is_protected_relpath(rel_posix: str) -> bool:
    """Check whether a relative POSIX path inside the repo is protected user/env data."""
    norm = rel_posix.strip()
    while norm.startswith("./"):
        norm = norm[2:]
    if not norm:
        return True
    lower = norm.lower()
    if lower in PROTECTED_EXACT:
        return True
    for prefix in PROTECTED_PREFIXES:
        if lower.startswith(prefix) or lower == prefix.rstrip("/"):
            return True
    for suffix in PROTECTED_SUFFIXES:
        if lower.endswith(suffix):
            return True
    # Protect any __pycache__ or .pyc anywhere
    if "/__pycache__/" in f"/{lower}/" or lower.endswith((".pyc", ".pyo")):
        return True
    return False


def _file_sha256(path: Path) -> str:
    if not path.exists() or not path.is_file():
        return ""
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_source_update(
    repo: str = "",
    branch: str = "main",
    mirror_prefix: str = "",
) -> dict[str, Any]:
    """Check GitHub Releases or branch package.json for a newer version."""
    local_meta = read_local_package_meta()
    local_version = local_meta["version"]
    target_repo = (repo or local_meta["repo"] or "").strip().strip("/")
    target_branch = (branch or "main").strip() or "main"

    if not target_repo or "/" not in target_repo:
        return {
            "ok": False,
            "configured": False,
            "local_version": local_version,
            "remote_version": local_version,
            "has_update": False,
            "repo": target_repo,
            "message": "尚未配置 GitHub 仓库地址（格式：用户名/仓库名），请先在下方填写并保存。",
        }

    import httpx

    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "YanheStudyStudio-Updater/1.0",
    }

    try:
        # 1) Prefer GitHub Releases latest (quick 4s timeout so blocked api.github.com won't stall)
        try:
            proxy_url = _get_system_proxy_url()
            with httpx.Client(timeout=4.0, follow_redirects=True, headers=headers, proxy=proxy_url) as client:
                release_api = f"https://api.github.com/repos/{target_repo}/releases/latest"
                resp = client.get(release_api)
                if resp.status_code == 200:
                    rel = resp.json()
                    tag_name = str(rel.get("tag_name") or "").strip()
                    remote_ver = tag_name.lstrip("vV")
                    notes = str(rel.get("body") or "").strip() or "GitHub 正式发布版本更新"
                    zip_url = (
                        f"https://github.com/{target_repo}/archive/refs/tags/{tag_name}.zip"
                        if tag_name
                        else f"https://github.com/{target_repo}/archive/refs/heads/{target_branch}.zip"
                    )
                    if remote_ver:
                        chosen_prefix, _ = _race_mirror_json(
                            f"https://raw.githubusercontent.com/{target_repo}/{target_branch}/app/package.json",
                            mirror_prefix,
                            headers,
                            timeout_sec=4.0,
                        )
                        has_update = is_newer_version(remote_ver, local_version)
                        return {
                            "ok": True,
                            "configured": True,
                            "source_type": "release",
                            "repo": target_repo,
                            "branch": target_branch,
                            "local_version": local_version,
                            "remote_version": remote_ver,
                            "has_update": has_update,
                            "release_notes": notes,
                            "download_url": build_github_url(zip_url, chosen_prefix),
                            "published_at": str(rel.get("published_at") or ""),
                            "message": f"发现新版本 v{remote_ver}" if has_update else f"当前已是最新版本 (v{local_version})",
                        }
        except Exception:
            pass

        # 2) Fallback to concurrent mirror race on branch app/package.json
        raw_pkg_url = f"https://raw.githubusercontent.com/{target_repo}/{target_branch}/app/package.json"
        best_prefix, remote_pkg = _race_mirror_json(raw_pkg_url, mirror_prefix, headers, timeout_sec=5.5)
        if remote_pkg is not None:
            remote_ver = str(remote_pkg.get("version") or local_version).strip().lstrip("vV")
            has_update = is_newer_version(remote_ver, local_version)
            zip_url = build_github_url(
                f"https://github.com/{target_repo}/archive/refs/heads/{target_branch}.zip",
                best_prefix,
            )
            branch_notes = f"来自 {target_branch} 分支的最新源码更新"
            try:
                notes_url = build_github_url(
                    f"https://raw.githubusercontent.com/{target_repo}/{target_branch}/RELEASE_NOTES.md",
                    best_prefix,
                )
                proxy_url = _get_system_proxy_url()
                with httpx.Client(timeout=4.0, follow_redirects=True, headers=headers, proxy=proxy_url) as client:
                    nr = client.get(notes_url)
                    if nr.status_code == 200:
                        txt = nr.text.strip()
                        if txt and not txt.lstrip().startswith("<"):
                            branch_notes = txt
            except Exception:
                pass
            return {
                "ok": True,
                "configured": True,
                "source_type": "branch",
                "repo": target_repo,
                "branch": target_branch,
                "local_version": local_version,
                "remote_version": remote_ver,
                "has_update": has_update,
                "release_notes": branch_notes,
                "download_url": zip_url,
                "published_at": "",
                "message": f"发现新版本 v{remote_ver}" if has_update else f"当前已是最新版本 (v{local_version})",
            }

        return {
            "ok": False,
            "configured": True,
            "local_version": local_version,
            "remote_version": local_version,
            "has_update": False,
            "repo": target_repo,
            "message": f"无法连接 GitHub 及各加速镜像（仓库 {target_repo}），请检查网络或手动填写镜像前缀。",
        }
    except httpx.TimeoutException:
        return {
            "ok": False,
            "configured": True,
            "local_version": local_version,
            "remote_version": local_version,
            "has_update": False,
            "repo": target_repo,
            "message": "连接 GitHub 超时，请检查网络或填写 GitHub 下载加速前缀后重试。",
        }
    except Exception as exc:
        return {
            "ok": False,
            "configured": True,
            "local_version": local_version,
            "remote_version": local_version,
            "has_update": False,
            "repo": target_repo,
            "message": f"检查更新失败：{exc}",
        }


def apply_safe_zip_extract(zip_path: Path, target_root: Path) -> dict[str, Any]:
    """
    Safely extract a GitHub source archive into `target_root`, stripping the top-level
    archive folder and strictly skipping all protected user/env/media paths.
    """
    app_pkg = target_root / "app" / "package.json"
    py_pkg = target_root / "app" / "engine" / "pyproject.toml"
    before_npm = _file_sha256(app_pkg)
    before_py = _file_sha256(py_pkg)

    resolved_root = target_root.resolve()
    updated_files = 0
    skipped_files = 0

    with zipfile.ZipFile(zip_path, "r") as zf:
        members = [m for m in zf.infolist() if not m.is_dir()]
        if not members:
            raise ValueError("下载的更新压缩包为空，已取消覆盖。")

        # Detect single top-level directory (GitHub archives wrap everything in `<repo>-<ref>/`)
        top_prefixes = {m.filename.split("/", 1)[0] for m in members if "/" in m.filename}
        strip_prefix = f"{next(iter(top_prefixes))}/" if len(top_prefixes) == 1 else ""

        for info in members:
            raw_name = info.filename.replace("\\", "/")
            rel_name = raw_name[len(strip_prefix):] if strip_prefix and raw_name.startswith(strip_prefix) else raw_name
            rel_name = rel_name.lstrip("/")
            if not rel_name or is_protected_relpath(rel_name):
                skipped_files += 1
                continue

            dest = (resolved_root / rel_name).resolve()
            # Zip Slip guard
            try:
                dest.relative_to(resolved_root)
            except ValueError:
                skipped_files += 1
                continue

            dest.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(info, "r") as src_f, dest.open("wb") as dst_f:
                shutil.copyfileobj(src_f, dst_f)
            updated_files += 1

    return {
        "updated_files": updated_files,
        "skipped_files": skipped_files,
        "npm_deps_changed": _file_sha256(app_pkg) != before_npm,
        "py_deps_changed": _file_sha256(py_pkg) != before_py,
    }


def _run_step_cmd(cmd: list[str], cwd: Path, label: str) -> None:
    proc = subprocess.run(
        cmd,
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=300,
        shell=(os.name == "nt" and cmd[0].lower().endswith(".cmd")),
    )
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "").strip()[-400:]
        raise RuntimeError(f"{label}失败（退出码 {proc.returncode}）：{detail or '未知错误'}")


async def run_source_update_pipeline(
    download_url: str,
    repo: str = "",
    branch: str = "main",
    mirror_prefix: str = "",
) -> dict[str, Any]:
    """Download, safely extract, optionally refresh deps, and rebuild frontend."""
    project_root = get_project_root()
    app_dir = get_app_dir()
    engine_dir = app_dir / "engine"

    if not download_url:
        check_res = check_source_update(repo=repo, branch=branch, mirror_prefix=mirror_prefix)
        if not check_res.get("ok"):
            raise RuntimeError(str(check_res.get("message") or "无法获取更新下载地址"))
        download_url = str(check_res.get("download_url") or "")
        if not download_url:
            raise RuntimeError("未获取到有效的更新包下载地址。")

    await broadcast_progress({
        "stage": "app_update",
        "percent": 10,
        "message": "正在从 GitHub 下载最新源码包...",
    })

    import httpx

    with tempfile.TemporaryDirectory(prefix="yanhe_update_") as tmp_dir:
        zip_path = Path(tmp_dir) / "update.zip"
        try:
            proxy_url = _get_system_proxy_url()
            async with httpx.AsyncClient(timeout=90.0, follow_redirects=True, proxy=proxy_url) as client:
                async with client.stream("GET", download_url, headers={"User-Agent": "YanheStudyStudio-Updater/1.0"}) as resp:
                    if resp.status_code != 200:
                        raise RuntimeError(f"下载更新包失败（状态码 {resp.status_code}），请检查网络或加速地址。")
                    total = int(resp.headers.get("content-length") or 0)
                    downloaded = 0
                    with zip_path.open("wb") as fp:
                        async for chunk in resp.aiter_bytes(chunk_size=65536):
                            fp.write(chunk)
                            downloaded += len(chunk)
                            if total > 0:
                                pct = 10 + min(35, int(downloaded / total * 35))
                                await broadcast_progress({
                                    "stage": "app_update",
                                    "percent": pct,
                                    "message": f"正在下载最新源码包 ({downloaded // 1024} KB)...",
                                })
        except httpx.TimeoutException as exc:
            raise RuntimeError("下载源码更新包超时，请尝试填写加速镜像前缀后重试。") from exc

        await broadcast_progress({
            "stage": "app_update",
            "percent": 50,
            "message": "正在校验并安全替换源码（已自动保护课程数据与密钥）...",
        })
        extract_info = await asyncio.to_thread(apply_safe_zip_extract, zip_path, project_root)

    npm_cmd = "npm.cmd" if os.name == "nt" else "npm"

    if extract_info["npm_deps_changed"]:
        await broadcast_progress({
            "stage": "app_update",
            "percent": 65,
            "message": "检测到前端依赖清单变化，正在自动补装依赖...",
        })
        await asyncio.to_thread(_run_step_cmd, [npm_cmd, "install"], app_dir, "安装前端依赖")

    if extract_info["py_deps_changed"]:
        await broadcast_progress({
            "stage": "app_update",
            "percent": 75,
            "message": "检测到 Python 依赖清单变化，正在自动更新后端依赖...",
        })
        await asyncio.to_thread(_run_step_cmd, [sys.executable, "-m", "pip", "install", "-e", "."], engine_dir, "更新后端依赖")

    await broadcast_progress({
        "stage": "app_update",
        "percent": 85,
        "message": "正在重新编译前端界面与桌面外壳...",
    })
    await asyncio.to_thread(_run_step_cmd, [npm_cmd, "run", "build"], app_dir, "重新编译界面")

    new_meta = read_local_package_meta()
    await broadcast_progress({
        "stage": "app_update",
        "percent": 100,
        "message": f"更新完成（v{new_meta['version']}），请重启软件生效！",
    })
    return {
        "status": "updated",
        "new_version": new_meta["version"],
        **extract_info,
    }
