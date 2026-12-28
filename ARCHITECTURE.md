# 项目体检与架构地图（ARCHITECTURE.md）

> 最近更新：2026-12-28（**v0.5.2 正式发布**：新增本地结构化真题 PDF 解析器 `kernel/qbank_structured_parser.py`（纯净内嵌图按区分类、透明底白底合成清零黑块、图片指纹反推答案、`103→0` 选项噪声清零、`164→7` 空答案找回）；题库整卷 30 题/页分页与跨页同步、单卡左图右题与选项内嵌图、多选 `已选对/漏选/误选` 三态、点「掌握」立即生效；PPT 分步单调去重与视频区间反杀碎字幕；工作台三栏同步滚动与 `ReleaseNotesMarkdown.tsx`；修复 Windows 模态弹窗后系统光标与自定义准星重合。后端 197 passed / 前端 5 passed）
> 历史更新：2026-12-25（**v0.5.1 / v0.5.0 后修复 3 项真实反馈 Bug**：`storage.py` 过滤 `_exam_prep` 等 `_` 开头系统目录；`ppt_filter.py` 修复短文字/动图噪点 `<4 / >=4` 去重死角（第 15 周实测 `165 → 127` 页，剔除 38 张循环重复帧并保留手写公式页）；`model_hub.py` 无逐字稿时改走纯课件 AI 分块、`note_synthesizer.py` 过滤 `抖音号`/单字噪点、`OverviewConsole.tsx` 未勾语音转写时提示。此前已完成「收藏 PPT」全链路与内置更新说明拉取）
> 历史更新：2026-12-23（**v0.4.0 后前端 UI 深度优化阶段 1～5 收官**：9 皮肤语义令牌与材质差异化 + 透明 SVG 光标兜底 + `themeMotion.ts` 与 `RhinePageStates.tsx` + `App.tsx` 预加载/保活/主题化转场 + `01～07` 编号对齐与微动效/空状态 + 26 文件 386 处硬编码色号/重阴影清零、CSS 瘦身 10 kB、11 处 Unicode 字符图标换 `lucide-react`）
> 历史更新：2026-12-21（**v0.3.9 正式发布（Release 5 个附件齐全）**：打包发布非全屏浏览器视频过滤与切片合并、更新器系统代理透传与 99% 防误杀、以及考前精编 5 大问题治本修复；后端 225 passed、前端单测 5 passed、分片下载单测 5 passed；新增只增不减改动账本 `docs/CHANGE_LEDGER.md`）
> 历史更新：2026-12-21（**阶段 B 完成：考前精编 5 大问题治本修复**；`note_chunks.py` 新增噪音段过滤、2-gram 同义漏点覆盖、`merge_sec2_subsections` 标题相似度去重、`renumber_compact_sections` 顺序重编号（`1/2/3/4/5` 对齐 `SEC` 卡片）、`sanitize_compact_quiz` 题数上限 6 与尾注清理；`model_hub.py` 补写传入已有 `###` 清单并强制标签、移除单独 `导论` 误判；`examPrepParser.ts` 双保险截断引用/非引用尾注。同日已完成浏览器视频过滤/合并与阶段 A 更新器代理+99%防误杀，待升版 `0.3.9`）
> 历史更新：2026-12-21（**阶段 A 完成：更新器代理透传 + 99% 收尾防误杀 + 只增不减改动账本 `docs/CHANGE_LEDGER.md`**；主进程 `main.ts` 与 `chunkDownloader.ts` 统一走 `electron.net.fetch` 自动继承 Windows 系统代理，`updater.py` 补读 `urllib.request.getproxies()`；分片下载收紧 `Range` 校验并放宽收尾超时；已同日完成「非全屏浏览器放视频假 PPT + 视频切碎」修复，待升版 `0.3.9`）
> 历史更新：2026-12-21（**修复非全屏浏览器放视频导致假 PPT 泛滥与视频被切碎（待升版 0.3.9）**：`ppt_filter.py` 新增通用浏览器/URL/视频网站/任务栏时钟日期组合拦截 `_has_browser_or_web_chrome`（不依赖单一网站名，且保留正常论文链接 PPT）；`slide_extractor.py` 抽离 `_merge_video_spans` 按“中间有无真实 PPT 页”合并相邻视频段（上限 `120s`），并将 `after_slide_id` 统一放在过滤/去重后按最新前序真 PPT 挂靠，`_is_real_video_motion` 改为按时长动态采样防长视频误杀；真实课例 `测试课程/第16周` 81 张截图实测拦截 37/37 假网页帧、保留 44/44 真 PPT、切片 7 段 → 1 段并挂靠 `slide_040`；后端全量 `pytest` 220 passed）
> 历史更新：2026-12-18（**v0.3.8「精编防膨胀与目的导向瘦身」正式发布（Release 5 个附件齐全）**：`note_chunks.py` 新增骨架提取、分组、遗漏主题校验与 `## 2` 合并四大函数，漏点校验跳过教师背景/教材/课程导入等非考点；`model_hub.py` 的 `synthesize_compact_notes` 按原稿有效字数动态分配 `## 2` 分组预算并写入“浓缩到原稿 25%～45%”红线，`## 3` 只对数学/工程/逻辑课程保留，`## 6` 精选 4～6 道短平快自测题；`synthesize_course_cheatsheet` 收紧至 3,200 tokens / 2,500～3,800 字；`RELEASE_NOTES.md` 已重写为对比 v0.3.7，版本号升至 0.3.8）
> 历史更新：2026-12-18（**v0.3.7 正式发布**：阶段 24～27 落地——骨架引导防漏考点并取消 32,000 字硬截断、Word 导出 LaTeX 公式美化与 `**A\* 算法**` 转义星号修复、总讲义 docx/html/md 三格式与打印/表格/Mermaid 防截断、导入外部 PPTX/PDF/Word/文本资料、单节精编队列与主流程重跑队列、冷启动重试与切课防卡顿、开屏等待引擎就绪、同步滚动锁定视口中线；GitHub Release 5 个附件齐全）
> 历史更新：2026-12-16（**「04 // 考前复习（第一期 P0）」全量发版前打磨完成**：主导航 `04 // EXAM_PREP` 完全独立于工作台与原版长笔记 `notes.md`。后端 `kernel/exam_prep.py`、`model_hub.py` 与 `routers/courses.py` 支持 6 类学科自适应配方、超长课分块提炼、逐行状态机防 `h5` 溢出、动态 5～8 题自测、全课速查表动态预算、以及课程考试大纲存取/解析（`.txt/.md/.docx` + 温和偏向标注 `[大纲重点]`）；前端 `ExamPrepView.tsx` 与 `useStudioStore.ts` 支持记忆上次课程与专注时长、全课板块级检索定位、`[PPT_X]` 精准跳页、白纸默写自检（`BLURT //`）、Anki 制表符导出、A4 `@media print` 打印样式及 `SYLLABUS //` 大纲弹窗）
> 历史更新：2026-12-16（**铁律防遗忘加固**：`GEMINI.md` 顶部新增 6 条置顶打卡表与动工/收工填空模板；新增 `tests/check_rules.py` 一键收工安检脚本；新增 `.agents/hooks.json` 自动安检钩子，在每轮结束前自动拦截根目录残留、偷懒占位符与活地图漏更）
> 历史更新：2026-12-15（**阶段 4C 工程收官**：`model_hub.py` 纯时间轴/锚点校验算法抽离至 `pipeline/note_chunks.py`；`useStudioStore.ts` 抽离 `storeHelpers.ts` 与 `useAppUpdateActions.ts`；新增 Node 原生前端逻辑单测 `tests/test_frontend_logic.mjs`；修复 2 条历史队列 mock 测试，全库 184 项 pytest + 3 项前端单测 + 4 项下载器单测全量绿灯）
> 历史更新：2026-12-14（**阶段 23E 完成**：发版链路与包体积优化——`release-local.mjs` 排除冗余测试/GUI 包并清理 `.pdb` 减重，小文件先行 + 大文件 3 次重试上传，自动提示轻量 `ui-bundle` 或 `--full` 发版）
> 历史更新：2026-12-14（**阶段 23C 完成**：安装器与卸载界面美化——`installer.nsh` 启用 `ManifestDPIAware true` 高分屏清晰、定制品牌安装/卸载提示文案及驻留进程清理，`package.json` 锁定简体中文）
> 历史更新：2026-12-14（**阶段 23B 完成**：独立交互式思维导图——新增 `mindmap.py` 与 `/api/notes/mindmap`、`/api/course/mindmap`（缓存 `course_mindmap.json`），前端 `MindmapModal.tsx` 已升级为基于 `mind-elixir` + `lib/mindmapAdapter.ts` 的双翼/右向/树状交互画布，支持缩放漫游、全展开折叠、导出大纲与图片、点击节点跳转）
> 历史更新：2026-12-14（**阶段 23A 完成**：课程级术语表沉淀与纠错联动——`TermGlossary` 三层合并、`runner.py` 自动沉淀至课程 `glossary.json`、新增 `/api/course/glossary` 接口与工作台可编辑管理弹窗）
> 历史更新：2026-12-14（**凭证安全加固**：`secrets.py` 改用 Windows DPAPI 系统级保险箱保护主密钥 `.device.key.dpapi` 并自动无感迁移旧 `.device.key`，`storage.py` 整库备份 `export_archive` 严格排除密钥与 `_runtime` 目录）
> 历史更新：2026-12-14（**阶段 22 完成**：队列调度、性能提速与文案引导统一——`asyncio.Queue(maxsize=1)` 边下载边计算预取队列 + 暂停/继续/取消控制、`probe_hardware` 缓存、云端 ASR 3 线程并发切片、笔记时间窗 `bisect_right` 二分对齐、清理重复「本段小结」与更新新手引导）
> 历史更新：2026-12-14（**阶段 21 完成**：空间清理、数据中枢补洞与档案排序——彻底清理残留媒体与缓存、新增 `/api/storage/junk-scan` & `junk-clean` 与设置页清理入口、课程按 `processed_at` 置顶、DDL 分层配额与课表同步修复、接入 `config_override.json`、统一 `jsonio.py` 容错与 `is_relative_to` 路径安全）
> 历史更新：2026-12-14（**阶段 20 完成**：工作台联动与前端防闪/防漏——锚点保留连续不同页并支持范围首/末双按钮、按 `slide_id` 精准跳转、回看同步时间戳优先 + `1400ms` 静音锁、保存不闪 PPT 图、切课清撤回栈、3D 展柜 `coursesSignature` 防重建与显存释放、单例 `AudioContext` 与 `nowMs` 下放消除全站每秒重渲染）
> 历史更新：2026-12-14（**阶段 19 完成**：内容质量闭环——校对后 `monotonic_fix` 清零倒退、孤立回头锚点轻修补防生肉、Mermaid `\r?\n` 兼容 + 节点特殊字符清洗 + 独立闭合、先“PPT 提取+抽音频”再带当堂热词跑 ASR、SenseVoice 清洗、片尾下课闲聊过滤与缓存防重）
> 历史更新：2026-12-14（**阶段 18 完成**：PPT 提取、去重与防误判止血——关键帧中后段抽样、文字强校验去重消灭假回看、动态化补拍上限+`1440px` OCR、先测任务栏再裁黑边+WPS/PowerPoint 编辑态拦截、视频切片仅相邻 `<=4s` 合并；`961540` 实测有效 PPT 112→140 页、视频切片 153.5 MB→57.31 MB）
> 历史更新：2026-12-09（**发布 v0.2.4**：笔记时间轴「单主线」+ 长课锚点修复 + PPT 分步动画补拍。笔记切块改为沿逐字稿时间轴走、PPT 只做「这一刻是哪页」的标签；退回原文不再截断、表格乱码换提示；成稿按章节首句时间校正。前端笔记锚点改为统一解析（分钟支持 3 位、`[PPT_96–99]` 范围跳第一页），全库 21 份笔记可点锚点 4931→6403。抽帧新增「同页补拍」，解决分步动画页只截到半页。源码已推送 GitHub，`v0.2.4` 标签已对齐 `a95a254`，Release 5 个附件齐全）
> 历史更新：2026-12-09（**发布 v0.2.3**：笔记时间轴修复 + 语音识别幻觉清洗 + 配置/课程库容错；安装包 349.80 MB，Release 含 5 个附件，引擎自检与指纹校验通过）
> 历史更新：2026-12-09（源码端真跑 961096 全产物质检 + 再收紧：ASR 新增「提示词碎片剥离」「回声批残留」「片尾低置信（avg<-0.55 且 nsp>0.5）」三招并落 `transcript/asr_dropped.json` 删除账本；笔记新增 `clean_note_markdown`（剥掉模型自写的一级标题与元话术）与 `anchors_monotonic` 双阶段顺序校验（分段/分章任一乱序即回退原文）。终检：逐字稿 793 段 0 幻觉 0 倒退、笔记 37,025 字 0 时间戳倒退、PPT 覆盖 86/100）；2026-12-09（语音识别幻觉清洗：新增 `sanitize_transcribed_segments`，剔除「提示词回声」「点赞/订阅/打赏套话」「片尾低置信超长段」，逐字稿开始保存 `avg_logprob` / `no_speech_prob` 置信度；**全部 25 个真实课次 14,976 段回归只剔除 10 段（0.07%）**，并修掉「明镜」「转发展」两处误伤）
> 架构状态：**已完成全部三层架构重构、全局数据中枢打通、4 大核心算法优化、阶段 4~5 全量功能与实测清零，以及阶段 6 莱茵机能风 UI 深度对齐。**

---

## 一、三层分离后的文件分工表（大白话版）

整个软件分为 **桌面外壳**、**前端界面（数据中枢 + 展示组件）**、**后端引擎（接口接线 + 数据与服务 + 核心算法）**。

### 1. 桌面外壳（位于 `app/electron/`）
| 文件 | 负责的工作（大白话） |
| :--- | :--- |
| `main.ts` | 程序的“总管”：启动窗口（支持优先加载通过 `base_hash` 校验的 `ui-override` 轻量界面包）、拉起并守护 Python 后端引擎（意外退出自动保护性重启）、系统选文件弹窗、独立窗口、自动登录北理教务系统抓考试安排、支持镜像源的智能大小包应用内更新（轻量界面包约 4.4 MB / 完整安装包 `electron-updater`）、语音识别显卡加速包下载（流式下载 + SHA256 校验 + 进度回传）与源码态安全重启。 |
| `preload.ts` | 外壳和网页界面之间的“传话筒”（含 `downloadGpuPack`、`openExternal`、更新事件订阅等桥接能力）。 |

### 2. 前端界面（位于 `app/src/`）
| 层级 / 文件 | 负责的工作（大白话） |
| :--- | :--- |
| **【数据中枢层】**<br>`store/useStudioStore.ts` + `store/storeHelpers.ts` + `store/useAppUpdateActions.ts`<br>`themeRegistry.ts` | **前端统一状态大管家 & 皮肤注册表**：`useStudioStore.ts` 收拢全部全局状态、后端请求函数（拉流/批量/本地处理/删改/改名/排序/导出/密钥/配置）、四方时间锚点联动（`jumpToTime` / `jumpToSlide`）、任务流程勾选与已归档识别，以及 WebSocket 实时进度监听；`themeRegistry.ts` 集中管理 9 套差异化皮肤的名称、色板与 3D 展柜材质参数（原典灰、黑曜橙、深空青、白匣、墨屏、示波器、导视牌、暗房、苔藓）。 |
| **【主外壳】**<br>`App.tsx` + `lib/themeMotion.ts` + `components/RhinePageStates.tsx` + `components/RhineAmbientDecor.tsx` | **轻量外壳、主题化转场与环境动效引擎**：负责顶部窗体栏（`.rl-header`）、左侧导航栏（`.rl-sidebar`）、`onMouseEnter` 悬停预热与闲时预加载（含 `ExamPrepView`）、`workbench`/`exam_prep` 轻量保活（切离工作台自动暂停 `<video>`）、`<AnimatePresence mode="wait">` 9 皮肤差异化切页动效（`themeMotion.ts`）、9 套皮肤专属纯 GPU 常驻装饰背景层（`RhineAmbientDecor.tsx`）、主题感知骨架屏与统一空状态（`RhinePageStates.tsx`）、命令面板与知识图谱弹窗挂载。 |
| **【总览控制台】**<br>`components/overview/OverviewConsole.tsx` | **任务控制台**：顶部横幅（含遥测信号微柱、平稳刻度导轨与实时脉冲）、`RhineRollingDigits` 机械滚动时钟与动效统计卡片、单节拉流/批量队列（自动规整识别已归档课次并跑完即撤勾）/本地直通三大输入框、双层进度条面板（当前课次 + 总队列）、最近课程快速跳转。 |
| **【课程档案库】**<br>`components/archive/CourseArchiveView.tsx`<br>`components/archive/CourseGridView.tsx`<br>`components/CourseCassetteCabinet.tsx` | **课程档案页**：`CourseArchiveView` 负责在“3D 唱片展柜”和“网格卡片（`CourseGridView`）”之间切换展示；`CourseCassetteCabinet` 支持悬停单卡微抬起、滚轮反向切课/拖拽浏览与机械滚动编号；`CourseGridView` 支持跨课程拖拽转移、课程/课次拖拽排序与真实文件夹重命名。 |
| **【学习工作台】**<br>`components/WorkbenchView.tsx`（已瘦身至 ~260 行）<br>`components/workbench/WorkbenchToolbar.tsx`<br>`components/workbench/SlidePreviewPanel.tsx`<br>`components/workbench/SlideLightboxModal.tsx`<br>`components/workbench/AskAiPanel.tsx`<br>`components/workbench/NoteEditorPanel.tsx`<br>`components/workbench/TranscriptPanel.tsx`<br>`components/workbench/VideoPlayerPanel.tsx` | **工作台容器与 6 大独立面板**：`WorkbenchView` 负责 6 个模块的顺序、S/M/L 尺寸切换、本地布局持久化（`yanhe_workbench_layout_v2`，默认 PPT 6格 + 笔记 6格齐平并排）、一键预设与「同步滚动」三方调度；`WorkbenchToolbar` 收拢导出菜单与 `热词 (N) ▾` 浮层；`SlidePreviewPanel` 支持 PPT 预览（悬停才显 `问 AI`）、高清大图灯箱（支持滚轮与左右点击切页）、穿插播放合并后的完整课堂嵌入视频；`AskAiPanel` 支持多轮问答历史与快捷提问；`NoteEditorPanel` 默认“预览”大屏阅读并支持全宽「放大/还原」；`TranscriptPanel`、`VideoPlayerPanel` 各自独立。 |
| **【其余独立页面与小组件】**<br>`ExamPrepView.tsx`（+ `lib/examPrepParser.ts` 结构化讲义/自测卡片解析） / `ScheduleView.tsx` / `SettingsView.tsx`（+ `components/settings/*` 4 栏子面板） / `ModulesView.tsx` / `StudyToolboxPanel.tsx` / `RichNotePreview.tsx` / `KnowledgeAndSearchModal.tsx` / `TelemetryProgressPanel.tsx` / `CommandPalette.tsx` / `SketchPadModal.tsx` / `TechTooltip.tsx` / `Rhine*` | 分别负责**考前复习中心（独立浓缩讲义、整课批量浓缩、全课公式速查总表、加粗挖空默背、遮罩自测卡、三态掌握度与考试倒计时）**、课程规划、系统设置（含开屏频控、动效开关、LLM 厂商/模型预选、A+B 双模应用内更新面板、**语音识别显卡加速包一键下载/本地安装/卸载与状态展示**、云端识别一键预设与「测试连接」、**Star / 提 Issue / 一键复制推荐文案的「关于与反馈」卡片**）、微内核模块联动中心、`StudyToolboxPanel` 复习工具箱、`RichNotePreview`（支持 Mermaid、ECharts、交互动画、3D 模型、KaTeX 公式、表格、Callout 与 `clozeMode` 挖空默背；**时间戳/页码按钮统一由 `lib/noteAnchors.ts` 解析：分钟支持 3 位，长课 `[139:32]` 不再是死锚点；`[PPT_96–99]` 这类范围锚点跳第 96 页**）、全库检索与知识图谱、进度条面板、命令面板、手绘白板、全站分级悬停解释框，以及 `RhineDecorations`（`RhineCheckbox`、`RhineSelect`、`RhineRollingDigits`、`RhineHeaderTelemetry` 流动扫描状态条）、6 形态双层光学 `RhineCursor`、三段式授权 `RhineBootIntro` 与 **7 步精细新手引导** `RhineOnboardingModal`（含「装显卡加速包提速 + 顺手点 Star」一步）。 |

### 3. 后端引擎（位于 `app/engine/src/yanhe_engine/`）
| 层级 / 文件 | 负责的工作（大白话） |
| :--- | :--- |
| **【接口接线层】**<br>`server.py`（已瘦身至 ~59 行）<br>`routers/system.py`<br>`routers/courses.py`<br>`routers/pipeline.py`<br>`routers/schedule.py` | **纯接发请求层**：`server.py` 只负责启动 FastAPI、挂接 4 个分类路由与 WebSocket 入口，并注册全局异常处理器（`JsonReadError` → 中文可读的 500 说明）；4 个路由文件只管收参数、返回结果，不亲自干删文件、算逻辑的脏活。`system.py` 额外提供语音识别显卡加速包的三件套接口（查状态 / 安装 / 卸载）与云端识别连接体检 `/api/asr/test`；`GET /api/config` 在配置文件被自动救回时会多带一个 `_warning` 字段（一次性中文提示，前端弹完即弃）。 |
| **【数据中枢与服务层】**<br>`kernel/runtime.py`<br>`kernel/progress.py`<br>`kernel/cancel.py`<br>`kernel/jsonio.py`<br>`kernel/session_service.py`<br>`kernel/exam_prep.py`<br>`kernel/gpu_pack.py`<br>`kernel/updater.py`<br>`cli_entry.py`<br>`kernel/config.py` / `storage.py` / `secrets.py` / `cache.py` / `schedule.py` / `study_tools.py` / `media_tools.py` / `handout.py` / `ecosystem.py` / `diagnostics.py` / `plugins.py` | **后端数据管家与业务服务**：`runtime.py` 统一管理配置、密钥、日程、错题本、插件实例及打包态可写数据目录；`cancel.py` 提供基于 `RLock` 的全局秒级终止信号与运行中任务登记表（穿透至拉流分片、抽帧、ASR 与大模型调用）；`jsonio.py` 是**所有 JSON/文本读取的唯一入口**（`load_json` / `load_json_or` / `read_text_flexible` / `backup_broken_file` / `JsonReadError`），自动吞掉记事本写入的 BOM 并兼容 GBK 老文件，报错一律中文可操作；`gpu_pack.py` 管理可选的 CUDA 加速包（安装在 `<下载根目录>/_runtime/cuda12`，升级不丢；逐文件容错解压；DLL 被占用时改名弃置、下次启动回收）；`storage.py` 管理本地目录、统一命名规范与课次自然时间排序（`meta.json` / `course.json` 读取按**单条隔离容错**，坏文件只记录原因不拖垮整页）；`progress.py` 统一广播实时进度；`updater.py` 负责源码直通车模式的 GitHub 版本比对、受保护替换与自动重编译；`cli_entry.py` 提供独立打包可执行入口；`plugins.py` 支持将模块开关持久化至可写状态文件 `plugins_state.json`（清单损坏自动跳过并记入 `scan_errors`）；`session_service.py` 负责课次详情拼装（含 `video_clips`）、安全删改、转移课次、重校对、定向图文问 AI、教务导入等业务操作；`exam_prep.py` 负责考前复习单元与考试大纲存取、单节/整课精编生成、总讲义 docx/html/md 导出及外部 PPTX/PDF/Word/文本资料解析导入。 |
| **【硬件与平台对接】**<br>`hardware/gpu.py`<br>`plugins/yanhe_bridge.py` & `yanhe_stage0/` | 显卡加速探测（CUDA / DirectML / CPU）；延河课堂接口校验与加密视频流下载合并（已支持本地完整视频验货缓存复用，避免重复下载）。 |
| **【核心算法与流水线层】**<br>`pipeline/runner.py`（已瘦身至 ~290 行）<br>`pipeline/video_frames.py`<br>`pipeline/slide_extractor.py`<br>`pipeline/slide_importer.py`<br>`pipeline/asr_runner.py`<br>`pipeline/note_synthesizer.py`<br>`pipeline/ppt_filter.py` / `asr_engines.py` / `asr_cleanup.py` / `transcript_polish.py` / `note_chunks.py` / `model_hub.py`（含超长自动续写与分章独立精修）/ `proofreader.py` / `exporter.py` / `transcript_io.py` | **各司其职的流水线发动机**：`runner.py` 只负责总串联（先提 PPT 热词与当页词袋再带热词听写，含失败保留媒体现场与断点复用）；`video_frames.py` 专管自适应 PyAV 跳关键帧高速抽帧；`slide_extractor.py` 专管 PPT 判稳、断点续跑、认字前视觉指纹查重、OCR、嵌入视频按所属幻灯片合并切片，**以及「同页补拍」：64×36 缩略图判不出分步动画（实测加一张细线表格只差 1.13~3.34，门槛 3.5），因此每页在屏期间另用 640×360 细尺子盯梢，画面稳定后重截重认字，新文字多 15% 才替换（`GlobalSlideDeduplicator.refresh_slide_text`）**；`asr_runner.py` 专管显卡 `BatchedInferencePipeline`（`int8_float16` · `batch_size=8`）高速批处理转写（含人声检测小模型缺失时自动关闭静音过滤降级、CPU 设备文案区分内存/显存；**幻觉清洗 `sanitize_transcribed_segments`：剔除「提示词回声」「点赞/订阅/打赏/明镜 套话」「片尾低置信超长段」，并把 `avg_logprob` / `no_speech_prob` 置信度随段保存**）；`asr_cleanup.py` 含全课 `HotwordHomophoneCorrector` 与基于 `pypinyin` + `rapidfuzz` 的同时间段模糊音交叉纠错器 `SlideAlignedCorrector`；`model_hub.py` 负责基于真实时间窗的同屏 PPT 交叉印证校对与笔记知识点联想（**笔记切块已改为「单主线」：逐字稿是主轴，每句归属「覆盖它且开始时间最晚」的那一页窗口（翻回旧页自然另起一段），换页 / 停顿 >3 分钟 / 满 5000 字即切块，纯语音段也排进同一条时间轴；退回原文时用 `sanitize_fallback_chunk` 去表格乱码且绝不截断，成稿由 `reorder_chapters_monotonic` 再按章节首句时间校正一次**）；`note_synthesizer.py` 专管多时间段精确上下文构建与本地笔记组装；`note_chunks.py` 还提供骨架提取、分组、遗漏主题校验与 `## 2` 合并（`extract_compact_skeleton` / `split_skeleton_groups` / `find_missing_skeleton_topics` / `merge_sec2_subsections`），配合 `model_hub.py` 完成考前精编的动态 token 预算分组写作、非考点过滤与漏点自动补写，以及全课公式速查总表生成。 |

### 4. 打包与分发（`app/package.json` 的 `build` 段 + `app/scripts/release-local.mjs`）
- **安装器**：NSIS **向导式**（`oneClick: false` + 可选安装目录 + 桌面/开始菜单快捷方式 + 卸载默认保留用户数据），带品牌侧栏与页眉位图：`build/installerSidebar.bmp`、`build/uninstallerSidebar.bmp`、`build/installerHeader.bmp`（由 `build/icon.png` 按「奶油底 + 黑/赭双弧」配色生成）。
- **产物命名**：`yanhe-terminal-setup-<version>.exe` 及配套 `latest.yml`、`ui-bundle.zip/json`、`gpu-pack-*.zip/json`；脚本按固定路径精确取件并校验指纹，规范细则见 `HANDOFF.md` 第 2.0 节。
- **发版**：纯本地打包 + `gh` 直传，无云端编译；`--build-only` 可只构建自检不上传。

---

## 二、当前真实遗留与可选扩展清单（阶段 5 同步更新）

1. **已全部解决的早期隐患**：
   - 全局数据中枢脱节、PPT 排序字段名不一致、静默失败、批量任务崩溃、5 大非必要模块真联动、桌面/No Signal/嵌入视频过滤、DirectML 防闪退并发、PyAV 高速抽帧、ASR 15 秒重叠防漏、长课笔记不断尾、四方时间锚点联动、点选 PPT/截图问 AI、导出文件按课程重命名、自然时间排序均已落地。
   - **配置文件 BOM 加固（2026-12-09 已完成）**：配置类 JSON 统一走 `kernel/jsonio.py`（`utf-8-sig` 优先 + GBK 兜底）；`global_config.json` 损坏时自动备份为 `global_config.broken-<时间戳>.json` 并恢复默认，前端弹一次中文说明；`schedule.json` 损坏返回中文原因而非英文 500；`meta.json` / `course.json` / 插件清单按单条隔离容错。
2. **尚待按需补充的可选增强项**：
    - **PPT 分步动画补拍（已改代码，待真实视频复验）**：抽帧侧新增 640×360 细尺子 + 同页补拍，用合成视频单测已证明「旧尺子看不见、新尺子看得见」；但真实验证需要重拉一次课件的流（原视频按设置跑完即删），复验第 33 页应能认出 `Ra 值 / 优选值 0.012…`。
    - **「本段小结」仍会出现 3~4 次**：来自每个分块的收尾小节，属分块生成的固有形态；章节提示词已要求合并同名小节，但模型偶尔照写，暂未做硬性后处理。
   - **语音识别末尾幻觉（已修，待重跑验证）**：真实案例（生命科学基础A·第15周）中，老师在 146:13 说“下课”后，末尾音乐被 Whisper 误识别为「请不吝点赞 订阅 转发 打赏支持明镜与点点栏目」并反复回声初始提示词「大学课堂普通话讲解」。现已新增 `sanitize_transcribed_segments` 清洗（套话/回声/片尾低置信长段三规则）+ 保存置信度；**需重跑一次 ASR 才能验证片尾长段规则**。
   - **校对阶段爱加省略号（已核实：不丢内容，暂不修）**：真实案例 89:26 处看着像“断在半截”，逐字核对后确认原文 86 字一字未少，只是大模型在老师口语停顿处补了「……」并另起一句（全篇省略号由原文 2 处变为清理后 16 处，均为句尾）。属标点习惯而非内容丢失；若要改，可把句尾「……」替换为「，」与下句相连。
   - **静音段跨度异常（用户已明确：不用改）**：老师说“休息一分钟”后的大段静音会被识别成一条 341 秒的超长段（真实案例 46:17→51:59，仅 50 字）；用户认为课间静音这样显示可以接受，故保持现状。
   - **笔记标题偶发重复**：同一页讲解被切成「续N」后分到不同分章，各章独立命名会产生 2 个同名 `##` 标题（真实案例 14 处），不影响内容，可在章节精修提示里加“合并同名小节”收口。
   - **流水线侧 JSON/文本已全部收口（2026-12-15 阶段 4A 完成）**：`exporter.py`、`note_synthesizer.py`、`slide_importer.py`、`transcript_io.py`、`session_service.py` 剩余 8 处本地读取已全部统一至 `jsonio.py`（`utf-8-sig` 优先 + GBK 兜底）。
   - **坏文件原因尚未在界面上单独展示**：`/api/courses` 已返回 `meta_error` 字段，但前端暂未渲染该提示（数据已不再丢失）。
   - **历史课次主标题补齐**：早期跑出的几节课 `meta.json` 中 `primary_title` 仍等于 `time_slot`，尚未补齐主题主标题（需对老课次补跑主题归纳或手动重命名）。
   - **Qwen Audio 3.1 与 Qwen OCR 云端完整性校验**：目前尚未接入，可在后续按需扩展。
   - **3D 展柜旧“归类”按钮清理**：网格卡片已改为跨课程拖拽转移，3D 展柜右侧检视仓如不再需要可一并精简。
