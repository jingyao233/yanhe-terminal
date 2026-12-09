"""宣传录屏专用的「假装是 AI」本地服务（仅演示用，不属于产品代码）。

它只做一件事：把预设好的讲解文案，按 OpenAI 兼容接口的格式吐回去，
让演示库里的「问 AI」面板能真跑一遍流式渲染，而不消耗任何真实额度、
也不把真实密钥写进画面。

用法：
    python tests/promo_fake_llm.py --port 18799
"""

from __future__ import annotations

import argparse
import json
import time
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse
import uvicorn

app = FastAPI(title="Yanhe Demo Tutor (fake)")

DEFAULT_ANSWER = (
    "这里的关键是「先约分、再取极限」这个顺序。\n\n"
    "把 f(x0+Δx) − f(x0) 展开以后，分子一定含有公因子 Δx，"
    "先约掉它，剩下的式子才允许让 Δx 趋于 0；如果一上来就代入 Δx = 0，"
    "就会出现 0/0 这种没有意义的形式。\n\n"
    "对应讲解在 `[21:05]` 附近，第 7 页的例子里把 x² 的增量展开成 "
    "2x0·Δx + (Δx)²，约分之后才得到 2x0。"
)

ANSWERS: list[tuple[tuple[str, ...], str]] = [
    (
        ("约分", "0/0", "分母", "趋于零"),
        DEFAULT_ANSWER,
    ),
    (
        ("切线", "几何", "斜率"),
        "几何意义可以这样理解：`[14:00]` 起的动画里，割线绕着定点 P 旋转，"
        "当 Δx 趋于 0 时割线收敛到切线。\n\n"
        "所以 f′(x0) 的数值就是切线斜率；斜率为零，说明曲线在这里有水平切线。",
    ),
    (
        ("左右", "可导", "尖点", "连续"),
        "用左右导数判断可导，是这门课最常考的一步：`[10:30]` 讲到，"
        "左导数和右导数都存在并且相等，才叫可导。\n\n"
        "y = |x| 在 x = 0 处左右导数分别是 −1 和 1，不相等，所以那里不可导——"
        "这也是「连续不一定可导」的标准反例。",
    ),
]


def pick_answer(prompt: str) -> str:
    for keys, answer in ANSWERS:
        if any(k in prompt for k in keys):
            return answer
    return DEFAULT_ANSWER


def _payload(content: str, model: str) -> dict[str, Any]:
    return {
        "id": "chatcmpl-demo",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": model,
        "choices": [
            {"index": 0, "message": {"role": "assistant", "content": content}, "finish_reason": "stop"}
        ],
        "usage": {"prompt_tokens": 32, "completion_tokens": len(content), "total_tokens": 32 + len(content)},
    }


@app.post("/v1/chat/completions")
@app.post("/chat/completions")
async def chat_completions(request: Request):
    body: dict[str, Any] = {}
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        pass
    messages = body.get("messages") or []
    prompt = "\n".join(str(m.get("content", "")) for m in messages if isinstance(m, dict))
    content = pick_answer(prompt)
    model = str(body.get("model") or "demo-tutor")

    if body.get("stream"):
        async def gen():
            for i in range(0, len(content), 6):
                chunk = {
                    "id": "chatcmpl-demo",
                    "object": "chat.completion.chunk",
                    "created": int(time.time()),
                    "model": model,
                    "choices": [{"index": 0, "delta": {"content": content[i : i + 6]}, "finish_reason": None}],
                }
                yield f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n"
            done = {
                "id": "chatcmpl-demo",
                "object": "chat.completion.chunk",
                "created": int(time.time()),
                "model": model,
                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
            }
            yield f"data: {json.dumps(done, ensure_ascii=False)}\n\n"
            yield "data: [DONE]\n\n"

        return StreamingResponse(gen(), media_type="text/event-stream")

    return JSONResponse(_payload(content, model))


@app.get("/v1/models")
async def models() -> dict[str, Any]:
    return {"object": "list", "data": [{"id": "demo-tutor", "object": "model", "owned_by": "demo"}]}


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=18799)
    ap.add_argument("--host", default="127.0.0.1")
    args = ap.parse_args()
    print(f"[OK] fake tutor listening on http://{args.host}:{args.port}/v1", flush=True)
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
