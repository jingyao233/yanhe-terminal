"""可选的 CUDA 加速包：安装、卸载、激活与状态查询。

设计要点：
- 加速包**不随主安装包分发**，而是放在数据目录（`<下载根目录>/_runtime/cuda12`），
  这样程序升级/覆盖安装不会把它删掉。
- CTranslate2 是「用到时才在底层加载」cuBLAS / cuDNN，所以激活时既注册 DLL 目录，
  也把目录前置进 PATH，双保险。
- 安装过程逐文件容错：单个文件损坏只跳过并记录，不会让整次安装崩掉（铁律 9）。
"""

from __future__ import annotations

import os
import shutil
import time
import zipfile
from pathlib import Path
from typing import Any

PACK_DIR_NAME = "cuda12"
# 少一个都跑不起来 CUDA 的关键文件（cuBLAS 12 + cuDNN 9）
REQUIRED_DLLS = ("cublas64_12.dll", "cublasLt64_12.dll", "cudnn64_9.dll")


def pack_dir(download_root: Path) -> Path:
    """加速包安装位置：下载根目录下的 _runtime/cuda12。"""
    return download_root / "_runtime" / PACK_DIR_NAME


def _search_dirs(root: Path) -> list[Path]:
    """加速包内参与 DLL 搜索的目录（根目录 + 一级子目录）。"""
    if not root.is_dir():
        return []
    dirs = [root]
    for child in sorted(root.iterdir()):
        if child.is_dir():
            dirs.append(child)
    return dirs


def is_installed(root: Path) -> bool:
    """关键 DLL 齐全才算装好。"""
    return all((root / name).is_file() for name in REQUIRED_DLLS)


def activate(root: Path) -> bool:
    """把加速包目录挂进 Windows 动态库搜索路径；返回是否成功激活。"""
    if not is_installed(root):
        return False
    activated = False
    for folder in _search_dirs(root):
        try:
            os.add_dll_directory(str(folder))
        except Exception:
            pass
        # 避免反复调用把 PATH 越堆越长
        entries = os.environ.get("PATH", "").split(os.pathsep)
        if str(folder) not in entries:
            os.environ["PATH"] = str(folder) + os.pathsep + os.environ.get("PATH", "")
        activated = True
    return activated


def dir_size_bytes(root: Path) -> int:
    total = 0
    if root.is_dir():
        for item in root.rglob("*"):
            try:
                if item.is_file():
                    total += item.stat().st_size
            except OSError:
                continue
    return total


def _retire(root: Path) -> bool:
    """删除加速包目录；DLL 被当前进程占用时改名弃置，等下次启动再清。

    返回 True 表示目录已彻底删除，False 表示只是改名弃置（重启后才回收空间）。
    """
    if not root.exists():
        return True
    try:
        shutil.rmtree(root)
        return True
    except Exception:
        pass
    trash = root.with_name(f"{root.name}.trash-{int(time.time())}")
    try:
        root.rename(trash)
        return False
    except Exception:
        return False


def cleanup_stale(download_root: Path) -> None:
    """清掉历史遗留的弃置目录（进程重启后 DLL 不再被占用，这里才删得掉）。"""
    base = download_root / "_runtime"
    if not base.is_dir():
        return
    for item in base.glob(f"{PACK_DIR_NAME}.trash-*"):
        shutil.rmtree(item, ignore_errors=True)


def status(download_root: Path) -> dict[str, Any]:
    """返回加速包当前状态，供设置页展示。"""
    cleanup_stale(download_root)
    root = pack_dir(download_root)
    installed = is_installed(root)
    return {
        "installed": installed,
        "activated": activate(root) if installed else False,
        "path": str(root),
        "size_mb": round(dir_size_bytes(root) / (1024 * 1024), 1),
        "missing": [name for name in REQUIRED_DLLS if not (root / name).is_file()],
        "required": list(REQUIRED_DLLS),
    }


def _safe_extract(zip_path: Path, staging: Path) -> tuple[int, list[str]]:
    """把 zip 解压到 staging，拒绝路径穿越；单文件失败只记录不中断。"""
    extracted = 0
    failures: list[str] = []
    staging_resolved = staging.resolve()
    with zipfile.ZipFile(zip_path) as zf:
        for member in zf.infolist():
            if member.is_dir():
                continue
            name = member.filename.replace("\\", "/").lstrip("/")
            if not name or ".." in name.split("/"):
                failures.append(f"{member.filename}（非法路径，已跳过）")
                continue
            target = (staging / name).resolve()
            if not target.is_relative_to(staging_resolved):
                failures.append(f"{member.filename}（越界路径，已跳过）")
                continue
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(member) as src, target.open("wb") as dst:
                    shutil.copyfileobj(src, dst, length=8 * 1024 * 1024)
                extracted += 1
            except Exception as exc:  # 单条隔离容错
                failures.append(f"{member.filename}（{exc}）")
    return extracted, failures


def _find_payload_root(staging: Path) -> Path | None:
    """在解压结果里定位真正含 DLL 的那一层（兼容 zip 里多包一层目录）。"""
    if is_installed(staging):
        return staging
    for child in sorted(staging.iterdir()):
        if child.is_dir() and is_installed(child):
            return child
    return None


def install_from_zip(zip_path: Path, download_root: Path) -> dict[str, Any]:
    """安装加速包；成功后返回统计信息，失败抛中文异常。"""
    if not zip_path.is_file():
        raise RuntimeError(f"加速包文件不存在：{zip_path}")

    root = pack_dir(download_root)
    staging = root.parent / ".staging"
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True, exist_ok=True)

    try:
        extracted, failures = _safe_extract(zip_path, staging)
        payload = _find_payload_root(staging)
        if payload is None:
            raise RuntimeError(
                "加速包内容不完整：解压后找不到 cuBLAS 12 / cuDNN 9 的关键文件，"
                "请重新下载（若反复失败请切换镜像源）"
            )
        _retire(root)
        root.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(payload), str(root))
    finally:
        shutil.rmtree(staging, ignore_errors=True)

    activate(root)
    cleanup_stale(download_root)
    return {
        "status": "installed",
        "path": str(root),
        "size_mb": round(dir_size_bytes(root) / (1024 * 1024), 1),
        "files": extracted,
        "skipped": failures[:10],
        "skipped_count": len(failures),
    }


def uninstall(download_root: Path) -> dict[str, Any]:
    """卸载加速包；DLL 仍被当前进程占用时改名弃置，重启后自动回收。"""
    root = pack_dir(download_root)
    existed = root.exists()
    purged = _retire(root)
    cleanup_stale(download_root)
    return {
        "status": "removed",
        "existed": existed,
        "path": str(root),
        "purged": purged,
        "note": "" if purged else "部分文件仍被当前进程占用，已改名弃置，重启软件后自动回收磁盘空间",
    }
