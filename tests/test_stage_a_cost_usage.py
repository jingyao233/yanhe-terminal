"""Unit tests for Stage A LLM token usage & RMB cost tracking."""

from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app" / "engine" / "src"))

from yanhe_engine.kernel.config import LlmPolicyConfig
from yanhe_engine.kernel.study_tools import calculate_llm_cost_rmb, estimate_llm_cost
from yanhe_engine.pipeline.model_hub import UnifiedModelHub


def test_calculate_llm_cost_rmb_and_estimate_compat():
    res = calculate_llm_cost_rmb("deepseek-chat", input_tokens=1_000_000, output_tokens=500_000)
    assert res["rate_known"] is True
    assert res["estimated_cost_rmb"] == 6.0  # 2.0 + 4.0

    est = estimate_llm_cost("这是一个测试文本" * 100, model="glm-4-flash")
    assert est["estimated_cost_rmb"] == 0.0


def test_model_hub_accumulates_usage():
    hub = UnifiedModelHub(LlmPolicyConfig(model="deepseek-chat"), api_key="test-key")
    resp1 = SimpleNamespace(usage=SimpleNamespace(prompt_tokens=2000, completion_tokens=500, prompt_cache_hit_tokens=0))
    resp2 = SimpleNamespace(usage=SimpleNamespace(prompt_tokens=1000, completion_tokens=300, prompt_cache_hit_tokens=500))
    hub._record_usage(resp1, 100, 50)
    hub._record_usage(resp2, 100, 50)

    summary = hub.get_usage_summary()
    assert summary["calls"] == 2
    assert summary["input_tokens"] == 3000
    assert summary["output_tokens"] == 800
    assert summary["total_tokens"] == 3800
    assert summary["estimated_cost_rmb"] > 0
