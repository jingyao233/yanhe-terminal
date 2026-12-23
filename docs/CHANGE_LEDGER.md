# 改动账本（CHANGE_LEDGER.md · 只增不减）

> 规则：每次功能改动或 Bug 修复完成后，**只在文末追加新条目，严禁删改旧记录**。
> 每条固定 4 项：解决了什么 / 改动文件与边界 / 可能副作用与防线 / 回归注意。

---

## 2026-12-21 · 非全屏浏览器视频过滤与切片合并修复
- **解决了什么**：修复 `测试课程/第16周` 等课次中，老师在浏览器里放 B 站/视频网站时，网页帧（37 页）漏进 `slides/` 且视频中途静止导致 1 段视频被切碎成 7 段并挂靠在假截图后的问题。
- **改动文件与边界**：
  - `app/engine/src/yanhe_engine/pipeline/ppt_filter.py`：新增 `_has_browser_or_web_chrome`（URL+查询参数/浏览器特征/任务栏时间日期组合证据 + OCR 错字容错视频站词）。
  - `app/engine/src/yanhe_engine/pipeline/slide_extractor.py`：抽离 `_merge_video_spans`（中间无真 PPT 页且间隔 `<= 120s` 时合并）、`_find_prior_slide_id`（统一在过滤/去重后挂靠最近前序真 PPT）、`_is_real_video_motion`（按时长动态采样 5～24 点 + 长视频防误杀）。
  - `tests/test_stage18_ppt_fixes.py`：新增 4 项专项单测。
- **可能副作用与防线**：
  - 若真 PPT 含 URL 可能误杀 → 已要求 URL 必须同时命中查询参数/浏览器特征/任务栏时钟日期之一，单条论文链接 PPT 实测保留。
  - 若两段真独立视频之间没切回 PPT 且间隔 `<= 120s` → 会合并成一段（符合连续切屏观看逻辑）。
- **回归注意**：改 `ppt_filter.py` 或 `slide_extractor.py` 后必须重跑 `tests/test_stage18_ppt_fixes.py` 并抽检带论文链接的真 PPT 页。

## 2026-12-21 · 更新器代理透传与 99% 收尾防误杀（阶段 A）
- **解决了什么**：
  1. 更新不走系统代理：Electron 主进程和分片下载器改用 `net.fetch`（自动继承 Windows 系统代理 / Clash），源码模式 `updater.py` 补读 `urllib.request.getproxies()`。
  2. 更新到 99% 报错：收尾阶段（`>= 95%` 或仅剩 1 片未完）不再因慢速 `< 80 KB/s` 误掐连接且放宽停滞超时；请求分片但镜像忽略 `Range` 返回 `200` 时立即切线，防止写脏文件导致 SHA-512 校验炸掉；校验前先核对文件大小给出中文报错。
- **改动文件与边界**：
  - `app/electron/chunkDownloader.ts`：新增可选 `fetchImpl` 注入、收尾防误杀、`Range` 严格校验、`expectedSize` 校验。
  - `app/electron/main.ts`：新增 `appFetch`（基于 `electron.net.fetch`）替换所有更新相关 `fetch()` 与 `downloadFileWithMirrors` 调用。
  - `app/engine/src/yanhe_engine/kernel/updater.py`：新增 `_get_system_proxy_url()` 并传入 `httpx.Client` / `httpx.AsyncClient`。
- **可能副作用与防线**：
  - `net.fetch` 仅在 `app.isReady()` 后调用，否则回退 `globalThis.fetch`；`chunkDownloader.ts` 默认仍为 `globalThis.fetch`，保证 Node 单测直接可跑。
  - 若用户本地代理软件配置了错误端口且无法连通，会按原逻辑回退/报错。
- **回归注意**：改 `chunkDownloader.ts` 或 `main.ts` 后必须重跑 `npm run build` + `node --test tests/test_chunk_downloader.cjs` + `pytest tests/test_updater.py tests/test_updater_mirrors.py`。

## 2026-12-21 · 考前精编 5 大问题治本修复（阶段 B）
- **解决了什么**：
  1. 漏点补写重复/无标签：补齐噪音词过滤并在分组前剔除显式“回看/总结”段；漏点检查改用 2-gram 同义覆盖防误报；Stage B 补写提示词传入现有 `### 2.x` 清单并强制带考情标签，`merge_sec2_subsections` 做标题相似度去重。
  2. 非三科删 `## 3` 断号（方案 A）：新增 `renumber_compact_sections` 自动将二级标题及下属 `### x.y` 顺次重编号为 `1/2/3/4/5`，对齐前端 `SEC 01~05` 卡片与导出。
  3. 自测题超 6 道与尾注污染：后端 `sanitize_compact_quiz` 裁回前 6 题、剥离 `> **自测使用建议：` 等尾注、补齐未闭合 `**参考答案：`；前端 `examPrepParser.ts` 同步加截断防老文件污染。
  4. 通用 `导论` 误判：从 `_detect_subject_style` 的 `humanities` 移除单独 `导论`。
- **改动文件与边界**：
  - `app/engine/src/yanhe_engine/pipeline/note_chunks.py`
  - `app/engine/src/yanhe_engine/pipeline/model_hub.py`
  - `app/src/lib/examPrepParser.ts`
  - `tests/test_stage24_compact_skeleton.py`、`tests/test_frontend_logic.mjs`
- **可能副作用与防线**：
  - 2-gram 同义阈值 `>= 0.60` / 标题去重阈值 `>= 0.72` 均仅在词长 `>= 4` 时生效，避免短词误并。
  - 原笔记自身事实错误（数学例9、机械基本偏差、生物 CAG 疾病名）暂不自动改动，待人工核对课件。
- **回归注意**：改 `note_chunks.py`、`model_hub.py` 或 `examPrepParser.ts` 后必跑 `pytest tests/test_stage24_compact_skeleton.py` + `node --experimental-strip-types --test tests/test_frontend_logic.mjs`。

## 2026-12-22 · 修复重跑完成系统通知显示「undefined · undefined」
- **解决了什么**：重跑课次完成后，桌面弹窗提示 `「undefined · undefined」重跑完整流程完成`，根因是前端 `useStudioStore.ts` 读取 `/api/courses` 返回数据时写错了字段名（用了不存在的 `c.name` 和 `hit.title || hit.folder_name`，实际后端返回 `c.course_name` 和 `hit.label`）。
- **改动文件与边界**：
  - `app/src/store/useStudioStore.ts`：第 1169～1179 行优先读取 `c.course_name` 与 `hit.label` 并做空值回退保护（保留 `job.label` 兜底，不会再拼出 `undefined · undefined`）。
- **可能副作用与防线**：
  - 仅影响重跑完成后的通知标题文案，不涉及业务逻辑和接口结构。
- **回归注意**：后续前端消费 `/api/courses` 时统一以 `course_name` 和 `label` 为准（`folder_name` 仅用于 `/api/exam-prep/overview`）。

## 2026-12-22 · 修复展柜「重跑流程」漏传 forceRun + 加固逐字稿死循环清洗
- **解决了什么**：
  1. 3D 唱片展柜 `CourseCassetteCabinet.tsx` 中普通已完成课次的「重跑流程」漏传 `forceRun: true`，导致后端跳过语音识别、沿用旧脏逐字稿（仅弹出 `重跑完整流程完成`）。
  2. 后端 `/api/session/resume` 缺少 `force_run` / `mode` / 清理旧缓存清单的可查日志，且 `force_run` 未同步清理 `asr_dropped.json`。
  3. `transcript_polish.py` 漏洗无间隔连续汉字复读（如 `细细细细...`）、超过 12 字的词组死循环与提示词变形回声（如 `准备用标准简体中文并合理断句`）。
- **改动文件与边界**：
  - `app/src/components/CourseCassetteCabinet.tsx`：仅 `interrupted` 课次（`继续处理`）走断点续跑，空课和普通课次均传 `{ forceRun: true, mode: "full" }`。
  - `app/engine/src/yanhe_engine/routers/pipeline.py`：`force_run` 增加清理 `asr_dropped.json` 并输出 `[resume]` 关键参数与清理结果日志。
  - `app/engine/src/yanhe_engine/pipeline/transcript_polish.py`：扩展 `_PROMPT_ECHO_RE`、新增 `_RE_REPEATED_CJK_CHAR`（仅压 `>=5` 连刷汉字，放过 `00000`/`AAAAA`/`......`）、放宽 `_RE_REPEATED_PHRASE` 至 `{2,18}` 并移除误吞尾字的后缀匹配。
- **可能副作用与防线**：
  - `>=5` 次连续汉字才会触发单字压缩，正常叠词（如“看看”“好好”“谢谢”）与数字/英文串不受影响。
- **回归注意**：改 `transcript_polish.py` 后必须重跑对应 `pytest` 并核对真实脏句清洗前后对比。

## 2026-12-22 · 笔记同步滚动改为顶部阅读起点线对齐（方案 A）
- **解决了什么**：原来点击跳转与同步滚动将时间戳按钮硬拉到视口正中间（50%），导致小节前半段滚出屏幕、下半屏混入下一节标题。
- **改动文件与边界**：
  - `app/src/components/workbench/NoteEditorPanel.tsx`：新增 `computeAnchorScrollTop`，对齐到顶部呼吸边距（`28~56px` / `8%` 视口高），若锚点紧跟 `h1~h4`（距离 `<= 180px`）则顺带将标题带到顶上；反向滚动触发线从 `50%` 同步上移到 `22%`（`56~140px`），保持双向一致。
- **可能副作用与防线**：
  - 仅在 `prev` 为 `H1~H4` 且垂直间距 `<= 180px` 时回溯到标题，避免误跳回上一大节。
- **回归注意**：后续修改 `NoteEditorPanel.tsx` 的同步滚动时，正向对齐线与反向触发线需保持在同一视口上方区域。

## 2026-12-22 · 修复工作台 5 项审查问题
- **解决了什么**：
  1. `NoteEditorPanel.tsx` 恢复阅读位置误监听 `notesDraft`，导致双栏编辑/插入时预览区乱弹跳；现用 `restoredScrollRef` 按 `sessionKey::noteMode` 仅恢复一次。
  2. `TranscriptPanel.tsx` 与 `SlidePreviewPanel.tsx` 同步滚动基准线从 `50%` 居中统一调整为视口偏上 `22%`（PPT 跳转留白 `6%`），三栏联动不再跳半屏。
  3. `TranscriptPanel.tsx` 切课自动清空 `transcriptQuery`，防止上一节课搜索词污染新课次。
  4. `SlidePreviewPanel.tsx` 卡片时间戳从纯秒数（如 `3548s`）改为统一 `fmtSec`（`59:08`）。
  5. `NoteEditorPanel.tsx` 增加未保存脏状态提示点（`保存*`）与 `Ctrl+S` / `Cmd+S` 保存快捷键。
- **改动文件与边界**：`NoteEditorPanel.tsx`、`TranscriptPanel.tsx`、`SlidePreviewPanel.tsx`；不改变后端数据结构与接口。
- **可能副作用与防线**：无；`Ctrl+S` 仅在工作台笔记面板挂载时拦截默认网页保存行为。
- **回归注意**：改三栏滚动逻辑后需同步核对三处正向留白与反向触发线是否一致。

## 2026-12-22 · 工作台分块大小机制重构（react-resizable-panels v4）
- **解决了什么**：替换原本死板的 12 列网格与 `S / M / L` 三档按钮及写死高度（`66vh / 54vh`），消除换行留白与高度不可调的问题。
- **改动文件与边界**：
  - `app/package.json`：新增依赖 `react-resizable-panels@^4.27.7`。
  - `app/src/components/WorkbenchView.tsx`：改为上下双排可拖拽分栏（上排 `PPT / 笔记 / 视频`，下排 `逐字稿 / 问 AI / 复习闭环`），横向与纵向分界线均可自由拖拉、双击复位、自动持久化到 `localStorage`（`yanhe_workbench_split_sizes_v1`）；保留模块开关、同排 `←/→` 交换、笔记全宽放大与顶部重置。
  - `SlidePreviewPanel.tsx` / `NoteEditorPanel.tsx` / `TranscriptPanel.tsx` / `AskAiPanel.tsx` / `VideoPlayerPanel.tsx`：高度统一改为 `h-full min-h-0` 跟随分界线实时伸缩。
- **可能副作用与防线**：
  - `Group` 的 `defaultLayout` 仅在保存的 key 与当前可见面板列表完全匹配时才应用，避免增删模块后比例错位。
- **回归注意**：改工作台模块增删或重排逻辑时需同步确认 `TOP_ROW_MODULES` 分类与 `groupKey` 匹配。

## 2026-12-22 · 新增考前题库一期（真题专刷 / 精编自测入库 / 错题联动）
- **解决了什么**：落地 V2 规划一期，支持往年真题结构化拆题与真题画像（`exam_blueprint.json`）、一键零成本汇聚 `notes_compact.md` 闭卷自测题、独立 `真题专刷` 模式、客观题秒判 + `猜对` 降权、主观题两步自评 + 全键盘快捷键（`1-4`/`Space`/`A/S/D`/`F`）、错题根因标签、考前日期感知轻量 SM-2 调度与当轮末尾回炉、`source_qid` 幂等同步错题本。
- **改动文件与边界**：
  - 新增 `app/engine/src/yanhe_engine/kernel/question_bank.py`
  - 新增 `app/src/components/examPrep/QuestionBankPanel.tsx`（`React.lazy` 懒加载）
  - 新增 `tests/test_question_bank.py`
  - 修改 `study_tools.py`、`model_hub.py`、`routers/courses.py`、`ExamPrepView.tsx`
- **可能副作用与防线**：
  - 扫描/拍照版 PDF 的 VLM 视觉识图通道、AI 定向补盲/变式出题、限时模考专注壳与 Word 试卷导出留作二、三期迭代。
- **回归注意**：改题库字段或状态转换后必须跑 `pytest tests/test_question_bank.py` 与前端 `npm run build`。

## 2026-12-22 · 考前题库二期（扫描版 VLM 拆题 / AI 定向出题 / 变式 / 按需批改）
- **解决了什么**：补齐扫描/拍照版 PDF 真题自动检测与 VLM 视觉转 LaTeX 拆题通道、AI 定向出题（`high_freq` 高频模拟 / `gap_fill` 盲区补漏 / `variant` 错题变式）、以及主观题按踩分点按需 AI 批改。
- **改动文件与边界**：
  - `question_bank.py`：新增 `inspect_pdf_text_density`、`render_pdf_pages_as_data_urls`、`collect_generation_context`。
  - `model_hub.py`：新增 `transcribe_scanned_paper_pages`、`generate_exam_questions`、`grade_subjective_answer`。
  - `routers/courses.py`：升级 `import-past-paper` 支持扫描版检测与 `force_vlm`，新增 `/api/exam-prep/qbank/generate` 与 `/api/exam-prep/qbank/grade`。
  - `QuestionBankPanel.tsx`：接入 `AI 出题` 弹窗、`变式题` 按钮、`AI 踩分点批改` 卡片与扫描版强制识图勾选。
- **可能副作用与防线**：
  - 扫描版视觉识图默认限制单次 `<= 12` 页防超时与高费用；AI 批改仅在用户填完草稿主动点击时触发。
- **回归注意**：后续修改视觉识图或出题 prompt 后需重跑 `pytest tests/test_question_bank.py` 与前端 `npm run build`。

## 2026-12-22 · 考前题库三期（限时模考专注壳 / Word & MD 试卷导出）
- **解决了什么**：完成题库最后一块拼图——按全题库/仅真题/仅错题无重复组卷、无干扰全屏考场专注壳（可隐藏倒计时、题号导航与存疑标记 Flag、交卷诊断一键同步错题本）以及空白练习卷/答案解析卷导出（`.docx` / `.md`）。
- **改动文件与边界**：
  - `question_bank.py`：新增 `build_mock_exam` 与 `export_question_bank_paper`（统一 `newline="\n"` 与 `Microsoft YaHei` 排版）。
  - `routers/courses.py`：新增 `/api/exam-prep/qbank/mock-exam` 与 `/api/exam-prep/qbank/export`。
  - `QuestionBankPanel.tsx`：接入 `限时模考` 组卷弹窗、全屏考场专注壳与 `导出试卷` 菜单。
- **可能副作用与防线**：
  - 模考期间屏蔽无关工具栏，退出或交卷后才恢复常规刷题视图。
- **回归注意**：改导出格式后需确认 `.md` 无 `\r\r\n` 且 `.docx` 正常生成。

## 2026-12-22 · 考前题库 V5 最终体验与出题引擎全面升级
- **解决了什么**：
  1. 解决题库入口隐蔽问题：在「考前复习」最顶部新增醒目分段主导航 `精编讲义 | 考前题库 · 真题专刷 | 全课速查`，切入题库后全宽展开并移除左侧隐蔽小条。
  2. 解决 AI 出题素材不透明、硬截断与单批题量少：新增四层素材融合（默认 `hybrid`：原版笔记切片 + 精简骨架 + 正则抽取录音稿「必考/重点/易错」原话 + 考纲），取消 `14,000` 字截断；支持自由输入 **`关键方向/要求`** 与 **`10/20/30/50` 题（上限 60）微批次（5题/批）接力生成 + 动态排除清单 + 2-gram 去重**。
  3. 解决刷题与管理交互不便：拆出 `QuestionListSidebar.tsx`（搜索/状态点/直跳/多选批量删除&导卷&重置）、`QuestionGenModal.tsx`（极简外层 + 折叠高级选项 + 费用耗时预估）、`QuestionEditModal.tsx`（完整编辑与避坑心得合一）；新增冷启动双大卡片、断点续刷、选择题答对自动下一题、演练模式护栏、自定义方案保存、单题 AI 复核答案、精简诊断概览、题库体检与共享 JSON 导入/导出。
- **改动文件与边界**：`question_bank.py`、`model_hub.py`、`routers/courses.py`、`ExamPrepView.tsx`、`QuestionBankPanel.tsx` 及 3 个新子组件。
- **可能副作用与防线**：
  - `practice_only`（演练模式）绝不覆盖已有 SM-2 进度与错题本。
- **回归注意**：修改出题微批次逻辑后需重跑 `pytest tests/test_question_bank.py` 与前端 `npm run build`。

## 2026-12-22 · 考前题库 UI 与动效深度重塑（RhineLabUI 对齐）
- **解决了什么**：
  1. 彻底清除 `examPrep` 全部残留 Emoji，统一替换为 `lucide-react` 线框图标与克制精密的 `CODE // 简练中文` 术语风格。
  2. 重塑视觉层次与交互质感：冷启动接入 `RhineReticle` 光学准星与细点阵网格；顶部指标升级为遥测微卡 + 分段掌握度比例条；所有原生复选框替换为自定义直角 `SquareCheck`；刷题卡顶部加动态进度条、呼吸灯与底部物理 `<kbd>` 键帽。
  3. 全面接入 `framer-motion` 丝滑过渡（`layoutId` 滑块指示条、切题微横移、答案平滑展开、弹窗/菜单/抽屉进出场、后台扫描 progress shimmer）。
  4. 精简「考前复习」顶栏主导航为双页签（`精编讲义 | 题库专训`），保留全课公式与对比总表于左侧栏。
- **改动文件与边界**：仅涉及前端视觉与动效（`ExamPrepView.tsx`、`QuestionBankPanel.tsx`、`QuestionListSidebar.tsx`、`QuestionGenModal.tsx`、`QuestionEditModal.tsx`），未改动任何后端逻辑与接口。
- **回归注意**：已确认 `app/src/components/examPrep/*.tsx` 0 残留 Emoji、`npm run build` / `test_frontend_logic.mjs` / `check_rules.py` 全绿。

## 2026-12-22 · 考前题库文案、扁平键帽、整卷连刷与悬停解释优化
- **解决了什么**：
  1. 文案优化：`待消灭` → `待巩固`，`错题消灭` → `错题重练`。
  2. 快捷键键帽去 3D 化：移除 `Kbd` 的凸起底阴影与底色，改为极简扁平细线等宽字标。
  3. 新增 **「整卷连刷」批量刷题模式**（`单卡精刷 | 整卷连刷` 切换，偏好自动记忆）：平铺滚动多题作答，支持实时进度、全部展开/收起答案、清空作答、**一键判分并提交**（自动核对所有已作答选择题并同步进度与错题本），点左侧清单平滑滚动定位。
  4. 补齐全部关键按钮、筛选下拉、菜单项、侧栏与弹窗的 `title` 悬停解释，并将导入真题弹窗中残留的 2 个原生复选框替换为统一的直角 `SquareCheck`。
- **改动文件与边界**：仅涉及前端组件（`QuestionBankPanel.tsx`、`QuestionListSidebar.tsx`、`QuestionGenModal.tsx`、`QuestionEditModal.tsx`），复用现有 `/api/exam-prep/qbank/attempt` 接口，未改后端。
- **回归注意**：已验证 `npm run build`、`test_frontend_logic.mjs` 与 `check_rules.py` 全绿。

## 2026-12-22 · 考前题库题型交互纠偏、解析区重塑与考点/踩分点隐藏开关
- **解决了什么**：
  1. **判断题 / 多选题 / 填空题交互修复**（覆盖单卡精刷、整卷连刷与限时模考）：判断题统一渲染 **`正确 / 错误`** 大按钮并支持自动判分；多选题支持多选勾选 + `确认答案` 比对，不再点第一个就误判；填空题改为紧凑单行输入框（支持回车核对与精准自动判分）。
  2. **解析区视觉重塑与防剧透开关**：答案区与原题之间增加 `3px` 左侧强调色边条、独立卡片底色及清晰分区（`参考答案` / `考点标签` / `踩分点` / `思路解析`）；新增可记忆的 **`显示考点`（默认关）** 与 **`显示踩分点`** 开关；判断题参考答案统一显示中文 `正确 / 错误`。
  3. **统一判分与出题格式约束**：`整卷连刷` 一键判分和 `限时模考` 交卷页统一接入 `evaluateObjectiveAnswer`（新增模考客观题得分统计）；`model_hub.py` 出题提示词明确要求判断只写 `正确` / `错误`、多选写连续大写字母如 `ACD`。
- **改动文件与边界**：`QuestionBankPanel.tsx`、`model_hub.py`。
- **回归注意**：改完需验证 `npm run build`、`test_frontend_logic.mjs`、`pytest tests/test_question_bank.py` 与 `check_rules.py`。

## 2026-12-22 · 考前题库动画补齐与常驻 RhineLabUI 环境装饰
- **解决了什么**：
  1. **常驻环境装饰**（复用全站原生 CSS 类，随 `data-motion-decor` 总开关自动启停）：顶栏扫描光轨 `rhine-header-rail`、统计区 3 柱微遥测频谱 `rhine-eq-bar`、题号/整卷栏微缩双环旋转准星 `RhineReticle(20)`、主刷题区极淡 `24px` 工程点阵底纹。
  2. **进出场与交互动画补齐**：`导入真题` / `复习概览`（含章节进度条拉长） / `题库体检` / `模考组卷` / `限时模考全屏壳` / `更多管理 ▾` / 左侧清单折叠全部接入 `AnimatePresence`；`整卷连刷` 补齐顶部已作答进度条、题卡前 8 张轻量错峰入场、`核对答案` 柔和展开；`单卡/整卷` 的 `考点标签` 与 `踩分点` 开关补齐 `height/opacity` 折叠动画；单卡顶部新增 `2px` 题号光学进度线，选项与判断按钮新增轻微按压反馈。
- **改动文件与边界**：仅涉及 `QuestionBankPanel.tsx`，无后端改动。
- **回归注意**：已验证 `npm run build`、`test_frontend_logic.mjs` 与 `check_rules.py` 全绿。

## 2026-12-22 · 考前题库自动记录做题进度、页签记忆修复与极紧凑单行主控条
- **解决了什么**：
  1. **自动记录刷过的题**：单卡精刷（单选 / 判断 / 多选确认 / 填空回车）及整卷连刷（单题核对答案）在给出客观判定时立即静默写入进度（答对 `mastered`、答错 `wrong` 并入错题本），严格遵守 `演练模式`；用户后续手动自评会直接覆盖。
  2. **修复考前复习页签记忆 Bug**：`ExamPrepView.tsx` 校验 `selectedView` 时漏判 `"qbank"`，导致切回考前复习总被覆盖回第一篇讲义；现按课程独立记忆停留在 `精编讲义` 还是 `题库专训`。
  3. **大幅压缩顶部工具栏占用并重排逻辑**：由原先臃肿双行（≈130px）收束为单行主控条（≈46px），按「范围与读数 → 模式与筛选 → 出题与管理」分组；二级筛选收进可折叠 `[筛选]` 抽屉，次级工具（限时模考/复习概览/演练模式/自动下一题/导入导出/重置）收拢进 `更多 ▾`；掌握度色条改为贴底 `2px` 细线。
- **改动文件与边界**：`ExamPrepView.tsx`、`QuestionBankPanel.tsx`。
- **回归注意**：已验证 `npm run build`、`test_frontend_logic.mjs` 与 `check_rules.py` 全绿。

## 2026-12-22 · 新手引导升级（v2）与 v0.4.0 发版准备
- **解决了什么**：
  1. `RhineOnboardingModal.tsx` 升级为 8 步引导（`yanhe_onboarding_v2_done`），更新工作台自由拖拽分栏/阅读线同步/重跑全流程说明，并新增 `04 // EXAM_PREP // 考前复习与题库` 专属步骤与动效图示。
  2. `app/package.json` 版本号 `0.3.9` → `0.4.0`，重写 `RELEASE_NOTES.md`（对比 `v0.3.9`），更新 `HANDOFF.md`。
- **改动文件与边界**：`RhineOnboardingModal.tsx`、`app/package.json`、`RELEASE_NOTES.md`、`HANDOFF.md`。
- **回归注意**：发版前必须全量通过 `npm run build`、`test_frontend_logic.mjs`、`pytest -q` 与 `check_rules.py`。

## 2026-12-22 · 修复更新弹窗跳转落到「凭证与模型」页签的问题
- **解决了什么**：点击顶栏 `NEW v...` 或右下角更新弹窗的 **`立即更新` / `详情`** 时，原先只调用 `store.setTier("settings")`，而 `SettingsView` 写死默认停在 `"credentials"`。现新增 `openUpdateSettings()` + `initialTab`/`tabJumpSeq`，精准跳转到 **`04 // 更新与关于`** 页签。
- **改动文件与边界**：`App.tsx`、`SettingsView.tsx`。
- **回归注意**：本修复在 `v0.4.0` 发布后补入本地源码，将随下一版本（`v0.4.1`）生效。

## 2026-12-22 · 补全 17 章《功能演进与防回退档案》并修复 8 处实查暗坑
- **解决了什么**：
  1. `docs/FEATURE_EVOLUTION_LOG.md` 扩写为覆盖全项目 **01～17 大功能模块** 与 `v0.1.0 ~ v0.4.0`（含发布后补丁）全时间线的只增不减演进档案。
  2. 一并修复 8 处源码实查确认的真实隐患：
     - `model_hub.py`：扫描件识图 `self.model` → `self.policy.model`（防必现崩溃）。
     - `diagnostics.py`：全库备份排除 `_runtime`（防打入 ~1GB 显卡库）。
     - `media_tools.py`：5 处全库检索/图谱扫描统一排除 `_backups/_models/_runtime/_config/_exam_prep`。
     - `electron/main.ts`：`window:open-detached` 支持优先加载 `getActiveUiOverride()` 热更界面。
     - `SketchPadModal.tsx`：暗色皮肤检测更新为真实 ID `["dark-orange","dark-blue","amber-crt","darkroom"]`。
     - `App.tsx`：`CommandPalette` 补加 `04 考前复习` 并顺延 `05/06/07`。
     - `QuestionBankPanel.tsx`：`"shuffle"` 乱序改为确定性 FNV 哈希排序。
     - `homophones_builtin.json`：移除 7 条左右相同的恒等词条。
- **回归注意**：全部本地补丁待随下次 `v0.4.1` 发布生效。


## 2026-12-22 · 全量 18 项暗坑清理（4 批次收官，待随 v0.4.1 / 完整包发布）
- **解决了什么**：
  - **第 1 批（高危止血与数据安全）**：`ActiveTaskGuard` 改为命名通道隔离（`pipeline` / `exam_compact`），批量精编与视频转写互不踩脚；单节/本地/续跑/批量统一返回 `409` 并发冲突；`run_local_pipeline` 补 `except Exception` 标 `interrupted`；`secrets.py` 解密失败记录错误并自动备份原密文/DPAPI 密钥后再写新值；`storage.py` 垃圾清理保留 `session_meta.json` 与 `slides_ckpt.json`；`prepare-ui-bundle.mjs` 将 `chunkDownloader.ts` 与 `app/plugins/*/manifest.json` 纳入 `base_hash`。
  - **第 2 批（流水线/识别/抽帧）**：`transcript_polish.py` `segment_source_text` 优先读已纠错 `text`；`asr_engines.py` / `asr_runner.py` 为云端 ASR 与 SenseVoice 透传 `cancel_event`（SenseVoice 入口先检查取消再导包）；`slide_extractor.py` 断点保存并恢复 `detected_video_spans`；`ppt_filter.py` 热词切分正则移除“中/对/则”。
  - **第 3 批（数据联动/导出/导图/课表/题库）**：`session_service.py` 改名同步 `_study_meta/mistakes.json`、移课同步 `session_order` 与 `_exam_prep/progress.json`；`handout.py` 按 `slides_index.json` 排序并对反色后的浅色批注加深保护可读性；`mindmap.py` 超长笔记按标题压缩至 `36,000` 字预算不再硬截 12k；`question_bank.py` `_days_until_exam` 兜底 `schedule.json`；`schedule.py` 无年份日期跨元旦推年且 `detect_conflicts` 跳过已完成项。
  - **第 4 批（前端细节/硬件探测/下载复用）**：`gpu.py` 仅靠加速包时交叉核对 `nvidia-smi`；`electron/main.ts` `gpu:download-pack` 复用 `chunkDownloader.ts` 四线程分片与代理透传；`SlideLightboxModal.tsx` 批注画布自适应图片真实宽高；`OverviewConsole.tsx` / `WorkbenchToolbar.tsx` 兜底端口 `8765 → 18765`；`SlidePreviewPanel.tsx` / `SlideLightboxModal.tsx` 去掉 Windows `\\`；`media_tools.py` 读写 `slides_index.json` 改走 `jsonio.load_json_or`；`QuestionBankPanel.tsx` 判断题兼容 `2 / X / Shift+F` 选错误。
- **改动文件与边界**：详见 [implementation_plan.md](file:///C:/Users/tang/.gemini/antigravity/brain/ffcab819-455d-4259-b5ec-fb17db59f05f/implementation_plan.md)；第 19 项历史旧数据/原笔记事实错误保持不动，需用户手动重跑或人工核对。
- **回归注意**：因改动了 `app/electron/main.ts`，**下次发版必须走 `--full` 完整安装包**。


## 2026-12-23 · 新增 UI 设计美学标准与全维度个人风格手册（含跨项目全局技能）
- **解决了什么**：基于项目全部 35 条历史对话（809 条用户发言）与现行前端视觉底座，沉淀出唯一权威的视觉与个人风格标准，避免新对话风格跑偏与反复踩雷。
- **改动文件与边界**：
  - 新增 `docs/UI_DESIGN_SYSTEM.md`（RhineLabUI 视觉、9 套皮肤、组件、动效、Do/Don't 清单、验收表）。
  - 新增 `docs/PERSONAL_STYLE_GUIDE.md`（全维度个人风格手册，区分 `[跨项目通用]` 与 `[延河终端专属]`，含演变备注）。
  - 新增全局技能 `C:\Users\tang\.gemini\config\skills\personal-style-guide\SKILL.md`（其他新项目说一声即可复用）。
  - `GEMINI.md` 第 16 条补入查阅 `docs/UI_DESIGN_SYSTEM.md` 的引用。
  - 纯对话原样存档（零思考/工具日志）保留在临时目录 `scratch/yanhe_conversations_raw/`，未写入仓库。
- **回归注意**：后续修改 UI 皮肤或新增通用组件时同步更新 `docs/UI_DESIGN_SYSTEM.md`。
