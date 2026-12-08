"""Standalone frozen entry point for Yanhe Study Studio Python backend."""

from __future__ import annotations

import argparse
import multiprocessing

import uvicorn

from yanhe_engine.server import app


def main() -> None:
    multiprocessing.freeze_support()
    parser = argparse.ArgumentParser(description="Yanhe Study Studio Engine")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18765)
    args = parser.parse_args()
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
