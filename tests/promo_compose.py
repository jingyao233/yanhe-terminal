"""宣传片合成：把逐帧截图组装成 1920x1080 的成片（含镜头运动、字幕、片尾卡）。

用法：
    python tests/promo_compose.py --strip     # 先出一张“每秒一格”的检查图
    python tests/promo_compose.py --render    # 正式渲染 MP4
    python tests/promo_compose.py --gif       # 出 15 秒 GIF
"""

from __future__ import annotations

import argparse
import bisect
import json
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

from PIL import Image, ImageDraw, ImageFilter, ImageFont  # noqa: E402

ROOT = Path(r"C:\YanheDemo")
CAPS = ROOT / "_work" / "caps"
WORK = ROOT / "_work" / "compose"
OUT_DIR = Path(__file__).resolve().parents[1] / "docs" / "media" / "promo"

W, H = 1920, 1080
APP_H = 940
APP_W = int(APP_H * 2940 / 1839)
BAR_H = 110

FONT = r"C:\Windows\Fonts\msyh.ttc"
FONT_B = r"C:\Windows\Fonts\msyhbd.ttc"
MONO = r"C:\Windows\Fonts\consola.ttf"


@dataclass
class Scene:
    key: str
    start: float
    end: float
    caption: str = ""
    zoom0: float = 1.0
    zoom1: float = 1.0
    focus: tuple[float, float] = (0.5, 0.5)  # 镜头对准的应用画面相对位置（0~1）
    fade_in: float = 0.0

    frames: list[tuple[float, Path]] = field(default_factory=list)


SCENES: list[Scene] = [
    Scene("s1", 1.30, 3.35, "", 1.0, 1.0),
    Scene("s2", 3.90, 8.35, "三路输入 · 一键开跑", 1.0, 1.0),
    Scene("s3", 4.60, 8.95, "课程档案 · 像唱片一样归档", 1.0, 1.0),
    Scene("s4", 7.10, 12.60, "点一处，PPT / 逐字稿 / 视频同时到位", 1.0, 1.0, fade_in=0.18),
    Scene("s4b", 5.30, 7.30, "视频也跟着跳到那一秒", 1.42, 1.50, (0.27, 0.76)),
    Scene("s5", 6.20, 10.20, "看不懂的地方，直接问", 1.0, 1.0, (0.55, 0.45), fade_in=0.18),
    Scene("s6", 4.10, 7.10, "全库检索 · 两秒定位", 1.52, 1.58, (0.41, 0.16), fade_in=0.18),
    Scene("s7", 4.90, 7.90, "9 套皮肤 · 随心情换", 1.10, 1.14, (0.29, 0.24), fade_in=0.18),
]

END_CARD_SEC = 3.0
FPS = 30


# ---------------------------------------------------------------- 资源
def _load_scene(scene: Scene) -> None:
    meta = json.loads((CAPS / scene.key / "meta.json").read_text(encoding="utf-8"))
    frames = [(float(f["t"]), Path(f["p"])) for f in meta["frames"]]
    if not frames:
        raise RuntimeError(f"{scene.key} 没有帧")
    t0 = frames[0][0]
    scene.frames = [(t - t0, p) for t, p in frames]


def _font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def _background() -> Image.Image:
    img = Image.new("RGB", (W, H), (9, 12, 16))
    d = ImageDraw.Draw(img)
    # 竖向渐变
    for y in range(H):
        k = y / H
        r = int(10 + 8 * k)
        g = int(13 + 10 * k)
        b = int(18 + 12 * k)
        d.line([(0, y), (W, y)], fill=(r, g, b))
    # 网格
    grid = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grid)
    for x in range(0, W, 48):
        gd.line([(x, 0), (x, H)], fill=(120, 180, 200, 10))
    for y in range(0, H, 48):
        gd.line([(0, y), (W, y)], fill=(120, 180, 200, 10))
    # 角落标记
    for (x, y, dx, dy) in ((40, 40, 1, 1), (W - 40, 40, -1, 1), (40, H - 40, 1, -1), (W - 40, H - 40, -1, -1)):
        gd.line([(x, y), (x + 26 * dx, y)], fill=(90, 190, 220, 120), width=2)
        gd.line([(x, y), (x, y + 26 * dy)], fill=(90, 190, 220, 120), width=2)
    img = Image.alpha_composite(img.convert("RGBA"), grid).convert("RGB")
    # 暗角
    vig = Image.new("L", (W, H), 0)
    vd = ImageDraw.Draw(vig)
    vd.ellipse([-W * 0.25, -H * 0.35, W * 1.25, H * 1.35], fill=255)
    vig = vig.filter(ImageFilter.GaussianBlur(120))
    dark = Image.new("RGB", (W, H), (3, 5, 8))
    return Image.composite(img, dark, vig)


BG = _background()


def _frame_for(scene: Scene, local_t: float) -> Image.Image:
    idx = bisect.bisect_right([t for t, _ in scene.frames], local_t) - 1
    idx = max(0, min(idx, len(scene.frames) - 1))
    return Image.open(scene.frames[idx][1]).convert("RGB")


def _compose_app(frame: Image.Image, zoom: float, focus: tuple[float, float]) -> Image.Image:
    """按“焦点”推镜：把应用画面里的 focus 点放到画布中心偏上一点。"""
    w = int(APP_W * zoom)
    h = int(APP_H * zoom)
    app = frame.resize((w, h), Image.LANCZOS)
    canvas = BG.copy()
    cx, cy = 960.0, 480.0
    x = int(cx - focus[0] * w)
    y = int(cy - focus[1] * h)
    # 投影
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rectangle([x - 6, y - 6, x + w + 6, y + h + 10], fill=(0, 0, 0, 150))
    shadow = shadow.filter(ImageFilter.GaussianBlur(18))
    canvas = Image.alpha_composite(canvas.convert("RGBA"), shadow)
    canvas.paste(app, (x, y))
    d = ImageDraw.Draw(canvas)
    d.rectangle([x, y, x + w, y + h], outline=(58, 156, 184), width=2)
    return canvas.convert("RGB")


def _draw_chrome(img: Image.Image, caption: str, progress: float) -> Image.Image:
    img = img.convert("RGBA")
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    # 底部字幕条
    d.rectangle([0, H - BAR_H, W, H], fill=(6, 10, 14, 236))
    d.line([(0, H - BAR_H), (W, H - BAR_H)], fill=(86, 196, 220, 90), width=2)
    d.text((44, 30), "YANHE TERMINAL", font=_font(MONO, 20), fill=(120, 200, 220, 170))
    # 右上角合成数据角标
    tag = "DEMO / 合成数据"
    f = _font(FONT, 18)
    tw = d.textlength(tag, font=f)
    d.rectangle([W - 44 - tw - 18, 34, W - 44, 66], outline=(120, 200, 220, 140), width=1)
    d.text((W - 44 - tw - 9, 40), tag, font=f, fill=(120, 200, 220, 190))
    # 字幕（字幕条内居中）
    if caption:
        cf = _font(FONT_B, 44)
        cw = d.textlength(caption, font=cf)
        cx = (W - cw) / 2
        cy = H - BAR_H + 34
        d.rectangle([cx - 30, cy - 12, cx - 24, cy + 60], fill=(86, 196, 220, 230))
        d.text((cx, cy), caption, font=cf, fill=(238, 245, 248, 255))
    # 底部进度
    d.line([(0, H - 4), (W, H - 4)], fill=(255, 255, 255, 20), width=4)
    d.line([(0, H - 4), (W * progress, H - 4)], fill=(86, 196, 220, 210), width=4)
    out = Image.alpha_composite(img, layer).convert("RGB")
    return out


def _end_card() -> Image.Image:
    canvas = BG.copy().convert("RGBA")
    d = ImageDraw.Draw(canvas)
    icon_path = Path(__file__).resolve().parents[1] / "app" / "build" / "icon.png"
    if icon_path.exists():
        icon = Image.open(icon_path).convert("RGBA").resize((132, 132), Image.LANCZOS)
        canvas.alpha_composite(icon, ((W - 132) // 2, 268))
    d.text((W // 2 - 170, 440), "延河终端", font=_font(FONT_B, 96), fill=(238, 245, 248, 255))
    d.text(
        (W // 2 - 300, 580),
        "把两小时的录播课，变成能读、能跳、能检索的笔记",
        font=_font(FONT, 36),
        fill=(176, 196, 204, 255),
    )
    d.line([(W // 2 - 220, 660), (W // 2 + 220, 660)], fill=(86, 196, 220, 120), width=2)
    d.text((W // 2 - 214, 700), "本地运行 · 数据不出电脑 · 开源免费", font=_font(FONT, 30), fill=(150, 176, 186, 255))
    d.text(
        (W // 2 - 330, 790),
        "github.com/jingyao233/yanhe-terminal",
        font=_font(MONO, 34),
        fill=(120, 200, 220, 255),
    )
    return canvas.convert("RGB")


def _fade(img: Image.Image, alpha: float) -> Image.Image:
    if alpha >= 1:
        return img
    black = Image.new("RGB", img.size, (0, 0, 0))
    return Image.blend(black, img, max(0.0, min(1.0, alpha)))


# ---------------------------------------------------------------- 时间轴
def build_timeline() -> list[tuple[Scene, float, float]]:
    """返回 [(scene, 场景内起点, 时长)] 构成的成片时间轴。"""
    plan = []
    for s in SCENES:
        plan.append((s, s.start, s.end - s.start))
    return plan


def total_duration() -> float:
    return sum(d for _, _, d in build_timeline()) + END_CARD_SEC


def render_frame(t_global: float) -> Image.Image:
    plan = build_timeline()
    body_total = sum(d for _, _, d in plan)
    if t_global >= body_total:
        card = _end_card()
        k = (t_global - body_total) / max(END_CARD_SEC, 1e-6)
        return _draw_chrome(_fade(card, min(1.0, k / 0.25)), "", 1.0)
    acc = 0.0
    for scene, local0, dur in plan:
        if t_global < acc + dur:
            k = min(max((t_global - acc) / max(dur, 1e-6), 0.0), 1.0)
            local_t = local0 + (scene.end - scene.start) * k
            frame = _frame_for(scene, local_t)
            zoom = scene.zoom0 + (scene.zoom1 - scene.zoom0) * k
            img = _compose_app(frame, zoom, scene.focus)
            progress = min(t_global / max(total_duration(), 1e-6), 1.0)
            img = _draw_chrome(img, scene.caption, progress)
            if scene.fade_in > 0 and (t_global - acc) < scene.fade_in:
                img = _fade(img, (t_global - acc) / scene.fade_in)
            return img
        acc += dur
    return _end_card()


def render_strip() -> None:
    n = 12
    dur = total_duration()
    thumbs = []
    for i in range(n):
        t = dur * i / (n - 1) * 0.999
        img = render_frame(t).resize((480, 270), Image.LANCZOS)
        thumbs.append(img)
    cols, rows = 3, 4
    sheet = Image.new("RGB", (cols * 480, rows * 270), (0, 0, 0))
    for i, th in enumerate(thumbs):
        sheet.paste(th, ((i % cols) * 480, (i // cols) * 270))
    WORK.mkdir(parents=True, exist_ok=True)
    sheet.save(WORK / "strip.png")
    print(f"[OK] 检查图：{WORK / 'strip.png'}  总时长 {dur:.1f}s")


def render_mp4() -> Path:
    WORK.mkdir(parents=True, exist_ok=True)
    frames_dir = WORK / "frames"
    frames_dir.mkdir(parents=True, exist_ok=True)
    for old in frames_dir.glob("*.png"):
        old.unlink()
    total = int(total_duration() * FPS)
    print(f"[RENDER] {total} 帧 @ {FPS}fps", flush=True)
    for i in range(total):
        img = render_frame(i / FPS)
        img.save(frames_dir / f"f{i:05d}.png")
        if i % 90 == 0:
            print(f"   {i}/{total}", flush=True)
    return frames_dir


def encode_mp4(frames_dir: Path, out: Path) -> None:
    import imageio_ffmpeg

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    out.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
        "-framerate", str(FPS), "-i", str(frames_dir / "f%05d.png"),
        "-c:v", "libx264", "-preset", "slow", "-crf", "19",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart",
        str(out),
    ]
    subprocess.run(cmd, check=True)
    print(f"[OK] MP4: {out}  {out.stat().st_size / 1024 / 1024:.1f} MB")


def encode_gif(
    frames_dir: Path,
    out: Path,
    *,
    fps: int = 10,
    width: int = 960,
    start: float = 0.0,
    dur: float = 14.5,
    colors: int = 128,
) -> None:
    import imageio_ffmpeg

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    total = int(dur * fps)
    gif_dir = WORK / "gif_frames"
    gif_dir.mkdir(parents=True, exist_ok=True)
    for old in gif_dir.glob("*.png"):
        old.unlink()
    for i in range(total):
        src = frames_dir / f"f{int((start + i / fps) * FPS):05d}.png"
        img = Image.open(src).resize((width, int(width * H / W)), Image.LANCZOS)
        img.save(gif_dir / f"g{i:05d}.png")
    palette = WORK / "palette.png"
    subprocess.run(
        [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(gif_dir / "g%05d.png"),
         "-vf", f"palettegen=max_colors={colors}:stats_mode=diff", str(palette)],
        check=True,
    )
    out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
         "-framerate", str(fps), "-i", str(gif_dir / "g%05d.png"), "-i", str(palette),
         "-lavfi", "paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle",
         "-loop", "0", str(out)],
        check=True,
    )
    print(f"[OK] GIF: {out}  {out.stat().st_size / 1024 / 1024:.2f} MB")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--strip", action="store_true")
    ap.add_argument("--render", action="store_true")
    ap.add_argument("--gif", action="store_true")
    ap.add_argument("--gif-start", type=float, default=10.85)
    ap.add_argument("--gif-dur", type=float, default=13.8)
    ap.add_argument("--gif-width", type=int, default=900)
    ap.add_argument("--gif-colors", type=int, default=96)
    ap.add_argument("--gif-fps", type=int, default=10)
    args = ap.parse_args()

    for s in SCENES:
        _load_scene(s)

    if args.strip:
        render_strip()
    if args.render:
        frames_dir = render_mp4()
        encode_mp4(frames_dir, OUT_DIR / "promo-30s-1080p.mp4")
    if args.gif:
        frames_dir = WORK / "frames"
        encode_gif(
            frames_dir,
            OUT_DIR / "promo-15s-720p.gif",
            start=args.gif_start,
            dur=args.gif_dur,
            width=args.gif_width,
            colors=args.gif_colors,
            fps=args.gif_fps,
        )


if __name__ == "__main__":
    main()
