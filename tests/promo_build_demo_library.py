"""宣传动画专用「合成演示库」生成器（假课件 / 假逐字稿 / 假笔记 / 假视频）。

铁律：本脚本只会写入 --root 指定的演示目录（默认 C:\\YanheDemo），
并且带有硬闸门：一旦目标路径落在真实项目目录或真实 download 目录内，立即拒绝执行。

用法:
    python tests/promo_build_demo_library.py --root C:\\YanheDemo
    python tests/promo_build_demo_library.py --root C:\\YanheDemo --skip-video
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

PROJECT_ROOT = Path(__file__).resolve().parents[1]
REAL_DOWNLOAD_ROOTS = [PROJECT_ROOT / "download", PROJECT_ROOT / "app" / "engine" / "download"]

FONT_CN = r"C:\Windows\Fonts\msyh.ttc"
FONT_CN_BOLD = r"C:\Windows\Fonts\msyhbd.ttc"

SEMESTER = "2025-2026-1"
PAGE_W, PAGE_H = 1920, 1080
INK = (38, 38, 36)
MUTED = (120, 118, 112)
PAPER = (251, 250, 247)
LINE = (214, 210, 200)

_font_cache: dict[tuple[int, bool], ImageFont.FreeTypeFont] = {}

# 微软雅黑缺少部分上下标字形，绘制前统一替换成 ASCII 写法，避免出现方框
_GLYPH_FIX = {
    "⁻¹": "^(−1)",
    "⁻": "^(−)",
    "⁺": "^+",
    "ⁿ": "^n",
    "ˣ": "^x",
    "₀": "0",
    "₁": "1",
    "ₙ": "n",
    "²": "^2",
    "³": "^3",
}


def _fix_math(text: str) -> str:
    for src, dst in _GLYPH_FIX.items():
        text = text.replace(src, dst)
    return text


def _font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    key = (size, bold)
    if key not in _font_cache:
        _font_cache[key] = ImageFont.truetype(FONT_CN_BOLD if bold else FONT_CN, size)
    return _font_cache[key]


def _wrap(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.FreeTypeFont, max_w: int) -> list[str]:
    lines: list[str] = []
    cur = ""
    for ch in text:
        if ch == "\n":
            lines.append(cur)
            cur = ""
            continue
        if draw.textlength(cur + ch, font=font) > max_w and cur:
            lines.append(cur)
            cur = ch
        else:
            cur += ch
    if cur:
        lines.append(cur)
    return lines


def _base_canvas(course: str, accent: tuple[int, int, int], page: int, total: int, session: str) -> Image.Image:
    img = Image.new("RGB", (PAGE_W, PAGE_H), PAPER)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 14, PAGE_H], fill=accent)
    d.line([(140, 96), (PAGE_W - 140, 96)], fill=LINE, width=2)
    d.text((140, 56), course, font=_font(26), fill=MUTED)
    d.text((140, 108), "本页为宣传演示合成素材，非真实课堂内容", font=_font(22), fill=(170, 166, 156))
    d.text((PAGE_W - 260, 56), session, font=_font(22), fill=MUTED)
    d.text((PAGE_W - 260, 1004), f"{page:02d} / {total:02d}", font=_font(24, True), fill=accent)
    d.rectangle([140, 1004, 180, 1008], fill=accent)
    return img


def render_slide(
    *,
    course: str,
    accent: tuple[int, int, int],
    session: str,
    page: int,
    total: int,
    title: str,
    bullets: list[str],
    kind: str = "normal",
) -> Image.Image:
    img = _base_canvas(course, accent, page, total, session)
    d = ImageDraw.Draw(img)
    title = _fix_math(title)
    bullets = [_fix_math(b) for b in bullets]

    if kind == "cover":
        d.rectangle([140, 300, 148, 780], fill=accent)
        y = 340
        for line in _wrap(d, title, _font(94, True), PAGE_W - 360):
            d.text((200, y), line, font=_font(94, True), fill=INK)
            y += 130
        y += 30
        d.line([(200, y), (1100, y)], fill=accent, width=3)
        y += 40
        for b in bullets:
            d.text((200, y), b, font=_font(34), fill=MUTED)
            y += 62
        return img

    if kind == "geometry":
        # 坐标系 + 曲线 + 割线/切线
        ox, oy = 860, 880
        w, h = 700, 500
        d.line([(ox - 60, oy), (ox + w, oy)], fill=INK, width=3)
        d.line([(ox, oy + 40), (ox, oy - h)], fill=INK, width=3)
        d.text((ox + w - 40, oy + 14), "x", font=_font(30, True), fill=INK)
        d.text((ox - 46, oy - h - 30), "y", font=_font(30, True), fill=INK)

        def curve(t: float) -> tuple[float, float]:
            x = ox + t * w * 0.86
            y = oy - (0.06 + t * t * 0.78) * h
            return x, y

        pts = [curve(i / 120) for i in range(121)]
        d.line(pts, fill=accent, width=5)
        x0 = 0.42
        px, py = curve(x0)
        # 切线
        slope = (curve(x0 + 0.02)[1] - curve(x0 - 0.02)[1]) / (curve(x0 + 0.02)[0] - curve(x0 - 0.02)[0])
        dx = 320
        d.line([(px - dx, py - slope * dx), (px + dx, py + slope * dx)], fill=(60, 90, 160), width=4)
        # 割线
        x1 = 0.78
        qx, qy = curve(x1)
        d.line([(px, py), (qx, qy)], fill=(150, 120, 60), width=3)
        d.ellipse([px - 9, py - 9, px + 9, py + 9], fill=INK)
        d.ellipse([qx - 9, qy - 9, qx + 9, qy + 9], fill=(150, 120, 60))
        d.text((px - 20, py + 24), "P", font=_font(30, True), fill=INK)
        d.text((qx + 14, qy - 34), "Q", font=_font(30, True), fill=(150, 120, 60))
        # 图例（放在坐标系上方空白区，避免压住曲线）
        lx, ly = 930, 360
        d.line([(lx, ly + 14), (lx + 56, ly + 14)], fill=(60, 90, 160), width=4)
        d.text((lx + 74, ly - 6), "切线斜率 = f′(x0)", font=_font(28, True), fill=(60, 90, 160))
        d.line([(lx, ly + 74), (lx + 56, ly + 74)], fill=(150, 120, 60), width=4)
        d.text((lx + 74, ly + 54), "割线斜率 = Δy/Δx", font=_font(28), fill=(150, 120, 60))
    elif kind == "table":
        rows = [
            ("原函数 f(x)", "导函数 f′(x)"),
            ("C（常数）", "0"),
            ("x^n", "n·x^(n−1)"),
            ("sin x", "cos x"),
            ("cos x", "−sin x"),
            ("e^x", "e^x"),
            ("ln x", "1 / x"),
        ]
        top, left, row_h = 350, 900, 88
        col2 = 1760
        col_b = 1330
        d.rectangle([left, top, col2, top + row_h * len(rows)], outline=LINE, width=2)
        for i, (a, b) in enumerate(rows):
            y = top + i * row_h
            if i == 0:
                d.rectangle([left, y, col2, y + row_h], fill=(240, 236, 228))
            d.line([(left, y), (col2, y)], fill=LINE, width=1)
            d.text((left + 34, y + 26), a, font=_font(30, i == 0), fill=INK)
            d.text((col_b, y + 26), b, font=_font(30, True), fill=accent if i else INK)
        d.text((900, top + row_h * len(rows) + 30), "以上公式全部可由定义推导", font=_font(26), fill=MUTED)

    # 标题（normal / geometry / table 共用）
    d.text((140, 190), title, font=_font(58, True), fill=INK)
    d.line([(140, 286), (700, 286)], fill=accent, width=4)

    if kind == "normal":
        y = 360
        for b in bullets:
            if b.startswith("  "):
                d.text((220, y), "·", font=_font(34), fill=accent)
                lines = _wrap(d, b.strip(), _font(36), PAGE_W - 520)
                for ln in lines:
                    d.text((270, y), ln, font=_font(36), fill=INK)
                    y += 62
            else:
                lines = _wrap(d, b, _font(40), PAGE_W - 420)
                for ln in lines:
                    d.text((200, y), ln, font=_font(40), fill=INK)
                    y += 72
            y += 18
    else:
        y = 380
        for b in bullets:
            lines = _wrap(d, b, _font(32), 620)
            for ln in lines:
                d.text((160, y), ln, font=_font(32), fill=INK)
                y += 54
            y += 12
    return img


def render_minor_slide(*, course: str, accent, session: str, page: int, total: int, title: str, bullets: list[str]):
    return render_slide(
        course=course, accent=accent, session=session, page=page, total=total,
        title=title, bullets=bullets, kind="normal",
    )


# ---------------------------------------------------------------- 内容素材


def hm(sec: float) -> str:
    mm, ss = divmod(int(sec), 60)
    return f"{mm:02d}:{ss:02d}"


def hw_slides() -> list[dict]:
    return [
        {
            "kind": "cover",
            "title": "导数的定义与\n几何意义",
            "bullets": ["第 12 周 · 星期三 · 第 3 大节", "授课：示例教师（虚构人物）"],
        },
        {
            "title": "一、复习：从平均变化率到瞬时变化率",
            "bullets": [
                "函数 y = f(x) 从 x₀ 到 x₀ + Δx 的平均变化率：",
                "  Δy/Δx = [ f(x₀+Δx) − f(x₀) ] / Δx",
                "它描述的是割线斜率，反映一段区间内的平均快慢",
                "我们希望让 Δx 越来越小，让「平均」逼近「瞬时」",
            ],
        },
        {
            "title": "二、导数的定义",
            "bullets": [
                "若极限 lim(Δx→0) [ f(x₀+Δx) − f(x₀) ] / Δx 存在，",
                "则称 f(x) 在 x₀ 处可导，该极限值记作 f′(x₀)",
                "f′(x₀) = lim(Δx→0) Δy / Δx",
                "三个关键词：Δx 趋于零、双侧逼近、极限存在",
            ],
        },
        {
            "title": "三、左导数与右导数",
            "bullets": [
                "左导数：Δx → 0⁻ 时的极限",
                "右导数：Δx → 0⁺ 时的极限",
                "可导 ⇔ 左导数、右导数都存在且相等",
                "分段函数在分界点处必须分左右讨论",
                "反例：y = |x| 在 x = 0 处不可导",
            ],
        },
        {
            "kind": "geometry",
            "title": "四、几何意义：切线斜率",
            "bullets": [
                "f′(x₀) 就是曲线 y = f(x)",
                "在点 (x₀, f(x₀)) 处切线",
                "的斜率",
                "割线 → 切线：Δx 趋于 0，",
                "割线绕 P 点旋转",
            ],
        },
        {
            "title": "五、可导与连续的关系",
            "bullets": [
                "可导 ⇒ 连续（可导是更强的条件）",
                "连续 ⇏ 可导：尖点、垂直切线都不可导",
                "y = |x| 在 x = 0 处连续，但左右导数不相等",
                "直观理解：尖点处没有唯一的切线",
            ],
        },
        {
            "title": "六、用定义求导的三步法",
            "bullets": [
                "第一步：求增量 Δy = f(x₀+Δx) − f(x₀)",
                "第二步：算比值 Δy/Δx，先约分再取极限",
                "第三步：令 Δx → 0，得到 f′(x₀)",
                "例：f(x) = x²，求得 f′(x) = 2x",
                "书写规范：三步写清楚，考试按步给分",
            ],
        },
        {
            "kind": "table",
            "title": "七、基本初等函数导数表",
            "bullets": [
                "要求熟记",
                "全部可由定义推导",
                "考试中直接使用",
            ],
        },
        {
            "title": "八、三个易错点",
            "bullets": [
                "① Δx 是「趋于零」不是「等于零」，分母不能为 0",
                "② 分段函数在分界点漏讨论左右导数",
                "③ 记号 f′(x₀) 与 [f(x₀)]′ 含义不同，后者恒为 0",
                "作业里这三条错得最多",
            ],
        },
        {
            "title": "九、本节小结",
            "bullets": [
                "导数 = 瞬时变化率 = 切线斜率",
                "定义式是一切求导公式的源头",
                "可导蕴含连续，连续不蕴含可导",
                "课后作业：用定义重算教材本节的 5 道计算题",
            ],
        },
    ]


HW_SCRIPT: list[tuple[int, str]] = [
    (20, "好，同学们，我们开始上课。今天这一节讲导数的定义和它的几何意义。"),
    (25, "上一节课我们先把函数的变化率这个概念铺垫了一下，今天要把它讲透。"),
    (30, "这一节在后面讲微分、讲积分的时候都会反复用到，所以定义一定要记牢。"),
    (28, "先说一句，看到屏幕上这个公式不要急着背，我们先看图，图看懂了公式自然就懂。"),
    (32, "我们先把平均变化率拿出来复习，因为导数就是从平均变化率取极限得到的。"),
    (30, "也就是说，导数的本质是「平均」变成「瞬时」，这是今天一整节课的主线。"),
    (25, "好，那我们正式进入这一章，先看复习部分。"),
    (20, "给一个函数 y 等于 f 括号 x，我们在 x0 这一点附近取一个增量，记作 Δx。"),
    (30, "那么函数值的增量 Δy 就等于 f(x0+Δx) 减去 f(x0)。"),
    (30, "这两个增量一比，Δy 除以 Δx，就是这一段区间的平均变化率。"),
    (28, "从图上看，它正好是连接两点的割线的斜率，这条线我们叫割线。"),
    (32, "平均值有个问题：它只告诉你这段区间的平均快慢，不告诉你某一点有多快。"),
    (30, "举个生活里的例子，汽车的平均速度是六十，但某一瞬间可能是一百二，也可能是零。"),
    (30, "所以我们希望让 Δx 越来越小，让「平均」逼近「瞬时」。"),
    (30, "于是就有了导数的定义：只要求 Δx 趋于零时，这个比值的极限存在。"),
    (30, "这个极限我们记作 f 一撇 x0，读作 f 在 x0 处的导数。"),
    (32, "注意定义里「极限存在」四个字是关键，极限不存在我们就叫不可导。"),
    (30, "另外，Δx 趋于零是双向的，可以从左边来，也可以从右边来。"),
    (28, "严格说，我们要求两边的极限都存在，并且相等。"),
    (32, "这就是定义的全部内容，看着很短，但每一条都要抠清楚。"),
    (28, "我们把定义式再抄一遍，注意分母是 Δx，不是零。"),
    (30, "接下来是左导数和右导数，这是考试很喜欢考的一个点。"),
    (30, "如果 Δx 从负的方向趋于零，得到的就是左导数。"),
    (28, "如果从正的方向趋于零，得到的是右导数。"),
    (32, "结论是：可导等价于左右导数都存在，而且相等。"),
    (30, "这一点在我们遇到分段函数的时候特别重要，分界点必须分左右讨论。"),
    (30, "比如绝对值函数在零点，左导数是负一，右导数是正一，不相等，所以不可导。"),
    (30, "这个例子请一定记住，后面讲可导和连续的关系还要用它。"),
    (30, "现在我们来看几何意义，这是理解导数最直观的部分。"),
    (32, "曲线上有两个点，连线就是割线，割线的斜率就是平均变化率。"),
    (30, "当第二个点沿着曲线滑向第一个点，也就是 Δx 趋于零的时候。"),
    (30, "割线就绕着这个点旋转，最后稳定在一条线上，这条线就是切线。"),
    (30, "所以 f 一撇 x0 就是切线斜率，这就是导数的几何意义。"),
    (28, "也可以理解成曲线在这一点的陡峭程度。"),
    (30, "斜率大说明曲线陡，斜率小说明平缓，斜率为零说明这里有水平切线。"),
    (30, "再讲一个重要的关系：可导一定连续。"),
    (30, "因为可导意味着 Δy 除以 Δx 有极限，那 Δy 本身当然趋于零，这就是连续的定义。"),
    (30, "但是反过来不成立，连续不一定可导，尖点就是典型的反例。"),
    (32, "所以可导是比连续更强的条件，这一点在判断函数性质时很有用。"),
    (28, "记住这两个箭头：可导推连续，连续推不出可导。"),
    (30, "还有一个常见的坑：函数在某点连续，但那里可能有垂直切线，同样不可导。"),
    (30, "好，这部分我们过一下，接下来动手算。"),
    (32, "下面我们用定义来算一个具体的导数，过程就是所谓的三步法。"),
    (30, "第一步，写出增量 Δy，把两点的函数值相减。"),
    (30, "第二步，算比值，这一步的关键是先约分，千万别直接代零。"),
    (30, "第三步，让 Δx 趋于零，得到结果。"),
    (30, "我们用 f(x) 等于 x 平方试一下，算出来是 2x，正好跟公式对得上。"),
    (28, "对于一次函数，用定义算出来是常数，这也符合直觉。"),
    (30, "注意步骤的规范性，考试里把三步写清楚是给分的。"),
    (28, "下面这些基本初等函数的导数，要求背下来。"),
    (30, "常数函数导数是零，幂函数是 n 乘 x 的 n 减一次方。"),
    (30, "正弦变余弦，余弦变负正弦，注意那个负号别丢。"),
    (30, "指数函数 e 的 x 次方导数是它自己，这个性质非常漂亮。"),
    (28, "对数函数 ln x 的导数是 x 分之一。"),
    (30, "这些公式都是从定义推出来的，所以定义一定要理解，不要只背结论。"),
    (30, "我们再看一眼这个表，把它拍下来或者抄到笔记本上。"),
    (28, "好，下一页，我们讲几个易错的地方。"),
    (30, "最后讲三个易错点，都是作业里错得最多的。"),
    (30, "第一，Δx 是趋于零，不是等于零，分母不能为零。"),
    (30, "第二，分段函数在分界点一定要分左右讨论，不能想当然。"),
    (30, "第三，记号不要写混，f 一撇 x0 和 f(x0) 的导数不是一回事。"),
    (28, "第三个其实是在说：求导的对象是函数，不是某一点的函数值。"),
    (30, "这三条在批改作业的时候出现的频率最高。"),
    (30, "记下来，做题之前先想一遍。"),
    (30, "我们小结一下今天的内容。"),
    (30, "导数就是瞬时变化率，几何上是切线斜率。"),
    (30, "定义式是所有求导公式的源头，左右导数是判断可导的工具。"),
    (30, "可导蕴含连续，连续不蕴含可导，这两个箭头不要记反。"),
    (28, "课后作业是教材这一节后面的计算题，请自己动手用定义算一遍。"),
    (30, "下节课我们讲求导法则，包括乘积法则和复合函数的链式法则。"),
    (30, "好，今天我们就讲到这里，下课。"),
]


def hw_notes(segs: list[dict]) -> str:
    t = {i: segs[i]["start"] for i in range(len(segs))}
    return f"""## 一、这节课要解决什么

把「平均变化率」一步步推向「瞬时变化率」，并给出导数的严格定义与几何解释。

> [!NOTE]
> 一句话记牢：**导数 = 瞬时变化率 = 切线斜率** `[{hm(t[3])}]` `[PPT_3]`

## 二、导数的定义

$$f'(x_0)=\\lim_{{\\Delta x\\to 0}}\\frac{{f(x_0+\\Delta x)-f(x_0)}}{{\\Delta x}}$$

- 三个关键词：**Δx 趋于零**、**双侧逼近**、**极限存在** `[{hm(t[14])}]` `[PPT_3]`
- 左导数与右导数都存在且相等 ⇔ 该点可导 `[{hm(t[21])}]` `[PPT_4]`
- 反例：$y=|x|$ 在 $x=0$ 处连续，但左右导数不相等，故不可导

### 左右导数速查

| 情形 | 左导数 | 右导数 | 是否可导 |
| :--- | :--- | :--- | :--- |
| 两侧相等 | 存在 | 存在 | 可导 |
| 两侧不等（尖点） | 存在 | 存在 | **不可导** |
| 一侧不存在 | — | 存在 | 不可导 |

## 三、几何意义

割线绕定点旋转，当 Δx → 0 时收敛为切线，其斜率即 $f'(x_0)$。`[{hm(t[28])}]` `[PPT_5]`

```mermaid
flowchart LR
  A[两点割线：平均变化率] -->|Δx 趋于 0| B[切线：瞬时变化率]
  B --> C["导数值 f′(x0)"]
```

> [!IMPORTANT]
> 斜率为零意味着曲线在该点有**水平切线**，这往往是极值点的候选位置。

## 四、可导与连续

- **可导 ⇒ 连续**：Δy/Δx 有极限，则 Δy → 0 `[{hm(t[35])}]` `[PPT_6]`
- **连续 ⇏ 可导**：尖点、垂直切线都是反例
- 做题口诀：先看连续，再分左右，最后再谈可导

## 五、用定义求导的三步法

1. 求增量：$\\Delta y = f(x_0+\\Delta x) - f(x_0)$
2. 求比值：$\\dfrac{{\\Delta y}}{{\\Delta x}}$，**先约分**，再取极限
3. 令 $\\Delta x \\to 0$，得 $f'(x_0)$ `[{hm(t[42])}]` `[PPT_7]`

例：$f(x)=x^2$ → $\\Delta y = 2x_0\\Delta x + (\\Delta x)^2$ → 比值 $= 2x_0 + \\Delta x$ → 极限 $= 2x_0$。

## 六、必背导数表 `[{hm(t[49])}]` `[PPT_8]`

| 原函数 | 导函数 |
| :--- | :--- |
| $C$ | $0$ |
| $x^n$ | $nx^{{n-1}}$ |
| $\\sin x$ | $\\cos x$ |
| $\\cos x$ | $-\\sin x$ |
| $e^x$ | $e^x$ |
| $\\ln x$ | $1/x$ |

## 七、三个易错点 `[{hm(t[57])}]` `[PPT_9]`

1. Δx 是「趋于零」而不是「等于零」，分母不能为 0
2. 分段函数在分界点必须分左右讨论
3. $f'(x_0)$ 与 $[f(x_0)]'$ 含义不同，后者恒为 0

## 八、一句话小结

定义式是所有求导公式的源头；几何意义让「极限」这件事变得看得见。`[{hm(t[64])}]` `[PPT_10]`
"""


# ---------------------------------------------------------------- 次要课程（展柜用）


def minor_course_specs() -> list[dict]:
    return [
        {
            "name": "线性代数（演示用）",
            "accent": (46, 110, 100),
            "sessions": [
                {
                    "label": "第 12 周 星期一 第 1 大节",
                    "title": "矩阵的秩与线性方程组解的结构",
                    "minutes": 20,
                    "slides": [
                        ("一、秩的定义", ["矩阵 A 的秩 = 最大线性无关行组的行数", "记作 r(A)", "行秩与列秩相等"]),
                        ("二、初等行变换不改变秩", ["只用三类行变换：交换、倍乘、相加", "化为行阶梯形，数非零行"]),
                        ("三、解的存在性", ["r(A) = r(A|b) 时方程组相容", "r(A) < r(A|b) 时无解"]),
                        ("四、解的结构", ["r(A) = n 时唯一解", "r(A) < n 时无穷多解，含 n−r 个自由变量"]),
                        ("五、例题", ["三阶方阵求秩并判断解的情况", "先化阶梯形，再回代"]),
                        ("六、小结", ["秩是刻画「独立信息量」的尺子", "解的个数由秩与未知量个数共同决定"]),
                    ],
                },
                {
                    "label": "第 13 周 星期一 第 1 大节",
                    "title": "特征值与特征向量初步",
                    "minutes": 18,
                    "slides": [
                        ("一、定义", ["若 Ax = λx 且 x ≠ 0", "则 λ 为特征值，x 为特征向量"]),
                        ("二、特征多项式", ["det(A − λI) = 0", "解出全部特征值"]),
                        ("三、几何意义", ["特征向量方向在变换下保持不变", "只被拉伸或压缩 λ 倍"]),
                        ("四、性质", ["迹 = 特征值之和", "行列式 = 特征值之积"]),
                        ("五、小结", ["先解多项式，再回代求向量"]),
                    ],
                },
            ],
        },
        {
            "name": "大学物理（演示用）",
            "accent": (58, 86, 160),
            "sessions": [
                {
                    "label": "第 12 周 星期二 第 2 大节",
                    "title": "简谐运动的运动学与能量",
                    "minutes": 20,
                    "slides": [
                        ("一、简谐运动的定义", ["回复力 F = −kx", "加速度与位移成正比且反向"]),
                        ("二、运动学方程", ["x = A cos(ωt + φ)", "ω = √(k/m)，T = 2π/ω"]),
                        ("三、速度与加速度", ["v 领先 x 相位 π/2", "a 与 x 反相"]),
                        ("四、能量转化", ["E = ½kA² 守恒", "动能与势能相互转化"]),
                        ("五、例题", ["由图像读振幅与周期", "求相位与初相"]),
                        ("六、小结", ["简谐运动是正弦式的往复运动"]),
                    ],
                },
                {
                    "label": "第 13 周 星期二 第 2 大节",
                    "title": "机械波的形成与波的叠加",
                    "minutes": 18,
                    "slides": [
                        ("一、波的形成", ["振动在介质中的传播", "传播的是相位与能量"]),
                        ("二、波函数", ["y = A cos(ωt − kx)", "k = 2π/λ"]),
                        ("三、叠加原理", ["同向同频相干叠加", "形成稳定的干涉图样"]),
                        ("四、驻波", ["两列反向行波叠加", "波节与波腹位置固定"]),
                        ("五、小结", ["波是振动的传播，不是物质的迁移"]),
                    ],
                },
            ],
        },
    ]


def build_minor_session(course: dict, spec: dict, total_min: int) -> dict:
    course_name = course["name"]
    accent = course["accent"]
    slides = spec["slides"]
    folder = Path(course["_dir"]) / spec["label"]
    paths = {
        "root": folder,
        "media": folder / "media",
        "slides": folder / "slides",
        "transcript": folder / "transcript",
        "notes": folder / "notes",
        "cache": folder / "cache",
    }
    for p in paths.values():
        p.mkdir(parents=True, exist_ok=True)

    n = len(slides)
    span = total_min * 60
    per = span / n
    slide_meta = []
    for i, (title, bullets) in enumerate(slides, start=1):
        img = render_minor_slide(
            course=course_name, accent=accent, session=spec["label"],
            page=i, total=n, title=title, bullets=list(bullets),
        )
        name = f"slide_{i:03d}.png"
        img.save(paths["slides"] / name, optimize=True)
        slide_meta.append(
            {
                "slide_id": f"slide_{i:03d}",
                "image": name,
                "ocr_text": title + "\n" + "\n".join(bullets),
                "segments": [{"start_sec": round((i - 1) * per, 2), "end_sec": round(i * per, 2)}],
            }
        )

    # 逐字稿：按页展开成讲解句
    segments: list[dict] = []
    cursor = 0.0
    for i, (title, bullets) in enumerate(slides):
        opener = f"我们看第{i + 1}页，{title.split('、')[-1]}。"
        for j, b in enumerate([opener, *bullets]):
            dur = per / (len(bullets) + 1)
            segments.append(
                {
                    "start": round(cursor, 2),
                    "end": round(cursor + dur, 2),
                    "text": b if isinstance(b, str) else str(b),
                    "avg_logprob": -0.24,
                    "no_speech_prob": 0.02,
                }
            )
            cursor += dur

    return {
        "course_name": course_name,
        "label": spec["label"],
        "title": spec["title"],
        "paths": paths,
        "slide_meta": slide_meta,
        "segments": segments,
        "total_sec": cursor,
        "minutes": total_min,
    }


# ---------------------------------------------------------------- 主课程（高数）


def build_hw_session(course: dict) -> dict:
    course_name = course["name"]
    accent = course["accent"]
    label = "第 12 周 星期三 第 3 大节"
    title = "导数的定义与几何意义"
    folder = Path(course["_dir"]) / label
    paths = {
        "root": folder,
        "media": folder / "media",
        "slides": folder / "slides",
        "transcript": folder / "transcript",
        "notes": folder / "notes",
        "cache": folder / "cache",
    }
    for p in paths.values():
        p.mkdir(parents=True, exist_ok=True)

    slides = hw_slides()
    n = len(slides)
    per = 210.0
    slide_meta = []
    for i, s in enumerate(slides, start=1):
        img = render_slide(
            course=course_name, accent=accent, session=label, page=i, total=n,
            title=s["title"], bullets=s["bullets"], kind=s.get("kind", "normal"),
        )
        name = f"slide_{i:03d}.png"
        img.save(paths["slides"] / name, optimize=True)
        slide_meta.append(
            {
                "slide_id": f"slide_{i:03d}",
                "image": name,
                "ocr_text": s["title"] + "\n" + "\n".join(s["bullets"]).replace("\n", " "),
                "segments": [{"start_sec": round((i - 1) * per, 2), "end_sec": round(i * per, 2)}],
            }
        )

    segments = []
    cursor = 0.0
    for dur, text in HW_SCRIPT:
        segments.append(
            {
                "start": round(cursor, 2),
                "end": round(cursor + dur, 2),
                "text": text,
                "avg_logprob": -0.18,
                "no_speech_prob": 0.01,
            }
        )
        cursor += dur

    return {
        "course_name": course_name,
        "label": label,
        "title": title,
        "paths": paths,
        "slide_meta": slide_meta,
        "segments": segments,
        "total_sec": cursor,
        "minutes": 35,
    }


# ---------------------------------------------------------------- 写盘


def write_common(session: dict, hotwords: list[str]) -> None:
    paths = session["paths"]
    segs = session["segments"]
    slide_payload = {
        "non_ppt_filtered": 6,
        "revisit_merged": 2,
        "video_clips": [],
        "slides": session["slide_meta"],
    }
    (paths["slides"] / "slides_index.json").write_text(
        json.dumps(slide_payload, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    (paths["transcript"] / "transcript_cleaned.json").write_text(
        json.dumps(segs, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    lines = []
    for seg in segs:
        mm, ss = divmod(int(seg["start"]), 60)
        lines.append(f"[{mm:02d}:{ss:02d}] {seg['text']}")
    (paths["transcript"] / "transcript_cleaned.txt").write_text("\n".join(lines), encoding="utf-8")
    (paths["transcript"] / "hotwords.txt").write_text("\n".join(hotwords) + "\n", encoding="utf-8")
    meta = {
        "primary_title": session["title"],
        "time_slot": session["label"],
        "course_name": session["course_name"],
        "hotwords_count": len(hotwords),
    }
    (paths["root"] / "meta.json").write_text(
        json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8"
    )


def write_video_list(session: dict, list_file: Path) -> None:
    per = session["total_sec"] / len(session["slide_meta"])
    lines = ["ffconcat version 1.0"]
    for s in session["slide_meta"]:
        lines.append(f"file '{(session['paths']['slides'] / s['image']).as_posix()}'")
        lines.append(f"duration {per:.3f}")
    # 结尾重复最后一帧，避免 ffmpeg 截断
    last = session["slide_meta"][-1]["image"]
    lines.append(f"file '{(session['paths']['slides'] / last).as_posix()}'")
    list_file.write_text("\n".join(lines) + "\n", encoding="utf-8")


def build_video(session: dict, ffmpeg: str, workdir: Path) -> Path:
    list_file = workdir / f"concat_{abs(hash(str(session['paths']['root']))) % 10**8}.txt"
    write_video_list(session, list_file)
    out = session["paths"]["media"] / "lecture.mp4"
    cmd = [
        ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
        "-f", "concat", "-safe", "0", "-i", str(list_file),
        "-vf", "scale=1280:720,fps=10,format=yuv420p",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "30",
        "-g", "20", "-movflags", "+faststart",
        str(out),
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=r"C:\YanheDemo")
    ap.add_argument("--skip-video", action="store_true")
    args = ap.parse_args()

    root = Path(args.root).expanduser().resolve()
    # ---------- 硬闸门：绝不写进真实目录 ----------
    if root == PROJECT_ROOT or PROJECT_ROOT in root.parents:
        print(f"[STOP] 演示库根目录落在了项目目录内：{root}")
        return 2
    for real in REAL_DOWNLOAD_ROOTS:
        if real == root or real in root.parents or root in real.parents:
            print(f"[STOP] 演示库根目录与真实数据目录重叠：{root} vs {real}")
            return 2
    if root.exists() and not (root / ".yanhe_demo_root").exists() and any(root.iterdir()):
        print(f"[STOP] {root} 已存在且不是本脚本创建的目录，拒绝覆盖。")
        return 2

    download = root / "download"
    download.mkdir(parents=True, exist_ok=True)
    (root / ".yanhe_demo_root").write_text("demo library for promo capture\n", encoding="utf-8")

    hw = {
        "name": "高等数学（演示用）",
        "accent": (168, 74, 42),
        "_dir": download / SEMESTER / "高等数学（演示用）",
    }
    hw["_dir"].mkdir(parents=True, exist_ok=True)

    main_session = build_hw_session(hw)
    hw_hotwords = [
        "导数", "瞬时变化率", "平均变化率", "割线", "切线", "极限",
        "左导数", "右导数", "可导", "连续", "尖点", "链式法则",
    ]
    write_common(main_session, hw_hotwords)
    (main_session["paths"]["notes"] / "notes.md").write_text(
        hw_notes(main_session["segments"]), encoding="utf-8"
    )

    extra_hw_label = "第 11 周 星期三 第 3 大节"
    extra = {
        "label": extra_hw_label,
        "title": "函数极限的计算方法",
        "course_name": hw["name"],
        "accent": hw["accent"],
    }
    extra_dir = hw["_dir"] / extra_hw_label
    for name in ("media", "slides", "transcript", "notes", "cache"):
        (extra_dir / name).mkdir(parents=True, exist_ok=True)
    extra_slides = [
        ("一、极限的四则运算", ["前提：两个极限都存在", "分母极限不为零"]),
        ("二、重要极限", ["lim(sin x / x) = 1", "lim(1+1/x)^x = e"]),
        ("三、等价无穷小替换", ["只能在乘除中替换", "加减中替换要谨慎"]),
        ("四、洛必达法则", ["0/0 或 ∞/∞ 型", "求导后极限存在才可用"]),
        ("五、小结", ["先判断类型，再选方法"]),
    ]
    extra_slide_meta = []
    for i, (t, bs) in enumerate(extra_slides, start=1):
        img = render_minor_slide(
            course=hw["name"], accent=hw["accent"], session=extra_hw_label,
            page=i, total=len(extra_slides), title=t, bullets=list(bs),
        )
        nm = f"slide_{i:03d}.png"
        img.save(extra_dir / "slides" / nm, optimize=True)
        extra_slide_meta.append(
            {
                "slide_id": f"slide_{i:03d}",
                "image": nm,
                "ocr_text": t + "\n" + "\n".join(bs),
                "segments": [{"start_sec": (i - 1) * 240.0, "end_sec": i * 240.0}],
            }
        )
    segs = []
    cursor = 0.0
    for i, (t, bs) in enumerate(extra_slides, start=1):
        for b in [f"这一页我们讲{t.split('、')[-1]}。", *bs]:
            segs.append(
                {
                    "start": round(cursor, 2), "end": round(cursor + 40.0, 2),
                    "text": b, "avg_logprob": -0.22, "no_speech_prob": 0.02,
                }
            )
            cursor += 40.0
    (extra_dir / "slides" / "slides_index.json").write_text(
        json.dumps(
            {"non_ppt_filtered": 2, "revisit_merged": 1, "video_clips": [], "slides": extra_slide_meta},
            indent=2, ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    (extra_dir / "transcript" / "transcript_cleaned.json").write_text(
        json.dumps(segs, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    (extra_dir / "transcript" / "transcript_cleaned.txt").write_text(
        "\n".join(f"[{hm(s['start'])}] {s['text']}" for s in segs), encoding="utf-8"
    )
    (extra_dir / "transcript" / "hotwords.txt").write_text(
        "\n".join(["极限", "等价无穷小", "洛必达法则", "重要极限"]) + "\n", encoding="utf-8"
    )
    (extra_dir / "meta.json").write_text(
        json.dumps(
            {
                "primary_title": extra["title"],
                "time_slot": extra_hw_label,
                "course_name": hw["name"],
                "hotwords_count": 4,
            },
            indent=2, ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    (extra_dir / "notes" / "notes.md").write_text(
        "## 一、极限四则运算\n\n- 前提是两个极限都存在 `[00:40]` `[PPT_1]`\n\n"
        "## 二、两个重要极限\n\n$$\\lim_{x\\to 0}\\frac{\\sin x}{x}=1$$\n\n"
        "$$\\lim_{x\\to\\infty}\\left(1+\\frac{1}{x}\\right)^x=e$$\n\n"
        "## 三、洛必达法则\n\n- 只处理 $0/0$ 与 $\\infty/\\infty$ `[04:00]` `[PPT_4]`\n",
        encoding="utf-8",
    )

    minor_sessions = []
    for spec in minor_course_specs():
        cdir = download / SEMESTER / spec["name"]
        cdir.mkdir(parents=True, exist_ok=True)
        course = {"name": spec["name"], "accent": spec["accent"], "_dir": cdir}
        (cdir / "course.json").write_text(
            json.dumps({"session_order": [s["label"] for s in spec["sessions"]]}, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
        for s in spec["sessions"]:
            built = build_minor_session(course, s, s["minutes"])
            write_common(built, [s["title"], spec["name"].replace("（演示用）", "")])
            (built["paths"]["notes"] / "notes.md").write_text(
                f"## {built['title']}\n\n"
                + "\n".join(f"- {b} `[{hm(seg['start'])}]`" for b, seg in zip(
                    [x for sl in s["slides"] for x in sl[1]], built["segments"][: len([x for sl in s['slides'] for x in sl[1]])]
                ))
                + "\n\n> [!NOTE]\n> 本节为宣传演示合成内容。\n",
                encoding="utf-8",
            )
            minor_sessions.append(built)

    (hw["_dir"] / "course.json").write_text(
        json.dumps({"session_order": [main_session["label"], extra_hw_label]}, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    # 演示配置（假模型指向本地假答话机；主题用默认）
    cfg_dir = download / "_config"
    cfg_dir.mkdir(parents=True, exist_ok=True)
    (cfg_dir / "global_config.json").write_text(
        json.dumps(
            {
                "storage_root": "./download",
                "theme": "rhinelab-dark",
                "llm": {
                    "provider": "openai-compatible",
                    "model": "demo-tutor",
                    "base_url": "http://127.0.0.1:18799/v1",
                    "note_preset": "detailed",
                    "enable_ai_notes": True,
                    "enable_ai_hotwords": False,
                    "enable_ai_title": True,
                    "enable_ai_asr_fix": False,
                },
            },
            indent=2, ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    manifest = {
        "root": str(root),
        "download_root": str(download),
        "main_session_dir": str(main_session["paths"]["root"]),
        "main_session_label": main_session["label"],
        "main_session_total_sec": round(main_session["total_sec"], 2),
        "sessions": [
            {
                "dir": str(main_session["paths"]["root"]),
                "label": main_session["label"],
                "minutes": main_session["minutes"],
                "segments": len(main_session["segments"]),
                "slides": len(main_session["slide_meta"]),
            }
        ],
    }

    if not args.skip_video:
        try:
            import imageio_ffmpeg

            ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
            workdir = root / "_work"
            workdir.mkdir(parents=True, exist_ok=True)
            targets = [main_session, *minor_sessions]
            for i, sess in enumerate(targets, start=1):
                print(f"[VIDEO] {i}/{len(targets)} {sess['paths']['root'].name} ...", flush=True)
                out = build_video(sess, ffmpeg, workdir)
                print(f"[VIDEO] -> {out} ({out.stat().st_size // 1024} KB)", flush=True)
            shutil.rmtree(workdir, ignore_errors=True)
        except Exception as exc:  # noqa: BLE001
            print(f"[WARN] 视频生成失败（不影响截图，但四联动镜头会没画面）：{exc}")

    (root / "_promo_manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    print("[OK] 演示库已生成：", root)
    print("[OK] 主课次：", main_session["paths"]["root"])
    print(f"[OK] 主课次时长 {main_session['total_sec']:.0f}s，逐字稿 {len(main_session['segments'])} 段")
    return 0


if __name__ == "__main__":
    sys.exit(main())
