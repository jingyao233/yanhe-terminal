"""Tests for the tolerant JSON layer: BOM, GBK fallback, and per-item fault isolation.

Covers the "Notepad saved my config with a BOM -> the app shows HTTP 500" defect.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.kernel.cache import StageCache  # noqa: E402
from yanhe_engine.kernel.config import ConfigManager  # noqa: E402
from yanhe_engine.kernel.jsonio import (  # noqa: E402
    JsonReadError,
    backup_broken_file,
    load_json,
    load_json_or,
    read_text_flexible,
)
from yanhe_engine.kernel.plugins import PluginRegistry  # noqa: E402
from yanhe_engine.kernel.schedule import ScheduleStore  # noqa: E402
from yanhe_engine.kernel.storage import LocalStore  # noqa: E402
from yanhe_engine.kernel.study_tools import StudyJsonStore  # noqa: E402

BOM = b"\xef\xbb\xbf"


def _write_bom_json(path: Path, payload: object) -> None:
    """Write a JSON file exactly like Windows Notepad does: UTF-8 with a BOM."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(BOM + json.dumps(payload, ensure_ascii=False).encode("utf-8"))


# --------------------------------------------------------------------------------------
# 基础工具层
# --------------------------------------------------------------------------------------
def test_plain_json_rejects_bom_but_helper_accepts(tmp_path: Path) -> None:
    target = tmp_path / "demo.json"
    _write_bom_json(target, {"theme": "rhinelab-dark"})

    # 前提：证明这份测试数据真的带 BOM，旧写法必定崩。
    with pytest.raises(json.JSONDecodeError):
        json.loads(target.read_text(encoding="utf-8"))

    # 新写法：正常读出来。
    assert load_json(target) == {"theme": "rhinelab-dark"}


def test_read_text_flexible_falls_back_to_gbk(tmp_path: Path) -> None:
    target = tmp_path / "legacy.json"
    payload = json.dumps({"课程": "人工智能A"}, ensure_ascii=False)
    target.write_bytes(payload.encode("gb18030"))
    assert json.loads(read_text_flexible(target)) == {"课程": "人工智能A"}


def test_load_json_or_never_raises(tmp_path: Path) -> None:
    broken = tmp_path / "broken.json"
    broken.write_text("{ 这不是 JSON", encoding="utf-8")
    assert load_json_or(broken, {"fallback": True}) == {"fallback": True}
    assert load_json_or(tmp_path / "missing.json", []) == []


def test_json_read_error_message_is_chinese_and_actionable(tmp_path: Path) -> None:
    broken = tmp_path / "broken.json"
    broken.write_text("{ 坏掉的", encoding="utf-8")
    with pytest.raises(JsonReadError) as err:
        load_json(broken)
    message = str(err.value)
    assert "文件读取失败" in message
    assert "怎么办" in message
    assert str(broken) in message


def test_backup_broken_file_keeps_original_bytes(tmp_path: Path) -> None:
    broken = tmp_path / "global_config.json"
    broken.write_bytes(b"{ \xe5\x9d\x8f")
    backup = backup_broken_file(broken)
    assert backup is not None
    assert not broken.exists()
    assert backup.exists()
    assert backup.read_bytes() == b"{ \xe5\x9d\x8f"
    assert backup.name.startswith("global_config.broken-")


# --------------------------------------------------------------------------------------
# 配置中枢（本次报 500 的核心病灶）
# --------------------------------------------------------------------------------------
def test_config_with_bom_loads_saved_values(tmp_path: Path) -> None:
    _write_bom_json(
        tmp_path / "global_config.json",
        {"theme": "oscilloscope", "storage_root": "./download"},
    )
    cfg = ConfigManager(tmp_path).load_global()
    assert cfg.theme == "oscilloscope"
    assert ConfigManager(tmp_path).pop_recovery_notice() == ""


def test_config_corruption_self_heals_and_leaves_backup(tmp_path: Path) -> None:
    cfg_file = tmp_path / "global_config.json"
    cfg_file.write_text("{ 彻底坏掉的内容", encoding="utf-8")
    mgr = ConfigManager(tmp_path)

    cfg = mgr.load_global()  # 不抛异常

    assert cfg.theme == "rhinelab-dark"  # 回到默认值
    assert cfg_file.exists()  # 重新生成了一份可用的配置
    assert load_json(cfg_file)["theme"] == "rhinelab-dark"
    backups = list(tmp_path.glob("global_config.broken-*.json"))
    assert len(backups) == 1  # 原文件被保留下来，绝不删用户数据

    notice = mgr.pop_recovery_notice()
    assert "global_config.json" in notice
    assert "已自动恢复默认设置" in notice
    assert mgr.pop_recovery_notice() == ""  # 只弹一次


def test_config_with_invalid_values_self_heals(tmp_path: Path) -> None:
    _write_bom_json(
        tmp_path / "global_config.json",
        {"hardware": {"device_policy": "不存在的设备"}},
    )
    mgr = ConfigManager(tmp_path)
    assert mgr.load_global().hardware.device_policy == "auto"
    assert "读取失败" in mgr.pop_recovery_notice()


# --------------------------------------------------------------------------------------
# 课程库：一个坏文件不能拖垮整页
# --------------------------------------------------------------------------------------
def test_course_library_survives_one_broken_meta(tmp_path: Path) -> None:
    store = LocalStore(tmp_path)
    good = store.session_paths("2026-2027-1", "人工智能A", "第1周 星期1 第1大节")
    good.meta_file.write_text(
        json.dumps({"time_slot": "第1周 星期1 第1大节"}), encoding="utf-8"
    )
    bad = store.session_paths("2026-2027-1", "人工智能A", "第2周 星期1 第1大节")
    bad.meta_file.write_text("{ 坏掉的 meta", encoding="utf-8")
    bom = store.session_paths("2026-2027-1", "人工智能A", "第3周 星期1 第1大节")
    _write_bom_json(bom.meta_file, {"time_slot": "第3周 星期1 第1大节"})

    courses = store.list_courses()

    assert len(courses) == 1
    sessions = {s["label"]: s for s in courses[0]["sessions"]}
    assert len(sessions) == 3  # 三条都在，页面不会整页空白
    assert sessions["第1周 星期1 第1大节"]["meta_error"] == ""
    assert sessions["第2周 星期1 第1大节"]["meta_error"]  # 坏的那条如实记录原因
    assert sessions["第2周 星期1 第1大节"]["meta"] == {}  # 坏数据不硬塞乱码
    assert sessions["第3周 星期1 第1大节"]["meta_error"] == ""  # 带 BOM 的能正常读


def test_course_order_with_bom_is_honored(tmp_path: Path) -> None:
    store = LocalStore(tmp_path)
    _write_bom_json(
        store.config_dir / "course_order.json", {"order": ["2026-2027-1/B"]}
    )
    assert store.load_course_order() == ["2026-2027-1/B"]


# --------------------------------------------------------------------------------------
# 其余状态文件
# --------------------------------------------------------------------------------------
def test_schedule_reads_bom_and_reports_corruption(tmp_path: Path) -> None:
    item = {"id": "abc", "kind": "ddl", "course_name": "人工智能A", "title": "交作业"}
    _write_bom_json(tmp_path / "schedule.json", [item])
    assert len(ScheduleStore(tmp_path).list_items()) == 1

    (tmp_path / "schedule.json").write_text("{ 坏掉", encoding="utf-8")
    with pytest.raises(JsonReadError):
        ScheduleStore(tmp_path).list_items()


def test_stage_cache_degrades_instead_of_crashing(tmp_path: Path) -> None:
    cache = StageCache(tmp_path)
    cache.index_file.parent.mkdir(parents=True, exist_ok=True)
    cache.index_file.write_text("{ 坏掉", encoding="utf-8")
    assert cache.is_valid("slides", "deadbeef", []) is False
    cache.mark_done("slides", "deadbeef", [])  # 能重新写入，不影响任务继续
    assert cache.index_file.exists()


def test_plugin_scan_skips_broken_manifest(tmp_path: Path) -> None:
    good_dir = tmp_path / "yanhe_bridge"
    good_dir.mkdir(parents=True)
    good_dir.joinpath("manifest.json").write_text(
        json.dumps(
            {
                "id": "yanhe_bridge",
                "name": "延河桥接",
                "version": "1.0.0",
                "category": "platform",
                "description": "测试用",
                "entrypoint": "yanhe_bridge",
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    broken_dir = tmp_path / "bad_plugin"
    broken_dir.mkdir(parents=True)
    broken_dir.joinpath("manifest.json").write_text("{ 坏掉", encoding="utf-8")

    registry = PluginRegistry(tmp_path, state_file=tmp_path / "plugins_state.json")
    manifests = registry.scan()

    assert [m.id for m in manifests] == ["yanhe_bridge"]  # 坏的那个被跳过，好的照常
    assert len(registry.scan_errors) == 1
    assert "bad_plugin" in registry.scan_errors[0]


def test_study_store_tolerates_broken_files(tmp_path: Path) -> None:
    store = StudyJsonStore(tmp_path)
    store.mistakes_file.write_text("{ 坏掉", encoding="utf-8")
    store.pomodoro_file.write_text("{ 坏掉", encoding="utf-8")

    assert store.list_mistakes() == []
    assert store.get_pomodoro_stats() == {
        "total_minutes": 0,
        "sessions_count": 0,
        "history": [],
    }

    _write_bom_json(
        store.mistakes_file, [{"id": "x", "question": "q", "analysis": "a"}]
    )
    assert len(store.list_mistakes()) == 1
