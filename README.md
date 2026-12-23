# 延河终端 · Yanhe Terminal

> **把一节 2 小时的录播课，变成可检索、可跳转、能背诵、能刷题的 AI 学习工作台。**
> 面向高校录播课堂的 Windows 桌面终端：**拉课 → PPT 智能抽帧 → 显卡加速转写 → 同屏纠错 → AI 结构化笔记 → 考前精编与真题题库 → 全库检索**，一条流水线跑完，全程本地保存。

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

期末复习时，你面对的是：两小时的录播视频、几百页分步动画 PPT、散落的往年真题 PDF，以及“这个知识点到底在哪一分钟讲过、考试怎么考”的茫然。

延河终端把整条学习与备考链路一次性收拢：

| 以前 | 用延河终端之后 |
| :--- | :--- |
| 拖进度条找某页 PPT 落在哪一分钟 | 点一下 PPT、逐字稿或笔记时间戳，其余三方同步精准跳转 |
| 边看边手动记笔记，错过老师口述重点 | AI 按 PPT 对齐生成结构化笔记，支持切换 **素材均衡 / 口述为主 / 课件为主** |
| 分步动画 PPT 只截到半成品 | `12×8` 网格墨迹双判据保留完整主图，灯箱一键回看 `步 1 / 步 2 / 完整` |
| 详尽实录几万字考前看不完 | 一键生成 **6 学科自适应考前精编**、`==挖空==` 背诵、白纸默写与全课速查表 |
| 真题与模拟题散落各处没法刷 | 导入 PDF/Word/拍照真题 + AI 微批次出题，**单卡精刷 / 整卷连刷 / 限时模考** 闭环 |
| 找“某概念在哪节课讲过”要一节节翻 | `Ctrl + K` 全库毫秒检索 + 跨课程知识图谱，直达对应课程与秒数 |

---

## 核心能力全景

### 01 · 三路输入与稳健流水线
- 支持 **单节课次拉流、整门课批量队列、本地视频/PPT/逐字稿直通**。
- `AES-128` 加密流自动拉取合并、双哨兵防残片、空课双闸门自动跳过、按课程原序排队接力与秒级取消。
- 单条异常隔离容错，中途中断可断点续跑；处理完成自动清理大体积中间音频。

### 02 · PPT 智能抽帧与子步骤折叠（方案 B）
- **12×8 网格墨迹双判据**：结合视觉指纹与文本强校验，杜绝假回看与半成品残缺图；自动拦截黑屏、桌面、待机课表屏与非全屏网页视频帧。
- **主图完整 + 子步骤归档**：同一页分步弹出内容时，完整图作主图、历史步骤存入 `slides/steps/`，灯箱支持 `步 1 / 步 2 / 完整` 切换。
- **内嵌视频切片与防误切**：自动识别 PPT 内嵌演示视频并按页穿插播放，白底画线/作图动画不再误切成视频。

### 03 · 显卡加速语音转写与同屏纠错
- 自动探测 CUDA / DirectML / CPU；支持本地 **Faster-Whisper / SenseVoiceSmall** 及硅基流动、Groq 等云端识别。
- 可选显卡加速包实测（60 秒真实课堂音频、medium 模型）：CPU 约 24 秒 → 显卡约 2.7 秒（**约 22 倍实时**）。
- 先并发抽 PPT 提取当堂热词再听写，串联 **三层术语表（内置/全局/课程级）+ 拼音模糊音 + 幻觉清洗（删除账本可复核）+ AI 三线程校对**。

### 04 · AI 结构化笔记与富媒体工作台
- **自由拖拽分栏**：两行 `react-resizable-panels` 分隔条，尺寸自动记忆、双击复位；上方舒适阅读线（22%）三方同步滚动与标题吸附。
- **3 档笔记素材侧重**：在设置页显式切换 **素材均衡 / 口述为主 / 课件为主**，适配不同老师授课风格且不截断法条与公式。
- **全能富媒体渲染**：KaTeX 公式、Mermaid 流程图（自动清洗防崩溃 + 全屏缩放）、ECharts 图表、Three.js 3D 场景、代码块、交互式思维导图（`mind-elixir`）。
- **灯箱缩放与批注**：`100%～400%` 缩放平移、红/蓝/荧光笔/橡皮擦、透明图层叠加与 `Ctrl + Z` 撤销，支持 **省墨反色讲义 PDF**（含浅色批注对比度保护）及 **Word / Markdown / PPTX / PDF / Obsidian / Notion / 语雀** 多格式导出。

### 05 · 考前复习中心（精编讲义 + 题库专刷）
- **考前精编讲义**：内置文科/数学/工科/生医/逻辑/通用 6 类学科模板，骨架清单分组防漏考点 + 2-gram 去重补写；支持 `==挖空==` 主动召回、**白纸默写（BLURT）**、全课速查表、考纲加权、外部 `.pptx/.pdf/.docx/.txt` 资料直导，以及 **Word / 离线 HTML / Markdown** 总讲义导出。
- **考前题库与真题专刷**：
  - 导入精编自测或往年真题（PDF / Word / PPTX / 文本，**扫描版 PDF 自动 VLM 视觉识图**）；
  - AI **四层素材融合（原版笔记 + 精简骨架 + 录音考情强调 + 考纲）** 微批次接力出题（每批 5 题，上限 60 题）与 2-gram 去重；
  - **单卡精刷 & 整卷连刷双模式**，全面兼容单选 / 多选 / 判断（正确·错误）/ 填空 / 简答 / 计算；
  - **考试日期感知的轻量 SM-2**（未手填自动兜底读取课表最近考试日）、错因标签幂等同步错题本、防剧透考点/踩分点独立开关、**全屏限时模考**、AI 批改/复核、题库体检、DOCX 空白/解析卷导出与 JSON 题库包共享。

### 06 · 课程档案、规划与 9 套材质皮肤
- **档案与检索**：3D 唱片展柜（静止自动休眠省电）与网格双视图、拖拽归档/排序、`Ctrl + K` 全库检索与跨课程知识图谱。
- **课程规划与教务导入**：四来源规划表（手动 / 延河同步 / AI 课中 DDL 提取 / 北理教务 CAS 登录抓取），支持截图 OCR 识取与 `.ics` 日历导出。
- **9 套材质皮肤 + 双层常驻装饰动画**：原典灰、黑曜橙、深空青、白匣、墨屏、示波器、导视牌、暗房、苔藓——每套拥有独立语义色、材质纹理、切页物理手感与专属 GPU 氛围动效（支持一键关闭省电）。
- **本地优先与安全**：课程、笔记、题库与 DPAPI 加密凭证全留本机；桌面单实例锁防双开；支持 **应用内双模一键更新**（约 4.5 MB 轻量 UI 热更 + 分片断流切线续传完整包）。

---

## 下载与安装

1. 打开 [**Releases**](https://github.com/jingyao233/yanhe-terminal/releases/latest)，下载 `yanhe-terminal-setup-x.y.z.exe`。
2. 双击向导安装（支持自选目录、创建快捷方式、升级默认保留全部课程数据），**无需安装 Python 或 Node.js**。
3. 后续升级：软件内「系统设置 → `04 // 更新与关于` → 检查更新」（顶栏出现 `NEW v...` 时点击可直达）。

> **关于显卡加速包**：CUDA 运算库约 1.9 GB，为控制主安装包体积（约 350 MB），它被做成**可选组件**——在「系统设置 → 硬件加速」里一键下载（约 0.9 GB，多线路并发测速与分片断流续传），跨版本升级保留，随时可卸载。
>
> **关于语音模型**：Faster-Whisper 权重同样不打包，首次本地转写时按需下载到数据目录 `_models/`。

---

## 界面速览

![延河终端界面演示：点笔记时间戳，PPT / 逐字稿 / 视频同时到位](docs/media/promo/promo-15s-720p.gif)

| 页面 | 你会看到 |
| :--- | :--- |
| **`01 // 总览控制台`** | 三路输入（单节 / 批量 / 本地直通）、双层进度条、待接力队列与最近课程快跳 |
| **`02 // 课程档案库`** | 3D 唱片展柜 / 网格卡片双视图，拖拽归档与真实目录重命名 |
| **`03 // 学习工作台`** | 自由拖拽两行分栏：视频、幻灯片（含 `N 步` 子步骤切换与批注灯箱）、逐字稿、AI 笔记、问答、编辑 |
| **`04 // 考前复习`** | `精编讲义 | 题库专训` 双页签：6 学科精编、挖空背诵、白纸默写、速查表、真题专刷与限时模考 |
| **`05 // 课程规划`** | 课表同步、北理 CAS 导入、AI 课中 DDL 待审池、截图识取与 `.ics` 导出 |
| **`06 // 模块中心`** | 插件开关与省电预设 |
| **`07 // 系统设置`** | 凭证与模型（含 3 档笔记侧重）、硬件加速包与空间清理、9 套皮肤与动效、更新与关于 |

> 以上动图（[30 秒完整版](docs/media/promo/promo-30s-1080p.mp4)）全部使用**合成演示数据**拍摄，不含任何真实课堂内容与个人信息。

---

## 常见问题

<details>
<summary><b>为什么安装包只有 ~350 MB，却还要单独下“加速包”和“模型”？</b></summary>

因为它们都是**按需可选**的：纯 CPU 用户或使用云端语音识别接口的用户，无需为约 1.9 GB 的 CUDA 库和模型文件买单。
</details>

<details>
<summary><b>我的课程视频、笔记和 API Key 会上传到服务器吗？</b></summary>

不会。视频、PPT、逐字稿、笔记、题库与 DPAPI 加密凭证全部保存在本机。仅在你主动启用云端大模型 / 云端语音识别时，对应文本或音频片段才会发往你自行选择的服务商。
</details>

<details>
<summary><b>没有独立显卡能用吗？</b></summary>

能。默认 CPU 模式即可完成全部流程；也可以在设置里切换硅基流动 / Groq 等云端语音识别接口，转写速度更快。
</details>

<details>
<summary><b>支持其他学校的课堂平台吗？</b></summary>

目前深度适配北京理工大学延河课堂与教务系统。其他平台可直接使用“本地直通”模式导入视频与课件，或用“考前复习”直接导入 `.pptx/.pdf/.docx/.txt` 资料建复习单元。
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

常用工程命令：
```bash
# 后端全量测试
app\engine\.venv\Scripts\pytest.exe -q
# 前端构建 + 类型检查 + Electron 编译
cd app && npm run build
# 前端逻辑与分片下载单测
node --experimental-strip-types --test tests/test_frontend_logic.mjs
node --test tests/test_chunk_downloader.cjs
```

环境要求：Node.js ≥ 18、Python 3.11 / 3.12（3.13 暂不支持）、可选 FFmpeg（后端已内置 `static-ffmpeg` / `imageio-ffmpeg` 兜底）。

核心文档：[ARCHITECTURE.md](ARCHITECTURE.md)（架构与模块地图）· [SPEC.md](SPEC.md)（功能规格）· [RELEASE_NOTES.md](RELEASE_NOTES.md)（版本更新说明）。

---

## 参与贡献

- **点个 Star**：个人开源项目，Star 是它被更多人看到的最快方式。
- **提 Issue**：Bug 反馈与功能建议 —— [新建 Issue](https://github.com/jingyao233/yanhe-terminal/issues/new/choose)。
- **Pull Request**：欢迎提交；涉及核心算法或架构调整建议先开 Issue 讨论。

---

## 致谢

- **视觉语言**：莱茵工业机能风、三段式终端授权开屏、双层光学准星与 3D 唱片展柜，借鉴并致敬开源项目 **RhineLabUI**（《明日方舟》莱茵生命美学），全部 UI 代码为独立实现。
- **开源依赖**：Electron、React、Vite、Tailwind CSS、Framer Motion、FastAPI、PyInstaller、Faster-Whisper、RapidOCR、OpenCV、PyAV、KaTeX、Mermaid、ECharts、Three.js、Mind Elixir、`react-resizable-panels`、`lucide-react` 等。

## 免责声明

本项目是面向北京理工大学延河课堂与教务系统的**非官方**学习辅助工具，基于 [MIT License](LICENSE) 开源。仓库不包含任何个人密钥、账号、课程视频或学习数据。请遵守学校规定，仅用于个人复习与笔记整理，禁止高频爬取或商业用途。
