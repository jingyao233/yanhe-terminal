"""Stage-level intermediate artifact cache for incremental reruns (A08)."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

from yanhe_engine.kernel.jsonio import load_json_or


def compute_params_hash(params: dict[str, Any]) -> str:
    payload = json.dumps(params, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


class StageCache:
    """Tracks input/param fingerprints per stage inside `<session>/cache/`."""

    def __init__(self, cache_dir: Path) -> None:
        self.cache_dir = cache_dir
        self.index_file = cache_dir / "stage_cache.json"

    def _load_index(self) -> dict[str, Any]:
        """Read the stage index; a broken cache is disposable, so it degrades to `{}`."""
        data = load_json_or(self.index_file, {})
        return data if isinstance(data, dict) else {}

    def _save_index(self, data: dict[str, Any]) -> None:
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.index_file.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")

    def is_valid(self, stage: str, fingerprint: str, required_outputs: list[Path]) -> bool:
        index = self._load_index()
        entry = index.get(stage)
        if not entry or entry.get("fingerprint") != fingerprint:
            return False
        return all(p.exists() and p.stat().st_size > 0 for p in required_outputs)

    def mark_done(self, stage: str, fingerprint: str, outputs: list[Path]) -> None:
        index = self._load_index()
        index[stage] = {
            "fingerprint": fingerprint,
            "outputs": [str(p) for p in outputs],
        }
        self._save_index(index)
