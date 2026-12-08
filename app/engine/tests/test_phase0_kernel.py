"""Tests for Phase 0 microkernel: LocalStore (F07), ConfigManager (A05), PluginRegistry (A01), StageCache (A08)."""

from pathlib import Path

from yanhe_engine.hardware.gpu import probe_hardware
from yanhe_engine.kernel.cache import StageCache, compute_params_hash
from yanhe_engine.kernel.config import ConfigManager
from yanhe_engine.kernel.plugins import PluginRegistry
from yanhe_engine.kernel.storage import LocalStore


def test_local_store_layout_and_archive(tmp_path: Path) -> None:
    download_root = tmp_path / "download"
    store = LocalStore(download_root)
    assert (download_root / "_config").is_dir()
    assert (download_root / "_models").is_dir()

    sess = store.session_paths("2026-2027-1", "线性代数A", "第01讲: 行列式?")
    assert sess.slides.is_dir()
    assert sess.transcript.is_dir()
    assert sess.notes.is_dir()
    assert sess.cache.is_dir()
    assert "?" not in sess.root.name

    (sess.notes / "notes.md").write_text("# 测试笔记", encoding="utf-8")
    (sess.media / "vga.mp4").write_bytes(b"fake-video")

    bundle = tmp_path / "backup.zip"
    store.export_archive(bundle, include_media=False)
    assert bundle.exists()

    restored_root = tmp_path / "restored_download"
    restored = LocalStore(restored_root)
    restored.import_archive(bundle)
    assert any(restored_root.rglob("notes.md"))
    assert not any(restored_root.rglob("vga.mp4"))


def test_config_hierarchy_override(tmp_path: Path) -> None:
    mgr = ConfigManager(tmp_path / "_config")
    g = mgr.load_global()
    assert g.storage_root == "./download"
    assert g.hardware.prefer_gpu is True

    resolved = mgr.resolve(
        course_override={"asr": {"engine": "faster-whisper"}},
        session_override={"slides": {"sample_fps": 2.0}},
    )
    assert resolved.asr.engine == "faster-whisper"
    assert resolved.slides.sample_fps == 2.0
    assert resolved.asr.clean_emoji_and_foreign_kana is True


def test_stage_cache_invalidation(tmp_path: Path) -> None:
    cache = StageCache(tmp_path / "cache")
    out_file = tmp_path / "slides_index.json"
    out_file.write_text("{}", encoding="utf-8")

    fp1 = compute_params_hash({"fps": 1.0})
    assert not cache.is_valid("slides", fp1, [out_file])
    cache.mark_done("slides", fp1, [out_file])
    assert cache.is_valid("slides", fp1, [out_file])

    fp2 = compute_params_hash({"fps": 2.0})
    assert not cache.is_valid("slides", fp2, [out_file])


def test_plugin_registry_scan(tmp_path: Path) -> None:
    p_dir = tmp_path / "plugins" / "yanhe-classroom"
    p_dir.mkdir(parents=True)
    (p_dir / "manifest.json").write_text(
        '{"id":"yanhe-classroom","name":"延河课堂","version":"0.1.0","category":"platform","description":"desc","entrypoint":"x:y"}',
        encoding="utf-8",
    )
    reg = PluginRegistry(tmp_path / "plugins")
    items = reg.scan()
    assert len(items) == 1
    assert items[0].enabled is True
    toggled = reg.set_enabled("yanhe-classroom", False)
    assert toggled.enabled is False


def test_gpu_probe_returns_valid_status() -> None:
    hw = probe_hardware(prefer_gpu=True, policy="auto")
    assert hw.backend in {"cuda", "directml", "mps", "cpu"}
