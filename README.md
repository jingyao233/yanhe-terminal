# 延河终端 · Yanhe Terminal

> **把一节 2 小时的录播课，变成可检索、可跳转、带公式和插图的 AI 笔记。**
> 面向高校录播课堂的桌面学习工作台：拉课 → 抽 PPT → 语音转写 → 同屏纠错 → AI 笔记 → 全库检索，一条流水线跑完，全程本地保存。

[![Release](https://img.shields.io/github/v/release/jingyao233/yanhe-terminal?label=%E6%9C%80%E6%96%B0%E7%89%88)](https://github.com/jingyao233/yanhe-terminal/releases)
[![Downloads](https://img.shields.io/github/downloads/jingyao233/yanhe-terminal/total?label=%E4%B8%8B%E8%BD%BD)](https://github.com/jingyao233/yanhe-terminal/releases)
[![Stars](https://img.shields.io/github/stars/jingyao233/yanhe-terminal?style=social)](https://github.com/jingyao233/yanhe-terminal/stargazers)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078d4.svg)](#)

<p align="center">
  <img src="app/build/icon.png" width="132" alt="延河终端图标" />
</p>

---

## 它到底解决什么

期末复习时，你面对的是：两小时的录播视频、老师发的 200 页 PDF、一堆散落的截图、以及"这个知识点到底在第几分钟讲过"的茫然。

延河终端把这些一次性收拢：

| 以前 | 用延河终端之后 |
| :--- | :--- |
| 拖进度条找某页 PPT 落在哪一分钟 | 点一下 PPT，视频、逐字稿、笔记三方同时跳到那一刻 |
| 边看边手动记笔记，错过老师口述的重点 | AI 按 PPT 页面对齐生成结构化笔记，公式、流程图、表格齐全 |
| 想找"某概念在哪节课讲过"要一节节翻 | `Ctrl + K` 全库检索，直接定位到课程与秒数 |
| 一份讲义和视频两套进度，来回对不上 | PPT 讲义可直接合并导入，与视频进度自动对齐 |

---

## 核心能力

**① 三种入口，断点续跑**
单节课次拉流、整门课批量队列、本地视频/PPT/逐字稿直通。加密视频流自动合并，中途中断可续跑，单条异常只跳过该条。

**② PPT 智能抽帧**
视觉指纹查重 + 判稳过滤，自动剔除黑屏 / 桌面 / `No Signal` 干扰帧；PPT 内嵌的演示视频会按所属幻灯片切片，在工作台里隔页穿插播放。

**③ 显卡加速语音转写**
自动探测 CUDA / DirectML / CPU。实测（60 秒真实课堂音频、medium 模型）：CPU 约 24 秒，显卡约 2.7 秒（**约 22 倍实时**）。一节课 2 小时，从约 48 分钟压到约 5 分钟。

**④ 同屏 PPT 交叉纠错**
用当页 PPT 的 OCR 专业名词做热词，配合 `pypinyin` 拼音模糊音 + `rapidfuzz` 相似度，把"区服极限 → 屈服极限"这类同音错字自动纠正。

**⑤ AI 结构化笔记**
超长课程自动续写、分章独立精修；支持 KaTeX 公式、Mermaid 流程图、ECharts 图表、代码块、3D 模型与提示卡片。

**⑥ 四方时间锚点**
视频进度 / PPT 页码 / 逐字稿段落 / 笔记时间徽章，任点一处，其余三处同步跳转；支持点选或框选 PPT 局部直接问 AI。

**⑦ 档案库与复习闭环**
3D 唱片展柜与网格双视图、跨课程拖拽归档、自然课次排序；Quiz / Anki 记忆卡 / 错题本 / 番茄钟一应俱全。

**⑧ 本地优先与安全**
课程、笔记、密钥全部存放在你自己的电脑里；凭证本地加密，不上传任何第三方服务器。

---

## 下载与安装

1. 打开 [**Releases**](https://github.com/jingyao233/yanhe-terminal/releases/latest)，下载 `yanhe-terminal-setup-x.y.z.exe`。
2. 双击安装（支持自选安装目录、创建桌面与开始菜单快捷方式），装完即可使用，**无需安装 Python 或 Node.js**。
3. 后续升级：软件内「系统设置 → 应用版本与一键更新 → 检查更新」。

> **关于显卡加速包**：CUDA 运算库约 1.9 GB，为控制安装包体积，它被做成**可选组件**——在「系统设置 → 硬件加速」里点一下即可下载（约 0.9 GB，自动选最快线路），装完仅需几秒，升级软件不会丢，随时可一键卸载。不装也能正常用，只是语音转写走 CPU 会慢一些。
>
> **关于语音模型**：Faster-Whisper 权重同样不打包，首次使用本地转写时按需下载到数据目录 `_models/`。

---

## 界面速览

![延河终端界面演示：点笔记时间戳，PPT / 逐字稿 / 视频同时到位](docs/media/promo/promo-15s-720p.gif)

| 页面 | 你会看到 |
| :--- | :--- |
| **总览控制台** | 三路输入（单节 / 批量 / 本地直通）、双层进度条、最近课程快跳 |
| **学习工作台** | 视频、幻灯片（含内嵌视频切片）、逐字稿、AI 笔记、问答、笔记编辑六面板自由排版 |
| **课程档案库** | 3D 唱片展柜 / 网格卡片双视图，拖拽归档与重命名 |
| **系统设置** | 9 套皮肤、LLM 与 ASR 厂商预设、硬件加速包管理、镜像源与一键更新 |

> 以上动图（[30 秒完整版](docs/media/promo/promo-30s-1080p.mp4)）全部使用**合成演示数据**拍摄：课程名带「（演示用）」、课件与逐字稿均为虚构，不含任何真实课堂内容与个人信息。

---

## 常见问题

<details>
<summary><b>为什么安装包只有 350 MB，却还要单独下"加速包"和"模型"？</b></summary>

因为它们是**可选**的：不装加速包的纯 CPU 用户、以及用云端识别接口的用户，不需要为 1.9 GB 的 CUDA 库和几百 MB 的模型买单。按需下载，才让安装包维持在 350 MB。
</details>

<details>
<summary><b>我的课程视频会上传到服务器吗？</b></summary>

不会。视频、音频、PPT、笔记、密钥全部保存在本机数据目录。只有在你自己配置并启用云端大模型 / 云端语音识别时，对应的文本或音频片段才会发给你选择的服务商。
</details>

<details>
<summary><b>没有独立显卡能用吗？</b></summary>

能。默认 CPU 模式即可完成全部功能，只是转写偏慢；也可以在「语音识别模型」里切换硅基流动 / Groq 等云端接口，速度可达百倍级。
</details>

<details>
<summary><b>软件内更新提示"下载后校验失败"怎么办？</b></summary>

升级到 v0.2.1 及以上即可（该版本修复了发版产物与更新清单不一致的问题）。若仍异常，到 Releases 手动下载新版覆盖安装，课程数据不会丢。
</details>

<details>
<summary><b>支持其他学校的课堂平台吗？</b></summary>

目前深度适配北京理工大学延河课堂与教务系统。其他平台可先用"本地直通"模式导入已下载的视频与讲义。
</details>

---

## 开发者：从源码运行

```bash
# 1. 前端与桌面端依赖
cd app && npm install

# 2. Python 后端引擎
cd engine && python -m venv .venv
.venv\Scripts\activate
pip install -e .

# 3. 一键启动（首次会自动构建前端与外壳）
cd .. && start_studio.bat
```

环境要求：Node.js ≥ 18、Python 3.11 / 3.12（3.13 暂不支持）、可选 FFmpeg（后端已内置 `static-ffmpeg` / `imageio-ffmpeg` 兜底）。

目录结构、模块分工与数据流详见 [ARCHITECTURE.md](ARCHITECTURE.md)；功能规格见 [SPEC.md](SPEC.md)；发版流程见 [HANDOFF.md](HANDOFF.md)。

---

## 参与贡献

- **点个 Star**：这是个人项目，Star 数是它被更多人看到的最快方式。
- **提 Issue**：Bug 或建议都可以，模板会引导你附上关键信息 —— [新建 Issue](https://github.com/jingyao233/yanhe-terminal/issues/new/choose)。
- **Pull Request**：欢迎；涉及核心算法或架构调整建议先开 Issue 讨论。

---

## 致谢

- **视觉语言**：莱茵工业机能风、三段式终端授权开屏、双层光学准星与 3D 磁带展柜，借鉴并致敬开源项目 **RhineLabUI**（《明日方舟》莱茵生命美学），全部 UI 代码为独立实现。
- **开源依赖**：Electron、React、Vite、FastAPI、PyInstaller、Faster-Whisper、RapidOCR、OpenCV、PyAV、KaTeX、Mermaid、ECharts、Three.js 等。

## 免责声明

本项目是面向北京理工大学延河课堂与教务系统的**非官方**学习辅助工具，基于 [MIT License](LICENSE) 开源。仓库不包含任何个人密钥、账号、课程视频或学习数据。请遵守学校规定，仅用于个人复习与笔记整理，禁止高频爬取或商业用途。
