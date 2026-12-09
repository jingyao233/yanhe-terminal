"""Encrypted local credential store inside download/_config/secrets.enc (B03)."""

from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path
from typing import Any

from cryptography.fernet import Fernet


class SecretStore:
    """Encrypts and persists Yanhe auth.token and Unified Model API keys locally."""

    def __init__(self, config_dir: Path) -> None:
        self.config_dir = config_dir
        self.key_file = config_dir / ".device.key"
        self.secrets_file = config_dir / "secrets.enc"

    def _get_fernet(self) -> Fernet:
        self.config_dir.mkdir(parents=True, exist_ok=True)
        if self.key_file.exists():
            key = self.key_file.read_bytes().strip()
        else:
            seed = f"{os.getlogin()}-{os.name}-{self.config_dir}".encode("utf-8")
            digest = hashlib.sha256(seed + os.urandom(16)).digest()
            key = base64.urlsafe_b64encode(digest)
            self.key_file.write_bytes(key)
        return Fernet(key)

    def load_all(self) -> dict[str, Any]:
        if not self.secrets_file.exists():
            return {}
        try:
            raw = self._get_fernet().decrypt(self.secrets_file.read_bytes())
            return json.loads(raw.decode("utf-8-sig"))
        except Exception:
            return {}

    def save_all(self, data: dict[str, Any]) -> None:
        self.config_dir.mkdir(parents=True, exist_ok=True)
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        token = self._get_fernet().encrypt(payload)
        self.secrets_file.write_bytes(token)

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
        data = self.load_all()
        data["yanhe_token"] = self._clean_yanhe_token(token)
        self.save_all(data)

    def get_llm_api_key(self) -> str:
        return str(self.load_all().get("llm_api_key", ""))

    def set_llm_api_key(self, api_key: str) -> None:
        data = self.load_all()
        data["llm_api_key"] = api_key.strip()
        self.save_all(data)

    def get_asr_api_key(self) -> str:
        return str(self.load_all().get("asr_api_key", ""))

    def set_asr_api_key(self, api_key: str) -> None:
        data = self.load_all()
        data["asr_api_key"] = api_key.strip()
        self.save_all(data)
