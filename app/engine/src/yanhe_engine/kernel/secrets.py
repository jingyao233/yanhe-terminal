"""Encrypted local credential store inside download/_config/secrets.enc (B03)."""

from __future__ import annotations

import base64
import ctypes
import getpass
import hashlib
import json
import os
from ctypes import wintypes
from pathlib import Path
from typing import Any

from cryptography.fernet import Fernet


def mask_secret(value: str, *, show: int = 4) -> str:
    """Return a masked representation of a token/key for safe logging."""
    s = (value or "").strip()
    if not s:
        return ""
    if len(s) <= show * 2:
        return "*" * len(s)
    return f"{s[:show]}****{s[-show:]}"


class _DATA_BLOB(ctypes.Structure):
    _fields_ = [
        ("cbData", wintypes.DWORD),
        ("pbData", ctypes.POINTER(ctypes.c_char)),
    ]


def _dpapi_protect(raw: bytes) -> bytes:
    """Protect bytes using Windows DPAPI (bound to current Windows user & machine)."""
    if os.name != "nt":
        return raw
    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    buf = ctypes.create_string_buffer(raw, len(raw))
    blob_in = _DATA_BLOB(len(raw), buf)
    blob_out = _DATA_BLOB()
    ok = crypt32.CryptProtectData(
        ctypes.byref(blob_in),
        None,
        None,
        None,
        None,
        0x01,  # CRYPTPROTECT_UI_FORBIDDEN
        ctypes.byref(blob_out),
    )
    if not ok:
        raise OSError("Windows DPAPI CryptProtectData failed")
    try:
        return ctypes.string_at(blob_out.pbData, blob_out.cbData)
    finally:
        kernel32.LocalFree(blob_out.pbData)


def _dpapi_unprotect(cipher: bytes) -> bytes:
    """Unprotect Windows DPAPI blob back into original bytes."""
    if os.name != "nt":
        return cipher
    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    buf = ctypes.create_string_buffer(cipher, len(cipher))
    blob_in = _DATA_BLOB(len(cipher), buf)
    blob_out = _DATA_BLOB()
    ok = crypt32.CryptUnprotectData(
        ctypes.byref(blob_in),
        None,
        None,
        None,
        None,
        0x01,  # CRYPTPROTECT_UI_FORBIDDEN
        ctypes.byref(blob_out),
    )
    if not ok:
        raise OSError("Windows DPAPI CryptUnprotectData failed")
    try:
        return ctypes.string_at(blob_out.pbData, blob_out.cbData)
    finally:
        kernel32.LocalFree(blob_out.pbData)


class SecretStore:
    """Encrypts and persists Yanhe auth.token and Unified Model API keys locally."""

    def __init__(self, config_dir: Path) -> None:
        self.config_dir = config_dir
        self.key_file = config_dir / ".device.key"
        self.dpapi_key_file = config_dir / ".device.key.dpapi"
        self.secrets_file = config_dir / "secrets.enc"
        self.last_load_error: str | None = None

    def _get_fernet(self) -> Fernet:
        self.config_dir.mkdir(parents=True, exist_ok=True)
        if os.name == "nt":
            if self.dpapi_key_file.exists():
                key = _dpapi_unprotect(self.dpapi_key_file.read_bytes()).strip()
                return Fernet(key)
            if self.key_file.exists():
                # 老版本明文主钥匙：无感自动迁移到 DPAPI 保险箱并清除明文文件
                key = self.key_file.read_bytes().strip()
                try:
                    self.dpapi_key_file.write_bytes(_dpapi_protect(key))
                    self.key_file.unlink(missing_ok=True)
                except Exception:
                    pass
                return Fernet(key)
            try:
                user_name = getpass.getuser()
            except Exception:
                user_name = os.environ.get("USERNAME") or os.environ.get("USER") or "user"
            seed = f"{user_name}-{os.name}-{self.config_dir}".encode("utf-8")
            digest = hashlib.sha256(seed + os.urandom(16)).digest()
            key = base64.urlsafe_b64encode(digest)
            self.dpapi_key_file.write_bytes(_dpapi_protect(key))
            return Fernet(key)

        if self.key_file.exists():
            key = self.key_file.read_bytes().strip()
        else:
            try:
                user_name = getpass.getuser()
            except Exception:
                user_name = os.environ.get("USERNAME") or os.environ.get("USER") or "user"
            seed = f"{user_name}-{os.name}-{self.config_dir}".encode("utf-8")
            digest = hashlib.sha256(seed + os.urandom(16)).digest()
            key = base64.urlsafe_b64encode(digest)
            self.key_file.write_bytes(key)
        return Fernet(key)

    def load_all(self) -> dict[str, Any]:
        if not self.secrets_file.exists():
            self.last_load_error = None
            return {}
        try:
            raw = self._get_fernet().decrypt(self.secrets_file.read_bytes())
            data = json.loads(raw.decode("utf-8-sig"))
            self.last_load_error = None
            return data if isinstance(data, dict) else {}
        except Exception as exc:
            self.last_load_error = f"{type(exc).__name__}: {exc}"
            return {}

    def _backup_corrupt_store(self) -> None:
        """Preserve unreadable secrets.enc and key before overwriting with a new credential."""
        import shutil
        import time

        ts = time.strftime("%Y%m%d-%H%M%S")
        if self.secrets_file.exists():
            try:
                shutil.copy2(self.secrets_file, self.secrets_file.with_name(f"secrets.enc.bak-{ts}"))
            except Exception:
                pass
        if self.dpapi_key_file.exists():
            try:
                shutil.copy2(self.dpapi_key_file, self.dpapi_key_file.with_name(f".device.key.dpapi.bak-{ts}"))
            except Exception:
                pass

    def _load_for_update(self) -> dict[str, Any]:
        data = self.load_all()
        if self.last_load_error and self.secrets_file.exists():
            import logging

            logging.getLogger(__name__).warning(
                "检测到旧 secrets.enc 无法解密（%s），已自动备份旧密文后再写入新凭证。",
                self.last_load_error,
            )
            self._backup_corrupt_store()
        return data

    def save_all(self, data: dict[str, Any]) -> None:
        self.config_dir.mkdir(parents=True, exist_ok=True)
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        try:
            fernet = self._get_fernet()
        except Exception:
            # DPAPI key unreadable after OS reinstall: back up old key and mint a fresh one
            self._backup_corrupt_store()
            self.dpapi_key_file.unlink(missing_ok=True)
            fernet = self._get_fernet()
        token = fernet.encrypt(payload)
        self.secrets_file.write_bytes(token)
        self.last_load_error = None

    def get_yanhe_token(self) -> str:
        raw = str(self.load_all().get("yanhe_token", "")).strip()
        return self._clean_yanhe_token(raw)

    @staticmethod
    def _clean_yanhe_token(token: str) -> str:
        t = token.strip()
        if t.lower().startswith("bearer "):
            t = t[7:].strip()
        return t.strip("'\"").strip()

    def set_yanhe_token(self, token: str) -> None:
        data = self._load_for_update()
        data["yanhe_token"] = self._clean_yanhe_token(token)
        self.save_all(data)

    def get_llm_api_key(self) -> str:
        return str(self.load_all().get("llm_api_key", ""))

    def set_llm_api_key(self, api_key: str) -> None:
        data = self._load_for_update()
        data["llm_api_key"] = api_key.strip()
        self.save_all(data)

    def get_asr_api_key(self) -> str:
        return str(self.load_all().get("asr_api_key", ""))

    def set_asr_api_key(self, api_key: str) -> None:
        data = self._load_for_update()
        data["asr_api_key"] = api_key.strip()
        self.save_all(data)
