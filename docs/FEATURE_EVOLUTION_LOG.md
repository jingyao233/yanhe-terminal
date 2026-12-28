# 功能演进与防回退档案（FEATURE_EVOLUTION_LOG.md）

> **维护规则（铁律 19）**：
> - **只增不减**：严禁删除或覆写历史条目；同一功能的新改动一律追加在对应功能章节的末尾，按**版本/时间顺序**排列。
> - **按功能归类**：每次改代码/修 Bug/发版完成后，在对应功能模块下追加 1 条，写清 3 项：`算法/设计思路`、`解决的问题`、`可能带来的问题`（**想不到真实风险时不要硬写，可省略**）。
> - 与 `docs/CHANGE_LEDGER.md` 分工：`CHANGE_LEDGER.md` 按时间流水记录全局改动；本文档按**功能视角**追踪演进脉络，防止“修后面改坏前面”与反复返工。

---

## 01. 考前题库与真题专刷

### [v0.4.0 · 2026-12-22] 题库核心引擎与 V5 全流程落地
- **算法/设计思路**：
  - 数据模型采用 `QuestionItem`（Pydantic）+ 按课程独立持久化，支持 `past_paper`、`compact_quiz`、`ai_generated`、`manual` 四种来源。
  - AI 出题采用**四层素材融合（`hybrid`）**：原版笔记切片 + 精简骨架 + 正则抽取逐字稿「必考/重点/易错/扣分」原话 + 考纲，取消硬截断；按**每批 5 题微批次接力生成（上限 60 题）**，每批传入已生成题干做排除清单并用 SHA-1 + 2-gram（阈值 `0.80`）去重。
  - 扫描版 PDF 自动检测文字密度，不足时调用多模态视觉模型逐页转写（最多 12 页）。
  - 短期考前复习选用**考试日期感知的轻量 SM-2**（复习间隔受 `days_until_exam` 封顶，答错立即重排至本轮末尾并按 `source_qid` 幂等同步错题本）。
- **解决的问题**：从零建立考前刷题闭环，解决单次 AI 出题数量少、重复出题、真题与普通模拟题混杂、无法只刷真题及无法管理错因的问题。
- **可能带来的问题**：多批次接力出题受大模型接口稳定性影响，个别批次失败时仅保存成功批次并提示完成批数；扫描版 PDF 视觉识图会消耗较高视觉模型额度。

### [v0.4.0 · 2026-12-22] 题型交互纠偏、整卷连刷、自动记录与解析区重塑
- **算法/设计思路**：
  - 统一抽离 `normalizeTrueFalse`、`extractOptionLetters`、`evaluateObjectiveAnswer` 三个共用函数，同时驱动**单卡精刷 / 整卷连刷 / 限时模考**。
  - `true_false` 渲染并排 **`正确 / 错误`** 按钮；`multi_choice` 采用字母集合切换 + **`确认答案`** 精确比对；`fill_blank` 使用单行输入框（规范化去空格/标点/小写做精确比对，并保留 AI 核对等价写法）。
  - 客观题判定后在非「演练模式」下立即静默调用 `/api/exam-prep/qbank/attempt` 记录状态（答对 `mastered`、答错 `wrong`），后续手动自评可覆盖。
  - 答案解析区拆分为 `参考答案` / `考点标签` / `踩分点` / `思路解析`，`showTags`（默认关防剧透）与 `showRubric` 独立记忆。
  - 顶栏从双行收束为紧凑单行主控条 + 可折叠筛选条 + 贴底 `2px` 掌握度细线。
- **解决的问题**：修复判断题误用简答大文本框、多选题点第一个选项即误判错、填空框过大、做题不自动记录进度、考前复习切回时不记忆 `"qbank"` 页签、以及解析与原题混在一起无法隐藏考点/踩分点的问题。
- **可能带来的问题**：客观题点击即自动记录为 `mastered` 时，如果用户是瞎蒙答对且未手动点「猜对/模糊」降权，可能略微高估该题掌握度。

### [v0.4.0 · 2026-12-22] 视觉去 Emoji 与动效/常驻装饰精修
- **算法/设计思路**：
  - 清除 `examPrep/` 全部彩色 Emoji，统一使用 `lucide-react` 线框图标与 `CODE // 简练中文` 术语风格。
  - 统一接入 `framer-motion` 减速曲线 `[0.22, 1, 0.36, 1]` 与 `AnimatePresence`（弹窗/菜单/侧栏/整卷解析/考点与踩分点折叠）；整卷题卡仅对前 8 张做错峰入场以保流畅。
  - 常驻装饰仅保留克制的 `RhineReticle(20)`、`rhine-eq-bar` 3 柱微频谱与 `opacity: 0.14` 点阵底纹，自动跟随 `data-motion-decor` 总开关。
- **解决的问题**：解决界面廉价感、硬切生硬、以及此前在整块工具栏挂载 `rhine-header-rail` 产生大面积扫光挡视野的问题。

### [v0.4.0 后本地补丁 · 2026-12-22] 扫描识图崩溃与乱序排序修复
- **算法/设计思路**：
  - `model_hub.py` 中 `transcribe_scanned_paper_pages` 将不存在的 `self.model` 修正为 `self.policy.model`。
  - `QuestionBankPanel.tsx` 将 `"shuffle"` 模式的非对称比较器替换为确定性 FNV 哈希排序。
- **解决的问题**：修复扫描版 PDF 调用视觉模型识图时必现 `AttributeError` 崩溃、以及乱序模式因比较器违背严格弱序导致排序异常的问题。
- **仍留存的待修边界**：`question_bank.py` 的 `_days_until_exam` 目前仅读手动考试日未兜底 `schedule.json`；判断题单卡快捷按 `F` 为标记存疑，选“错误”需按 `2` 或 `Shift+F`。

### [v0.4.0 后暗坑清理 · 2026-12-22] 考试日兜底课表与判断题快捷键补充
- **算法/设计思路**：`_days_until_exam` 在未设手动考试日时自动兜底读取 `_config/schedule.json` 中本课程未完成的最近 `exam` 日期；`QuestionBankPanel.tsx` 保留 `F` 标记存疑全局语义，选“错误”补充支持 `X`（`2 / X / Shift+F`）。
- **解决的问题**：未手动填考试日时 SM-2 间隔也能按课表收紧，判断题单手快捷键更顺手。

### [v0.5.1 后批次三升级 · 2026-12-28] 结构化题库本地极速解析、原题图归档、并发提速与文件夹批量导入
- **算法/设计思路**：
  - 新增 `kernel/qbank_structured_parser.py`：跨页流式按 `第 X 题` 切分规整 PDF 题库（兼容跨页续页与一页多题），自动清理竖排断行、双向映射 `✓` 勾号与文字答案为字母 `A`/`BC` 或 `正确`/`错误`、提取 `💡 详解`，仅对含内嵌图片页渲染轻量 JPG（`scale=1.2 / q75`）存入 `_exam_prep/past_papers/assets/` 并挂到 `source_images`。
  - `pipeline/llm_qbank.py`：普通试卷分片 `6500 → 3000` 字防 `max_tokens=4096` 截断丢题；长卷拆题与扫描版识图改用 3 线程并发保序归并。
  - `routers/qbank.py` + `qbank_models.py` + `QuestionBankPanel.tsx`：新增 `scan-folder` 与 `asset` 安全接口；放行 `.png/.jpg/.jpeg/.webp/.bmp` 图片直传识图与原图归档；支持文件夹批量导入、自动推断年份/试卷名、实时进度条（阶段/进度/已耗时）与单卡展开查看原题原图。
- **解决的问题**：解决真实 1,188 页题库 PDF 此前因大模型截断丢掉 80.7% 题目（`194 → 1,005` 题）、87/130 选择题非字母答案导致判分全错、985 页原题图片全丢、无进度条、不能选文件夹与导入图片的问题。

---

## 02. 考前精编讲义

### [v0.3.4 · 2026-12-16] 独立考前复习中心与 6 类学科两段式精编上线
- **算法/设计思路**：新增 `notes/notes_compact.md` 与课程级 `_exam_prep/` 目录；内置 6 套学科模板（文科/数学/工科/生医/逻辑/通用），支持考纲温和加权；长课两段式请求防截断；上线全课速查表、`==挖空==` 背诵与全课板块检索。
- **解决的问题**：解决详尽实录动辄数万字考前看不完、文科强出动画图、长课精编写到一半截断的问题。
- **可能带来的问题**：两段式输出仍把原文限制在约 3.2 万字以内，后半节课存在漏考点可能。

### [v0.3.5 · 2026-12-17] 精编防重复截断、PDF 考纲直传与自测题选项归位
- **算法/设计思路**：重写续写去重整块比对逻辑；清理正文多余 `\*` 转义符（保护公式与代码块）；用 `pypdfium2` 提取文字版 PDF 考纲；重做 `examPrepParser.ts` 三态解析把选择题选项留在题干中。
- **解决的问题**：修复续写从头重抄导致篇幅翻倍、选择题选项掉进参考答案、以及不能直传 PDF 考纲的问题。

### [v0.3.6 · 2026-12-17] 精编瘦身、按课记忆位置、批量中途可停与白纸默写召回
- **算法/设计思路**：压减跨板块重复注水；按课次记忆停留页签与滚动条位置；批量精编接入取消信号支持中途停止；白纸默写（`BLURT`）按核心词命中率 ≥60% 判定过关；课次改名同步迁移进度键。
- **解决的问题**：解决切换课次跳回顶部、批量精编停不下来、以及长词条换说法被判错的问题。

### [v0.3.7 · 2026-12-18] 骨架引导防漏考点、外部资料导入、精编队列与三格式总讲义
- **算法/设计思路**：取消 3.2 万字硬截断，先提取“主题骨架清单”分组写透 `## 2` 再补漏；支持外部 `.pptx/.pdf/.docx/.txt` 导入建为独立复习单元；单节精编改成可排队队列；全课总讲义导出支持 Word / 离线 HTML / Markdown 并用 `newline="\n"` 防劈裂表格。
- **解决的问题**：解决原笔记后半段截断丢失、无录播只有课件无法使用考前复习、以及 Word 总讲义出现表格源码的问题。
- **可能带来的问题**：补写未传入已有小节清单时会在末尾重复写出旧小节（已在 `v0.3.9` 治本）。

### [v0.3.8 ~ v0.3.9 · 2026-12-18 ~ 2026-12-21] 骨架浓缩、去重补写与编号收口
- **算法/设计思路**：
  - `note_chunks.py` 按原笔记提取骨架（`extract_compact_skeleton`），先用 `filter_noise_skeleton_sections` 过滤「本段总结/本章小结/回看/课堂插叙」等噪音；漏点检查改用 2-gram 同义覆盖判定。
  - `synthesize_compact_notes` 漏点补写时传入已有 `### 2.x` 清单并强制带 `[考情标签]`，合并后做标题相似度去重；收尾依次执行 `sanitize_compact_quiz`（题数上限 6、剥离尾注）与 `renumber_compact_sections`（非三科删 `## 3` 后顺次前移 `## 4/5/6`）。
  - 从 `humanities` 关键词中移除单独的 `导论`。
- **解决的问题**：解决精编篇幅膨胀、末尾多出无标签重复小节、非三科出现 `1, 2, 4, 5, 6` 断号、自测题超限及尾注污染最后一题答案的问题。
- **可能带来的问题**：历史已生成的旧 `notes_compact.md` 不会自动改写，需手动重生成或靠前端 `examPrepParser.ts` 截断尾注兜底。

### [v0.4.0 源码核查备忘 · 2026-12-22]
- **算法/设计思路**：`batch_generate_course_compact()` 目前复用了全局单槽位取消锁 `task_guard`，与 `pipeline` 流水线共用同一个 `_cancel_event`。
- **解决的问题**：明晰当前跨模块共用取消锁的现状，防止后续并发任务改造时互踩。
- **可能带来的问题**：一边跑视频转写流水线、一边点“全课批量精编”时，后启动的会顶掉前一个的取消信号。

### [v0.4.0 后暗坑清理 · 2026-12-22] 批量精编取消通道隔离
- **算法/设计思路**：`cancel.py` 将 `ActiveTaskGuard` 改为按命名通道管理（`pipeline` / `exam_compact`），`batch_generate_course_compact()` 改用 `channel="exam_compact"`。
- **解决的问题**：彻底消除视频转写与全课批量精编互顶取消信号的问题。

---

## 03. 学习工作台与同步阅读

### [v0.1.0 · 2026-12-08] 工作台六面板解耦、课件增强合并与四方时间联动底座
- **算法/设计思路**：拆出 `WorkbenchView` 与 PPT 预览、笔记编辑、逐字稿、视频播放、问 AI、工具栏 6 个面板；状态操作统一收归 `useStudioStore`；集成 CLAHE+锐化增强与两页纵向合并（`media_tools.py`）；打通视频/PPT/逐字稿/笔记四方联动。
- **解决的问题**：解决状态不刷新、拖拽排序参数名不一致静默失败、黑板对比度低及四块内容各自孤立的问题。

### [v0.2.4 · 2026-12-09] 长课三位数分钟与 PPT 范围页锚点救回
- **算法/设计思路**：抽离 `noteAnchors.ts`，把分钟匹配放宽到 1~3 位（如 `[139:32]`），并识别 `[PPT_96–99]` 范围锚点。
- **解决的问题**：修复 100 分钟以上长课末尾时间戳全部失效的问题。

### [v0.3.0 · 2026-12-14] 范围锚点首末双按钮、防闪烁与 1400ms 静音锁
- **算法/设计思路**：范围锚点拆成首/末双按钮按 `slide_id` 定位；同步滚动延长防互触发静音锁至 `1400ms`；保存笔记不刷新 PPT 图片，切课清空撤回栈。
- **解决的问题**：解决保存笔记导致 PPT 闪屏、以及同步滚动三方来回拉锯抖动的问题。

### [v0.3.1 ~ v0.3.2 · 2026-12-14 ~ 2026-12-15] 灯箱缩放批注、平滑画笔与二分定位
- **算法/设计思路**：拆出 `SlideLightboxModal.tsx`，支持 `100%～400%` 缩放平移、红/蓝/黄荧光笔/橡皮擦、透明 PNG 图层与 `Ctrl+Z` 撤销；左侧缩略图叠合批注与 `MARK` 徽标；逐字稿同步定位改用二分查找。
- **解决的问题**：解决看不清小字、不能划重点、缩放滚轮误翻页及长逐字稿同步掉帧问题。
- **可能带来的问题**：批注画布当前固定按 `1280×720` 绘制，非 16:9 课件导出叠图时笔迹可能有轻微拉伸。

### [v0.3.6 ~ v0.3.7 · 2026-12-17 ~ 2026-12-18] 滚动记忆持久化、视口中线对齐与导出收口
- **算法/设计思路**：按课次记忆笔记滚动条（上限 80 条），切课重置逐字稿与 PPT 位置；顶部导出统一收拢为「导出成果 ▾」。
- **解决的问题**：解决切课滚动条残留与工具栏按钮拥挤的问题。

### [v0.4.0 · 2026-12-22] 自由拖拽分栏与上方阅读线同步滚动
- **算法/设计思路**：
  - `WorkbenchView.tsx` 引入 `react-resizable-panels@4.27.7` 两行 `Group`/`Panel`/`Separator`（百分比字符串配置），布局写入 `localStorage`（`yanhe_workbench_split_sizes_v1`），双击分隔条一键复位。
  - `NoteEditorPanel.tsx` / `TranscriptPanel.tsx` / `SlidePreviewPanel.tsx` 同步滚动锚点从视口 `50%` 居中改为上方阅读线（`22%` 触发线，笔记顶部留白 `28~56px` 并吸附 `<=180px` 内的 `h1-h4` 标题）。
  - 滚动记忆键改为 `sessionKey::noteMode` 防止 `notesDraft` 变化触发二次跳滚；切课自动清空 `transcriptQuery`；新增 `isDirty`（`保存*`）与 `Ctrl+S` 保存。
- **解决的问题**：解决固定 12 列 S/M/L 分栏不够灵活、同步滚动时时间戳停在正中不便阅读、以及工作台切课残留搜索词与双跳滚动问题。

### [v0.4.0 源码核查备忘 · 2026-12-22]
- **算法/设计思路**：`OverviewConsole.tsx` 与 `WorkbenchToolbar.tsx` 的参数兜底默认端口仍为 `8765`（真实引擎端口 `18765`）；`SlidePreviewPanel.tsx` 缩略图路径拼接用了 Windows 反斜杠 `\\`；`media_tools.py` 读写 `slides_index.json` 未经 `jsonio.py`。
- **解决的问题**：提醒后续组件拆分或跨平台改造时提前避雷。

### [v0.4.0 后暗坑清理 · 2026-12-22] 端口/路径/画布自适应与 jsonio 统一
- **算法/设计思路**：`OverviewConsole.tsx` / `WorkbenchToolbar.tsx` 默认端口改回 `18765`；`SlidePreviewPanel.tsx` 与 `SlideLightboxModal.tsx` 改用 `/`；`SlideLightboxModal.tsx` 批注 `<canvas>` 按图片真实 `naturalWidth × naturalHeight` 自适应；`media_tools.py` 读写 `slides_index.json` 改用 `jsonio.load_json_or`。
- **解决的问题**：修复非 16:9 课件批注叠图拉伸与三处跨平台/容错小隐患。

### [v0.4.0 后性能修复 · 2026-12-23] 工作台分割线与光标跨边卡顿根治
- **算法/设计思路**：
  - `WorkbenchView.tsx`：两处 `<Separator>` 去掉会触发全量 flex 重排的 `transition-all`（改 `height`/`width`），改用纯 GPU 合成层的 `scale-y` / `scale-x` 动画（`transition-[transform,background-color,opacity]`）；并在各分栏内包裹层补充 `contain: layout style` 隔离相邻面板重绘。
  - `RhineCursor.tsx`：外环与内准星补充 `willChange: "transform"` 锁死独立合成层，外环 `<circle>` 将 `transition-all` 收敛为 `transition-[opacity,stroke]`。
  - `App.tsx`：保活重页（`workbench` / `exam_prep`）改用纯 `opacity` 显影（`0.14s`），避免 `crystal`/`dark-blue` 的整页 `scale` 触发高清 PPT/KaTeX 重采样抖动。
- **解决的问题**：消除鼠标穿过工作台中间分割线与笔记右端边缘时的明显卡顿，以及打开工作台时的轻微掉帧。

### [v0.4.0 后二次精准根治 · 2026-12-23] `RhineCursor` 跨滚动条/分割线事件丢失与高频 DOM 探测
- **算法/设计思路**：根据用户实测定位（未按住鼠标划过 + 光标卡 + 关掉动效/光标后不卡），改用捕获阶段 `pointermove` + `mousemove` 双监听避免被滚动条/分割线吃掉事件；增加 `lastTarget` 缓存消除每像素 5 次 `closest()` 遍历；将 `elementFromPoint` 节流至 `60ms` 避免开工作台时强制同步布局；外环 `<circle>` 固定 `r="15"` 改用 GPU `transform: scale(...)` 过渡。
- **解决的问题**：彻底解决自定义准星光标划过滚动条边缘与分割线时的冻结/跳帧，以及开工作台时的轻微掉帧。

### [v0.5.0 后新增 · 2026-12-25] 收藏 PPT 全链路（P0 + P1）
- **算法/设计思路**：
  - 沿用 `slides/annotations.json` 同构轻量存储 `<session_dir>/slides/favorites.json`（以稳定 `slide_id` 为键，存 `note` 与 `created_at`，经 `jsonio.py` 容错读取，零侵入 `slides_index.json`）；`proofreader.delete_slide()` 删页时联动清理对应收藏键。
  - `routers/courses.py` 新增 `GET/POST /api/slides/favorites`、`GET /api/course/slides/favorites`（跳过已删死链并按课次自然序汇总）与 `POST /api/course/slides/export-favorites-handout`；`kernel/handout.py` 新增 `generate_course_favorites_handout_pdf()` 复用省墨反色与浅色批注对比度保护。
  - 工作台 `SlidePreviewPanel.tsx` 增加卡片右上角星标乐观切换、顶部 `全部 | 收藏(N)` 筛选（并顺手修正旧反斜杠路径）；`SlideLightboxModal.tsx` 增加星标按钮、`S` 键切换（输入焦点防护）与单行备注输入框。
  - 考前复习 `ExamPrepView.tsx` 升级为 `精编讲义 | 题库专训 | 收藏 PPT` 三页签（按课程独立记忆），新增 `FavoriteSlidesPanel.tsx` 支持跨课分组缩略图浏览、备注编辑、取消收藏、点图跳回工作台定位与一键导出省墨精选 PDF。
- **解决的问题**：打通重点 PPT 的“标记 → 单节筛选 → 跨课集中复习 → 备注提示 → 一键打印精选讲义”完整闭环。

### [v0.5.1 后批次四重构 · 2026-12-28] 工作台三栏同步滚动重构（主动抢占 + 瞬跟 + 插值）
- **算法/设计思路**：
  - `WorkbenchView.tsx` 中央互斥锁从 `1400ms` 降至 `260ms` 并新增 `handleClaimScrollOwner()`；`NoteEditorPanel.tsx`、`TranscriptPanel.tsx`、`SlidePreviewPanel.tsx` 在 `onWheel`/`onPointerDown`/`onTouchStart` 时立即清除本地静音锁并抢占主动权。
  - 区分主动点击跳转（保留 `smooth` + 高亮脉冲）与被动跟随滚动（改为 `auto` 瞬跟 + `220ms` 护栏 + `28px` 死区 + `60ms` 防抖），消除连续滚轮反复打断平滑动画及 `content-visibility: auto` 下的远距估高漂移。
  - `NoteEditorPanel.tsx` 分别追踪最近越过阅读线的 `[MM:SS]` 与 `[PPT_X]`，确保回看段真实时间戳不被 `[PPT_X]` 覆写回开课开头；`>150s` 锚点空档改为前后最近两锚点线性插值；`SlidePreviewPanel.tsx` 去除冗余 `sessionDetail.slides` 引用依赖。
- **解决的问题**：彻底解决切换滚动栏前 1.4 秒被吞、被动跟随粘滞抽动、回看段把逐字稿踹回开课开头及锚点空档乱蹦章节的问题。

---

## 04. 视频抽帧过滤与切片合并

### [v0.1.0 · 2026-12-08] PyAV 关键帧跳读、杂帧过滤与内嵌视频切片
- **算法/设计思路**：`PyAV` 关键帧跳读（OpenCV 兜底）；剔除黑屏、桌面、`No Signal`；`9×8` 指纹初筛查重后送 RapidOCR（DirectML 单线程防闪退）；连续高动态播放区切片为 `clip_XXX.mp4`。
- **解决的问题**：解决逐帧解码过慢、废帧泛滥及 PPT 内嵌视频截出一堆糊图的问题。
- **可能带来的问题**：关键帧跳帧有 2~5s 误差；早期粗尺子查重易漏截分步动画或误并同模板不同字页面。

### [v0.2.4 · 2026-12-09] 640×360 细尺子盯梢与同页分步动画补拍
- **算法/设计思路**：同页在屏期间用 `640×360` 细尺子盯梢画面微变，稳定后重截重认字，新文字多出且重叠时就地替换成完整截图（`refresh_slide_text`）。
- **解决的问题**：解决同一页分步弹出内容时只截到半页残缺图的问题。

### [v0.3.0 ~ v0.3.3 · 2026-12-14 ~ 2026-12-15] 1440px OCR、文字强校验与分步动画合并
- **算法/设计思路**：三段密度探测；OCR 宽度提至 `1440px` 并解除补拍 40 次上限；全局去重启用“视觉指纹 + 文本 Jaccard (≥0.72)”双校验；引入编辑态拦截与纯色留白高彩图保护；`merge_adjacent_progressive_slides` 按 80% 文本子集合并分步动画，清理 `< 3s` 假回看毛刺与 `< 1.2s` 闪帧。
- **解决的问题**：消灭同模板假回看误并、静态图表误切大视频及翻页抖动假回看。

### [v0.3.9 · 2026-12-21] 通用浏览器视频帧拦截与按真 PPT 边界合并切片
- **算法/设计思路**：
  - `ppt_filter.py` 新增 `_has_browser_or_web_chrome`，综合「网址 + 查询参数 / 浏览器界面 / 任务栏时间日期」组合特征及 OCR 容错视频站词拦截非 PPT 网页帧，避免误杀正文带纯论文链接的真 PPT。
  - `slide_extractor.py` 抽离 `_merge_video_spans`：两段视频之间只要未出现真 PPT 页且间隔 `<= 120s` 即合并，并统一在过滤/去重后挂靠到最近前序真 PPT 页；`_is_real_video_motion` 按时长动态采样（5~24 点）并放宽长视频短暂停容错。
- **解决的问题**：解决非全屏浏览器放视频产生大量假 PPT 帧（真实课例 37/37 拦截、44/44 真 PPT 保留）以及 1 段 3 分钟视频被切碎成 7 段的问题。

### [v0.4.0 源码核查备忘 · 2026-12-22]
- **算法/设计思路**：`ppt_filter.py` 热词切分正则把“中/对/则”作为分隔符；`slides_ckpt.json` 断点文件未保存 `detected_video_spans`。
- **解决的问题**：提醒修改分词或续跑时注意这两处边界。
- **可能带来的问题**：含“中/对/则”的极少数术语可能被拆分；抽帧中断恢复后，中断前已扫出的嵌入视频区间不会进入最终切片。

### [v0.4.0 后暗坑清理 · 2026-12-22] 热词切分与断点保留视频区间
- **算法/设计思路**：`ppt_filter.py` 从切分正则移除“中/对/则”；`slide_extractor.py` 的 `_save_ckpt` 与恢复逻辑同步读写 `detected_video_spans`。
- **解决的问题**：保留“集中力/对称阵/正则化/守恒则”等术语，抽帧中断续跑后不再丢失内嵌视频切片。

### [v0.4.0 后 PPT 深度审查修复 · 2026-12-22] 12×8 网格墨迹双判据、待机屏拦截与方案 B 子步骤折叠
- **算法/设计思路**：
  - 基于《机械工程基础I》6 份原版 PDF（共 508 页）逐页视觉+文字对齐审查，新增 `compute_grid_diff()`（`12×8` 空间网格 + 高斯去噪 + 墨迹增量/遮挡格数统计）。
  - `slide_extractor.py` 废除 `pHash <= 1` 盲杀跳过 OCR，必须同时满足 `pHash <= 1` 且网格无局部变化才跳过；`_MAX_REFRESH_PER_SLIDE` 从 `5` 放宽至 `24`，`_PAGE_DRIFT_THRESHOLD` 从 `2.0` 调优至 `1.2`。
  - `refresh_slide_text()`、`is_progressive_step_of()` 与 `merge_adjacent_progressive_slides()` 改为“文字 + 图像墨迹”双判据；纯增量（`occluded_cells <= 2`）时将 `pHash` 容差放宽至 `28`（覆盖新增大彩色立体图，如 `08 P013` 实测距离 `26`）。
  - **方案 B（主图完整 + 子步骤折叠）**：主图升级或合并前通过 `archive_step_image()` 将差异明显的前序分步图存入 `slides/steps/`（单页最多 6 步）并写入 `slides_index.json` 的 `steps[]`；回翻命中旧页时也支持“优胜劣汰”升级主图；前端 `SlidePreviewPanel.tsx` 显示 `N 步` 角标，`SlideLightboxModal.tsx` 提供 `步 1 / 步 2 / 完整` 切换条（看历史步时自动隐藏主图批注）。
  - 新增 `_has_standby_schedule_chrome()` 拦截“上课时间表 + 教学小助手 / 第一小节 08:00”待机屏（6/6 课次曾漏网）。
- **解决的问题**：修复白底细线工程图只截到半成品、纯作图/红线步骤拒不升级、大彩色立体图分步合并不掉、回翻旧页只留残缺图、以及课间待机课表屏混入正片的问题；同时避免完整版遮住前序步骤信息。
- **可能带来的问题**：历史已删原视频（`video=False`）的课次不会自动重写旧截图，需新拉流或带原视频重跑生效。

### [v0.4.0 后 PPT 深度审查修复 · 2026-12-23] 白底画线动画防误切视频 + 旧残余切片清理
- **算法/设计思路**：
  - 核查《机械工程基础I》第 11 周星期三 `slides/clip_*.mp4` 发现 5 段中有 3 段是白底 PPT 作图/画线动画（`entropy=1.53~1.85`, `bg_ratio=0.65~0.67`），真嵌入视频（达索系统/PTC）则为 `entropy=3.41~4.75`。
  - `_is_real_video_motion()` 新增“大多数采样帧满足 `entropy < 2.3` 且 `bg_ratio >= 0.62` 时判定为 PPT 动画而非真视频”；`_merge_and_export_video_clips()` 在无有效视频时同步清理残留旧 `clip_*.mp4` / `clip_*_thumb.png`。
  - `slide_extractor.py` 在任意连续运动结束时均重置 `pending_change_sec`，确保动画刚停稳即被抓拍落盘。
- **解决的问题**：防止白底工程图动画被误切成视频片段且正片漏页，并消除重跑后旧假视频切片赖在磁盘上的残留。

### [v0.4.0 后漏页兜底加固 · 2026-12-23] 6 点关键帧探针 + 上游网格触发 + 高彩图保底
- **算法/设计思路**：
  - `video_frames.py`：`_probe_dense_keyframes()` 采样点由 3 点扩至 **6 点**（`0.10, 0.25, 0.45, 0.65, 0.80, 0.92`），`max_interval_sec` 由 `5.5s` 收紧至 **`4.0s`**，避免中段关键帧变稀导致 `NONKEY` 模式整段漏页。
  - `slide_extractor.py`：在 `reg_diff < 2.2` 分支内复用 `compute_grid_diff(last_submitted_grid_bgr, frame)` 做上游触发兜底（白底同模板只换几行公式/小图即使全图均值 `< 2.2` 也立刻提交抓拍）；高熵跳过强抓增加 `bg_ratio < 0.28` 条件，保护带纯色留白的高彩图 PPT 页。
- **解决的问题**：补齐上游粗缩略图触发盲区、编码前密后疏漏页盲区及高彩图 PPT 被自然视频门槛误跳的隐患。

### [v0.5.0 后真实反馈治根修复 · 2026-12-25] 堵死动图噪点去重死角 + 隐藏 `_exam_prep` + 纯课件 AI 笔记
- **算法/设计思路**：
  - `kernel/storage.py`：`list_courses()` 补全 `course_dir.name.startswith("_")` 与 `sess_dir.name.startswith("_")`，彻底隐藏每门课下的 `_exam_prep` 系统目录。
  - `pipeline/ppt_filter.py`：修复 `GlobalSlideDeduplicator.match_existing()` 的 `<4 / >=4` token 死角（此前标题页 3 词 + 动图噪点页 4 词两头不命中直接当新页），新增“较小集合词数 `<= 5`、`pHash <= 6` 且包含率 `>= 0.5`”兜底合并规则。
  - `pipeline/model_hub.py`：`_build_lecture_time_chunks()` 在无逐字稿（未勾语音转写）但有 PPT 时改为生成纯课件按页分块交由 AI 整理，不再直接 `return []` 掉回碎片模板；`note_synthesizer.py` 过滤 `抖音号`/`抖音`/单字与纯符号行；`OverviewConsole.tsx` 在未勾转写但勾选笔记时展示明确提示。
- **解决的问题**：用《机械工程基础I》第 15 周真实反馈包验证，**`165` 页重复动图帧直接合并至 `127` 页（剔除 38 张重复 `思考题` 动图帧）**，同时保留带老师手写新公式 `F=3n-2PL-PH` 的页面不被误杀；档案库不再出现删不掉的 `_exam_prep`；没勾语音转写时不再吐满屏 `SLIDE_001` 碎片。

### [v0.5.1 后批次二治根修复 · 2026-12-28] 单调步骤序号、is_settled 防过渡帧、真视频区间反杀碎帧与首段保护
- **算法/设计思路**：
  - `ppt_filter.py`：`archive_step_image()` 改为从已有 `steps` 与磁盘文件名取最大序号 + 1（避免 `len+1` 在 `pop(1)` 后反复覆盖 `_s07.png`），写入前按 SHA-1 去重，淘汰旧中间步后自动重编 `步 1 ~ 步 N`；`_merge_slide_segments()` 永远保留首次出现段 `ordered[0]`，仅剪除后续 `< 3s` 短回看毛刺；新增 `prune_video_fragment_slides()` 清理严格落在已确认视频区间内、仅 1 段且停留 `<= 12s` 的碎字幕假 PPT（保护视频前的宿主 PPT 与回看页）。
  - `slide_extractor.py`：持续运动期间兜底抓拍放宽至 `4.0s` 并附带 `is_settled=False` 标记（停稳态=`True`）；过渡帧被停稳帧替代时直接覆盖主图、不归档进 `steps/`；视频切片导出前用 `_is_real_video_motion` 确认区间并清理碎字幕帧，切片上限 `12 → 24`。
  - `SlideLightboxModal.tsx`：前端兜底对历史旧课次重复的 `steps[].image` 自动去重并按连续 `步 1..N` 显示。
- **解决的问题**：彻底消灭 28 页真实产物出现的「步 1 → 步 7、步 7、步 7……」重复覆盖、动效过渡帧污染历史步、内嵌带字幕科普视频切碎成假 PPT 与撞爆 12 段上限，以及 `slide_007` 时间轴倒退。

---

## 05. 语音转写与逐字稿润色

### [v0.1.0 ~ v0.1.5 · 2026-12-08 ~ 2026-12-09] 多引擎转写、重叠切片、拼音纠错与 VAD 自愈
- **算法/设计思路**：`ffmpeg` 抽 16kHz 单声道 WAV；本地 `Faster-Whisper`（CUDA `int8_float16`），云端按 12 分钟切 48kbps MP3（保留 15 秒重叠）；串联脏字符/术语/同音词典/`pypinyin`+`rapidfuzz` 同屏交叉纠错与 AI 三线程校对；增加 `_silero_vad_available()` 预检兜底。
- **解决的问题**：解决长音频云端超时、切段漏字、专业同音错字及安装包漏打 VAD 资产闪退的问题。

### [v0.2.0 ~ v0.2.3 · 2026-12-09] 可选显卡加速包与幻觉消杀三规则
- **算法/设计思路**：将约 0.9 GB CUDA 加速包拆出主安装包按需装入 `_runtime/cuda12`；上线 `/api/asr/test` 零额度体检；按订阅套话、提示词回声、末尾低置信度超长幻觉三规则清洗，删除明细写入 `transcript/asr_dropped.json`。
- **解决的问题**：让 N 卡转写提速约 8 倍而不撑爆安装包，消灭下课放音乐编出的字幕垃圾。

### [v0.3.0 ~ v0.3.2 · 2026-12-14 ~ 2026-12-15] 先提热词再听写、片尾闲聊过滤与显存自适应
- **算法/设计思路**：改为并发抽 PPT + 抽音频，先提取当堂热词再喂给 Whisper/云端 ASR；补齐 `SenseVoiceSmall` 标签清洗；过滤片尾“下课”后隔长静音的闲聊（放行“作业/考试/DDL”）；CUDA 按显存自适应 `batch_size`（16/12/8）并在爆显存时降批重试。
- **解决的问题**：提升新专业词识别率、清理下课闲聊、兼顾 4G/6G/8G 显卡稳定性。

### [v0.4.0 · 2026-12-22] 单字/短语紧连重复循环与提示回显加固
- **算法/设计思路**：
  - `transcript_polish.py` 扩展 `_PROMPT_ECHO_RE` 覆盖更多提示词回显变体；新增 `_RE_REPEATED_CJK_CHAR` 折叠 `>=5` 个紧连重复单字，且**必须放在 `_RE_REPEATED_PHRASE` 之前执行**，同时保留 `_RE_REPEATED_PHRASE` 的尾随清理分组 `(?:[\u4e00-\u9fffA-Za-z0-9]{1,6})?`。
- **解决的问题**：加固 Whisper 幻觉导致的单字刷屏、短语死循环与提示词回显残留。
- **可能带来的问题**：历史 `2026-12-07 ~ 12-08` 批次已生成的旧脏逐字稿需通过「重跑流程」重建才会应用新清洗。

### [v0.4.0 后本地补丁 · 2026-12-22] 清理内置同音词典恒等词条
- **算法/设计思路**：从 `data/homophones_builtin.json` 移除 7 条左右完全相同的无意义词条（`秩亏`、`拉格朗日乘数`、`偏导数`、`散度`、`旋度`、`哈希表`、`互斥锁`）。
- **解决的问题**：避免静态同音纠错虚增改错次数。
- **仍留存的待修边界**：`runner.py` 静态同音词典改写后下游校对优先读取 `raw_text` 会覆盖静态纠错；云端 ASR 与 SenseVoice 分支尚未传入 `cancel_event`。

### [v0.4.0 后暗坑清理 · 2026-12-22] 保留静态纠错并接入云端/SenseVoice 取消
- **算法/设计思路**：`transcript_polish.py` 的 `segment_source_text` 改为优先读取 `text`；`asr_engines.py` 与 `asr_runner.py` 透传 `cancel_event` 并在 SenseVoice 导入重模块前检查取消。
- **解决的问题**：消除静态同音纠错被下游 AI 校对冲掉的问题，补齐云端 ASR 与 SenseVoice 秒级取消能力。

---

## 06. 重跑与任务流水线

### [v0.1.0 ~ v0.3.0 · 2026-12-08 ~ 2026-12-14] 三路入口、单节容错与空课双闸门
- **算法/设计思路**：`OverviewConsole` 聚合单节/批量/本地三路入口；批量单节 `try...except` 隔离容错；ASR 前后设两道空课跳过闸门（`skipped_empty`）；支持无原视频凭 `session_id` 重跑全流程或仅重做笔记。
- **解决的问题**：解决单节坏拖垮整批、空教室录播白烧算力及历史课次无法重跑的问题。

### [v0.3.1 ~ v0.3.7 · 2026-12-14 ~ 2026-12-18] 秒级取消、限流 1 节预取、真实进度权重与排队接力
- **算法/设计思路**：设计继承自 `BaseException` 的 `PipelineCancelledError` 穿透全链路；批量改用 `asyncio.Queue(maxsize=1)` 限流超前预下 1 节；`PipelineProgressMapper` 按真实耗时分配权重并锁死只进不退；前端 `pendingJobsRef` 支持处理中继续排队接力，并按勾选工序动态重排进度步条。
- **解决的问题**：解决点终止停不下来、批量拉流撑爆硬盘、进度条倒退与处理中锁死界面的问题。

### [v0.4.0 · 2026-12-22] 普通重跑强制清缓存与完成通知修复
- **算法/设计思路**：
  - `CourseCassetteCabinet.tsx` 中非中断课次的「重跑流程」强制传入 `{ forceRun: true, mode: "full" }`（仅 `interrupted` 状态保留断点续跑）。
  - `routers/pipeline.py` 在 `force_run=True` 时一并清理 `asr_dropped.json` 并输出 `[resume] target=... mode=... force_run=... removed_cache=...` 日志。
  - `useStudioStore.ts` 修正完成通知字段读取为 `c.course_name` 与 `hit.label` 并加兜底。
- **解决的问题**：修复用户点击「重跑流程」却因旧缓存未删而跳过 ASR 转写、以及重跑完成桌面通知显示 `「undefined · undefined」` 的问题。

### [v0.4.0 源码核查备忘 · 2026-12-22]
- **算法/设计思路**：仅批量入口拦截了 409 并发冲突，单节/本地/续跑直接调用 `task_guard.begin()`；`run_local_pipeline` 缺少异常捕获标 `interrupted`。
- **解决的问题**：记录当前并发互斥边界，防止后续排错误判。

### [v0.4.0 后暗坑清理 · 2026-12-22] 全入口 409 并发互斥与本地异常中断标记
- **算法/设计思路**：单节/本地/续跑/批量入口统一检查 `task_guard.is_channel_active("pipeline")` 返回 HTTP `409`；`run_local_pipeline` 增加 `except Exception:` 标 `interrupted` 并广播中文报错。
- **解决的问题**：杜绝任务互相顶替与本地导入崩溃后状态卡死在 `processing`。

---

## 07. 应用内更新器

### [v0.1.0 ~ v0.2.1 · 2026-12-08 ~ 2026-12-09] 双模更新、base-hash 热更与发版指纹防线
- **算法/设计思路**：区分打包版与源码版双模更新；`prepare-ui-bundle.mjs` 生成底座 `base_hash` 实现 ~4.5MB `ui-bundle.zip` 秒级热更；并发试拉测速选线；`release-local.mjs` 上传前强校验 `assertInstallerMatchesManifest` 并禁同版本号覆盖。
- **解决的问题**：避免改小界面也要重下 350MB 安装包，杜绝 `latest.yml` 与 `.exe` 指纹不匹配事故。

### [v0.3.1 ~ v0.3.6 · 2026-12-14 ~ 2026-12-17] 并发抢答、防假 HTML 劫持与分片断流切换
- **算法/设计思路**：绕开易卡死的单线检查，改用 `raceFetchVerified` 并发直拉 `latest.yml` 并排除 200 假网页；新增 `chunkDownloader.ts`（4 线程分片、700ms 滑动窗口、8 秒无响应或 `<80KB/s` 携偏移切线续传、`SHA-512` 校验）；优先复用 `lastHealthyMirror`；启动确认模式后才静默首检并每 4 小时复查。
- **解决的问题**：根治假 HTML 劫持、大包限速假死与启动抢跑问题。
- **可能带来的问题**：`base_hash` 未计入 `chunkDownloader.ts` 和 `app/plugins/*/manifest.json`，改这两处必须走 `--full` 完整发版。

### [v0.3.9 · 2026-12-21] 代理透传、99% 收尾防误杀与分片校验加固
- **算法/设计思路**：
  - Electron 主进程与 `chunkDownloader.ts` 改用 `electron.net.fetch`（`appFetch`）自动继承系统代理；源码模式 `updater.py` 通过 `urllib.request.getproxies()` 读取系统代理。
  - 下载进度 `>=95%` 或仅剩最后 1 片时禁用慢速强杀并放宽停滞超时（至少 `16s`）；请求分片却收到非 `206` 时立即切线防脏拼接；校验指纹前先核对 `expectedSize`。
- **解决的问题**：解决开代理时更新器裸连失败、大文件在 99% 收尾阶段被误掐超时报错的问题。

### [v0.4.0 后本地补丁 · 2026-12-22 · 待随 v0.4.1 发布] 更新弹窗精准跳转更新页签
- **算法/设计思路**：
  - `App.tsx` 新增 `openUpdateSettings()` 维护递增 `tabJumpSeq` 与目标 `tab="update"`，`SettingsView.tsx` 监听并切至 `04 // 更新与关于`。
- **解决的问题**：修复点击顶栏 `NEW v...` 或更新弹窗 `立即更新 / 详情` 时总是跳进 `01 // 凭证与模型` 页签的问题。

### [v0.5.0 后本地补丁 · 2026-12-23] 应用内置更新拉取并展示真实版本更新说明
- **算法/设计思路**：
  - `app/electron/main.ts` 新增 `fetchLatestReleaseNotes()`：优先直连 GitHub Release API 读取正文（3.5s 超时），失败自动通过 `raceFetchVerified` 并发镜像抢答标签对应的 `RELEASE_NOTES.md`（4.5s 超时），经 `formatReleaseNotesText()` 清洗后返回；在 `ui_bundle` 快速路径、`full_installer` 完整路径以及“已是最新版”分支统一返回真实 `release_notes`（失败优雅回落原提示，不阻塞检查）。
  - `kernel/updater.py` 在源码分支回退路径也补齐镜像拉取 `RELEASE_NOTES.md` 的逻辑。
  - `SettingsUpdateTab.tsx` 放宽更新说明区至 `max-h-64`、优化可读排版并在无更新时也展示当前版本说明；`App.tsx` 左下角更新浮窗预览放宽至 4 行。
- **解决的问题**：修复正式安装包模式下更新说明被写死成一句话空话、国内直连 API 超时无说明、以及设置页说明框过窄（仅 4 行）的问题。

### [v0.5.1 后本地补丁 · 2026-12-28] 更新说明 Markdown 渲染、本版默认折叠与新版并列展示
- **算法/设计思路**：
  - 新增 `app/src/components/settings/ReleaseNotesMarkdown.tsx`，纯 React JSX 安全渲染标题/列表/加粗/行内代码/分隔线（无 `dangerouslySetInnerHTML`，零新依赖），并提供 `stripReleaseNotesMarkdown()` 给左下角更新浮窗去符号。
  - `app/electron/main.ts` 检查更新时有新版则并行拉取 `current_release_notes`；前端 `storeHelpers.ts` / `useStudioStore.ts` / `useAppUpdateActions.ts` 新增 `currentReleaseNotes` 保存本版说明。
  - `SettingsUpdateTab.tsx` 在有新版本时默认展开新版说明，当前版本说明统一默认折叠（点击展开）。
- **解决的问题**：解决更新说明裸露 Markdown 符号、有新版时丢失当前版本说明、以及当前版本说明默认占篇幅的问题。

---

## 08. 新手引导

### [v0.1.3 ~ v0.3.0 · 2026-12-08 ~ 2026-12-14] 6 步→7 步莱茵终端交互引导
- **算法/设计思路**：新建 `RhineOnboardingModal.tsx`（`localStorage` 记已读），配 `framer-motion` 示意图与键盘翻页；`v0.2.2` 增加第 7 步显卡加速包对比科普与 Star 入口；`v0.3.0` 补充队列与缓存清理说明。
- **解决的问题**：降低首次面对多模块终端界面与显卡加速包选装的上手门槛。

### [v0.4.0 · 2026-12-22] 升级至 8 步引导（v2）
- **算法/设计思路**：
  - `RhineOnboardingModal.tsx` 将已读标记升为 `yanhe_onboarding_v2_done`，让旧版用户升级后自动看到一次新版引导（可随时跳过）。
  - 更新 `03 // WORKBENCH` 为自由拖拽分栏/阅读线同步/重跑全流程说明，新增 `04 // EXAM_PREP // 考前复习与题库` 专属步骤与动效图示。
- **解决的问题**：解决新手引导长期未更新、缺少核心新功能介绍的问题。

---

## 09. 延河视频拉流与本地直通

### [阶段 0~6 / v0.1.0 · 2026-12-07 ~ 12-08] 鉴权前置校验、HLS 并发拉流与音画偏差捕获
- **算法/设计思路**：`yanhe_stage0` 与 `yanhe_bridge.py` 拉流前走 `/v1/auth/permission` 预检并按跳重建请求头防 Token 泄露给 CDN；并发下载 `AES-128` 加密切片（遇 401/403 加锁刷新令牌重试）；用 `probe_hls_start_time` 计算声画起点偏差 `audio_vga_offset_sec`；主视频静音时回落抓取独立蓝牙/摄像头音轨；多路探测 `ffmpeg`；全程临时目录封装后原子搬移。
- **解决的问题**：攻克加密流拉取、跨 CDN 鉴权过期、VGA 与麦克风音画不同步及静音假音轨问题。
- **可能带来的问题**：签名盐值属逆向常量，若官网改版需同步更新。

### [v0.1.4 ~ v0.3.1 · 2026-12-08 ~ 2026-12-14] Token 防呆清洗、双哨兵防残片与多平台识别
- **算法/设计思路**：自动剥离误粘贴的 `Bearer ` 前缀与首尾引号；使用 `.download_in_progress`/`.media_complete` 双哨兵配合 `cv2.VideoCapture` 帧数验货；`ecosystem.py` 新增 `detect_platform_url` 识别雨课堂/学堂在线/MOOC/智慧树链接。
- **解决的问题**：消除复制带引号导致 401、断网残片假命中缓存的问题。

---

## 10. AI 笔记生成、时间轴校准与思维导图

### [阶段 0~6 / v0.1.0 · 2026-12-07 ~ 12-08] 大模型统一调度、自动续写与本地兜底
- **算法/设计思路**：`model_hub.py` 自动探测并缓存关闭思考过程参数；`finish_reason == "length"` 时携末尾 900 字续写最多 2 次；按 PPT 分块并发提炼+精修；无 Key 时由 `note_synthesizer.py` 纯本地拼出基础笔记；支持 `USER_LOCK_START/END` 锁定块。
- **解决的问题**：解决长笔记断尾、思考模型返回空正文及重生成覆盖手写心得的问题。

### [v0.2.3 ~ v0.3.3 · 2026-12-09 ~ 2026-12-15] 单时间轴主线、永不退回生肉与交互导图
- **算法/设计思路**：改写为“逐字稿单主线”归属当下最新 PPT 页（回翻标 `（回看）`）；`note_chunks.py` 用 `calibrate_slide_anchors` 校准回切页码、`sanitize_fallback_chunk` 清洗数字碎片表格、剥除倒退括号 100% 保留 AI 成稿、`reorder_chapters_monotonic` 校序；`pipeline/mindmap.py` + `MindmapModal.tsx` 接入 `mind-elixir` 实现交互式单课/全课导图。
- **解决的问题**：根治老师回翻旧页导致笔记整段倒序、偶发倒退废掉整章 AI 笔记、以及旧导图不能交互的问题。
- **可能带来的问题**：单课 AI 导图当前仅传入前 12,000 字，超长笔记后半段可能被截掉。

### [v0.4.0 后暗坑清理 · 2026-12-22] 单课 AI 导图长笔记分段压缩
- **算法/设计思路**：`pipeline/mindmap.py` 新增 `_compress_notes_for_mindmap(md, max_chars=36000)`，超长笔记按 `##` 标题提取核心结构（标题、要点、公式、加粗结论）压缩入预算，不再 `md[:12000]` 硬截断。
- **解决的问题**：消除长课后半节知识点进不了单课 AI 思维导图的问题。

### [v0.4.0 后笔记素材侧重可控化 · 2026-12-23] 3 档 `note_source_focus`（素材均衡 / 口述为主 / 课件为主）
- **算法/设计思路**：
  - 核查《宪法法律》12 节有效课发现 PPT 原文覆盖率达 `65%~80%`、口述仅 `22%~30%`，第 17 周独占词 PPT 为口述 2 倍，第 11 周（仅 1 页 PPT）仍贴 26 次 `[PPT_1]`。
  - 在 `LlmPolicyConfig` 新增 `note_source_focus: Literal["balanced", "speech", "slides"] = "balanced"`，设置页（`SettingsHardwareTab.tsx`）新增对应下拉，不靠课程名硬猜老师个人风格，也**不截断 PPT 法条/公式原文**。
  - `model_hub.py` 在 `speech` 模式下把讲解实录移到前面、完整课件原文放后标为 `【课件原文参考】`；提示词用“三类必留结构”（讲述主线与论证逻辑 / 课堂案例与推演 / 老师的判断评价与强调）取代百分比口号，并明确 `[MM:SS]` 必写、`[PPT_X]` 仅在确实对应当页核心信息时选附。
- **解决的问题**：让用户可按老师讲课风格显式切换，杜绝照抄背景 PPT 与机械贴 `[PPT_1]`，同时不腰斩法条或误伤理工科。
- **真实 API 实测（`deepseek-v4.1-flash-1214`，隔离运行）**：
  - 《宪法法律》第 10 周（47 页 PPT / 848 句）：独占词来源 `PPT 28.4% vs 口述 18.3%` → **`PPT 23.0% vs 口述 25.2%`**（口述反超）；原文覆盖 `PPT 65.4% / 口述 23.3%` → **`PPT 54.7% / 口述 33.2%`**（口述覆盖相对 **+42.5%**）；`[PPT]` 锚点 `56 → 46`。
  - 《宪法法律》第 11 周（仅 1 页 PPT / 717 句）：`[PPT_1]` 机械重复锚点 **`26 → 8`（↓ 69%）**；时间戳 `37 → 56`；口述覆盖 `36.1% → 39.8%`。

---

## 11. 富媒体笔记渲染、手绘白板与多格式导出

### [阶段 0~6 / v0.1.0 ~ v0.3.8 · 2026-12-07 ~ 2026-12-18] 富媒体渲染、手绘白板、省墨讲义与全格式导出
- **算法/设计思路**：`RichNotePreview.tsx` 集成 KaTeX、Mermaid（含 `sanitizeMermaidCode` 与全屏缩放）、ECharts、Three.js、H5 沙箱框与状态机表格切列；`exporter.py` 支持 Word（锁定微软雅黑、LaTeX 转 Unicode 与原生上下标、修 `**A\* 算法**`）/PPTX/PDF；`handout.py` 排版省墨反色讲义并叠合灯箱批注；`ecosystem.py` 导出 Obsidian/Notion/语雀；`index.css` 解锁 A4 全页打印。
- **解决的问题**：解决纯文本不够直观、流程图动辄报错、表格遇公式竖线炸裂、黑底 PPT 打印费墨及打印只出第一屏的问题。
- **可能带来的问题**：`handout.py` 先反色再叠批注会导致黑底上的浅色批注变淡，且按文件名排序未读 `slides_index.json`。

### [v0.4.0 后本地补丁 · 2026-12-22] 修复手绘白板暗色主题名单
- **算法/设计思路**：`SketchPadModal.tsx` 将暗色检测列表里的 3 个旧皮肤名替换为 `themeRegistry.ts` 现行真实 ID（`["dark-orange", "dark-blue", "amber-crt", "darkroom"]`）。
- **解决的问题**：修复切到“黑曜橙 / 深空青 / 示波器”皮肤时手绘白板仍误用浅纸底色的问题。

### [v0.4.0 后暗坑清理 · 2026-12-22] 省墨讲义按索引排页与浅色批注对比度保护
- **算法/设计思路**：`kernel/handout.py` 新增 `_ordered_slide_files()` 优先读取 `slides_index.json` 顺序（缺失时兜底按文件名排）；新增 `_darken_pale_annotation()`，在触发底图反色时对白/浅黄等过亮批注笔迹做压暗保护。
- **解决的问题**：修复省墨讲义页序与索引不一致、以及深色幻灯片反色后浅色批注打印看不清的问题。

### [v0.5.1 后本地补丁 · 2026-12-28] Mermaid 节点竖线转引号与禁用底部漏错
- **算法/设计思路**：`noteBlockParser.ts` 的 `sanitizeMermaidCode()` 引号判定正则补加 `|`，确保 `C[增广矩阵 A|b]` 自动转为 `C["增广矩阵 A|b"]`；`MermaidBlock.tsx` 在 `mermaid.initialize()` 中设置 `suppressErrorRendering: true` 并在 `.catch()` 中清理 `#id` / `#did` 残留 DOM。
- **解决的问题**：解决节点文字含 `|` 引发 `got 'PIPE'` 解析报错及 Mermaid 12 将报错 SVG 漏在页面最底部的问题。

---

## 12. 课程档案库、3D 展柜与全库检索图谱

### [阶段 0~6 / v0.1.0 ~ v0.3.2 · 2026-12-07 ~ 2026-12-15] 3D 展柜休眠省电、网格拖拽与全库检索图谱
- **算法/设计思路**：`CourseArchiveView` 提供 `CourseCassetteCabinet`（3D 展柜，静止 2.4s 休眠省电）与 `CourseGridView`（拖拽转移课次/重排/就地改真实文件夹名）双视图；`storage.py` 按周次/星期/节次自然排序；`KnowledgeAndSearchModal.tsx` 提供 `Ctrl+K` 全库毫秒检索与跨课程 SVG 知识图谱。
- **解决的问题**：解决文件夹乱序、3D 空转吃显卡、Windows 播放器占用导致删课失败及跨课概念难检索的问题。
- **可能带来的问题**：`rename_course_directory` 暂未同步改写 `mistakes.json` 中的旧课程名，`move_session_to_course` 暂未同步更新 `session_order` 与 `_exam_prep/progress.json` 进度键。

### [v0.4.0 后本地补丁 · 2026-12-22] 全库检索与图谱统一排除系统目录
- **算法/设计思路**：`media_tools.py` 中 5 处全库扫描统一排除 `("_backups", "_models", "_runtime", "_config", "_exam_prep")`。
- **解决的问题**：避免全库检索和知识图谱误扫进题库、配置与显卡加速包目录。

### [v0.4.0 后暗坑清理 · 2026-12-22] 改课程名/移课联动同步附属数据
- **算法/设计思路**：`kernel/session_service.py` 中 `rename_course_directory()` 同步改写 `_study_meta/mistakes.json` 中的 `course_name`；`move_session_to_course()` 同步迁移源/目标课程 `course.json` 的 `session_order` 与 `_exam_prep/progress.json` 复习状态键。
- **解决的问题**：修复课程改名或转移课次后错题本、排序与考前复习进度脱节的问题。

---

## 13. 课程规划、DDL 自动识取与教务导入

### [阶段 0~6 / v0.1.0 ~ v0.3.1 · 2026-12-07 ~ 2026-12-14] 四来源规划表、CAS 教务抓取与截图 DDL
- **算法/设计思路**：`ScheduleView.tsx` + `schedule.py` 支持手动/延河同步/AI 提取课中 DDL/北理教务 CAS 内置登录抓取（`persist:bit-cas`）；自动抓获先入 `confirmed=False` 待审池；加入黑名单与 `_INDEX_TOKEN_RE` 保护“第 1/2 次作业”防误并；支持截图 OCR 识取与 `.ics` 导出。
- **解决的问题**：防止假 DDL 污染正式表、防止作业调度等教学词误报、以及手动抄录微信群考试通知的麻烦。
- **可能带来的问题**：无年份日期（如“3月5日”）按当年推算跨元旦会差一年，冲突检测暂未跳过已完成项。

### [v0.4.0 后暗坑清理 · 2026-12-22] 跨元旦年份自动顺延与跳过已完成冲突
- **算法/设计思路**：`kernel/schedule.py` 中 `_extract_date_from_text()` 增加跨年顺延（无年份日期早于参考日超过 60 天时自动 +1 年）；`detect_conflicts()` 过滤掉 `done=True` 的已完成事项。
- **解决的问题**：消除年底提取次年 1 月考试 DDL 差一年、以及已完成任务继续报时间冲突的假警报。

---

## 14. 复习工具箱与课程术语表

### [阶段 0~6 / v0.1.0 ~ v0.3.1 · 2026-12-07 ~ 2026-12-14] 离线学习包、番茄钟、三层术语表与费用账单
- **算法/设计思路**：`StudyToolboxPanel.tsx` + `study_tools.py` 提供离线自测/Anki CSV（`utf-8-sig`）/错题本/番茄钟；建立“内置→全局→课程级”三层合并术语表并在 `WorkbenchToolbar` 提供弹窗编辑；内置 16 款主流大模型价格表用于估算与播报 Token 花费。
- **解决的问题**：让无 API Key 用户也能完成日常复习闭环，避免同一专业术语跨周反复错认，并对费用透明可控。

---

## 15. 微内核框架、外观皮肤与交互控制台

### [阶段 0~6 / v0.1.0 ~ v0.3.8 · 2026-12-07 ~ 2026-12-18] 状态中枢、5 插件、9 皮肤、开屏/光标与首屏秒开
- **算法/设计思路**：`useStudioStore.ts` 集中管理请求与中文报错；`app/plugins/*/manifest.json` 实现 5 个模块开关与省电预设；`themeRegistry.ts` 定义 9 套材质皮肤；上线 `RhineBootIntro`（等 `engineReady` 防白屏）、`RhineCursor`（6 形态准星 + 滚动重探）、`CommandPalette`、`TechTooltip`；`SettingsView` 拆为 4 个子标签；启动用 `yanhe.bootCoursesCache` 首屏秒显。
- **解决的问题**：消灭状态不同步、插件停用丢鼠标、更新后首启白屏及设置页过大难维护问题。

### [v0.4.0 后本地补丁 · 2026-12-22] 命令面板补齐「04 考前复习」入口
- **算法/设计思路**：`App.tsx` 的 `CommandPalette` 补加 `{ id: "nav-exam-prep", label: "04 考前复习", ... }` 并顺延 `05 课程规划 / 06 模块中心 / 07 系统设置`。
- **解决的问题**：修复按 `Ctrl+K` 搜不到考前复习且后续编号错位的问题。

### [v0.4.0 后前端 UI 深度优化阶段 1 + 2 · 2026-12-23] 9 皮肤语义令牌与材质差异化 + 切页丝滑去卡顿
- **算法/设计思路**：
  - `app/src/index.css`：为全部 9 套皮肤独立校准 `--rl-ok/warn/danger/info`（含 `-soft/-line/-ink`）、`--rl-overlay`、`--rl-shadow-popover/modal`，并新增 `.rl-header` / `.rl-sidebar` / `.rl-btn-primary` / `.rl-btn-ghost` / `.rl-badge` / `.rl-kbd` / `.rl-skeleton-bar` 等结构级差异化类名（墨屏零阴影零毛玻璃零骨架动画、导视牌硬偏置投影、示波器扫描纹与按压阻尼、深空/白匣毛玻璃、苔藓有机微圆角）；清掉 `.rl-cloze-missed` `#ef4444` 硬编码与 `OverviewConsole.tsx:338` 最后 1 处 `rhine-header-rail` 扫光轨。
  - 新增 `app/src/lib/themeMotion.ts`：定义 9 套皮肤专属物理切页参数（如墨屏 `0.06s` 墨刷直切、导视牌 `x: 10→0` 轨道横移、示波器 `scaleY: 0.985→1` 信号锁定、白匣/深空光学对焦、苔藓 `y: 8→0` 柔和落定）。
  - 新增 `app/src/components/RhinePageStates.tsx`：提供主题感知 `<RhineModuleSkeleton />` 替换英文 `LOADING MODULE...`，以及统一 `<RhineEmptyState />`。
  - `App.tsx`：补齐 `ExamPrepView` 闲时预加载 + 侧栏悬停预热；以 `visitedTiers` 保活首次打开后的 `workbench` 与 `exam_prep`（回切 0ms 秒开、保留滚动位置，切离工作台自动暂停 `<video>`）；为其余 5 个主路由补上 `<AnimatePresence mode="wait">` 完整进出场动画；`CourseArchiveView.tsx` 去掉重复内层 `motion.div`、编号纠偏为 `02 // ARCHIVE`。
- **解决的问题**：解决 9 套皮肤此前只换底色不换物理质感/切页手感的同质化问题，治本消除首次点击考前复习冻结、重页切走反复卸载重绘卡顿、以及多个主路由无离场动画和英文加载占位问题。
- **可能带来的问题**：`workbench` 与 `exam_prep` 首次打开后会常驻 DOM（略增内存占用以换取 0ms 回切速度）；其余页面内的 377 处硬编码色号、11 处字符图标、错位编号（`04/05/06`）与设置/规划/模块页微动效将在阶段 3～4 收口。

### [v0.4.0 后修复 · 2026-12-23] 自定义光标补齐滚动条隐身与分割线缩放准星
- **算法/设计思路**：
  - `app/src/index.css`：在 `[data-rhine-cursor="true"]` 规则中补全 `::-webkit-scrollbar` / `thumb` / `track` / `button` / `corner` 及 `[role="separator"]` / `[data-separator]` 的 `cursor: none !important`。
  - `app/src/components/RhineCursor.tsx`：新增 `resize-col`（左右 `◀ | ▶`）与 `resize-row`（上下 `▲ — ▼`）两种光学准星形态，并在 `resolveCursorMode` 中识别 `[data-cursor="resize-col|row"]`、`.cursor-col|row-resize` 与 `[role="separator"]`。
  - `app/src/components/WorkbenchView.tsx`：在横竖两条 `<Separator>` 显式标注 `data-cursor="resize-col"` 与 `data-cursor="resize-row"`，并在两处 `react-resizable-panels` `<Group>` 上启用 **`disableCursor={isPluginOn("rhine-fx")}`**。
- **解决的问题**：彻底查明并根治真凶——`react-resizable-panels@4.27.7` 源码在鼠标进入分割线感应区时会动态向文档注入全局 `*, *:hover { cursor: col-resize !important; }`（导致**①系统光标强行叠在自制光标上**，**②全局通配符样式重算导致整页卡顿**）；加上滚动条未隐藏系统光标的问题，至此双光标叠加与跨线卡顿一并解决。
- **二次瘦身提速（同日）**：在 `RhineCursor.tsx` 中去掉重复的 `mousemove` 监听（仅保留捕获阶段 `pointermove`），并移除内准星 SVG 里 `AnimatePresence mode="wait"` + `motion.g` 退入场 JS 动画，改为瞬切轻量化 `<g>`，消除切换准星形态时的最后一点掉帧。
- **零重渲染彻底重构（同日）**：将 `RhineCursor.tsx` 的 `mode` 与 `pressed` 状态全部迁至 DOM `data-mode` / `data-pressed` 属性，7 组 SVG `<g data-cm="...">` 一次性常驻挂载并纯由 CSS `display` / `transform` / `opacity` 切换（**划动与切态 0 次 React 重渲染、0ms JS 动画开销**）；`index.css` 升级为透明 1×1 SVG 光标 `url("data:image/svg+xml,...") 0 0, none !important`，彻底堵死 Windows Chromium 在滚动条/分割线上回退系统光标的漏洞。

### [v0.4.0 后前端 UI 深度优化阶段 3 · 2026-12-23] 编号纠偏、微动效补齐与撤回两项副作用改动
- **算法/设计思路**：
  - 按用户要求撤回 `WorkbenchView.tsx` 的 `contain: layout style`（防非 Portal 浮层裁边），并恢复 `RhineCursor.tsx` 平滑 `AnimatePresence` + `motion.g` 形态过渡（保留 `disableCursor`、`resize-col|row` 准星、透明 1×1 SVG 光标与 `lastTarget` 缓存）。
  - 纠偏全站页面编号与纯英文占位：`ScheduleView` `04→05 // PLANNER`、`ModulesView` `05→06 // MODULES`、`SettingsView` `06→07 // CONFIG`、`CommandPalette` `NO MATCHING COMMANDS` → `EMPTY // 无匹配命令` 并接入 `--rl-overlay` / `rl-modal-shadow`。
  - 补齐缺失微动效：`SettingsView` 4 页签增加 `layoutId="settings-tab-pill"` + `<AnimatePresence mode="wait">`；`ScheduleView` 筛选条增加 `layoutId="schedule-kind-pill"`、表单与新建文件夹框接入 `<AnimatePresence>`、空列表接入 `<RhineEmptyState />`；`ModulesView` 字符 `✓` 换 `<Check />`、卡片轻量错峰入场、按钮接入 `.rl-btn-primary` / `.rl-btn-ghost`。
- **解决的问题**：消除侧栏与页面编号错位、命令面板纯英文占位与硬编码黑遮罩、以及设置/规划/模块三页切页签和弹表单硬切的问题。

### [v0.4.0 后前端 UI 深度优化阶段 4 + 5 · 2026-12-23] 全站语义换肤、阴影/图标统一与收官验收
- **算法/设计思路**：
  - 将 26 个前端组件共 **386 处**硬编码状态色（`emerald`/`amber`/`red`/`sky`）、遮罩底（`bg-black/40~55`）、纯黑反色字与重阴影（`shadow-lg/xl/2xl`）统一映射为 `--rl-ok/warn/danger/info/overlay` 与 `.rl-popover-shadow` / `.rl-modal-shadow`（`index.css` 产物由 `100.97 kB` 降至 `90.93 kB`）。
  - 将剩余 6 个文件 10 处 Unicode 字符（`✓`/`✗`/`●`）全部换为 `lucide-react` 线框图标与几何状态点（全站字符图标 `12 → 0`）。
  - 将 `App.tsx`、`NoteEditorPanel.tsx`、`QuestionBankPanel.tsx` 工具栏关键按钮（`单卡`/`整卷`/`筛选`）升级为 `TechTooltip compact`。
- **解决的问题**：消灭 9 套皮肤下（尤其墨屏/示波器/暗房）刺眼正红/荧光绿和脏厚纯黑阴影，以及字体漂移导致的字符图标不对齐问题。
- **仍留存的待按需替换项**：保留 6 处纯暗场视频/灯箱背景与墨水色白名单；原生 `title=`（`91 → 87`）其余集中在 `QuestionBankPanel` 高密度题卡与动态路径，后续可按需渐进替换为 `TechTooltip`。

### [v0.4.0 后视觉升级 · 2026-12-23] 9 套皮肤专属常驻装饰动画（`RhineAmbientDecor`）
- **算法/设计思路**：
  - 新增 `app/src/components/RhineAmbientDecor.tsx`，挂载于 `App.tsx` 主壳背景层（`absolute inset-0 z-0 pointer-events-none rl-no-print`），`header` 与主内容区抬至 `relative z-10`；关闭 `motionDecor` / `rhine-fx` 时组件直接 `return null`（0 DOM 0 GPU 占用），切肤时通过 `AnimatePresence mode="wait"` 淡入淡出。
  - 在 `app/src/index.css` 为 9 套皮肤编写彼此完全不同的纯 GPU `transform/opacity` 动画：原典灰（日光微移+制图游标）、黑曜橙（雷达扇面+信标）、深空青（双椭圆星轨+双色星云）、白匣（棱镜焦散+反向双环）、墨屏（12 步机械刻度盘+墨点潮汐）、示波器（CRT 扫描线+实时波形）、导视牌（地铁光点穿梭+交通信号方阵）、暗房（安全灯暖晕+显影涟漪）、苔藓（生物微气泡上浮+叶绿潮汐）；全部纳入 `@media (prefers-reduced-motion: reduce)`。
- **解决的问题**：告别各皮肤仅靠静止网格/点阵撑场的平淡感，让每套皮肤一眼就有独特“活气”，同时绝不挡阅读、不抢点击。
- **双层无遮挡升级（同日）**：因重面板（工作台/考前复习/规划/总览）底色不透明导致 `z-0` 边角动效被盖住，拆分为 **`z-0` 背景大光晕层**（日光/星云/焦散/安全灯/叶绿潮汐）+ **`z-20` 紧凑贴边前景微饰层**（雷达/星轨/双环/刻度盘/游标/涟漪缩小贴右下角降透至 `0.44~0.50`，CRT 波形与地铁轨道贴底边，苔藓气泡贴最左右安全边距，严守 `pointer-events-none` 且低于 `z-50+` 弹窗与 `z-[9999]` 光标）。

### [v0.5.1 后本地补丁 · 2026-12-28] 原生选择框关闭后防系统光标泄漏
- **算法/设计思路**：`app/electron/main.ts` 在 `dialog:pick-file` / `dialog:pick-directory` 关闭后主动 `mainWindow.focus()` 与 `mainWindow.webContents.focus()`；`RhineCursor.tsx` 监听 `focus` / `visibilitychange` / `pointerenter` 强制刷新根元素 `cursor: none !important` 后下一帧还原，促使 Windows Chromium 立即收起系统箭头。
- **解决的问题**：修复选完文件/文件夹返回软件后，系统箭头光标残留并与自制准星光标重叠的问题。

---

## 16. 存储治理、加密安全、容错自愈与备份

### [阶段 0~6 / v0.1.0 ~ v0.3.2 · 2026-12-07 ~ 2026-12-15] Local-First、DPAPI 加密、jsonio 容错与垃圾清理
- **算法/设计思路**：`runtime.py` 划分程序与数据目录并支持跨盘迁移与 `assert_in_root` 越权拦截；`secrets.py` 使用 Fernet + Windows DPAPI 锁定密钥；`jsonio.py` 兜底 UTF-8 BOM/GBK 并自动备份损坏配置；`storage.py` 扫描清理残余媒体；`diagnostics.py` 提供 5 路校园网/VPN 体检与全库 ZIP 备份。
- **解决的问题**：避免重装丢课、密钥明文外泄、配置带 BOM 报 500 及长期跑课占爆硬盘。
- **可能带来的问题**：`secrets.py` 若因重装系统 DPAPI 解密失败返回 `{}`，仅保存单个新 Key 会覆写其余密文；`storage.py` 垃圾清理目前会删除兜底用 `media/session_meta.json` 与 `slides_ckpt.json`。

### [v0.4.0 后本地补丁 · 2026-12-22] 全库备份排除 `_runtime` 加速包目录
- **算法/设计思路**：`diagnostics.py` 中 `create_library_backup` 排除集合改为 `{"_models", "_backups", "_runtime"}`。
- **解决的问题**：防止约 1GB 的 CUDA 显卡运算库被一起打进全库备份 ZIP。

### [v0.4.0 后暗坑清理 · 2026-12-22] 密文解密失败自动备份与清理保留兜底文件
- **算法/设计思路**：`kernel/secrets.py` 记录 `last_load_error`，在旧 `secrets.enc` 解密失败且准备写入新 Key 时自动备份原密文与 `.device.key.dpapi` 为 `.bak-<timestamp>`；`kernel/storage.py` 从 `_collect_junk_targets()` 移除 `session_meta.json` 和 `slides_ckpt.json`。
- **解决的问题**：防止重装系统后保存单个新 Key 静默冲掉旧密文，以及垃圾清理误删兜底元数据与抽帧断点。

---

## 17. 桌面外壳、硬件加速、打包分发与工程质检

### [阶段 0~6 / v0.1.0 ~ v0.3.8 · 2026-12-07 ~ 2026-12-18] Electron 守护、显卡包管理、NSIS 安装器与自动安检
- **算法/设计思路**：`main.ts` 锁定端口 `18765` 守护 `yanhe-engine.exe`（崩溃 15s 内重启最多 2 次）并错峰 250ms 拉起加速首屏；`gpu.py` + `gpu_pack.py` 管理跨版本复用 CUDA 包；`release-local.mjs` 纳入 conda 动态库并校验指纹后直传 GitHub；NSIS 中文向导安装器带 `taskkill` 清驻留与默认保留数据；`tests/check_rules.py` + `.agents/hooks.json` 自动检查残留/占位符/文档同步。
- **解决的问题**：免配环境开箱即用、崩溃自愈、包体积控制 ~350MB 及防止发版漏动态库和工作区脏乱。
- **可能带来的问题**：`hardware/gpu.py` 当前只查 3 个动态库存在性未交叉核对真实 NVIDIA 显卡；`gpu:download-pack` 仍走单连接超时而未复用 `chunkDownloader.ts`。

### [v0.4.0 后本地补丁 · 2026-12-22] 独立副屏窗口支持读取热更目录
- **算法/设计思路**：`app/electron/main.ts` 中 `window:open-detached` 改与主窗口一致，优先调用 `getActiveUiOverride()` 加载热更界面，无热更时回落内置 `../dist/index.html`。
- **解决的问题**：修复走轻量 UI 热更新后，打开独立副屏窗口仍显示旧版界面的问题。

### [v0.4.0 后暗坑清理 · 2026-12-22] 加速包复用分片下载、base_hash 补盲与 GPU 交叉校验
- **算法/设计思路**：`prepare-ui-bundle.mjs` 将 `chunkDownloader.ts` 与 `app/plugins/*/manifest.json` 纳入 `base_hash`；`main.ts` 的 `gpu:download-pack` 复用 `downloadFileWithMirrors` + `appFetch`；`hardware/gpu.py` 在仅靠加速包时交叉校验 `nvidia-smi`。
- **解决的问题**：杜绝误走轻量热更、让 ~1GB 显卡加速包拥有多线程断流切线续传与代理透传、防止非 N 卡误报 CUDA 就绪。
- **可能带来的问题**：本轮改动了 `electron/main.ts`，**下次发版必须走 `--full` 完整安装包**。

### [v0.4.0 后 5 项体验与稳定性修复 · 2026-12-23] 双开唤起、幽灵单元清理、队列排序、全局标题与拖拽滚边
- **算法/设计思路**：
  - **桌面单实例锁**：`app/electron/main.ts` 启动时调用 `app.requestSingleInstanceLock()`，重复双击退出新进程并触发 `second-instance` 恢复置顶已有主窗口。
  - **考前复习灵魂节次清理**：`exam_prep.py` 扫描跳过无 `meta.json` 且无任何产物的纯空幽灵目录，并自动清理 `progress.json` 中已失效的孤儿键；新增 `delete_exam_prep_session()` 及 `POST /api/exam-prep/session/delete`，前端 `ExamPrepView.tsx` 为外部资料/无笔记单元提供二次确认 `×` 删除按钮。
  - **批量队列按课次原序提交**：`useStudioStore.ts` 在 `sourceMode === "batch"` 且 `course` 模式下按 `courseSessions` 原始先后顺序重排 `selectedBatchIds`。
  - **AI 标题全课均匀抽样**：`model_hub.py` 的 `summarize_lecture_title()` 改用 `_sample_even()` 对全课 PPT（10 页）和逐字稿（24 段）头/中/尾均匀抽样并要求综合全课主线。
  - **拖拽边缘自动滚动**：新增 `app/src/lib/dragAutoScroll.ts`，在 `onDragOver` 距滚动容器上下边缘 `56px` 内平滑滚动，接入 `CourseGridView.tsx` 与 `SlidePreviewPanel.tsx`。
- **解决的问题**：一次性清零双开黑屏、考前复习孤儿残留删不掉、批量拉取乱序、AI 标题只看开头几分钟及长列表拖拽无法滚动的问题。

### [v0.4.0 后文件瘦身与代码重组 · 2026-12-23] 释放 4.06 GB 空间并完成前后端/Electron 大文件拆瘦身
- **算法/设计思路**：
  - **第 1 期（空间清理与目录归档）**：清理 `app/engine/dist`、`app/release` 已发布旧包（保留 `gpu-pack.json`）、mypy/pytest/ruff/pycache 缓存、人工确认的残留 `vga.mp4` / `audio_16k.wav` / 旧 `medium` 与 `base` 语音模型 / `测试课程` / 空目录 / 过期 `app/HANDOFF.md` / `机械工程ppt`；将历史参考草稿归档至 `docs/archive/`（保留根目录 `最新问题.txt`），并在 `.gitignore` 中加入 `app/plugins_state.json` 与 `docs/archive/`。
  - **第 2 期（后端模块化，门面零破坏）**：`routers/courses.py`（977→396 行）拆出 `routers/exam_prep.py` 与 `routers/qbank.py` 并注册于 `server.py`；`kernel/question_bank.py`（1,215→548 行）拆出 `kernel/qbank_models.py` 与 `kernel/qbank_export.py`（全量 re-export）；`pipeline/model_hub.py`（2,348→1,365 行）拆出 `pipeline/llm_exam_prep.py` 与 `pipeline/llm_qbank.py` 两个 Mixin。
  - **第 3 期（前端模块化）**：`app/src/index.css`（1,860→449 行）拆出 `styles/themes.css`、`styles/ambient.css`、`styles/print.css`；`RichNotePreview.tsx`（1,344→377 行）拆出 `lib/noteBlockParser.ts`、`components/noteBlocks/MermaidBlock.tsx`、`components/noteBlocks/ChartBlocks.tsx`；`QuestionBankPanel.tsx` 抽离纯类型与判题工具 `components/examPrep/qbankUtils.ts`。
  - **第 4 期（Electron 主进程）**：`app/electron/main.ts`（1,674→1,132 行）抽离 `app/electron/authWindows.ts`（延河 Token 登录与北理 CAS 抓取窗口），并同步将 `app/electron/authWindows.ts` 纳入 `prepare-ui-bundle.mjs` 的 `base_hash`。
- **解决的问题**：项目磁盘占用从 `12,673.56 MB` 降至 `8,519.34 MB`（净省 **4,154.22 MB / 4.06 GB**），根目录恢复整洁，前后端与 Electron 多个巨无霸单文件拆解为职责清晰的独立模块，且全部接口/导出签名/UI 行为保持零破坏。


### [v0.5.1 后题库纯净内嵌图提取、答案反推与整卷分页 · 2026-12-28] 题库 PDF 深度治根与刷题体验修复
- **算法/设计思路**：
  - `qbank_structured_parser.py`：废弃带绿底对勾/黄框答案且串题的整页 A4 截图，改为直接提取 PDF 内嵌 `FPDF_PAGEOBJ_IMAGE` 纯净原图（自动过滤 `<30×30` 的 `14×16` 破图占位符并如实标记 `has_figure_ref`）；通过 `textpage.search` + `get_charbox` 定位每页 `第 X 题`、`选择一项`、`反馈`、`正确答案是`、`详解` 的纵向坐标，将图片拆分为 `source_images`（题干图）、`option_images`（选项图 A-F）、`explanation_images`（详解图，仅展开答案后显示）；对文本答案为空的看图选择题，用 SHA-1 与同尺寸 `16×16` 缩略图 L1 距离比对答案区图片与选项图，自动反推单/多选正确答案字母。
  - 文本解析修复：放宽 `反\s*馈` 边界匹配解决中文/英文紧贴漏切；拆开粘连选项（`1:2E. 1:1`、`点CD. 点D`）；兼容数字编号选择题（`1. A / 2. D / 3. C / 4. B`）；修复竖排单字断行导致判断题/选择题误判（如第 215/266/1001/1002 题）。
  - `qbank_models.py`：新增 `option_images: dict[str, str]` 与 `explanation_images: list[str]`（兼容旧数据默认空）；手动点击「掌握」立刻变为 `mastered`（不再先变 `fuzzy`）。
  - `qbankUtils.ts` & `QuestionBankPanel.tsx`：`sheet` 整卷模式加每页 30 题分页（消除划入题目区 1~2 秒卡顿）；单卡精刷默认左图右题显示纯净题干图，单卡与整卷均在选项按钮内直接渲染选项图，详解图仅在展开答案后出现。
- **解决的问题**：
  - 真实 1,188 页《机械工程题库》实测：`EMPTY_ANS` 从 `164 → 7`（自动找回 157 道答案，含 131 道看图选择题和 26 道竖排判断题）；`BAD_OPT_COUNT` 从 `103 → 0`（无 `反馈`/`正确答案`/`你的回答` 残留）；`GLUED_OPT_COUNT` 从 `2 → 0`；`BAD_STEM_COUNT` 从 `1 → 0`；`EXPORTED_PNGS=953`（纯净去重 PNG，题干图 709 题、选项图 199 题、详解图 123 题）；`DISK_TOTAL=1005`，二次导入去重 `added=0, skipped=1005`。
- **可能带来的问题**：
  - 第 24 题原 PDF 换行碎片仍导致答案仅匹配出 `'B'`（应为 `'BC'`）且 E 选项末尾残留 `, 5:1`；第 477 题 D 选项末尾残留 `'r iscorrec'`；第 1002 题 4 张选项图暂时归入 `source_images`（仍可完整看图做题）。原 PDF 有 12 页自带 `14×16` 破图占位符（源稿缺图，已如实标注）。

### [v0.5.1 后补修 · 2026-12-28] 修复透明底线条图黑块与整卷跨页跳转不同步
- **算法/设计思路**：`qbank_structured_parser.py` 改用 `obj.get_bitmap(render=True)` 并将 `RGBA`/`LA`/带透明通道的 `P` 图在纯白底 `(255,255,255,255)` 上 `alpha_composite` 后再转 `RGB`，保留原生像素尺寸且不带底层高亮色块；`QuestionBankPanel.tsx` 的 `jumpToQuestionId()` 在整卷模式下先计算目标页码 `Math.floor(idx / 30)` 并切页，再通过 `pendingSheetScrollRef` + `useEffect` 在切页渲染完成后平滑滚动定位。
- **解决的问题**：全库黑块图从 `152` 张降至 **`0`** 张（导出唯一 PNG 由 `953` 恢复为 `1,240` 张，如第 234、235 题由 `mean=0.0` 恢复为 `229.5 / 231.0`）；点击左侧列表超出本页的题目（如 `#35`）可自动翻页并滚动到对应题卡。

### [v0.5.1 后补修 · 2026-12-28] 多选漏选/已选对/误选三态显式标出
- **算法/设计思路**：`QuestionBankPanel.tsx` 在 `single` 单卡和 `sheet` 整卷两个模式的选项渲染中，新增 `isMissed = revealed && isMulti && !picked && expectedSet.includes(letter)` 与 `isCorrectPick = revealed && picked && expectedSet.includes(letter)`；分别用琥珀黄底+`漏选`标签、绿底+`已选对`标签、红底+`误选`标签显式区分，解决只选一项时漏选项与已选项混淆看不清的问题。

### [v0.5.1 后补修 · 2026-12-28] 修复弹窗关闭后系统光标与自定义准星重合
- **算法/设计思路**：`app/src/index.css` 将易被 Windows Chromium 在模态弹窗后误缓存成系统默认箭头的 `1×1` SVG data-URI 改为原生 `cursor: none !important`（保留滚动条/分隔条全选择器覆盖）；`RhineCursor.tsx` 的 `refreshNativeCursorHide()` 改为切换 `data-rhine-cursor` 属性并强制回流以丢弃旧缓存光标，同时在卸载时清除内联 `cursor`；`app/electron/main.ts` 的 `refreshCursorAfterDialog()` 在关闭对话框后 30ms 与 120ms 各发送一次 `x+1 → x` 真实位移以防 Chromium 将原位 `mouseMove` 去重忽略。

### [v0.5.2 正式发版 · 2026-12-28] 题库纯净配图大升级、PPT 分步视频治根、同步滚动与光标修复
- **算法/设计思路**：汇总发布批次一～四及后续全量审查修复：新增 `qbank_structured_parser.py`（纯净内嵌图分类 + 白底合成清零黑块 + 图片指纹反推答案 + 选项噪声清零）、整卷 30 题/页分页与跨页同步、多选 `已选对/漏选/误选` 三态、点「掌握」立即生效、PPT 分步单调去重与视频区间反杀碎字幕、工作台三栏原生平滑同步滚动、`ReleaseNotesMarkdown.tsx` 安全渲染、以及 `index.css`/`RhineCursor.tsx`/`main.ts` 弹窗后双光标重合修复。
- **解决的问题**：版本升至 `v0.5.2`，`app/package.json`、`RELEASE_NOTES.md`、`ARCHITECTURE.md`、`HANDOFF.md` 已全部同步对齐（无遗漏旧版本号）；后端 `197/197`、前端 `5/5`、`npm run build` 全绿。
