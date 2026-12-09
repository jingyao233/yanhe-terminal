"""End-to-end check: a BOM'd or corrupted config must not become a raw 500.

Runs inside a throwaway temp data dir, so it never touches the real course library.
Usage:  app\\engine\\.venv\\Scripts\\python.exe tests\\e2e_config_bom.py
"""

from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app" / "engine" / "src"))

TMP = Path(tempfile.mkdtemp(prefix="yanhe-bom-e2e-"))
os.environ["YANHE_DATA_DIR"] = str(TMP)
os.environ["YANHE_RESOURCES_DIR"] = str(ROOT)

from fastapi.testclient import TestClient  # noqa: E402
from yanhe_engine.server import app  # noqa: E402


def main() -> int:
    client = TestClient(app)
    config_dir = TMP / "download" / "_config"
    config_dir.mkdir(parents=True, exist_ok=True)
    config_file = config_dir / "global_config.json"

    print("1) 普通配置（无 BOM）")
    config_file.write_text(json.dumps({"theme": "oscilloscope"}), encoding="utf-8")
    res = client.get("/api/config")
    print(f"   状态码={res.status_code} theme={res.json().get('theme')}")
    assert res.status_code == 200 and res.json()["theme"] == "oscilloscope"

    print("2) 记事本另存后带 BOM 的配置")
    payload = json.dumps({"theme": "tape"}).encode("utf-8")
    config_file.write_bytes(b"\xef\xbb\xbf" + payload)
    res = client.get("/api/config")
    body = res.json()
    print(f"   状态码={res.status_code} theme={body.get('theme')}")
    assert res.status_code == 200 and body["theme"] == "tape"
    assert "_warning" not in body

    print("3) 配置彻底损坏 -> 自动救回默认值 + 中文提示（只弹一次）")
    config_file.write_text("{ 彻底坏掉", encoding="utf-8")
    res = client.get("/api/config")
    body = res.json()
    print(f"   状态码={res.status_code} theme={body.get('theme')}")
    print(f"   提示={body.get('_warning')}")
    assert res.status_code == 200
    assert body["theme"] == "rhinelab-dark" and body["_warning"]
    backups = list(config_dir.glob("global_config.broken-*.json"))
    print(f"   原文件备份数量={len(backups)}")
    assert len(backups) == 1
    again = client.get("/api/config")
    print(f"   第二次请求 状态码={again.status_code}")
    assert "_warning" not in again.json()

    print("4) 日程文件损坏 -> 返回中文原因，而不是英文 500")
    (config_dir / "schedule.json").write_text("{ 坏掉", encoding="utf-8")
    res = client.get("/api/schedule")
    detail = str(res.json().get("detail", ""))
    print(f"   状态码={res.status_code}")
    print(f"   返回={detail.splitlines()[0] if detail else '(空)'}")
    assert res.status_code == 500 and "文件读取失败" in detail

    print("\n全部断言通过 [OK]")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
