"""Fast adaptive video frame stream extraction via PyAV (NONKEY skip) with OpenCV fallback."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import cv2
import numpy as np


def _probe_dense_keyframes(video_path: Path, max_interval_sec: float = 5.5) -> bool:
    """Quickly inspect packet headers (no decoding) to check if keyframes are frequent enough for NONKEY skipping."""
    try:
        import av  # type: ignore

        with av.open(str(video_path)) as container:
            if not container.streams.video:
                return False
            stream = container.streams.video[0]
            tb = float(stream.time_base) if stream.time_base else 0.0
            key_times: list[float] = []
            for idx, pkt in enumerate(container.demux(stream)):
                if pkt.is_keyframe and pkt.pts is not None and tb > 0:
                    key_times.append(pkt.pts * tb)
                if len(key_times) >= 4 or idx >= 600:
                    break
            if len(key_times) < 2:
                return False
            gaps = [key_times[i] - key_times[i - 1] for i in range(1, len(key_times))]
            avg_gap = sum(gaps) / len(gaps)
            return 0.1 <= avg_gap <= max_interval_sec
    except Exception:
        return False


def open_video_frame_stream(
    *,
    video_path: Path,
    sample_fps: float,
    prefer_gpu: bool,
    start_sec: float = 0.0,
) -> tuple[Any, float]:
    """Return (frame_iterator[(sec, bgr_ndarray)], duration_sec).

    Uses PyAV with `skip_frame='NONKEY'` for long lecture videos with regular keyframes
    (skipping ~95% redundant P/B frame decoding), and falls back cleanly to PyAV stride
    decoding or OpenCV when keyframes are sparse or unavailable.
    """
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f"无法打开视频文件: {video_path}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    duration_sec = total_frames / fps if total_frames > 0 else 0.0

    out_w = min(1280, width) if width > 1280 else width
    out_h = max(2, int(round(height * (out_w / width) / 2)) * 2) if (width > 0 and out_w != width) else height
    min_step_sec = 1.0 / max(0.2, sample_fps)

    # Use ultra-fast NONKEY skip for longer videos (> 60s) with dense keyframes (<= 5.5s)
    use_nonkey = duration_sec >= 60.0 and _probe_dense_keyframes(video_path)

    try:
        import av  # type: ignore

        cap.release()

        def _pyav_gen() -> Any:
            container = av.open(str(video_path))
            try:
                stream = container.streams.video[0]
                stream.thread_type = "AUTO"
                if use_nonkey:
                    stream.codec_context.skip_frame = "NONKEY"

                if start_sec > 0 and stream.time_base:
                    target_pts = int(start_sec / float(stream.time_base))
                    container.seek(target_pts, any_frame=False, backward=True, stream=stream)

                last_emitted_sec = -1e9
                for frame in container.decode(stream):
                    cur_sec = float(frame.time) if frame.time is not None else (
                        (frame.pts * float(stream.time_base)) if (frame.pts is not None and stream.time_base) else 0.0
                    )
                    if cur_sec < start_sec - 0.1:
                        continue
                    if cur_sec - last_emitted_sec < min_step_sec - 1e-3:
                        continue
                    last_emitted_sec = cur_sec
                    if out_w > 0 and out_h > 0 and (frame.width != out_w or frame.height != out_h):
                        bgr = frame.to_ndarray(format="bgr24", width=out_w, height=out_h)
                    else:
                        bgr = frame.to_ndarray(format="bgr24")
                    yield cur_sec, bgr
            finally:
                container.close()

        return _pyav_gen(), duration_sec
    except Exception:
        pass

    step_frames = max(1, int(round(fps / max(0.2, sample_fps))))

    def _cv_gen() -> Any:
        frame_idx = 0
        try:
            if start_sec > 0 and fps > 0:
                start_idx = int(start_sec * fps)
                cap.set(cv2.CAP_PROP_POS_FRAMES, start_idx)
                frame_idx = start_idx
            while True:
                ok, frame = cap.read()
                if not ok:
                    break
                if out_w > 0 and out_h > 0 and (frame.shape[1] != out_w or frame.shape[0] != out_h):
                    frame = cv2.resize(frame, (out_w, out_h))
                yield frame_idx / fps, frame
                for _ in range(step_frames - 1):
                    if not cap.grab():
                        break
                    frame_idx += 1
                frame_idx += 1
        finally:
            cap.release()

    return _cv_gen(), duration_sec
