"""GPU hardware acceleration probe & execution provider selector (C01)."""

from __future__ import annotations

import subprocess
import threading
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

_PROBE_CACHE: dict[tuple[bool, str, str], "GpuStatus"] = {}
_PROBE_LOCK = threading.Lock()


def clear_hardware_probe_cache() -> None:
    """Clear cached GPU probe results (called after installing/removing CUDA pack)."""
    with _PROBE_LOCK:
        _PROBE_CACHE.clear()


@dataclass(frozen=True)
class GpuStatus:
    gpu_available: bool
    backend: str  # "cuda" | "directml" | "mps" | "cpu"
    device_name: str
    vram_mb: int | None
    torch_cuda: bool
    onnx_providers: list[str]
    notes: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _probe_nvidia_smi() -> tuple[str, int] | None:
    try:
        out = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total",
                "--format=csv,noheader,nounits",
            ],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=3,
        ).strip()
        if not out:
            return None
        first_line = out.splitlines()[0]
        parts = [p.strip() for p in first_line.split(",")]
        name = parts[0]
        vram = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else 0
        return name, vram
    except Exception:
        return None


def _cuda_pack_ready(cuda_pack_dir: Path | None) -> bool:
    """可选的 CUDA 加速包是否已安装（装了就说明语音识别能走显卡）。"""
    if cuda_pack_dir is None:
        return False
    try:
        from yanhe_engine.kernel import gpu_pack

        return gpu_pack.is_installed(cuda_pack_dir)
    except Exception:
        return False


def probe_hardware(
    prefer_gpu: bool = True,
    policy: str = "auto",
    cuda_pack_dir: Path | None = None,
    *,
    use_cache: bool = True,
) -> GpuStatus:
    """Detect available GPU acceleration (CUDA / DirectML / MPS / CPU)."""
    cache_key = (bool(prefer_gpu), str(policy), str(cuda_pack_dir.resolve()) if cuda_pack_dir else "")
    if use_cache:
        with _PROBE_LOCK:
            cached = _PROBE_CACHE.get(cache_key)
            if cached is not None:
                return cached
    status = _probe_hardware_uncached(prefer_gpu=prefer_gpu, policy=policy, cuda_pack_dir=cuda_pack_dir)
    if use_cache:
        with _PROBE_LOCK:
            _PROBE_CACHE[cache_key] = status
    return status


def _probe_hardware_uncached(
    prefer_gpu: bool = True,
    policy: str = "auto",
    cuda_pack_dir: Path | None = None,
) -> GpuStatus:
    torch_cuda = False
    torch_mps = False
    torch_device_name = ""
    pack_cuda = _cuda_pack_ready(cuda_pack_dir)
    try:
        import torch  # type: ignore

        torch_cuda = bool(torch.cuda.is_available())
        if torch_cuda:
            torch_device_name = torch.cuda.get_device_name(0)
        torch_mps = bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available())
    except Exception:
        pass

    onnx_providers: list[str] = []
    try:
        import onnxruntime as ort  # type: ignore

        onnx_providers = list(ort.get_available_providers())
    except Exception:
        pass

    nvidia_info = _probe_nvidia_smi()

    if not prefer_gpu or policy == "cpu":
        return GpuStatus(
            gpu_available=False,
            backend="cpu",
            device_name="CPU",
            vram_mb=None,
            torch_cuda=torch_cuda,
            onnx_providers=onnx_providers,
            notes="已按配置强制使用 CPU 模式",
        )

    pack_cuda_usable = bool(pack_cuda and nvidia_info is not None)
    if (policy in ("auto", "cuda")) and (torch_cuda or "CUDAExecutionProvider" in onnx_providers or pack_cuda_usable):
        name = torch_device_name or (nvidia_info[0] if nvidia_info else "NVIDIA CUDA GPU")
        vram = nvidia_info[1] if nvidia_info else None
        return GpuStatus(
            gpu_available=True,
            backend="cuda",
            device_name=name,
            vram_mb=vram,
            torch_cuda=torch_cuda,
            onnx_providers=onnx_providers,
            notes="CUDA 硬件加速已就绪（来源：加速包）" if pack_cuda_usable and not torch_cuda else "CUDA 硬件加速已就绪",
        )
    pack_note = "（已检测到 CUDA 加速包，但未检测到真实 NVIDIA 显卡，已自动降级）" if pack_cuda and nvidia_info is None else ""

    if (policy in ("auto", "directml")) and "DmlExecutionProvider" in onnx_providers:
        name = nvidia_info[0] if nvidia_info else "DirectML GPU"
        vram = nvidia_info[1] if nvidia_info else None
        return GpuStatus(
            gpu_available=True,
            backend="directml",
            device_name=name,
            vram_mb=vram,
            torch_cuda=torch_cuda,
            onnx_providers=onnx_providers,
            notes=f"DirectML 硬件加速已就绪{pack_note}",
        )

    if policy == "auto" and torch_mps:
        return GpuStatus(
            gpu_available=True,
            backend="mps",
            device_name="Apple Silicon MPS",
            vram_mb=None,
            torch_cuda=False,
            onnx_providers=onnx_providers,
            notes="Apple MPS 硬件加速已就绪",
        )

    if nvidia_info:
        return GpuStatus(
            gpu_available=False,
            backend="cpu",
            device_name=f"{nvidia_info[0]} (当前运行时未启用 CUDA/DirectML)",
            vram_mb=nvidia_info[1],
            torch_cuda=torch_cuda,
            onnx_providers=onnx_providers,
            notes="检测到独立显卡但当前 Python 环境为 CPU 运行时，需安装 CUDA 版 PyTorch / onnxruntime-gpu",
        )

    return GpuStatus(
        gpu_available=False,
        backend="cpu",
        device_name="CPU",
        vram_mb=None,
        torch_cuda=torch_cuda,
        onnx_providers=onnx_providers,
        notes=f"未检测到可用 GPU 加速后端，已自动回退至 CPU{pack_note}",
    )
