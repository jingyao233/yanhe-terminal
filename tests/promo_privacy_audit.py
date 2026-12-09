"""出片前隐私体检：抽样 OCR 合成帧，确认没有真实用户名 / 真实课程名漏进画面。

用法：
    python tests/promo_privacy_audit.py --frames C:\\YanheDemo\\_work\\compose\\frames --every 60
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

BANNED = [
    "C:\\Users",
    "Users\\tang",
    "tang\\",
    "生命科学",
    "专业导论",
    "宪法法律",
    "数学分析",
    "机械工程基础",
    "人工智能与计算科学",
    "957387",
    "NVIDIA GeForce",
]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--frames", required=True)
    ap.add_argument("--every", type=int, default=60)
    args = ap.parse_args()

    import numpy as np
    from rapidocr_onnxruntime import RapidOCR

    frames = sorted(Path(args.frames).glob("*.png"))
    if not frames:
        print("[STOP] 没有帧可检查")
        return 2
    sample = frames[:: max(1, args.every)]
    print(f"[AUDIT] 共 {len(frames)} 帧，抽检 {len(sample)} 帧")

    engine = RapidOCR()
    hits: list[tuple[str, str]] = []
    for i, path in enumerate(sample, start=1):
        result, _ = engine(str(path))
        text = "".join(seg[1] for seg in (result or []))
        for bad in BANNED:
            if bad in text:
                hits.append((path.name, bad))
        if i % 10 == 0:
            print(f"   {i}/{len(sample)}", flush=True)

    if hits:
        print("[FAIL] 发现可疑内容：")
        for name, bad in hits:
            print(f"   {name} -> {bad}")
        return 1
    print("[OK] 抽检未发现真实用户名 / 真实课程名 / 真实课次编号")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
