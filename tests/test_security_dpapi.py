"""安全专项单元测试：Windows DPAPI 主密钥保护、老版密钥自动迁移与整库备份防泄露。"""

from __future__ import annotations

import base64
import os
import sys
import zipfile
from pathlib import Path

from cryptography.fernet import Fernet

ENGINE_SRC = Path(__file__).resolve().parents[1] / "app" / "engine" / "src"
if str(ENGINE_SRC) not in sys.path:
    sys.path.insert(0, str(ENGINE_SRC))

from yanhe_engine.kernel.secrets import SecretStore, mask_secret  # noqa: E402
from yanhe_engine.kernel.storage import LocalStore  # noqa: E402


def test_secret_store_uses_dpapi_and_roundtrips(tmp_path: Path) -> None:
    cfg_dir = tmp_path / "_config"
    store = SecretStore(cfg_dir)
    store.set_yanhe_token("Bearer test-yanhe-jwt-token-123456")
    store.set_llm_api_key("sk-test-llm-key-abcdef")
    store.set_asr_api_key("sk-test-asr-key-xyz")

    if os.name == "nt":
        assert store.dpapi_key_file.exists()
        assert not store.key_file.exists()

    reloaded = SecretStore(cfg_dir)
    assert reloaded.get_yanhe_token() == "test-yanhe-jwt-token-123456"
    assert reloaded.get_llm_api_key() == "sk-test-llm-key-abcdef"
    assert reloaded.get_asr_api_key() == "sk-test-asr-key-xyz"
    assert "test-yanhe-jwt-token-123456" not in store.secrets_file.read_bytes().decode("latin1")


def test_secret_store_migrates_legacy_plaintext_key_automatically(tmp_path: Path) -> None:
    cfg_dir = tmp_path / "_config"
    cfg_dir.mkdir(parents=True)
    raw_key = base64.urlsafe_b64encode(os.urandom(32))
    (cfg_dir / ".device.key").write_bytes(raw_key)
    cipher = Fernet(raw_key).encrypt(b'{"yanhe_token":"legacy-tok","llm_api_key":"sk-legacy"}')
    (cfg_dir / "secrets.enc").write_bytes(cipher)

    store = SecretStore(cfg_dir)
    assert store.get_yanhe_token() == "legacy-tok"
    assert store.get_llm_api_key() == "sk-legacy"
    if os.name == "nt":
        assert store.dpapi_key_file.exists()
        assert not store.key_file.exists()
        # 迁移后再次读取依然正常
        assert SecretStore(cfg_dir).get_yanhe_token() == "legacy-tok"


def test_export_archive_excludes_secret_and_key_files(tmp_path: Path) -> None:
    dl_root = tmp_path / "download"
    st = LocalStore(dl_root)
    sec = SecretStore(st.config_dir)
    sec.set_yanhe_token("secret-token")
    (st.config_dir / "global_config.json").write_text('{"ok": true}', encoding="utf-8")

    sess = st.session_paths("2026-2027-1", "操作系统", "第1周 星期一 第1大节")
    (sess.notes / "notes.md").write_text("# 测试笔记", encoding="utf-8")

    out_zip = tmp_path / "backup.zip"
    st.export_archive(out_zip, include_media=False)
    with zipfile.ZipFile(out_zip, "r") as zf:
        names = set(zf.namelist())
    assert "_config/global_config.json" in names
    assert all("secrets.enc" not in n and ".device.key" not in n for n in names)


def test_mask_secret_helper() -> None:
    assert mask_secret("sk-1234567890abcd") == "sk-1****abcd"
    assert mask_secret("short") == "*****"
    assert mask_secret("") == ""
