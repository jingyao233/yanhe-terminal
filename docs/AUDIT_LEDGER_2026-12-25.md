# 延河终端 · 全量代码与工程体检台账（2026-12-25）

> **用途**：供后续对话按编号精准纠错与跟踪进度，每修完 1 项把 `[ ]` 改为 `[x]` 并附验证结果。
> **基线规模**：Python 57 文件（21,770 行） · TS/TSX 59 文件（27,152 行） · Electron 4 文件（2,159 行） · 测试 41 文件 · 合计 **51,081 行**。
> **当前未发布本地改动**：22 个文件（内置更新真实说明 + 收藏 PPT P0+P1 + 3 项真实反馈 Bug 治根修复 + 10 项盲区测试），基线线上版本为 `v0.5.0`（commit `c3130fa`）。

---

## 一、已确认通过的安全与健康基线（无需返工）

- [x] **无垃圾占位残留**：全库扫描 **0 处** `TODO` / `FIXME` / `console.log(` / 旧端口 `:8765` / 裸 `except:`。
- [x] **Electron 外链与沙箱安全**：
  - `app/electron/main.ts:213-220` 的 `shell:open-external` 已严格限定仅放行 `https://`；
  - `app/src/components/noteBlocks/ChartBlocks.tsx:475` 的 H5 渲染框使用 `sandbox="allow-scripts"`（未放行 `allow-same-origin`）。
- [x] **浏览器存储无敏感凭证**：全部 22 处 `localStorage.setItem` 仅存皮肤、布局、滚动位置、上次课程路径等 UI 偏好，**零 API Key / Token 明文**。
- [x] **热更 `base_hash` 覆盖完整**：`app/electron/` 现存 4 个文件（`main.ts`、`authWindows.ts`、`preload.ts`、`chunkDownloader.ts`）均已纳入 `prepare-ui-bundle.mjs`。
- [x] **3 阶段盲区自动化测试全绿**：`tests/test_blindspots_phase1.py` + `tests/test_blindspots_phase2_3.py` 共 **10 passed in 1.02s**；全库后端 **258 passed** + `tests/test_favorite_slides.py` **2 passed** + `tests/test_week15_gif_and_exam_prep_fixes.py` **3 passed** + 前端 `npm run build` 0 报错。

---

## 二、待跟进问题清单（按优先级编号）

### 🟠 P1 · 值得优先处理

- [x] **`AUD-01`｜本地待发版改动已打包发布 `v0.5.1`**
  - 涉及：内置更新说明拉取（`main.ts`、`updater.py`、`SettingsUpdateTab.tsx`）、收藏 PPT 全链路、`storage.py` 隐藏 `_exam_prep`、动图去重死角修复、无逐字稿纯课件 AI 笔记。
  - 动作：等用户下令后升版本至 `0.5.1`、重写 `RELEASE_NOTES.md`、执行 `cd app && node scripts/release-local.mjs --full`（因动过 `main.ts` 和后端引擎，必须走 `--full`）。

- [ ] **`AUD-02`｜考前单节精编重生成后，总速查表/总讲义不会提醒过期**
  - 位置：`app/engine/src/yanhe_engine/kernel/exam_prep.py`、`app/src/components/ExamPrepView.tsx`
  - 现象：重生成单节精编后，课程级总速查表仍保留旧口径（来自 `最新问题.txt` 第二节）。
  - 最小修复：在 `exam_prep_overview` 中比对各节 `notes_compact.md` 最大 `mtime` 与 `cheatsheet.md` 的 `mtime`，若过期则返回 `cheatsheet_stale: true`，前端显示克制提醒条与「一键重算」按钮。

- [ ] **`AUD-03`｜坏文件原因 `meta_error` 尚未在前端档案库单独提示**
  - 位置：`app/engine/src/yanhe_engine/kernel/storage.py:242`（已返回 `meta_error`）↔ `app/src/components/archive/CourseGridView.tsx`
  - 最小修复：课次 `meta_error` 非空时在卡片旁渲染 `FAULT // 元数据损坏` 小徽标并挂悬停详情。

- [ ] **`AUD-04`｜`RichNotePreview.tsx` 的 `dangerouslySetInnerHTML` 缺少 HTML 消毒注释/双检**
  - 位置：`app/src/components/RichNotePreview.tsx`（12 处调用 `renderInlineMathAndText` / KaTeX）
  - 现状：`renderInlineMathAndText` 已调 `escapeHtml`，风险可控，但来自大模型输出的未知 HTML 仍建议在未来抽测 XSS 样例（如 `<img src=x onerror=alert(1)>`）确认被 100% 转义。
  - 验证：在 `tests/test_frontend_logic.mjs` 加 1 条恶意 HTML 转义断言。

---

### 🟡 P2 · 架构债务与体验打磨（按需推进）

- [ ] **`AUD-05`｜前端三大巨无霸文件尚未拆分**
  - `app/src/store/useStudioStore.ts`：**2,758 行**（建议按 Zustand Slices 拆 `course / workbench / queue / examPrep`）
  - `app/src/components/examPrep/QuestionBankPanel.tsx`：**2,604 行**（已抽离 `qbankUtils.ts`，建议继续拆 `QbankToolbar` / `QuestionCardView` / `QuestionSheetView` / `MockExamOverlay`）
  - `app/src/components/ExamPrepView.tsx`：**1,947 行**（建议拆 `ExamPrepSidebar` / `CompactReaderPanel` / `CheatsheetPanel` / `BlurtModal`）

- [ ] **`AUD-06`｜少数前端硬编码色号残留（34 处）**
  - 位置：`ChartBlocks.tsx`（多为 CSS 变量兜底默认值，安全）、`MindmapModal.tsx`（同上，安全）、`OverviewConsole.tsx:416`（`#10b981` / `#f59e0b` 状态点）、`SlideLightboxModal.tsx:102`（红/蓝画笔固定笔色，合理）、`CourseCassetteCabinet.tsx:102`（3D 贴图底色）。
  - 最小修复：仅需把 `OverviewConsole.tsx:416` 改为 `var(--rl-ok)` / `var(--rl-warn)`，其余属合理白名单。

- [ ] **`AUD-07`｜后端存在较多 `except Exception: pass`（共扫描出 30+ 处）**
  - 位置：集中在 `schedule.py`、`mindmap.py`、`secrets.py`、`updater.py`、`asr_runner.py`、`exam_prep.py`、`gpu_pack.py` 等。
  - 策略：逐个区分「合理的清理/探针忽略」与「应当记日志的静默吞错」，切忌一刀切改崩容错；重点先查 `secrets.py`、`schedule.py`、`exam_prep.py`。

- [ ] **`AUD-08`｜4 处残余原生 `title=` 属性**
  - 可在后续顺手替换为 `TechTooltip compact`。

- [ ] **`AUD-09`｜`最新问题.txt` 中保留的内容质量议题**
  - 原笔记自身学科错误（机械基本偏差/数学例9/生物 CAG 疾病名）需对照原课件修正或加提示；
  - 同输入重复生成精编字数波动（约 ±20%）。

- [ ] **`AUD-10`｜`extract-ddl` 接口路径边界核查**
  - 位置：`app/engine/src/yanhe_engine/routers/schedule.py:124-137`
  - 说明：`import-image` 导入桌面外部截图属正常功能；`extract-ddl` 内部已有服务层处理，建议后续补 1 条越权单测确认非课程目录不会报错泄漏。

- [ ] **`AUD-11`｜5 套代表皮肤实机目视巡检**
  - 范围：`light` / `dark-orange` / `eink` / `amber-crt` / `swiss-grid`（重点核查 `RhineAmbientDecor` 贴边装饰与新加的 `收藏 PPT` 页签、更新说明区排版）。

- [ ] **`AUD-12`｜已明确暂缓（按用户指示不动）**
  - 阶段 23D：标准化插件市场协议、其他高校录播平台拉流适配层。
  - 黑板板书自动识别提取（性价比低，暂靠语音+AI 及手动补截替代）。

---

## 三、常用复测命令速查

```powershell
# 全量后端单测
app\engine\.venv\Scripts\pytest.exe -q
# 盲区回归测试
app\engine\.venv\Scripts\pytest.exe tests/test_blindspots_phase1.py tests/test_blindspots_phase2_3.py -v
# 前端 + Electron 完整构建
cd app; npm run build
# 前端逻辑与分片下载单测
node --experimental-strip-types --test tests/test_frontend_logic.mjs
node --test tests/test_chunk_downloader.cjs
# 铁律收工安检
app\engine\.venv\Scripts\python.exe tests\check_rules.py
```
