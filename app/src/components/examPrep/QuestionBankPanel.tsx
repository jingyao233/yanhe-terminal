import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  BookOpen,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileDown,
  FileText,
  Filter,
  Flag,
  HelpCircle,
  Layers,
  PanelLeft,
  Plus,
  RotateCcw,
  ScrollText,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Star,
  Stethoscope,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { RhinePanelFrame, RhineReticle, RhineSelect } from "../RhineDecorations";
import { RichNotePreview } from "../RichNotePreview";
import { TechTooltip } from "../TechTooltip";
import { ENGINE_URL, toFriendlyError } from "../../store/storeHelpers";
import { QuestionListSidebar } from "./QuestionListSidebar";
import { QuestionGenModal } from "./QuestionGenModal";
import { QuestionEditModal } from "./QuestionEditModal";
import {
  PRESET_KEY,
  ROOT_CAUSES,
  SOURCE_LABEL,
  TYPE_LABEL,
  evaluateObjectiveAnswer,
  extractOptionLetters,
  formatDisplayAnswer,
  normalizeTrueFalse,
  toggleMultiLetter,
  type CustomPreset,
  type QBankItem,
  type QBankOverview,
  type QBankProgress,
} from "./qbankUtils";

export type { QBankItem, QBankOverview, QBankProgress };

const EASE = [0.22, 1, 0.36, 1] as const;

const SquareCheck: React.FC<{ checked: boolean; onChange: (next: boolean) => void; label: string; title?: string }> = ({
  checked,
  onChange,
  label,
  title,
}) => (
  <button
    type="button"
    title={title}
    onClick={() => onChange(!checked)}
    className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--rl-ink-2)] transition-colors hover:text-[var(--rl-ink)]"
  >
    <span
      className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center border transition-colors ${
        checked
          ? "border-[var(--rl-accent)] bg-[var(--rl-accent)] text-[var(--rl-signal-ink)]"
          : "border-[var(--rl-line-strong)] bg-[var(--rl-field)]"
      }`}
    >
      {checked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
    </span>
    <span>{label}</span>
  </button>
);

const Kbd: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <kbd className="inline-flex min-w-[18px] items-center justify-center border border-[var(--rl-line)] bg-transparent px-1 py-px font-mono-tech text-[9px] font-medium leading-none text-[var(--rl-muted)]">
    {children}
  </kbd>
);

interface QuestionBankPanelProps {
  courseDir: string;
  courseName: string;
  sessions: Array<{ session_dir: string; folder_name: string; label: string }>;
  cheatsheetMarkdown?: string;
  onOpenInWorkbench: (sessionDir: string, slideNum?: number) => void;
  onNotifyInfo: (msg: string) => void;
}

export const QuestionBankPanel: React.FC<QuestionBankPanelProps> = ({
  courseDir,
  courseName,
  sessions,
  cheatsheetMarkdown = "",
  onOpenInWorkbench,
  onNotifyInfo,
}) => {
  const [data, setData] = useState<QBankOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyText, setBusyText] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Layout & preferences
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [manageMenuOpen, setManageMenuOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [autoAdvanceOnCorrect, setAutoAdvanceOnCorrect] = useState<boolean>(() => {
    try {
      return localStorage.getItem("yanhe.qbankAutoAdvance") === "true";
    } catch {
      return false;
    }
  });
  const [practiceOnly, setPracticeOnly] = useState(false);
  const [cheatsheetOpen, setCheatsheetOpen] = useState(false);
  const [showRubric, setShowRubric] = useState<boolean>(() => {
    try {
      return localStorage.getItem("yanhe.qbankShowRubric") !== "false";
    } catch {
      return true;
    }
  });
  const [showTags, setShowTags] = useState<boolean>(() => {
    try {
      return localStorage.getItem("yanhe.qbankShowTags") === "true";
    } catch {
      return false;
    }
  });
  const [viewMode, setViewMode] = useState<"card" | "sheet">(() => {
    try {
      return localStorage.getItem("yanhe.qbankViewMode") === "sheet" ? "sheet" : "card";
    } catch {
      return "card";
    }
  });
  const [sheetAnswers, setSheetAnswers] = useState<Record<string, string>>({});
  const [sheetRevealed, setSheetRevealed] = useState<Record<string, boolean>>({});
  const [sheetPage, setSheetPage] = useState(0);
  const SHEET_PAGE_SIZE = 30;
  const sheetRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const pendingSheetScrollRef = useRef<string | null>(null);
  const qbankImgUrl = (rel: string) =>
    `${ENGINE_URL}/api/exam-prep/qbank/asset?course_dir=${encodeURIComponent(courseDir)}&rel_path=${encodeURIComponent(rel)}`;

  // Filters & custom study plans
  const [mode, setMode] = useState<"all" | "past_only" | "weak_only">("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [masteryFilter, setMasteryFilter] = useState("all");
  const [starOnly, setStarOnly] = useState(false);
  const [sortBy, setSortBy] = useState<"paper" | "shuffle" | "weak_first">("paper");
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>(() => {
    try {
      const raw = localStorage.getItem(PRESET_KEY);
      return raw ? (JSON.parse(raw) as CustomPreset[]) : [];
    } catch {
      return [];
    }
  });

  // Active recall state
  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [cursor, setCursor] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [selectedOption, setSelectedOption] = useState("");
  const [draftAnswer, setDraftAnswer] = useState("");
  const [showRootCauseBar, setShowRootCauseBar] = useState(false);
  const [gradeResult, setGradeResult] = useState<any>(null);
  const [verifyResult, setVerifyResult] = useState<{
    is_correct: boolean;
    suggested_answer: string;
    reason: string;
  } | null>(null);
  const autoNextTimerRef = useRef<number | null>(null);
  const cursorRestoredForRef = useRef("");

  // Modals
  const [paperModalOpen, setPaperModalOpen] = useState(false);
  const [paperYear, setPaperYear] = useState(String(new Date().getFullYear()));
  const [paperName, setPaperName] = useState("");
  const [paperText, setPaperText] = useState("");
  const [paperFiles, setPaperFiles] = useState<File[]>([]);
  const [paperFolderItems, setPaperFolderItems] = useState<
    Array<{ file_path: string; filename: string; year: string; paper_name: string; is_image: boolean }>
  >([]);
  const [paperFolderPath, setPaperFolderPath] = useState("");
  const [forceVlm, setForceVlm] = useState(false);
  const [showSourceImgs, setShowSourceImgs] = useState(true);
  const [importProgress, setImportProgress] = useState<{
    active: boolean;
    current: number;
    total: number;
    percent: number;
    stage: string;
    fileName: string;
    added: number;
    skipped: number;
    failed: number;
    elapsedSec: number;
    lastError: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bundleImportRef = useRef<HTMLInputElement | null>(null);

  const [genModalOpen, setGenModalOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<QBankItem | null>(null);

  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [analyticsData, setAnalyticsData] = useState<any>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditData, setAuditData] = useState<any>(null);

  // Mock exam
  const [mockModalOpen, setMockModalOpen] = useState(false);
  const [mockSource, setMockSource] = useState<"mixed" | "past_only" | "weak_only">("mixed");
  const [mockCount, setMockCount] = useState(10);
  const [mockMinutes, setMockMinutes] = useState(60);
  const [mockYear, setMockYear] = useState("");
  const [examSession, setExamSession] = useState<{
    title: string;
    questions: QBankItem[];
    answers: Record<string, string>;
    flags: Record<string, boolean>;
    idx: number;
    remainingSec: number;
    hideTimer: boolean;
    submitted: boolean;
  } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem("yanhe.qbankAutoAdvance", String(autoAdvanceOnCorrect));
    } catch {
      // ignore
    }
  }, [autoAdvanceOnCorrect]);

  useEffect(() => {
    try {
      localStorage.setItem("yanhe.qbankViewMode", viewMode);
    } catch {
      // ignore
    }
  }, [viewMode]);

  useEffect(() => {
    try {
      localStorage.setItem("yanhe.qbankShowRubric", String(showRubric));
    } catch {
      // ignore
    }
  }, [showRubric]);

  useEffect(() => {
    try {
      localStorage.setItem("yanhe.qbankShowTags", String(showTags));
    } catch {
      // ignore
    }
  }, [showTags]);

  useEffect(() => {
    if (!examSession || examSession.submitted) return;
    const timer = window.setInterval(() => {
      setExamSession((prev) => {
        if (!prev || prev.submitted) return prev;
        if (prev.remainingSec <= 1) return { ...prev, remainingSec: 0, submitted: true };
        return { ...prev, remainingSec: prev.remainingSec - 1 };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [Boolean(examSession), examSession?.submitted]);

  const loadBank = useCallback(async () => {
    if (!courseDir) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank?course_dir=${encodeURIComponent(courseDir)}`);
      if (!res.ok) {
        const d = await res.json().catch(() => null);
        throw new Error(d?.detail || `HTTP ${res.status}`);
      }
      setData((await res.json()) as QBankOverview);
    } catch (e) {
      setErrorMsg(toFriendlyError(e, "读取题库失败"));
    } finally {
      setLoading(false);
    }
  }, [courseDir]);

  useEffect(() => {
    cursorRestoredForRef.current = "";
    setMode("all");
    setSourceFilter("all");
    setYearFilter("all");
    setTypeFilter("all");
    setMasteryFilter("all");
    setStarOnly(false);
    setCursor(0);
    setSheetAnswers({});
    setSheetRevealed({});
    resetCardUi();
    void loadBank();
  }, [loadBank]);

  const resetCardUi = () => {
    if (autoNextTimerRef.current) {
      window.clearTimeout(autoNextTimerRef.current);
      autoNextTimerRef.current = null;
    }
    setRevealed(false);
    setSelectedOption("");
    setDraftAnswer("");
    setShowRootCauseBar(false);
    setGradeResult(null);
    setVerifyResult(null);
  };

  const filteredQuestions = useMemo(() => {
    const items = data?.questions ?? [];
    const list = items.filter((q) => {
      if (mode === "past_only" && q.source !== "past_paper") return false;
      if (mode === "weak_only" && q.progress?.mastery !== "weak" && q.progress?.mastery !== "fuzzy") return false;
      if (sourceFilter !== "all" && q.source !== sourceFilter) return false;
      if (yearFilter !== "all" && q.year !== yearFilter) return false;
      if (typeFilter !== "all" && q.type !== typeFilter) return false;
      if (starOnly && !q.progress?.starred) return false;
      if (masteryFilter !== "all" && (q.progress?.mastery || "new") !== masteryFilter) return false;
      return true;
    });
    if (sortBy === "weak_first") {
      const rank: Record<string, number> = { weak: 0, fuzzy: 1, new: 2, mastered: 3 };
      return [...list].sort(
        (a, b) => (rank[a.progress?.mastery || "new"] ?? 2) - (rank[b.progress?.mastery || "new"] ?? 2)
      );
    }
    if (sortBy === "shuffle") {
      const hash = (s: string) => {
        let h = 2166136261;
        for (let i = 0; i < s.length; i += 1) {
          h ^= s.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
        return h >>> 0;
      };
      return [...list].sort((a, b) => hash(a.id) - hash(b.id));
    }
    return [...list].sort((a, b) => {
      if (a.source === "past_paper" && b.source === "past_paper") {
        const yc = (b.year || "").localeCompare(a.year || "");
        if (yc !== 0) return yc;
        const pc = (a.paper_name || "").localeCompare(b.paper_name || "");
        if (pc !== 0) return pc;
        return (a.order_in_paper || 0) - (b.order_in_paper || 0);
      }
      return 0;
    });
  }, [data?.questions, mode, sourceFilter, yearFilter, typeFilter, masteryFilter, starOnly, sortBy]);

  // Build queue & restore resume cursor once per course/mode
  useEffect(() => {
    const nextIds = filteredQuestions.map((q) => q.id);
    setQueueIds(nextIds);
    const restoreKey = `${courseDir}::${mode}`;
    if (cursorRestoredForRef.current !== restoreKey && nextIds.length > 0 && data?.last_cursors) {
      cursorRestoredForRef.current = restoreKey;
      const savedQid = data.last_cursors[mode];
      const idx = savedQid ? nextIds.indexOf(savedQid) : -1;
      setCursor(idx >= 0 ? idx : 0);
    } else if (cursor >= nextIds.length) {
      setCursor(0);
    }
  }, [filteredQuestions, courseDir, mode, data?.last_cursors]);

  const questionMap = useMemo(() => {
    const m = new Map<string, QBankItem>();
    for (const q of data?.questions ?? []) m.set(q.id, q);
    return m;
  }, [data?.questions]);

  const activeQuestion = useMemo(() => {
    if (queueIds.length === 0) return null;
    return questionMap.get(queueIds[Math.min(cursor, queueIds.length - 1)]) ?? null;
  }, [queueIds, cursor, questionMap]);

  // Persist cursor for breakpoint resume
  useEffect(() => {
    if (!courseDir || !activeQuestion?.id) return;
    const t = window.setTimeout(() => {
      void fetch(`${ENGINE_URL}/api/exam-prep/qbank/cursor`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_dir: courseDir, mode_key: mode, qid: activeQuestion.id }),
      }).catch(() => {});
    }, 350);
    return () => window.clearTimeout(t);
  }, [courseDir, mode, activeQuestion?.id]);

  // Restore last typed draft when switching to a question
  useEffect(() => {
    if (!activeQuestion) return;
    setDraftAnswer(activeQuestion.progress?.last_answer || "");
  }, [activeQuestion?.id]);

  const jumpToQuestionId = (qid: string) => {
    const idx = queueIds.indexOf(qid);
    if (idx >= 0) {
      setCursor(idx);
      if (viewMode === "sheet") {
        const sheetIdx = filteredQuestions.findIndex((q) => q.id === qid);
        if (sheetIdx >= 0) {
          const targetPage = Math.floor(sheetIdx / SHEET_PAGE_SIZE);
          if (targetPage !== sheetPage) {
            pendingSheetScrollRef.current = qid;
            setSheetPage(targetPage);
            return;
          }
        }
        sheetRowRefs.current[qid]?.scrollIntoView({ behavior: "smooth", block: "start" });
      } else {
        resetCardUi();
      }
    }
  };

  // Scroll to target question after sheet pagination switches pages
  useEffect(() => {
    if (viewMode !== "sheet") return;
    const qid = pendingSheetScrollRef.current;
    if (!qid) return;
    pendingSheetScrollRef.current = null;
    const timer = window.setTimeout(() => {
      sheetRowRefs.current[qid]?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 30);
    return () => window.clearTimeout(timer);
  }, [sheetPage, viewMode]);

  const handleSaveCurrentPreset = () => {
    const label = `${mode === "past_only" ? "真题" : mode === "weak_only" ? "错题" : "题库"}${typeFilter !== "all" ? "·" + TYPE_LABEL[typeFilter] : ""}${starOnly ? "·收藏" : ""}${yearFilter !== "all" ? "·" + yearFilter : ""}`;
    const preset: CustomPreset = {
      id: `p_${Date.now()}`,
      name: label,
      mode,
      sourceFilter,
      yearFilter,
      typeFilter,
      masteryFilter,
      starOnly,
      sortBy,
    };
    const next = [preset, ...customPresets.filter((p) => p.name !== label)].slice(0, 5);
    setCustomPresets(next);
    try {
      localStorage.setItem(PRESET_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    onNotifyInfo(`SAVED // 已保存常用方案「${label}」`);
  };

  const applyPreset = (p: CustomPreset) => {
    setMode(p.mode);
    setSourceFilter(p.sourceFilter);
    setYearFilter(p.yearFilter);
    setTypeFilter(p.typeFilter);
    setMasteryFilter(p.masteryFilter);
    setStarOnly(p.starOnly);
    setSortBy(p.sortBy);
    resetCardUi();
  };

  const handleImportCompact = async () => {
    setManageMenuOpen(false);
    setBusyText("正在零成本汇总本课精编自测题...");
    setErrorMsg(null);
    try {
      const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/import-compact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_dir: courseDir }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.detail || `HTTP ${res.status}`);
      if (json.overview) setData(json.overview);
      onNotifyInfo(`QBANK // 导入完成：新增 ${json.added} 题，跳过重复 ${json.skipped} 题`);
    } catch (e) {
      setErrorMsg(toFriendlyError(e, "导入精编自测失败"));
    } finally {
      setBusyText(null);
    }
  };

  const inferMetaFromName = (name: string) => {
    const stem = name.replace(/\.[^.]+$/, "").trim();
    const ym = stem.match(/(?<!\d)(20[12]\d)(?!\d)/);
    if (ym) setPaperYear(ym[1]);
    if (stem) setPaperName(stem);
  };

  const handlePickPastPaperFiles = async () => {
    const nativePick = window.yanheDesktop?.pickFile;
    if (nativePick) {
      const picked = await nativePick(
        [{ name: "真题文档 / 图片", extensions: ["pdf", "docx", "pptx", "txt", "md", "png", "jpg", "jpeg", "webp", "bmp"] }],
        true
      );
      const list = Array.isArray(picked) ? picked : picked ? [picked] : [];
      if (list.length === 0) return;
      const items = list.map((fp) => {
        const name = fp.split(/[\\/]/).pop() || fp;
        const stem = name.replace(/\.[^.]+$/, "").trim();
        const ym = stem.match(/(?<!\d)(20[12]\d)(?!\d)/);
        return {
          file_path: fp,
          filename: name,
          year: ym?.[1] || "",
          paper_name: stem,
          is_image: /\.(png|jpe?g|webp|bmp)$/i.test(name),
        };
      });
      setPaperFolderItems(items);
      setPaperFolderPath("");
      setPaperFiles([]);
      setPaperText("");
      if (items.length === 1) {
        if (items[0].year) setPaperYear(items[0].year);
        if (items[0].paper_name) setPaperName(items[0].paper_name);
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handlePickPastPaperFolder = async () => {
    const picker = window.yanheDesktop?.pickDirectory;
    if (!picker) {
      setErrorMsg("当前环境不支持原生文件夹选择，请直接多选真题文件");
      return;
    }
    const chosen = await picker();
    if (!chosen) return;
    setErrorMsg(null);
    setBusyText("正在扫描文件夹中的真题...");
    try {
      const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/scan-folder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder_path: chosen }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.detail || `HTTP ${res.status}`);
      const items = Array.isArray(json?.files) ? json.files : [];
      if (items.length === 0) {
        setErrorMsg("所选文件夹下未找到支持的真题文件（PDF / Word / PPTX / TXT / MD / 图片）");
        return;
      }
      setPaperFolderPath(chosen);
      setPaperFolderItems(items);
      setPaperFiles([]);
      setPaperText("");
      if (items.length === 1) {
        if (items[0].year) setPaperYear(items[0].year);
        if (items[0].paper_name) setPaperName(items[0].paper_name);
      }
    } catch (e) {
      setErrorMsg(toFriendlyError(e, "扫描真题文件夹失败"));
    } finally {
      setBusyText(null);
    }
  };

  const handleImportPastPaper = async () => {
    const tasks: Array<
      | { kind: "path"; file_path: string; filename: string; year: string; paper_name: string }
      | { kind: "file"; file: File; filename: string; year: string; paper_name: string }
      | { kind: "text"; raw_text: string; filename: string; year: string; paper_name: string }
    > = [];

    if (paperFolderItems.length > 0) {
      for (const it of paperFolderItems) {
        tasks.push({
          kind: "path",
          file_path: it.file_path,
          filename: it.filename,
          year: it.year || paperYear.trim(),
          paper_name: it.paper_name || "",
        });
      }
    } else if (paperFiles.length > 0) {
      for (const f of paperFiles) {
        const stem = f.name.replace(/\.[^.]+$/, "").trim();
        const ym = stem.match(/(?<!\d)(20[12]\d)(?!\d)/);
        tasks.push({
          kind: "file",
          file: f,
          filename: f.name,
          year: paperFiles.length === 1 ? paperYear.trim() || ym?.[1] || "" : ym?.[1] || paperYear.trim(),
          paper_name: paperFiles.length === 1 ? paperName.trim() || stem : stem,
        });
      }
    } else if (paperText.trim()) {
      tasks.push({
        kind: "text",
        raw_text: paperText.trim(),
        filename: "",
        year: paperYear.trim(),
        paper_name: paperName.trim(),
      });
    } else {
      setErrorMsg("请先选择真题文件夹、文件或粘贴试卷文本");
      return;
    }

    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setImportProgress((prev) =>
        prev && prev.active ? { ...prev, elapsedSec: Math.floor((Date.now() - startedAt) / 1000) } : prev
      );
    }, 500);

    setBusyText("正在拆解往年真题...");
    setErrorMsg(null);
    let totalAdded = 0;
    let totalSkipped = 0;
    let totalFailed = 0;
    let usedFastCount = 0;
    let lastErr = "";
    let lastOverview: QBankOverview | null = null;

    setImportProgress({
      active: true,
      current: 0,
      total: tasks.length,
      percent: 4,
      stage: "准备解析任务...",
      fileName: tasks[0].filename || "粘贴文本",
      added: 0,
      skipped: 0,
      failed: 0,
      elapsedSec: 0,
      lastError: "",
    });

    try {
      for (let i = 0; i < tasks.length; i += 1) {
        const t = tasks[i];
        const basePct = Math.round((i / tasks.length) * 100);
        setImportProgress({
          active: true,
          current: i + 1,
          total: tasks.length,
          percent: Math.max(6, Math.min(96, basePct + Math.round(50 / tasks.length))),
          stage: t.kind === "path" ? "本地快解析 / 并发拆题中..." : "正在读取并拆题入库...",
          fileName: t.filename || "粘贴文本",
          added: totalAdded,
          skipped: totalSkipped,
          failed: totalFailed,
          elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
          lastError: lastErr,
        });
        const jobId = `qb_${Date.now()}_${i}`;
        const pollTimer = window.setInterval(() => {
          void fetch(`${ENGINE_URL}/api/exam-prep/qbank/import-progress?job_id=${encodeURIComponent(jobId)}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((info) => {
              if (!info || typeof info.percent !== "number") return;
              const overallPct = Math.round(((i + info.percent / 100) / tasks.length) * 100);
              setImportProgress((prev) =>
                prev && prev.active
                  ? {
                      ...prev,
                      current: i + 1,
                      percent: Math.max(2, Math.min(99, overallPct)),
                      stage: String(info.stage || prev.stage),
                      fileName: t.filename || "粘贴文本",
                    }
                  : prev
              );
            })
            .catch(() => {});
        }, 400);
        try {
          let bodyPayload: Record<string, unknown> = {
            course_dir: courseDir,
            filename: t.filename,
            paper_name: t.paper_name,
            year: t.year,
            force_vlm: forceVlm,
            job_id: jobId,
          };
          if (t.kind === "path") {
            bodyPayload.file_path = t.file_path;
          } else if (t.kind === "file") {
            const buf = new Uint8Array(await t.file.arrayBuffer());
            let bin = "";
            for (let k = 0; k < buf.length; k += 0x8000) {
              bin += String.fromCharCode(...buf.subarray(k, k + 0x8000));
            }
            bodyPayload.content_base64 = btoa(bin);
          } else {
            bodyPayload.raw_text = t.raw_text;
          }

          const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/import-past-paper`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(bodyPayload),
          });
          const json = await res.json().catch(() => null);
          if (!res.ok) throw new Error(json?.detail || `HTTP ${res.status}`);
          totalAdded += Number(json?.added || 0);
          totalSkipped += Number(json?.skipped || 0);
          if (json?.used_fast_parser) usedFastCount += 1;
          if (json?.overview) {
            lastOverview = json.overview;
            setData(json.overview);
          }
        } catch (err) {
          totalFailed += 1;
          lastErr = `${t.filename || "文本"}：${toFriendlyError(err, "解析失败")}`;
        } finally {
          window.clearInterval(pollTimer);
        }
      }

      setImportProgress({
        active: false,
        current: tasks.length,
        total: tasks.length,
        percent: 100,
        stage: totalFailed > 0 ? `完成（${totalFailed} 份跳过）` : "全部拆题入库完成",
        fileName: tasks.length > 1 ? `共 ${tasks.length} 份` : tasks[0].filename || "粘贴文本",
        added: totalAdded,
        skipped: totalSkipped,
        failed: totalFailed,
        elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
        lastError: lastErr,
      });

      if (totalAdded > 0 || (lastOverview && totalFailed === 0)) {
        setMode("past_only");
        onNotifyInfo(
          `QBANK // 导入完成：新增 ${totalAdded} 题，跳过重复 ${totalSkipped} 题` +
            (usedFastCount > 0 ? `（${usedFastCount} 份走本地极速解析）` : "") +
            (totalFailed > 0 ? `，失败 ${totalFailed} 份` : "")
        );
      }
      if (totalFailed === 0) {
        setPaperModalOpen(false);
        setPaperFiles([]);
        setPaperFolderItems([]);
        setPaperFolderPath("");
        setPaperText("");
        setPaperName("");
        setForceVlm(false);
        setImportProgress(null);
      } else if (lastErr) {
        setErrorMsg(lastErr);
      }
    } finally {
      window.clearInterval(timer);
      setBusyText(null);
    }
  };

  const renderImportPaperModal = () => (
    <AnimatePresence>
      {paperModalOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--rl-overlay)] p-4 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.22, ease: EASE }}
            className="w-full max-w-xl border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-5 rl-modal-shadow"
          >
            <div className="mb-3 flex items-center justify-between border-b border-[var(--rl-line)] pb-2">
              <div className="font-mono-tech text-xs font-bold">IMPORT // 导入往年真题 · {courseName}</div>
              <button disabled={Boolean(busyText)} onClick={() => setPaperModalOpen(false)}><X className="h-4 w-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <input value={paperYear} onChange={(e) => setPaperYear(e.target.value)} placeholder="年份，如 2024（可自动识别）" className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5" />
              <input value={paperName} onChange={(e) => setPaperName(e.target.value)} placeholder="试卷名称（可自动从文件名提取）" className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5" />
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.pptx,.txt,.md,.png,.jpg,.jpeg,.webp,.bmp"
              onChange={(e) => {
                const list = Array.from(e.target.files || []);
                setPaperFiles(list);
                setPaperFolderItems([]);
                setPaperFolderPath("");
                if (list.length === 1) inferMetaFromName(list[0].name);
              }}
              className="hidden"
            />
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={Boolean(busyText)}
                onClick={() => void handlePickPastPaperFiles()}
                className="border border-dashed border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)]/30 px-2 py-2.5 text-xs text-[var(--rl-accent)] hover:bg-[var(--rl-accent-soft)]/50 disabled:opacity-50"
              >
                {paperFiles.length > 0 || (!paperFolderPath && paperFolderItems.length > 0)
                  ? `已选 ${paperFiles.length || paperFolderItems.length} 个文件`
                  : "选真题文件（支持多选 / 图片）"}
              </button>
              <button
                type="button"
                disabled={Boolean(busyText)}
                onClick={() => void handlePickPastPaperFolder()}
                className="border border-dashed border-[var(--rl-line-strong)] bg-[var(--rl-field)] px-2 py-2.5 text-xs text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)] disabled:opacity-50"
              >
                {paperFolderItems.length > 0
                  ? `已扫到 ${paperFolderItems.length} 份真题`
                  : "选择真题文件夹（批量）"}
              </button>
            </div>
            {(paperFolderItems.length > 0 || paperFiles.length > 0) && (
              <div className="mt-2 max-h-20 overflow-y-auto border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 font-mono-tech text-[10px] text-[var(--rl-muted)]">
                {paperFolderPath && <div className="truncate text-[var(--rl-accent)]">DIR // {paperFolderPath}</div>}
                {paperFolderItems.length > 0
                  ? paperFolderItems.map((it) => <div key={it.file_path} className="truncate">• {it.filename}</div>)
                  : paperFiles.map((f) => <div key={f.name} className="truncate">• {f.name}</div>)}
              </div>
            )}
            <textarea
              value={paperText}
              onChange={(e) => {
                setPaperText(e.target.value);
                if (e.target.value.trim()) {
                  setPaperFiles([]);
                  setPaperFolderItems([]);
                  setPaperFolderPath("");
                }
              }}
              placeholder="或直接粘贴试卷文本（PDF 规整题库将自动走本地极速解析，保留原题配图）..."
              className="mt-3 h-24 w-full resize-none border border-[var(--rl-line)] bg-[var(--rl-field)] p-2.5 text-xs"
            />
            <div className="mt-2.5">
              <SquareCheck
                checked={forceVlm}
                onChange={setForceVlm}
                label="扫描/拍照版 PDF 强制视觉识图（最多 12 页）"
                title="仅在普通 PDF 抽不出文字或全是图片扫描页时勾选，会消耗视觉模型额度；图片文件会自动走识图"
              />
            </div>
            {importProgress && (
              <div className="mt-3 border border-[var(--rl-line)] bg-[var(--rl-field)] p-2.5 text-[11px]">
                <div className="flex items-center justify-between gap-2 font-mono-tech text-[10px]">
                  <span className="truncate text-[var(--rl-accent)]">
                    {importProgress.stage} · {importProgress.current}/{importProgress.total} · {importProgress.fileName}
                  </span>
                  <span className="shrink-0 tabular-nums text-[var(--rl-ink-2)]">
                    {importProgress.percent}% · {importProgress.elapsedSec}s
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden bg-[var(--rl-line)]">
                  <div
                    className="h-full bg-[var(--rl-accent)] transition-all duration-300"
                    style={{ width: `${Math.max(4, Math.min(100, importProgress.percent))}%` }}
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--rl-muted)]">
                  <span>新增 {importProgress.added} 题 · 重复跳过 {importProgress.skipped} 题{importProgress.failed > 0 ? ` · 失败 ${importProgress.failed} 份` : ""}</span>
                  {importProgress.lastError && <span className="truncate text-[var(--rl-danger)]">{importProgress.lastError}</span>}
                </div>
              </div>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" disabled={Boolean(busyText)} onClick={() => setPaperModalOpen(false)} className="border border-[var(--rl-line)] px-3 py-1.5 text-xs disabled:opacity-40">取消</button>
              <button type="button" disabled={Boolean(busyText)} onClick={() => void handleImportPastPaper()} className="bg-[var(--rl-signal)] px-4 py-1.5 text-xs font-semibold text-[var(--rl-signal-ink)] disabled:opacity-60">
                {busyText ? `拆题中 (${importProgress?.current || 1}/${importProgress?.total || 1})...` : "开始拆题入库"}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  const handleGenerateBatch = async (payload: {
    gen_mode: "high_freq" | "gap_fill" | "variant";
    total_count: number;
    difficulty: number;
    material_mode?: "hybrid" | "notes_full" | "compact";
    include_teacher_cues?: boolean;
    custom_focus?: string;
    session_folders?: string[];
    type_quota?: Record<string, number>;
    seed_qid?: string;
  }) => {
    setBusyText(`正在微批次生成 ${payload.total_count} 题（每批 5 题，边出边存）...`);
    setErrorMsg(null);
    try {
      const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_dir: courseDir, ...payload }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.detail || `HTTP ${res.status}`);
      if (json.overview) setData(json.overview);
      setGenModalOpen(false);
      onNotifyInfo(
        `QBANK // 完成 ${json.batches_ok}/${json.batches_total} 批：新增 ${json.added} 题（去重 ${json.skipped} 题）`
      );
    } catch (e) {
      setErrorMsg(toFriendlyError(e, "AI 出题失败"));
    } finally {
      setBusyText(null);
    }
  };

  const handleSaveQuestion = async (payload: Record<string, unknown>, qid?: string) => {
    setBusyText("正在保存题目...");
    try {
      const url = qid
        ? `${ENGINE_URL}/api/exam-prep/qbank/item/${encodeURIComponent(qid)}`
        : `${ENGINE_URL}/api/exam-prep/qbank/item`;
      const res = await fetch(url, {
        method: qid ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_dir: courseDir, item: payload }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.detail || `HTTP ${res.status}`);
      if (json.overview) setData(json.overview);
      setEditModalOpen(false);
      setEditingItem(null);
      onNotifyInfo(qid ? "QBANK // 已更新题目内容" : "QBANK // 已录入新题");
    } catch (e) {
      setErrorMsg(toFriendlyError(e, "保存题目失败"));
    } finally {
      setBusyText(null);
    }
  };

  const handleDeleteQuestion = async (qid: string) => {
    try {
      const res = await fetch(
        `${ENGINE_URL}/api/exam-prep/qbank/item/${encodeURIComponent(qid)}?course_dir=${encodeURIComponent(courseDir)}`,
        { method: "DELETE" }
      );
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.detail || `HTTP ${res.status}`);
      if (json.overview) setData(json.overview);
      onNotifyInfo("QBANK // 已删除该题");
    } catch (e) {
      setErrorMsg(toFriendlyError(e, "删除题目失败"));
    }
  };

  const handleBatchDelete = async (qids: string[]) => {
    try {
      const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/batch-delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_dir: courseDir, question_ids: qids }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.detail || `HTTP ${res.status}`);
      if (json.overview) setData(json.overview);
      onNotifyInfo(`QBANK // 已批量删除 ${qids.length} 题`);
    } catch (e) {
      setErrorMsg(toFriendlyError(e, "批量删除失败"));
    }
  };

  const handleResetProgress = async (qids?: string[]) => {
    try {
      const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/reset-progress`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_dir: courseDir, question_ids: qids }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.detail || `HTTP ${res.status}`);
      if (json.overview) setData(json.overview);
      setCursor(0);
      setSheetAnswers({});
      setSheetRevealed({});
      resetCardUi();
      onNotifyInfo(`RESET // 已清空 ${json.cleared ?? 0} 题进度，可重新二刷`);
    } catch (e) {
      setErrorMsg(toFriendlyError(e, "重置进度失败"));
    }
  };

  const submitAttemptForItem = useCallback(
    async (
      item: QBankItem,
      outcome: "wrong" | "fuzzy" | "mastered",
      opts?: { userAnswer?: string; rootCause?: string; flagged?: boolean; starred?: boolean; silent?: boolean }
    ) => {
      try {
        const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/attempt`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            course_dir: courseDir,
            qid: item.id,
            outcome,
            user_answer: opts?.userAnswer ?? "",
            root_cause: opts?.rootCause || "",
            flagged: opts?.flagged,
            starred: opts?.starred,
            practice_only: practiceOnly,
            sync_mistake: outcome === "wrong" && !practiceOnly,
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) throw new Error(json?.detail || `HTTP ${res.status}`);
        if (json.overview) setData(json.overview);
        return json;
      } catch (e) {
        if (!opts?.silent) setErrorMsg(toFriendlyError(e, "记录作答失败"));
        return null;
      }
    },
    [courseDir, practiceOnly]
  );

  const submitAttempt = useCallback(
    async (
      outcome: "wrong" | "fuzzy" | "mastered",
      opts?: { rootCause?: string; advance?: boolean; flagged?: boolean; starred?: boolean }
    ) => {
      if (!activeQuestion) return;
      const json = await submitAttemptForItem(activeQuestion, outcome, {
        userAnswer: selectedOption || draftAnswer,
        rootCause: opts?.rootCause,
        flagged: opts?.flagged,
        starred: opts?.starred,
      });
      if (!json) return;
      if (outcome === "wrong" && !practiceOnly && json.progress?.requeue_now) {
        setShowRootCauseBar(true);
        if (opts?.advance) {
          setQueueIds((prev) => [...prev, activeQuestion.id]);
          setCursor((c) => Math.min(queueIds.length, c + 1));
          resetCardUi();
          onNotifyInfo("RETRY // 已排入本轮末尾再练，并同步错题本");
        }
        return;
      }
      if (opts?.advance) {
        setCursor((c) => Math.min(Math.max(0, queueIds.length - 1), c + 1));
        resetCardUi();
      }
    },
    [activeQuestion, draftAnswer, onNotifyInfo, practiceOnly, queueIds.length, selectedOption, submitAttemptForItem]
  );

  const handleBatchGradeSheet = async () => {
    const targets = filteredQuestions.filter((q) => (sheetAnswers[q.id] || "").trim().length > 0);
    if (targets.length === 0) {
      onNotifyInfo("TIP // 请先选择选项或填写草稿，再一键判分");
      return;
    }
    setBusyText(`正在批量判分并同步 ${targets.length} 题...`);
    let right = 0;
    let wrong = 0;
    let revealedOnly = 0;
    const nextRevealed: Record<string, boolean> = { ...sheetRevealed };
    for (const q of targets) {
      nextRevealed[q.id] = true;
      const userAns = (sheetAnswers[q.id] || "").trim();
      const verdict = evaluateObjectiveAnswer(q, userAns);
      if (verdict !== null) {
        if (verdict) right += 1;
        else wrong += 1;
        await submitAttemptForItem(q, verdict ? "mastered" : "wrong", {
          userAnswer: userAns,
          silent: true,
        });
      } else {
        revealedOnly += 1;
      }
    }
    setSheetRevealed(nextRevealed);
    setBusyText(null);
    onNotifyInfo(
      `BATCH // 判分完成：答对 ${right} 题 · 答错 ${wrong} 题${revealedOnly > 0 ? ` · ${revealedOnly} 道主观题已展开答案` : ""}`
    );
  };

  const handlePickOption = (opt: string) => {
    if (!activeQuestion) return;
    const letter = opt.trim().charAt(0).toUpperCase();
    if (activeQuestion.type === "multi_choice") {
      setSelectedOption((prev) => toggleMultiLetter(prev, letter));
      return;
    }
    setSelectedOption(letter);
    setRevealed(true);
    const verdict = evaluateObjectiveAnswer(activeQuestion, letter);
    if (verdict === true) {
      if (!practiceOnly) {
        void submitAttemptForItem(activeQuestion, "mastered", { userAnswer: letter, silent: true });
      }
      if (autoAdvanceOnCorrect && cursor < queueIds.length - 1) {
        autoNextTimerRef.current = window.setTimeout(() => {
          setCursor((c) => Math.min(queueIds.length - 1, c + 1));
          resetCardUi();
        }, 550);
        onNotifyInfo("OK // 答对已记录，即将自动下一题");
      } else {
        onNotifyInfo("OK // 回答正确已记录（若为瞎蒙可点「猜对/模糊」降权）");
      }
    } else if (verdict === false) {
      if (!practiceOnly) {
        void submitAttemptForItem(activeQuestion, "wrong", { userAnswer: letter, silent: true });
      }
      setShowRootCauseBar(true);
    }
  };

  const handlePickTrueFalse = (val: "T" | "F") => {
    if (!activeQuestion) return;
    setSelectedOption(val);
    setRevealed(true);
    const verdict = evaluateObjectiveAnswer(activeQuestion, val);
    if (verdict === true) {
      if (!practiceOnly) {
        void submitAttemptForItem(activeQuestion, "mastered", { userAnswer: val, silent: true });
      }
      if (autoAdvanceOnCorrect && cursor < queueIds.length - 1) {
        autoNextTimerRef.current = window.setTimeout(() => {
          setCursor((c) => Math.min(queueIds.length - 1, c + 1));
          resetCardUi();
        }, 550);
        onNotifyInfo("OK // 判断正确已记录，即将自动下一题");
      } else {
        onNotifyInfo("OK // 判断正确已记录（若为瞎蒙可点「猜对/模糊」降权）");
      }
    } else if (verdict === false) {
      if (!practiceOnly) {
        void submitAttemptForItem(activeQuestion, "wrong", { userAnswer: val, silent: true });
      }
      setShowRootCauseBar(true);
    }
  };

  const handleConfirmMultiChoice = () => {
    if (!activeQuestion || !selectedOption) return;
    setRevealed(true);
    const verdict = evaluateObjectiveAnswer(activeQuestion, selectedOption);
    if (verdict === true) {
      if (!practiceOnly) {
        void submitAttemptForItem(activeQuestion, "mastered", { userAnswer: selectedOption, silent: true });
      }
      onNotifyInfo("OK // 多选完全正确已记录");
    } else if (verdict === false) {
      if (!practiceOnly) {
        void submitAttemptForItem(activeQuestion, "wrong", { userAnswer: selectedOption, silent: true });
      }
      setShowRootCauseBar(true);
    }
  };

  const handleVerifyAnswer = async () => {
    if (!activeQuestion) return;
    setBusyText("AI 正在独立复核本题答案...");
    try {
      const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/verify-answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_dir: courseDir, qid: activeQuestion.id }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.detail || `HTTP ${res.status}`);
      setVerifyResult(json.verification);
      setRevealed(true);
    } catch (e) {
      setErrorMsg(toFriendlyError(e, "AI 复核失败"));
    } finally {
      setBusyText(null);
    }
  };

  const handleGradeAnswer = async () => {
    if (!activeQuestion || !draftAnswer.trim()) {
      setErrorMsg("请先输入你的作答草稿再发起 AI 批改");
      return;
    }
    setBusyText("AI 正在按踩分点批改...");
    try {
      const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/grade`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_dir: courseDir, qid: activeQuestion.id, user_answer: draftAnswer.trim() }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.detail || `HTTP ${res.status}`);
      setGradeResult(json.grade);
      setRevealed(true);
    } catch (e) {
      setErrorMsg(toFriendlyError(e, "AI 批改失败"));
    } finally {
      setBusyText(null);
    }
  };

  const handleExportPaper = async (fmt: "docx" | "md", variant: "blank" | "answer", customQids?: string[]) => {
    setManageMenuOpen(false);
    setBusyText(`正在导出${variant === "answer" ? "答案解析卷" : "空白练习卷"}...`);
    try {
      const qids = customQids ?? (filteredQuestions.length > 0 ? filteredQuestions.map((q) => q.id) : undefined);
      const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_dir: courseDir, format: fmt, variant, question_ids: qids }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.detail || `HTTP ${res.status}`);
      onNotifyInfo(`EXPORT // 已导出 ${json.count} 题至 ${fmt.toUpperCase()}`);
      window.yanheDesktop?.openPath(json.path);
    } catch (e) {
      setErrorMsg(toFriendlyError(e, "导出试卷失败"));
    } finally {
      setBusyText(null);
    }
  };

  const handleExportBundle = async () => {
    setManageMenuOpen(false);
    try {
      const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/bundle/export?course_dir=${encodeURIComponent(courseDir)}`);
      const json = await res.json();
      const blob = new Blob([JSON.stringify(json, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${courseName}_题库共享包.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      onNotifyInfo("EXPORT // 已导出共享题库 JSON");
    } catch (e) {
      setErrorMsg(toFriendlyError(e, "导出 JSON 失败"));
    }
  };

  const handleImportBundleFile = async (file: File) => {
    try {
      const text = await file.text();
      const bundle = JSON.parse(text);
      const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/bundle/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_dir: courseDir, bundle }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.detail || `HTTP ${res.status}`);
      if (json.overview) setData(json.overview);
      onNotifyInfo(`IMPORT // 已导入共享题库：新增 ${json.added} 题（跳过 ${json.skipped} 题）`);
    } catch (e) {
      setErrorMsg(toFriendlyError(e, "导入共享 JSON 失败"));
    }
  };

  const openAnalytics = async () => {
    setAnalyticsOpen(true);
    const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/analytics?course_dir=${encodeURIComponent(courseDir)}`);
    if (res.ok) setAnalyticsData(await res.json());
  };

  const openAudit = async () => {
    setManageMenuOpen(false);
    setAuditOpen(true);
    const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/audit?course_dir=${encodeURIComponent(courseDir)}`);
    if (res.ok) setAuditData(await res.json());
  };

  const handleStartMockExam = async () => {
    setBusyText("正在组卷...");
    try {
      const res = await fetch(`${ENGINE_URL}/api/exam-prep/qbank/mock-exam`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_dir: courseDir, count: mockCount, source_mode: mockSource, year: mockYear, minutes: mockMinutes }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.detail || `HTTP ${res.status}`);
      setMockModalOpen(false);
      setExamSession({
        title: json.title || `${courseName} · 模拟测试卷`,
        questions: json.questions || [],
        answers: {},
        flags: {},
        idx: 0,
        remainingSec: Number(json.minutes || mockMinutes) * 60,
        hideTimer: false,
        submitted: false,
      });
    } catch (e) {
      setErrorMsg(toFriendlyError(e, "模考组卷失败"));
    } finally {
      setBusyText(null);
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (viewMode === "sheet" || paperModalOpen || genModalOpen || editModalOpen || mockModalOpen || examSession || analyticsOpen || auditOpen || !activeQuestion) return;

      if (e.code === "Space") {
        e.preventDefault();
        setRevealed((v) => !v);
      } else if (e.key === "ArrowLeft") {
        setCursor((c) => Math.max(0, c - 1));
        resetCardUi();
      } else if (e.key === "ArrowRight") {
        setCursor((c) => Math.min(Math.max(0, queueIds.length - 1), c + 1));
        resetCardUi();
      } else if (e.key.toLowerCase() === "f") {
        void submitAttempt((activeQuestion.progress?.last_outcome as any) || "fuzzy", {
          flagged: !activeQuestion.progress?.flagged,
          advance: false,
        });
      } else if (e.key.toLowerCase() === "b") {
        void submitAttempt((activeQuestion.progress?.last_outcome as any) || "fuzzy", {
          starred: !activeQuestion.progress?.starred,
          advance: false,
        });
      } else if (e.key.toLowerCase() === "e") {
        setEditingItem(activeQuestion);
        setEditModalOpen(true);
      } else if (revealed && e.key.toLowerCase() === "a") {
        void submitAttempt("wrong", { advance: true });
      } else if (revealed && e.key.toLowerCase() === "s") {
        void submitAttempt("fuzzy", { advance: true });
      } else if (revealed && e.key.toLowerCase() === "d") {
        void submitAttempt("mastered", { advance: true });
      } else if (activeQuestion.type === "true_false" && (e.key === "1" || e.key.toLowerCase() === "t")) {
        handlePickTrueFalse("T");
      } else if (activeQuestion.type === "true_false" && (e.key === "2" || e.key.toLowerCase() === "x" || (e.key.toLowerCase() === "f" && e.shiftKey))) {
        handlePickTrueFalse("F");
      } else if (["1", "2", "3", "4"].includes(e.key) && activeQuestion.options.length > 0) {
        const idx = Number(e.key) - 1;
        if (activeQuestion.options[idx]) handlePickOption(activeQuestion.options[idx]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeQuestion, analyticsOpen, auditOpen, editModalOpen, examSession, genModalOpen, mockModalOpen, paperModalOpen, queueIds.length, revealed, submitAttempt, viewMode]);

  const stats = data?.stats;
  const blueprint = data?.blueprint;
  const sourceSession = activeQuestion?.session_folder
    ? sessions.find((s) => s.folder_name === activeQuestion.session_folder)
    : undefined;

  // Cold-start friendly empty screen (only when 0 questions total)
  if (!loading && data && data.stats.total === 0) {
    return (
      <RhinePanelFrame className="relative flex flex-1 flex-col items-center justify-center gap-7 overflow-hidden p-10">
        <div
          className="pointer-events-none absolute inset-0 opacity-30"
          style={{
            backgroundImage:
              "radial-gradient(var(--rl-line-strong) 1px, transparent 1px)",
            backgroundSize: "24px 24px",
          }}
        />
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, ease: EASE }}
          className="relative z-10 flex flex-col items-center gap-3 text-center"
        >
          <RhineReticle size={64} />
          <div className="font-mono-tech text-[10px] font-bold tracking-[0.22em] text-[var(--rl-accent)]">
            QBANK // INITIALIZATION
          </div>
          <h3 className="text-lg font-semibold tracking-tight text-[var(--rl-ink)]">
            《{courseName}》题库尚未建立
          </h3>
          <p className="max-w-md text-xs text-[var(--rl-muted)]">
            选择以下任一通道导入往年真题或生成定向练习集，建立课程专属刷题档案。
          </p>
        </motion.div>
        <div className="relative z-10 grid w-full max-w-2xl grid-cols-1 gap-4 md:grid-cols-2">
          <motion.button
            type="button"
            whileHover={{ y: -3 }}
            whileTap={{ scale: 0.99 }}
            transition={{ duration: 0.18, ease: EASE }}
            onClick={() => setPaperModalOpen(true)}
            className="group relative flex flex-col items-start gap-2.5 overflow-hidden border border-[var(--rl-accent)]/60 bg-[var(--rl-surface)] p-6 text-left shadow-sm transition-colors hover:border-[var(--rl-accent)]"
          >
            <div className="flex w-full items-center justify-between font-mono-tech text-[10px] text-[var(--rl-accent)]">
              <span>01 // PAST_PAPER</span>
              <Upload className="h-4 w-4" />
            </div>
            <div className="text-sm font-bold text-[var(--rl-ink)]">导入往年真题</div>
            <div className="text-xs leading-relaxed text-[var(--rl-ink-2)]">
              支持 PDF / Word / PPTX（含扫描件视觉识图）与文本粘贴，自动拆题并生成高频考点画像。
            </div>
            <div className="absolute inset-x-0 bottom-0 h-[2px] scale-x-0 bg-[var(--rl-accent)] transition-transform duration-300 group-hover:scale-x-100" />
          </motion.button>
          <motion.div
            whileHover={{ y: -3 }}
            transition={{ duration: 0.18, ease: EASE }}
            className="group relative flex flex-col gap-2.5 overflow-hidden border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-6 shadow-sm"
          >
            <div className="flex w-full items-center justify-between font-mono-tech text-[10px] text-[var(--rl-muted)]">
              <span>02 // QUICK_BUILD</span>
              <Sparkles className="h-4 w-4 text-[var(--rl-accent)]" />
            </div>
            <div className="text-sm font-bold text-[var(--rl-ink)]">基于笔记建库</div>
            <div className="text-xs leading-relaxed text-[var(--rl-ink-2)]">
              零成本汇聚现有精编自测，或按自定义方向与微批次策略生成 10 至 60 道模拟题。
            </div>
            <div className="mt-1.5 flex gap-2">
              <button
                type="button"
                onClick={() => void handleImportCompact()}
                className="border border-[var(--rl-line-strong)] bg-[var(--rl-field)] px-3.5 py-1.5 text-xs font-medium text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
              >
                导入自测
              </button>
              <button
                type="button"
                onClick={() => setGenModalOpen(true)}
                className="bg-[var(--rl-signal)] px-3.5 py-1.5 text-xs font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
              >
                AI 生成题目
              </button>
            </div>
            <div className="absolute inset-x-0 bottom-0 h-[2px] scale-x-0 bg-[var(--rl-ink)] transition-transform duration-300 group-hover:scale-x-100" />
          </motion.div>
        </div>
        {busyText && <div className="font-mono-tech text-xs text-[var(--rl-accent)]">PROC // {busyText}</div>}
        {errorMsg && <div className="font-mono-tech text-xs text-[var(--rl-danger)]">FAULT // {errorMsg}</div>}
        <QuestionGenModal open={genModalOpen} courseName={courseName} sessions={sessions} busyText={busyText} onClose={() => setGenModalOpen(false)} onSubmit={(p) => handleGenerateBatch(p)} />
        {renderImportPaperModal()}
      </RhinePanelFrame>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      {/* Compact Single-Row Command Bar + Collapsible Filters */}
      <RhinePanelFrame className="relative overflow-visible px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          {/* Group 1: Scope & Telemetry */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title="展开或收起左侧题目清单栏"
              className="flex h-8 items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
            >
              <PanelLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{sidebarOpen ? "收起" : "清单"}</span>
            </button>

            <div className="relative flex h-8 items-center border border-[var(--rl-line)] bg-[var(--rl-field)] p-0.5">
              {(
                [
                  ["all", "全部", "浏览并练习本课程全部题目"],
                  ["past_only", "真题", "仅筛选往年真题进行针对性训练"],
                  ["weak_only", "错题", "仅筛选标记为不会或模糊的题目反复巩固"],
                ] as const
              ).map(([val, label, tip]) => {
                const active = mode === val;
                return (
                  <button
                    key={val}
                    type="button"
                    title={tip}
                    onClick={() => setMode(val)}
                    className={`relative z-10 flex h-full items-center gap-1 px-2.5 text-[11px] transition-colors ${
                      active
                        ? val === "weak_only"
                          ? "font-semibold text-[var(--rl-signal-ink)]"
                          : "font-semibold text-[var(--rl-signal-ink)]"
                        : val === "past_only"
                          ? "text-[var(--rl-accent)] hover:bg-[var(--rl-accent-soft)]/50"
                          : "text-[var(--rl-ink-2)] hover:text-[var(--rl-ink)]"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="qbankModePill"
                        transition={{ duration: 0.2, ease: EASE }}
                        className={`absolute inset-0 -z-10 ${
                          val === "past_only"
                            ? "bg-[var(--rl-accent)]"
                            : val === "weak_only"
                              ? "bg-[var(--rl-warn)]"
                              : "bg-[var(--rl-signal)]"
                        }`}
                      />
                    )}
                    {val === "all" && <Layers className="h-3 w-3" />}
                    {val === "past_only" && <Sparkles className="h-3 w-3" />}
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2.5 pl-1 font-mono-tech text-[11px] tabular-nums">
              <span title="本课题目总数" className="font-semibold text-[var(--rl-ink)]">
                总{stats?.total ?? 0}
              </span>
              <span title="往年真题数量" className="text-[var(--rl-accent)]">
                真{stats?.past_paper ?? 0}
              </span>
              <span title="待巩固（不会或模糊）" className="text-[var(--rl-warn)]">
                待{(stats?.weak ?? 0) + (stats?.fuzzy ?? 0)}
              </span>
              <span title="已掌握" className="text-[var(--rl-ok)]">
                过{stats?.mastered ?? 0}
              </span>
              {practiceOnly && (
                <span title="当前为演练模式，作答不改动 SM-2 进度与错题本" className="border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] px-1.5 py-px text-[9px] font-semibold text-[var(--rl-warn)]">
                  演练中
                </span>
              )}
            </div>
          </div>

          {/* Group 2: View Switch, Filters & Primary Actions */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="relative flex h-8 items-center border border-[var(--rl-line)] bg-[var(--rl-field)] p-0.5">
              {(
                [
                  ["card", "单卡", "单卡精刷：一次聚焦一题，支持快捷键"],
                  ["sheet", "整卷", "整卷连刷：连续滚动批量作答并一键判分"],
                ] as const
              ).map(([vm, label, tip]) => {
                const active = viewMode === vm;
                return (
                  <TechTooltip key={vm} compact label={tip}>
                    <button
                      type="button"
                      onClick={() => setViewMode(vm)}
                      className={`relative z-10 flex h-full items-center gap-1 px-2.5 text-[11px] transition-colors ${
                        active ? "font-semibold text-[var(--rl-signal-ink)]" : "text-[var(--rl-ink-2)] hover:text-[var(--rl-ink)]"
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="qbankViewModePill"
                          transition={{ duration: 0.2, ease: EASE }}
                          className="absolute inset-0 -z-10 bg-[var(--rl-signal)]"
                        />
                      )}
                      {vm === "sheet" && <ScrollText className="h-3 w-3" />}
                      {label}
                    </button>
                  </TechTooltip>
                );
              })}
            </div>

            {(() => {
              const hasActiveFilter =
                sourceFilter !== "all" ||
                yearFilter !== "all" ||
                typeFilter !== "all" ||
                masteryFilter !== "all" ||
                starOnly ||
                sortBy !== "paper";
              return (
                <TechTooltip compact label="展开或收起来源、年份、题型、状态、收藏与排序筛选">
                  <button
                    type="button"
                    onClick={() => setFiltersOpen((v) => !v)}
                    className={`flex h-8 items-center gap-1 border px-2.5 text-[11px] transition-colors ${
                      filtersOpen || hasActiveFilter
                        ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)]/50 text-[var(--rl-accent)]"
                        : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)]"
                    }`}
                  >
                    <Filter className="h-3 w-3" />
                    筛选
                    {hasActiveFilter && <span className="h-1.5 w-1.5 bg-[var(--rl-accent)]" />}
                  </button>
                </TechTooltip>
              );
            })()}

            <button
              type="button"
              onClick={() => setGenModalOpen(true)}
              title="输入关键方向要求，让 AI 按微批次生成 10~60 道高质量新题"
              className="flex h-8 items-center gap-1 bg-[var(--rl-signal)] px-3 text-[11px] font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI 出题
            </button>
            <button
              type="button"
              onClick={() => setPaperModalOpen(true)}
              title="上传往年真题 PDF / Word / 扫描件，自动拆题并启用真题专刷"
              className="flex h-8 items-center gap-1 border border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] px-3 text-[11px] font-semibold text-[var(--rl-accent)] transition-colors hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
            >
              <Upload className="h-3.5 w-3.5" />
              导入真题
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setManageMenuOpen((v) => !v)}
                title="限时模考、复习概览、演练模式、手动录题、导出试卷与题库管理"
                className="flex h-8 items-center border border-[var(--rl-line-strong)] bg-[var(--rl-field)] px-2.5 text-[11px] font-medium text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
              >
                更多 ▾
              </button>
              <AnimatePresence>
              {manageMenuOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.98 }}
                  transition={{ duration: 0.16, ease: EASE }}
                  className="absolute right-0 top-9 z-30 w-56 border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-1.5 rl-popover-shadow text-xs"
                >
                  <button type="button" title="按全题库 / 仅真题 / 仅错题组卷进入全屏计时考场" onClick={() => { setManageMenuOpen(false); setMockModalOpen(true); }} className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[var(--rl-surface-soft)]">
                    <Clock className="h-3.5 w-3.5 text-[var(--rl-accent)]" /> 限时模考
                  </button>
                  <button type="button" title="查看高频薄弱考点、错因统计与各章节掌握进度" onClick={() => { setManageMenuOpen(false); void openAnalytics(); }} className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[var(--rl-surface-soft)]">
                    <Activity className="h-3.5 w-3.5 text-[var(--rl-accent)]" /> 复习概览
                  </button>
                  <div className="my-1 border-t border-[var(--rl-line)]" />
                  <div className="space-y-1.5 px-2.5 py-1.5">
                    <SquareCheck
                      checked={autoAdvanceOnCorrect}
                      onChange={setAutoAdvanceOnCorrect}
                      label="答对自动下一题"
                      title="单卡精刷答对客观题后 0.55 秒自动切换下一题"
                    />
                    <SquareCheck
                      checked={practiceOnly}
                      onChange={setPracticeOnly}
                      label="演练模式（不计进度）"
                      title="仅演练，不改动已有 SM-2 掌握度与错题本"
                    />
                  </div>
                  <div className="my-1 border-t border-[var(--rl-line)]" />
                  <button type="button" title="零成本汇总本课精编讲义里的自测题到题库" onClick={() => void handleImportCompact()} className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[var(--rl-surface-soft)]">
                    <FileDown className="h-3.5 w-3.5 text-[var(--rl-accent)]" /> 导入精编自测
                  </button>
                  <button type="button" title="手工录入一道新题（支持 LaTeX 公式）" onClick={() => { setManageMenuOpen(false); setEditingItem(null); setEditModalOpen(true); }} className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[var(--rl-surface-soft)]">
                    <Plus className="h-3.5 w-3.5 text-[var(--rl-accent)]" /> 手动录题
                  </button>
                  <button type="button" title="扫描题库中缺答案、含图表引用与高度重复的题目" onClick={() => void openAudit()} className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[var(--rl-surface-soft)]">
                    <Stethoscope className="h-3.5 w-3.5 text-[var(--rl-accent)]" /> 题库体检
                  </button>
                  <div className="my-1 border-t border-[var(--rl-line)]" />
                  <button type="button" title="将当前筛选题目导出为不含答案的 Word 练习卷" onClick={() => void handleExportPaper("docx", "blank")} className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[var(--rl-surface-soft)]">
                    <FileText className="h-3.5 w-3.5 text-[var(--rl-muted)]" /> 导出空白卷 (DOCX)
                  </button>
                  <button type="button" title="将当前筛选题目导出为带参考答案与解析的 Word 卷" onClick={() => void handleExportPaper("docx", "answer")} className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[var(--rl-surface-soft)]">
                    <FileText className="h-3.5 w-3.5 text-[var(--rl-muted)]" /> 导出解析卷 (DOCX)
                  </button>
                  <button type="button" title="导出整门课程的共享题库 JSON，方便备份或发给同学" onClick={() => void handleExportBundle()} className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[var(--rl-surface-soft)]">
                    <Download className="h-3.5 w-3.5 text-[var(--rl-muted)]" /> 导出题库包 (JSON)
                  </button>
                  <button type="button" title="导入别人分享或之前备份的 JSON 题库包（自动去重合并）" onClick={() => { setManageMenuOpen(false); bundleImportRef.current?.click(); }} className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[var(--rl-surface-soft)]">
                    <Upload className="h-3.5 w-3.5 text-[var(--rl-muted)]" /> 导入题库包 (JSON)
                  </button>
                  <div className="my-1 border-t border-[var(--rl-line)]" />
                  <button type="button" title="清空当前筛选题目的做题记录与掌握度，方便二刷" onClick={() => { setManageMenuOpen(false); void handleResetProgress(filteredQuestions.map((q) => q.id)); }} className="flex w-full items-center gap-2 px-2.5 py-2 text-left text-[var(--rl-warn)] transition-colors hover:bg-[var(--rl-surface-soft)]">
                    <RotateCcw className="h-3.5 w-3.5" /> 重置当前进度
                  </button>
                </motion.div>
              )}
              </AnimatePresence>
              <input ref={bundleImportRef} type="file" accept=".json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleImportBundleFile(f); }} />
            </div>
          </div>
        </div>

        {/* Collapsible Secondary Filter Bar */}
        <AnimatePresence initial={false}>
        {filtersOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18, ease: EASE }}
            className="overflow-hidden"
          >
            <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[var(--rl-line)] pt-2 text-xs">
              <div className="w-24" title="按题目来源筛选（真题 / 精编自测 / AI 出题 / 手动录题）"><RhineSelect value={sourceFilter} onChange={setSourceFilter} options={[{ value: "all", label: "全部来源" }, ...Object.entries(SOURCE_LABEL).map(([v, l]) => ({ value: v, label: l }))]} /></div>
              {blueprint?.years && blueprint.years.length > 0 && (
                <div className="w-24" title="按真题年份筛选"><RhineSelect value={yearFilter} onChange={setYearFilter} options={[{ value: "all", label: "全部年份" }, ...blueprint.years.map((y) => ({ value: y, label: `${y} 年` }))]} /></div>
              )}
              <div className="w-24" title="按题型筛选（单选 / 多选 / 判断 / 填空 / 简答 / 计算）"><RhineSelect value={typeFilter} onChange={setTypeFilter} options={[{ value: "all", label: "全部题型" }, ...Object.entries(TYPE_LABEL).map(([v, l]) => ({ value: v, label: l }))]} /></div>
              <div className="w-24" title="按当前掌握状态筛选"><RhineSelect value={masteryFilter} onChange={setMasteryFilter} options={[{ value: "all", label: "全部状态" }, { value: "new", label: "仅未刷" }, { value: "weak", label: "不会" }, { value: "fuzzy", label: "模糊" }, { value: "mastered", label: "已攻克" }]} /></div>
              <button type="button" title="仅显示已加星收藏的重点题目" onClick={() => setStarOnly((v) => !v)} className={`flex items-center gap-1 border px-2 py-1 ${starOnly ? "border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] text-[var(--rl-warn)]" : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)]"}`}>
                <Star className={`h-3 w-3 ${starOnly ? "fill-amber-400" : ""}`} /> 收藏
              </button>
              <button type="button" title="点击切换做题顺序：原卷序 → 错题优先 → 乱序" onClick={() => setSortBy((s) => (s === "paper" ? "weak_first" : s === "weak_first" ? "shuffle" : "paper"))} className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 text-[var(--rl-ink-2)]">
                <Shuffle className="h-3 w-3" /> {sortBy === "paper" ? "原卷序" : sortBy === "weak_first" ? "错题优先" : "乱序"}
              </button>
              <button type="button" onClick={handleSaveCurrentPreset} title="把当前筛选条件保存成常用快捷方案" className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 text-[var(--rl-accent)] hover:border-[var(--rl-accent)]">
                存为方案
              </button>
              {customPresets.map((p) => (
                <button key={p.id} type="button" title={`点击一键套用方案「${p.name}」`} onClick={() => applyPreset(p)} className="border border-[var(--rl-accent)]/40 bg-[var(--rl-accent-soft)]/40 px-2 py-1 text-[11px] text-[var(--rl-accent)]">
                  {p.name}
                </button>
              ))}
            </div>
          </motion.div>
        )}
        </AnimatePresence>

        {/* Flush Bottom Mastery Telemetry Line */}
        {stats && stats.total > 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex h-[2px] w-full overflow-hidden bg-[var(--rl-line)]/40">
            <motion.div
              initial={false}
              animate={{ width: `${(stats.mastered / stats.total) * 100}%` }}
              transition={{ duration: 0.4, ease: EASE }}
              className="h-full bg-[var(--rl-ok)]"
            />
            <motion.div
              initial={false}
              animate={{ width: `${(stats.fuzzy / stats.total) * 100}%` }}
              transition={{ duration: 0.4, ease: EASE }}
              className="h-full bg-[var(--rl-warn)]"
            />
            <motion.div
              initial={false}
              animate={{ width: `${(stats.weak / stats.total) * 100}%` }}
              transition={{ duration: 0.4, ease: EASE }}
              className="h-full bg-[var(--rl-danger)]"
            />
          </div>
        )}

        {(busyText || errorMsg) && (
          <div className={`relative mt-2 overflow-hidden border px-3 py-1.5 font-mono-tech text-[11px] ${errorMsg ? "border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] text-[var(--rl-danger)]" : "border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"}`}>
            {busyText && !errorMsg && (
              <motion.span
                initial={{ x: "-100%" }}
                animate={{ x: "200%" }}
                transition={{ duration: 1.5, repeat: Infinity, ease: "linear" }}
                className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-[var(--rl-accent)]/25 to-transparent"
              />
            )}
            <span className="relative z-10">{errorMsg ? `FAULT // ${errorMsg}` : `PROC // ${busyText}`}</span>
          </div>
        )}
      </RhinePanelFrame>

      {/* Main Two-Column Practice Area */}
      <div className="flex min-h-0 flex-1 gap-2.5 overflow-hidden">
        <AnimatePresence initial={false}>
        {sidebarOpen && (
          <motion.div
            key="qbank-sidebar"
            initial={{ opacity: 0, width: 0 }}
            animate={{ opacity: 1, width: 256 }}
            exit={{ opacity: 0, width: 0 }}
            transition={{ duration: 0.2, ease: EASE }}
            className="h-full shrink-0 overflow-hidden"
          >
            <QuestionListSidebar
              questions={filteredQuestions}
              activeId={activeQuestion?.id ?? null}
              onSelect={jumpToQuestionId}
              onBatchDelete={handleBatchDelete}
              onBatchExport={(ids) => handleExportPaper("docx", "blank", ids)}
              onBatchReset={(ids) => handleResetProgress(ids)}
            />
          </motion.div>
        )}
        </AnimatePresence>

        <RhinePanelFrame className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-5">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-[0.14]"
            style={{
              backgroundImage: "radial-gradient(var(--rl-line-strong) 1px, transparent 1px)",
              backgroundSize: "24px 24px",
            }}
          />
          {loading ? (
            <div className="py-16 text-center text-sm text-[var(--rl-muted)]">正在载入题库...</div>
          ) : filteredQuestions.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-xs text-[var(--rl-muted)]">
              <BookOpen className="h-7 w-7" />
              当前筛选条件下暂无题目
            </div>
          ) : viewMode === "sheet" ? (
            (() => {
              const totalSheetPages = Math.max(1, Math.ceil(filteredQuestions.length / SHEET_PAGE_SIZE));
              const safeSheetPage = Math.min(sheetPage, totalSheetPages - 1);
              const pageStart = safeSheetPage * SHEET_PAGE_SIZE;
              const pagedQuestions = filteredQuestions.slice(pageStart, pageStart + SHEET_PAGE_SIZE);
              const answeredCount = filteredQuestions.filter((q) => (sheetAnswers[q.id] || "").trim().length > 0).length;
              const allShown = pagedQuestions.length > 0 && pagedQuestions.every((q) => sheetRevealed[q.id]);
              return (
                <>
                  {/* Sticky Batch Action Bar */}
                  <div className="relative z-10 mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rl-line)] pb-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <RhineReticle size={20} />
                      <span className="rhine-breathe h-1.5 w-1.5 bg-[var(--rl-accent)]" />
                      <span className="font-mono-tech text-[11px] font-bold text-[var(--rl-ink)]">
                        SHEET // 共 {filteredQuestions.length} 题 · 已作答{" "}
                        <span className="tabular-nums text-[var(--rl-accent)]">{answeredCount}</span>
                      </span>
                      {totalSheetPages > 1 && (
                        <div className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-1 py-0.5 text-[10px]">
                          <button
                            type="button"
                            disabled={safeSheetPage <= 0}
                            onClick={() => setSheetPage(Math.max(0, safeSheetPage - 1))}
                            className="px-1.5 py-0.5 text-[var(--rl-ink)] hover:text-[var(--rl-accent)] disabled:opacity-35"
                          >
                            ‹ 上页
                          </button>
                          <span className="font-mono-tech tabular-nums text-[var(--rl-muted)]">
                            {safeSheetPage + 1}/{totalSheetPages}
                          </span>
                          <button
                            type="button"
                            disabled={safeSheetPage >= totalSheetPages - 1}
                            onClick={() => setSheetPage(Math.min(totalSheetPages - 1, safeSheetPage + 1))}
                            className="px-1.5 py-0.5 text-[var(--rl-ink)] hover:text-[var(--rl-accent)] disabled:opacity-35"
                          >
                            下页 ›
                          </button>
                        </div>
                      )}
                    </div>
                    <motion.div
                      aria-hidden="true"
                      initial={false}
                      animate={{
                        scaleX: filteredQuestions.length > 0 ? answeredCount / filteredQuestions.length : 0,
                      }}
                      transition={{ duration: 0.35, ease: EASE }}
                      className="pointer-events-none absolute inset-x-0 bottom-[-1px] h-[2px] origin-left bg-[var(--rl-accent)]"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        title="切换是否在解析中显示踩分点"
                        onClick={() => setShowRubric((v) => !v)}
                        className={`border px-2.5 py-1.5 text-[11px] transition-colors ${showRubric ? "border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)]/50 text-[var(--rl-accent)]" : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"}`}
                      >
                        {showRubric ? "隐藏踩分点" : "显示踩分点"}
                      </button>
                      <button
                        type="button"
                        title="切换是否显示考点标签（关闭可防剧透）"
                        onClick={() => setShowTags((v) => !v)}
                        className={`border px-2.5 py-1.5 text-[11px] transition-colors ${showTags ? "border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)]/50 text-[var(--rl-accent)]" : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"}`}
                      >
                        {showTags ? "隐藏考点" : "显示考点"}
                      </button>
                      <button
                        type="button"
                        title={allShown ? "收起本页所有题目的参考答案与解析" : "一键展开本页所有题目的参考答案与解析"}
                        onClick={() => {
                          if (allShown) {
                            const next = { ...sheetRevealed };
                            for (const q of pagedQuestions) delete next[q.id];
                            setSheetRevealed(next);
                          } else {
                            const next: Record<string, boolean> = { ...sheetRevealed };
                            for (const q of pagedQuestions) next[q.id] = true;
                            setSheetRevealed(next);
                          }
                        }}
                        className="flex items-center gap-1 border border-[var(--rl-line-strong)] bg-[var(--rl-field)] px-2.5 py-1.5 text-[11px] text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
                      >
                        {allShown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        {allShown ? "全部收起答案" : "全部展开答案"}
                      </button>
                      <button
                        type="button"
                        title="清空本页临时作答选项与展开状态（不改动已保存的 SM-2 进度）"
                        onClick={() => {
                          setSheetAnswers({});
                          setSheetRevealed({});
                        }}
                        className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-[11px] text-[var(--rl-muted)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                      >
                        清空作答
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyText) || answeredCount === 0}
                        title="自动核对所有已作答的选择题，同步掌握度与错题本，并展开答案解析"
                        onClick={() => void handleBatchGradeSheet()}
                        className="flex items-center gap-1.5 bg-[var(--rl-signal)] px-3.5 py-1.5 text-[11px] font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)] disabled:opacity-45"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        一键判分并提交
                      </button>
                    </div>
                  </div>

                  {/* Paginated Scrollable Sheet (30/page for smooth cursor & scrolling) */}
                  <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1.5">
                    {pagedQuestions.map((q, localIdx) => {
                      const idx = pageStart + localIdx;
                      const userAns = sheetAnswers[q.id] || "";
                      const isRevealed = Boolean(sheetRevealed[q.id]);
                      const mastery = q.progress?.mastery || "new";
                      const qSourceSession = q.session_folder
                        ? sessions.find((s) => s.folder_name === q.session_folder)
                        : undefined;
                      return (
                        <motion.div
                          key={q.id}
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{
                            duration: 0.2,
                            delay: idx < 8 ? idx * 0.025 : 0,
                            ease: EASE,
                          }}
                          ref={(el) => {
                            sheetRowRefs.current[q.id] = el;
                          }}
                          className="relative z-10 border border-[var(--rl-line)] bg-[var(--rl-surface)]/90 p-4 transition-colors hover:border-[var(--rl-line-strong)]"
                        >
                          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="bg-[var(--rl-signal)] px-1.5 py-0.5 font-mono-tech text-[10px] font-bold tabular-nums text-[var(--rl-signal-ink)]">
                                {String(idx + 1).padStart(2, "0")}
                              </span>
                              <span
                                className={`border px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold ${
                                  q.source === "past_paper"
                                    ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                                    : "border-[var(--rl-line)] text-[var(--rl-muted)]"
                                }`}
                              >
                                {q.year ? `${q.year} ` : ""}{SOURCE_LABEL[q.source]}
                              </span>
                              <span className="border border-[var(--rl-line)] px-1.5 py-0.5 text-[10px]">{TYPE_LABEL[q.type]}</span>
                              {mastery !== "new" && (
                                <span
                                  className={`px-1.5 py-0.5 font-mono-tech text-[10px] ${
                                    mastery === "mastered"
                                      ? "bg-[var(--rl-ok-soft)] text-[var(--rl-ok)]"
                                      : mastery === "weak"
                                        ? "bg-[var(--rl-danger-soft)] text-[var(--rl-danger)]"
                                        : "bg-[var(--rl-warn-soft)] text-[var(--rl-warn)]"
                                  }`}
                                >
                                  {mastery === "mastered" ? "已掌握" : mastery === "weak" ? "不会" : "模糊"}
                                </span>
                              )}
                              {q.source_ref && <span className="text-[10px] text-[var(--rl-muted)]">{q.source_ref}</span>}
                            </div>
                            <div className="flex items-center gap-1">
                              {qSourceSession && (
                                <button
                                  type="button"
                                  title="跳转到此题对应的课堂笔记与 PPT"
                                  onClick={() => onOpenInWorkbench(qSourceSession.session_dir, q.slide_num ?? undefined)}
                                  className="border border-[var(--rl-line)] bg-[var(--rl-surface)] p-1 text-[var(--rl-muted)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                title="编辑此题题干、答案与心得"
                                onClick={() => { setEditingItem(q); setEditModalOpen(true); }}
                                className="border border-[var(--rl-line)] bg-[var(--rl-surface)] p-1 text-[var(--rl-muted)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                              >
                                <Edit3 className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                title={q.progress?.starred ? "取消收藏" : "收藏重点题"}
                                onClick={() => void submitAttemptForItem(q, (q.progress?.last_outcome as any) || "fuzzy", { starred: !q.progress?.starred })}
                                className={`border p-1 ${q.progress?.starred ? "border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] text-[var(--rl-warn)]" : "border-[var(--rl-line)] bg-[var(--rl-surface)] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"}`}
                              >
                                <Star className={`h-3 w-3 ${q.progress?.starred ? "fill-amber-400" : ""}`} />
                              </button>
                              <button
                                type="button"
                                title={q.progress?.flagged ? "取消存疑标记" : "标记此题存疑"}
                                onClick={() => void submitAttemptForItem(q, (q.progress?.last_outcome as any) || "fuzzy", { flagged: !q.progress?.flagged })}
                                className={`border p-1 ${q.progress?.flagged ? "border-[var(--rl-warn)] bg-[var(--rl-warn-soft)] text-[var(--rl-warn)]" : "border-[var(--rl-line)] bg-[var(--rl-surface)] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"}`}
                              >
                                <Flag className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                title="删除此题"
                                onClick={() => void handleDeleteQuestion(q.id)}
                                className="border border-[var(--rl-line)] bg-[var(--rl-surface)] p-1 text-[var(--rl-muted)] hover:border-[var(--rl-danger)] hover:text-[var(--rl-danger)]"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>

                          <div className="text-[14px] leading-[1.7] text-[var(--rl-ink)]">
                            <RichNotePreview markdown={q.stem} />
                          </div>
                          {q.source_images && q.source_images.length > 0 ? (
                            <div className="mt-2.5 flex flex-wrap gap-2">
                              {q.source_images.map((rel) => (
                                <img
                                  key={rel}
                                  loading="lazy"
                                  alt="题干配图"
                                  src={qbankImgUrl(rel)}
                                  className="max-h-[240px] max-w-full border border-[var(--rl-line)] bg-white object-contain p-1"
                                />
                              ))}
                            </div>
                          ) : q.has_figure_ref && (!q.option_images || Object.keys(q.option_images).length === 0) ? (
                            <div className="mt-2 border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] px-2.5 py-1 font-mono-tech text-[10px] text-[var(--rl-warn)]">
                              FIG // 原 PDF 缺失此题配图
                            </div>
                          ) : null}

                          {q.type === "true_false" ? (
                            <div className="mt-3 grid grid-cols-2 gap-2">
                              {(
                                [
                                  ["T", "正确"],
                                  ["F", "错误"],
                                ] as const
                              ).map(([val, label]) => {
                                const expected = normalizeTrueFalse(q.answer);
                                const picked = normalizeTrueFalse(userAns) === val;
                                const isAns = isRevealed && expected === val;
                                const isWrongPick = isRevealed && picked && expected !== val;
                                return (
                                  <button
                                    key={val}
                                    type="button"
                                    onClick={() => setSheetAnswers((prev) => ({ ...prev, [q.id]: val }))}
                                    className={`flex items-center justify-center gap-2 border py-2.5 text-xs font-semibold transition-colors ${
                                      isAns
                                        ? "border-[var(--rl-ok)] bg-[var(--rl-ok-soft)] text-[var(--rl-ok)]"
                                        : isWrongPick
                                          ? "border-[var(--rl-danger)] bg-[var(--rl-danger-soft)] text-[var(--rl-danger)]"
                                          : picked
                                            ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                                            : "border-[var(--rl-line)] bg-[var(--rl-surface)] text-[var(--rl-ink)] hover:border-[var(--rl-accent)]/60"
                                    }`}
                                  >
                                    <span className="font-mono-tech text-[10px] opacity-70">[{val}]</span>
                                    {label}
                                  </button>
                                );
                              })}
                            </div>
                          ) : q.options.length > 0 ? (
                            <div className="mt-3 grid grid-cols-1 gap-1.5 md:grid-cols-2">
                              {q.options.map((opt, oi) => {
                                const letter = opt.trim().charAt(0).toUpperCase();
                                const isMulti = q.type === "multi_choice";
                                const expectedSet = isMulti ? extractOptionLetters(q.answer) : (q.answer || "").trim().charAt(0).toUpperCase();
                                const pickedSet = isMulti ? extractOptionLetters(userAns) : userAns;
                                const picked = pickedSet.includes(letter);
                                const isAns = isRevealed && expectedSet.includes(letter);
                                const isMissed = isRevealed && isMulti && !picked && expectedSet.includes(letter);
                                const isCorrectPick = isRevealed && picked && expectedSet.includes(letter);
                                const isWrongPick = isRevealed && picked && !expectedSet.includes(letter);
                                return (
                                  <button
                                    key={oi}
                                    type="button"
                                    onClick={() =>
                                      setSheetAnswers((prev) => ({
                                        ...prev,
                                        [q.id]: isMulti ? toggleMultiLetter(prev[q.id] || "", letter) : letter,
                                      }))
                                    }
                                    className={`flex items-start gap-2 border px-3 py-2 text-left text-[12.5px] transition-colors ${
                                      isMissed
                                        ? "border-[var(--rl-warn)] bg-[var(--rl-warn-soft)]"
                                        : isAns
                                          ? "border-[var(--rl-ok)] bg-[var(--rl-ok-soft)]"
                                          : isWrongPick
                                            ? "border-[var(--rl-danger)] bg-[var(--rl-danger-soft)]"
                                            : picked
                                              ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)]"
                                              : "border-[var(--rl-line)] bg-[var(--rl-surface)] hover:border-[var(--rl-accent)]/60"
                                    }`}
                                  >
                                    <span className="mt-0.5 shrink-0 font-mono-tech text-[10px] text-[var(--rl-muted)]">
                                      [{letter || oi + 1}]
                                    </span>
                                    <div className="min-w-0 flex-1 space-y-1.5">
                                      <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0 flex-1"><RichNotePreview markdown={opt} /></div>
                                        {isMissed && (
                                          <span className="shrink-0 border border-[var(--rl-warn-line)] bg-[var(--rl-surface)] px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold text-[var(--rl-warn)]">
                                            漏选
                                          </span>
                                        )}
                                        {isCorrectPick && (
                                          <span className="shrink-0 border border-[var(--rl-ok-line)] bg-[var(--rl-surface)] px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold text-[var(--rl-ok)]">
                                            已选对
                                          </span>
                                        )}
                                        {isWrongPick && (
                                          <span className="shrink-0 border border-[var(--rl-danger-line)] bg-[var(--rl-surface)] px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold text-[var(--rl-danger)]">
                                            误选
                                          </span>
                                        )}
                                      </div>
                                      {q.option_images?.[letter] && (
                                        <img
                                          loading="lazy"
                                          alt={`选项 ${letter} 配图`}
                                          src={qbankImgUrl(q.option_images[letter])}
                                          className="max-h-[160px] max-w-full border border-[var(--rl-line)] bg-white object-contain p-0.5"
                                        />
                                      )}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          ) : q.type === "fill_blank" ? (
                            <input
                              type="text"
                              value={userAns}
                              onChange={(e) => setSheetAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                              placeholder="填入填空答案..."
                              className="mt-3 h-9 w-full border border-[var(--rl-line)] bg-[var(--rl-surface)] px-3 text-[13px] focus:border-[var(--rl-accent)] focus:outline-none"
                            />
                          ) : (
                            <textarea
                              value={userAns}
                              onChange={(e) => setSheetAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                              placeholder={q.type === "calculation" ? "在此写下解题步骤或最终结果..." : "在此记录本题要点草稿..."}
                              className="mt-3 h-16 w-full resize-none border border-[var(--rl-line)] bg-[var(--rl-surface)] p-2.5 text-[12.5px] focus:border-[var(--rl-accent)] focus:outline-none"
                            />
                          )}

                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                            <button
                              type="button"
                              onClick={() => {
                                const next = !isRevealed;
                                setSheetRevealed((prev) => ({ ...prev, [q.id]: next }));
                                if (next && !practiceOnly && userAns.trim()) {
                                  const v = evaluateObjectiveAnswer(q, userAns);
                                  if (v !== null) {
                                    void submitAttemptForItem(q, v ? "mastered" : "wrong", { userAnswer: userAns, silent: true });
                                  }
                                }
                              }}
                              className="border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] px-2.5 py-1 text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                            >
                              {isRevealed ? "收起答案" : "核对答案"}
                            </button>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                title="标记不会并加入错题本"
                                onClick={() => void submitAttemptForItem(q, "wrong", { userAnswer: userAns })}
                                className="border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] px-2.5 py-1 font-medium text-[var(--rl-danger)] hover:bg-[var(--rl-danger)] hover:text-[var(--rl-danger-ink)]"
                              >
                                不会
                              </button>
                              <button
                                type="button"
                                title="标记模糊或瞎蒙答对"
                                onClick={() => void submitAttemptForItem(q, "fuzzy", { userAnswer: userAns })}
                                className="border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] px-2.5 py-1 font-medium text-[var(--rl-warn)] hover:bg-[var(--rl-warn)] hover:text-[var(--rl-signal-ink)]"
                              >
                                模糊
                              </button>
                              <button
                                type="button"
                                title="标记已掌握"
                                onClick={() => void submitAttemptForItem(q, "mastered", { userAnswer: userAns })}
                                className="border border-[var(--rl-ok-line)] bg-[var(--rl-ok-soft)] px-2.5 py-1 font-medium text-[var(--rl-ok)] hover:bg-[var(--rl-ok)] hover:text-[var(--rl-ok-ink)]"
                              >
                                掌握
                              </button>
                            </div>
                          </div>

                          <AnimatePresence initial={false}>
                          {isRevealed && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: "auto" }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.22, ease: EASE }}
                              className="mt-3 overflow-hidden border border-[var(--rl-line-strong)] border-l-[3px] border-l-[var(--rl-accent)] bg-[var(--rl-surface)] text-[12.5px]"
                            >
                              <div className="flex items-center justify-between border-b border-[var(--rl-line)] bg-[var(--rl-surface-soft)]/60 px-3 py-1.5 font-mono-tech text-[10px] font-bold text-[var(--rl-accent)]">
                                <span>ANSWER // 答案与解析</span>
                                {showTags && q.knowledge_tags?.length > 0 && (
                                  <span className="flex flex-wrap gap-1 font-normal">
                                    {q.knowledge_tags.map((t) => (
                                      <span key={t} className="border border-[var(--rl-accent)]/30 bg-[var(--rl-accent-soft)]/40 px-1.5 py-px text-[9px] text-[var(--rl-accent)]">
                                        {t}
                                      </span>
                                    ))}
                                  </span>
                                )}
                              </div>
                              <div className="space-y-2.5 p-3">
                                <div>
                                  <div className="mb-0.5 text-[10px] font-semibold text-[var(--rl-muted)]">参考答案</div>
                                  <div className="font-medium text-[var(--rl-ink)]">
                                    <RichNotePreview markdown={formatDisplayAnswer(q)} />
                                  </div>
                                </div>
                                <AnimatePresence initial={false}>
                                {showRubric && q.rubric?.length > 0 && (
                                  <motion.div
                                    initial={{ opacity: 0, height: 0 }}
                                    animate={{ opacity: 1, height: "auto" }}
                                    exit={{ opacity: 0, height: 0 }}
                                    transition={{ duration: 0.18, ease: EASE }}
                                    className="overflow-hidden border-t border-[var(--rl-line)] pt-2"
                                  >
                                    <div className="mb-1 text-[10px] font-semibold text-[var(--rl-muted)]">踩分点</div>
                                    <ul className="list-disc space-y-0.5 pl-4 text-xs text-[var(--rl-ink-2)]">
                                      {q.rubric.map((r, ri) => <li key={ri}>{r}</li>)}
                                    </ul>
                                  </motion.div>
                                )}
                                </AnimatePresence>
                                {q.explanation && (
                                  <div className="border-t border-[var(--rl-line)] pt-2">
                                    <div className="mb-1 text-[10px] font-semibold text-[var(--rl-muted)]">思路解析</div>
                                    <div className="text-xs leading-relaxed text-[var(--rl-ink-2)]">
                                      <RichNotePreview markdown={q.explanation} />
                                    </div>
                                  </div>
                                )}
                                {q.explanation_images && q.explanation_images.length > 0 && (
                                  <div className="flex flex-wrap gap-2 border-t border-[var(--rl-line)] pt-2">
                                    {q.explanation_images.map((rel) => (
                                      <img
                                        key={rel}
                                        loading="lazy"
                                        alt="解析配图"
                                        src={qbankImgUrl(rel)}
                                        className="max-h-[240px] max-w-full border border-[var(--rl-line)] bg-white object-contain p-1"
                                      />
                                    ))}
                                  </div>
                                )}
                              </div>
                            </motion.div>
                          )}
                          </AnimatePresence>
                        </motion.div>
                      );
                    })}
                    {totalSheetPages > 1 && (
                      <div className="flex items-center justify-center gap-3 py-3 text-xs">
                        <button
                          type="button"
                          disabled={safeSheetPage <= 0}
                          onClick={() => setSheetPage(Math.max(0, safeSheetPage - 1))}
                          className="border border-[var(--rl-line-strong)] bg-[var(--rl-field)] px-3 py-1.5 disabled:opacity-40"
                        >
                          上一页
                        </button>
                        <span className="font-mono-tech text-[11px] text-[var(--rl-muted)]">
                          PAGE {safeSheetPage + 1} / {totalSheetPages}
                        </span>
                        <button
                          type="button"
                          disabled={safeSheetPage >= totalSheetPages - 1}
                          onClick={() => setSheetPage(Math.min(totalSheetPages - 1, safeSheetPage + 1))}
                          className="border border-[var(--rl-line-strong)] bg-[var(--rl-field)] px-3 py-1.5 disabled:opacity-40"
                        >
                          下一页
                        </button>
                      </div>
                    )}
                  </div>
                </>
              );
            })()
          ) : !activeQuestion ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-xs text-[var(--rl-muted)]">
              <BookOpen className="h-7 w-7" />
              当前筛选条件下暂无题目
            </div>
          ) : (
            <>
              <div className="relative z-10 mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rl-line)] pb-2.5 text-[11px]">
                <motion.div
                  aria-hidden="true"
                  initial={false}
                  animate={{ scaleX: queueIds.length > 0 ? (cursor + 1) / queueIds.length : 0 }}
                  transition={{ duration: 0.32, ease: EASE }}
                  className="pointer-events-none absolute inset-x-0 bottom-[-1px] h-[2px] origin-left bg-[var(--rl-accent)]"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <RhineReticle size={20} />
                  <span className="rhine-breathe h-1.5 w-1.5 bg-[var(--rl-accent)]" />
                  <span className="bg-[var(--rl-signal)] px-2 py-0.5 font-mono-tech font-bold tabular-nums text-[var(--rl-signal-ink)]">
                    {String(cursor + 1).padStart(2, "0")} / {String(queueIds.length).padStart(2, "0")}
                  </span>
                  <span className={`border px-1.5 py-0.5 font-mono-tech font-semibold ${activeQuestion.source === "past_paper" ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]" : "border-[var(--rl-line)] text-[var(--rl-muted)]"}`}>
                    {activeQuestion.year ? `${activeQuestion.year} ` : ""}{SOURCE_LABEL[activeQuestion.source]}
                  </span>
                  <span className="border border-[var(--rl-line)] px-1.5 py-0.5">{TYPE_LABEL[activeQuestion.type]}</span>
                  {activeQuestion.source_ref && <span className="text-[var(--rl-muted)]">{activeQuestion.source_ref}</span>}
                  {activeQuestion.parent_ref && (
                    <span className="border border-[var(--rl-info-line)] bg-[var(--rl-info-soft)] px-1.5 py-0.5 text-[10px] text-[var(--rl-info)]">
                      衍生自：{activeQuestion.parent_ref}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {cheatsheetMarkdown && (
                    <button
                      type="button"
                      title="打开本课程公式与对比总表速查抽屉"
                      onClick={() => setCheatsheetOpen(true)}
                      className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-xs hover:border-[var(--rl-accent)]"
                    >
                      公式速查
                    </button>
                  )}
                  {sourceSession && (
                    <button
                      type="button"
                      title="跳转到此题对应的课堂笔记与 PPT 页面"
                      onClick={() => onOpenInWorkbench(sourceSession.session_dir, activeQuestion.slide_num ?? undefined)}
                      className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-xs hover:border-[var(--rl-accent)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> 溯源
                    </button>
                  )}
                  <button type="button" onClick={() => void handleGenerateBatch({ gen_mode: "variant", total_count: 2, difficulty: activeQuestion.difficulty, seed_qid: activeQuestion.id })} title="基于本题生成 2 道同考点变式题" className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-xs hover:border-[var(--rl-accent)]">
                    生成变式
                  </button>
                  <button type="button" onClick={() => void handleVerifyAnswer()} title="让 AI 独立重新核验本题答案" className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-xs hover:border-[var(--rl-accent)]">
                    <ShieldCheck className="h-3.5 w-3.5" /> 复核答案
                  </button>
                  <button type="button" onClick={() => { setEditingItem(activeQuestion); setEditModalOpen(true); }} title="编辑题干、答案与避坑心得 (E)" className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-xs hover:border-[var(--rl-accent)]">
                    <Edit3 className="h-3.5 w-3.5" /> 编辑
                  </button>
                  <button type="button" onClick={() => void submitAttempt((activeQuestion.progress?.last_outcome as any) || "fuzzy", { starred: !activeQuestion.progress?.starred, advance: false })} title="收藏重点题 (B)" className={`flex items-center gap-1 border px-2.5 py-1.5 text-xs ${activeQuestion.progress?.starred ? "border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] text-[var(--rl-warn)]" : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"}`}>
                    <Star className={`h-3.5 w-3.5 ${activeQuestion.progress?.starred ? "fill-amber-400" : ""}`} /> 收藏
                  </button>
                  <button type="button" onClick={() => void submitAttempt((activeQuestion.progress?.last_outcome as any) || "fuzzy", { flagged: !activeQuestion.progress?.flagged, advance: false })} title="标记存疑 (F)" className={`flex items-center gap-1 border px-2.5 py-1.5 text-xs ${activeQuestion.progress?.flagged ? "border-[var(--rl-warn)] bg-[var(--rl-warn-soft)] text-[var(--rl-warn)]" : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"}`}>
                    <Flag className="h-3.5 w-3.5" /> 存疑
                  </button>
                  <button type="button" onClick={() => void handleDeleteQuestion(activeQuestion.id)} title="删除本题" className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1.5 text-[var(--rl-muted)] hover:border-[var(--rl-danger)] hover:text-[var(--rl-danger)]">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <AnimatePresence mode="wait">
                <motion.div
                  key={activeQuestion.id}
                  initial={{ opacity: 0, x: 10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -10 }}
                  transition={{ duration: 0.18, ease: EASE }}
                  className="min-h-0 flex-1 overflow-y-auto pr-1"
                >
                {activeQuestion.has_figure_ref &&
                  (!activeQuestion.source_images || activeQuestion.source_images.length === 0) &&
                  (!activeQuestion.option_images || Object.keys(activeQuestion.option_images).length === 0) && (
                  <div className="mb-3 border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] px-3 py-1.5 font-mono-tech text-[11px] text-[var(--rl-warn)]">
                    FIG // 原 PDF 缺失此题配图（破图占位）
                  </div>
                )}
                <div
                  className={
                    activeQuestion.source_images && activeQuestion.source_images.length > 0 && showSourceImgs
                      ? "grid grid-cols-1 gap-4 lg:grid-cols-[minmax(260px,42%)_1fr] lg:items-start"
                      : ""
                  }
                >
                  {activeQuestion.source_images && activeQuestion.source_images.length > 0 && (
                    <div className={showSourceImgs ? "border border-[var(--rl-line)] bg-[var(--rl-surface)]/80 p-2" : "mb-3 border border-[var(--rl-accent)]/40 bg-[var(--rl-accent-soft)]/25 p-2"}>
                      <button
                        type="button"
                        onClick={() => setShowSourceImgs((v) => !v)}
                        className="flex w-full items-center justify-between font-mono-tech text-[10px] font-semibold text-[var(--rl-accent)]"
                      >
                        <span>FIG // 题干配图（{activeQuestion.source_images.length} 张）</span>
                        <span className="font-normal">{showSourceImgs ? "收起" : "展开"}</span>
                      </button>
                      {showSourceImgs && (
                        <div className="mt-2 space-y-2">
                          {activeQuestion.source_images.map((rel) => (
                            <img
                              key={rel}
                              loading="lazy"
                              alt="题干配图"
                              src={qbankImgUrl(rel)}
                              className="max-h-[420px] w-full border border-[var(--rl-line)] bg-white object-contain p-1"
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-[15px] leading-[1.75] text-[var(--rl-ink)]">
                      <RichNotePreview markdown={activeQuestion.stem} />
                    </div>

                {activeQuestion.type === "true_false" ? (
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    {(
                      [
                        ["T", "正确", "1"],
                        ["F", "错误", "2"],
                      ] as const
                    ).map(([val, label, keyHint]) => {
                      const expected = normalizeTrueFalse(activeQuestion.answer);
                      const picked = normalizeTrueFalse(selectedOption) === val;
                      const isAns = revealed && expected === val;
                      const isWrongPick = revealed && picked && expected !== val;
                      return (
                        <motion.button
                          key={val}
                          type="button"
                          whileTap={{ scale: 0.985 }}
                          onClick={() => handlePickTrueFalse(val)}
                          className={`flex items-center justify-center gap-2 border px-4 py-3.5 text-sm font-semibold transition-colors ${
                            isAns
                              ? "border-[var(--rl-ok)] bg-[var(--rl-ok-soft)] text-[var(--rl-ok)]"
                              : isWrongPick
                                ? "border-[var(--rl-danger)] bg-[var(--rl-danger-soft)] text-[var(--rl-danger)]"
                                : picked
                                  ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                                  : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
                          }`}
                        >
                          <span className="font-mono-tech text-[11px] text-[var(--rl-muted)]">[{keyHint}]</span>
                          {label}
                        </motion.button>
                      );
                    })}
                  </div>
                ) : activeQuestion.options.length > 0 ? (
                  <div className="mt-4 space-y-2">
                    {activeQuestion.type === "multi_choice" && !revealed && (
                      <div className="text-[11px] text-[var(--rl-muted)]">
                        本题为多选题，可勾选多个选项后点击「确认答案」核对。
                      </div>
                    )}
                    {activeQuestion.options.map((opt, idx) => {
                      const letter = opt.trim().charAt(0).toUpperCase();
                      const isMulti = activeQuestion.type === "multi_choice";
                      const picked = isMulti ? extractOptionLetters(selectedOption).includes(letter) : selectedOption === letter;
                      const expectedSet = isMulti ? extractOptionLetters(activeQuestion.answer) : (activeQuestion.answer || "").trim().charAt(0).toUpperCase();
                      const isAns = revealed && expectedSet.includes(letter);
                      const isMissed = revealed && isMulti && !picked && expectedSet.includes(letter);
                      const isCorrectPick = revealed && picked && expectedSet.includes(letter);
                      const isWrongPick = revealed && picked && !expectedSet.includes(letter);
                      return (
                        <motion.button
                          key={idx}
                          type="button"
                          whileTap={{ scale: 0.988 }}
                          onClick={() => handlePickOption(opt)}
                          className={`flex w-full items-start gap-2.5 border px-3.5 py-2.5 text-left text-[13.5px] transition-colors ${
                            isMissed
                              ? "border-[var(--rl-warn)] bg-[var(--rl-warn-soft)]"
                              : isAns
                                ? "border-[var(--rl-ok)] bg-[var(--rl-ok-soft)]"
                                : isWrongPick
                                  ? "border-[var(--rl-danger)] bg-[var(--rl-danger-soft)]"
                                  : picked
                                    ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)]"
                                    : "border-[var(--rl-line)] bg-[var(--rl-field)] hover:border-[var(--rl-accent)]"
                          }`}
                        >
                          <span className="mt-0.5 shrink-0 font-mono-tech text-[11px] text-[var(--rl-muted)]">[{idx + 1}]</span>
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1"><RichNotePreview markdown={opt} /></div>
                              {isMissed && (
                                <span className="shrink-0 border border-[var(--rl-warn-line)] bg-[var(--rl-surface)] px-2 py-0.5 font-mono-tech text-[10px] font-semibold text-[var(--rl-warn)]">
                                  漏选
                                </span>
                              )}
                              {isCorrectPick && (
                                <span className="shrink-0 border border-[var(--rl-ok-line)] bg-[var(--rl-surface)] px-2 py-0.5 font-mono-tech text-[10px] font-semibold text-[var(--rl-ok)]">
                                  已选对
                                </span>
                              )}
                              {isWrongPick && (
                                <span className="shrink-0 border border-[var(--rl-danger-line)] bg-[var(--rl-surface)] px-2 py-0.5 font-mono-tech text-[10px] font-semibold text-[var(--rl-danger)]">
                                  误选
                                </span>
                              )}
                            </div>
                            {activeQuestion.option_images?.[letter] && (
                              <img
                                loading="lazy"
                                alt={`选项 ${letter} 配图`}
                                src={qbankImgUrl(activeQuestion.option_images[letter])}
                                className="max-h-[180px] max-w-full border border-[var(--rl-line)] bg-white object-contain p-1"
                              />
                            )}
                          </div>
                        </motion.button>
                      );
                    })}
                    {activeQuestion.type === "multi_choice" && !revealed && (
                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          disabled={!selectedOption}
                          onClick={handleConfirmMultiChoice}
                          className="bg-[var(--rl-signal)] px-4 py-1.5 text-xs font-semibold text-[var(--rl-signal-ink)] hover:bg-[var(--rl-accent)] disabled:opacity-45"
                        >
                          确认答案（已选：{selectedOption || "无"}）
                        </button>
                      </div>
                    )}
                  </div>
                ) : activeQuestion.type === "fill_blank" ? (
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={draftAnswer}
                      onChange={(e) => setDraftAnswer(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          setRevealed(true);
                          const v = evaluateObjectiveAnswer(activeQuestion, draftAnswer);
                          if (v === true) {
                            if (!practiceOnly) {
                              void submitAttemptForItem(activeQuestion, "mastered", { userAnswer: draftAnswer, silent: true });
                            }
                            onNotifyInfo("OK // 填空匹配正确已记录");
                          } else if (v === false) {
                            if (!practiceOnly) {
                              void submitAttemptForItem(activeQuestion, "wrong", { userAnswer: draftAnswer, silent: true });
                            }
                            setShowRootCauseBar(true);
                          }
                        }
                      }}
                      placeholder="输入填空答案，按 Enter 核对..."
                      className="h-10 min-w-[220px] flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 text-[13.5px] focus:border-[var(--rl-accent)] focus:outline-none"
                    />
                    <button
                      type="button"
                      title="由 AI 判断等价表达（如 1/2 与 0.5）"
                      disabled={Boolean(busyText) || !draftAnswer.trim()}
                      onClick={() => void handleGradeAnswer()}
                      className="flex h-10 items-center gap-1 border border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)] px-3 text-[11px] font-semibold text-[var(--rl-accent)] disabled:opacity-45"
                    >
                      <Sparkles className="h-3 w-3" /> AI 核对
                    </button>
                  </div>
                ) : (
                  <div className="mt-4 space-y-2">
                    <textarea
                      value={draftAnswer}
                      onChange={(e) => setDraftAnswer(e.target.value)}
                      placeholder={activeQuestion.type === "calculation" ? "先写下解题步骤或公式推导，再按空格揭晓答案或点「AI 踩分点批改」..." : "先写下作答草稿/思路（自动回忆），再按空格揭晓答案或点「AI 批改」..."}
                      className="h-24 w-full resize-none border border-[var(--rl-line)] bg-[var(--rl-field)] p-3 text-[13.5px] focus:border-[var(--rl-accent)] focus:outline-none"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        title="由 AI 根据本题参考答案与踩分点批改你的草稿"
                        disabled={Boolean(busyText) || !draftAnswer.trim()}
                        onClick={() => void handleGradeAnswer()}
                        className="flex items-center gap-1 border border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--rl-accent)] disabled:opacity-45"
                      >
                        <Sparkles className="h-3 w-3" /> AI 踩分点批改
                      </button>
                    </div>
                  </div>
                )}
                  </div>
                </div>

                {verifyResult && (
                  <div className={`mt-3 border p-2.5 text-xs ${verifyResult.is_correct ? "border-[var(--rl-ok-line)] bg-[var(--rl-ok-soft)] text-[var(--rl-ok)]" : "border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] text-[var(--rl-warn)]"}`}>
                    <strong>{verifyResult.is_correct ? "复核一致：" : "建议复查："}</strong>{verifyResult.reason}（复核答案：{verifyResult.suggested_answer}）
                  </div>
                )}

                {gradeResult && (
                  <div className="mt-3 border border-[var(--rl-ok-line)] bg-[var(--rl-ok-soft)] p-3 text-[13px]">
                    <div className="mb-1 flex items-center justify-between font-mono-tech text-[11px] font-bold text-[var(--rl-ok)]">
                      <span>AI GRADE // {gradeResult.score} / 100</span>
                      <button type="button" onClick={() => void submitAttempt(gradeResult.verdict, { advance: false })} className="border border-[var(--rl-ok-line)] px-2 py-0.5 text-[10px]">按评分标状态</button>
                    </div>
                    {gradeResult.hit_points?.length > 0 && <div className="text-[var(--rl-ok)]">答对：{gradeResult.hit_points.join("；")}</div>}
                    {gradeResult.missing_points?.length > 0 && <div className="text-[var(--rl-warn)]">漏答：{gradeResult.missing_points.join("；")}</div>}
                    {gradeResult.feedback && <div className="mt-1 text-[var(--rl-ink-2)]">{gradeResult.feedback}</div>}
                  </div>
                )}

                <AnimatePresence>
                {revealed && (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={{ duration: 0.22, ease: EASE }}
                    className="mt-6 overflow-hidden border border-[var(--rl-line-strong)] border-l-[3px] border-l-[var(--rl-accent)] bg-[var(--rl-field)]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rl-line)] bg-[var(--rl-surface-soft)]/70 px-4 py-2">
                      <span className="font-mono-tech text-[11px] font-bold text-[var(--rl-accent)]">ANSWER // 答案与解析</span>
                      <div className="flex items-center gap-1.5 text-[10px]">
                        <button
                          type="button"
                          title="显示或隐藏考点标签（关闭可防止刷题时剧透）"
                          onClick={() => setShowTags((v) => !v)}
                          className={`border px-2 py-0.5 transition-colors ${showTags ? "border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)]/50 text-[var(--rl-accent)]" : "border-[var(--rl-line)] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"}`}
                        >
                          {showTags ? "隐藏考点" : "显示考点"}
                        </button>
                        <button
                          type="button"
                          title="显示或隐藏踩分点细则"
                          onClick={() => setShowRubric((v) => !v)}
                          className={`border px-2 py-0.5 transition-colors ${showRubric ? "border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)]/50 text-[var(--rl-accent)]" : "border-[var(--rl-line)] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"}`}
                        >
                          {showRubric ? "隐藏踩分点" : "显示踩分点"}
                        </button>
                      </div>
                    </div>
                    <div className="space-y-3 p-4">
                      <div>
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--rl-muted)]">参考答案</div>
                        <div className="text-[14px] font-medium text-[var(--rl-ink)]">
                          <RichNotePreview markdown={formatDisplayAnswer(activeQuestion)} />
                        </div>
                      </div>
                      <AnimatePresence initial={false}>
                      {showTags && activeQuestion.knowledge_tags?.length > 0 && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.18, ease: EASE }}
                          className="overflow-hidden border-t border-[var(--rl-line)] pt-2.5"
                        >
                          <div className="mb-1.5 text-[10px] font-semibold text-[var(--rl-muted)]">考点标签</div>
                          <div className="flex flex-wrap gap-1.5">
                            {activeQuestion.knowledge_tags.map((t) => (
                              <span key={t} className="border border-[var(--rl-accent)]/35 bg-[var(--rl-accent-soft)]/35 px-2 py-0.5 text-[11px] text-[var(--rl-accent)]">
                                {t}
                              </span>
                            ))}
                          </div>
                        </motion.div>
                      )}
                      </AnimatePresence>
                      <AnimatePresence initial={false}>
                      {showRubric && activeQuestion.rubric?.length > 0 && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.18, ease: EASE }}
                          className="overflow-hidden border-t border-[var(--rl-line)] pt-2.5"
                        >
                          <div className="mb-1.5 text-[10px] font-semibold text-[var(--rl-muted)]">踩分点</div>
                          <ul className="list-disc space-y-1 pl-5 text-[13px] text-[var(--rl-ink-2)]">
                            {activeQuestion.rubric.map((r, i) => <li key={i}>{r}</li>)}
                          </ul>
                        </motion.div>
                      )}
                      </AnimatePresence>
                      {activeQuestion.explanation && (
                        <div className="border-t border-[var(--rl-line)] pt-2.5">
                          <div className="mb-1.5 text-[10px] font-semibold text-[var(--rl-muted)]">思路解析</div>
                          <div className="text-[13px] leading-relaxed text-[var(--rl-ink-2)]">
                            <RichNotePreview markdown={activeQuestion.explanation} />
                          </div>
                        </div>
                      )}
                      {activeQuestion.explanation_images && activeQuestion.explanation_images.length > 0 && (
                        <div className="flex flex-wrap gap-2 border-t border-[var(--rl-line)] pt-2.5">
                          {activeQuestion.explanation_images.map((rel) => (
                            <img
                              key={rel}
                              loading="lazy"
                              alt="解析配图"
                              src={qbankImgUrl(rel)}
                              className="max-h-[300px] max-w-full border border-[var(--rl-line)] bg-white object-contain p-1"
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}
                </AnimatePresence>

                {showRootCauseBar && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18, ease: EASE }}
                    className="mt-3 flex flex-wrap items-center gap-2 border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] px-3 py-2 text-[11px]"
                  >
                    <span className="font-mono-tech font-semibold text-[var(--rl-warn)]">DIAG // 错因：</span>
                    {ROOT_CAUSES.map((rc) => (
                      <button key={rc} type="button" onClick={() => { setShowRootCauseBar(false); void submitAttempt("wrong", { rootCause: rc, advance: false }); onNotifyInfo(`TAGGED // ${rc}`); }} className="border border-[var(--rl-warn-line)] bg-[var(--rl-surface)] px-2.5 py-0.5 transition-colors hover:border-[var(--rl-warn)]">
                        {rc}
                      </button>
                    ))}
                  </motion.div>
                )}
                </motion.div>
              </AnimatePresence>

              <div className="mt-3 space-y-2 border-t border-[var(--rl-line)] pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-2">
                    <button type="button" title="切换到上一题 (←)" disabled={cursor <= 0} onClick={() => { setCursor((c) => Math.max(0, c - 1)); resetCardUi(); }} className="flex items-center gap-1 border border-[var(--rl-line-strong)] bg-[var(--rl-field)] px-3.5 py-2 text-xs font-medium disabled:opacity-40"><ChevronLeft className="h-4 w-4" /> 上一题</button>
                    <button type="button" title="切换到下一题 (→)" disabled={cursor >= queueIds.length - 1} onClick={() => { setCursor((c) => Math.min(queueIds.length - 1, c + 1)); resetCardUi(); }} className="flex items-center gap-1 border border-[var(--rl-line-strong)] bg-[var(--rl-field)] px-3.5 py-2 text-xs font-medium disabled:opacity-40">下一题 <ChevronRight className="h-4 w-4" /></button>
                  </div>
                  {!revealed ? (
                    <button type="button" title="揭晓参考答案与解析 (Space)" onClick={() => setRevealed(true)} className="bg-[var(--rl-signal)] px-6 py-2 text-xs font-semibold text-[var(--rl-signal-ink)] hover:bg-[var(--rl-accent)]">显示答案 (Space)</button>
                  ) : (
                    <div className="flex gap-2">
                      <button type="button" title="标记不会：排入本轮末尾再练并同步错题本 (A)" onClick={() => void submitAttempt("wrong", { advance: true })} className="border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] px-4 py-2 text-xs font-semibold text-[var(--rl-danger)] hover:bg-[var(--rl-danger)] hover:text-[var(--rl-danger-ink)]">不会 (A)</button>
                      <button type="button" title="标记模糊或猜对：降低掌握度，考前优先复查 (S)" onClick={() => void submitAttempt("fuzzy", { advance: true })} className="flex items-center gap-1 border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] px-4 py-2 text-xs font-semibold text-[var(--rl-warn)] hover:bg-[var(--rl-warn)] hover:text-[var(--rl-signal-ink)]"><HelpCircle className="h-3.5 w-3.5" />{activeQuestion.options.length > 0 ? "猜对/模糊 (S)" : "模糊 (S)"}</button>
                      <button type="button" title="标记已掌握：按考前记忆曲线延后复习 (D)" onClick={() => void submitAttempt("mastered", { advance: true })} className="border border-[var(--rl-ok-line)] bg-[var(--rl-ok-soft)] px-4 py-2 text-xs font-semibold text-[var(--rl-ok)] hover:bg-[var(--rl-ok)] hover:text-[var(--rl-ok-ink)]">掌握 (D)</button>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2 text-[10px] text-[var(--rl-muted)]">
                  <span className="inline-flex items-center gap-1"><Kbd>1-4</Kbd> 选项</span>
                  <span className="inline-flex items-center gap-1"><Kbd>Space</Kbd> 答案</span>
                  <span className="inline-flex items-center gap-1"><Kbd>A</Kbd><Kbd>S</Kbd><Kbd>D</Kbd> 自评</span>
                  <span className="inline-flex items-center gap-1"><Kbd>B</Kbd> 收藏</span>
                  <span className="inline-flex items-center gap-1"><Kbd>F</Kbd> 存疑</span>
                  <span className="inline-flex items-center gap-1"><Kbd>E</Kbd> 编辑</span>
                  <span className="inline-flex items-center gap-1"><Kbd>←</Kbd><Kbd>→</Kbd> 切题</span>
                </div>
              </div>
            </>
          )}
        </RhinePanelFrame>
      </div>

      {/* Modals */}
      <QuestionGenModal open={genModalOpen} courseName={courseName} sessions={sessions} busyText={busyText} onClose={() => setGenModalOpen(false)} onSubmit={(p) => handleGenerateBatch(p)} />
      <QuestionEditModal open={editModalOpen} initial={editingItem} busy={Boolean(busyText)} onClose={() => { setEditModalOpen(false); setEditingItem(null); }} onSave={handleSaveQuestion} />

      {renderImportPaperModal()}

      <AnimatePresence>
      {cheatsheetOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex justify-end bg-[var(--rl-overlay)] backdrop-blur-[2px]"
          onClick={() => setCheatsheetOpen(false)}
        >
          <motion.div
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ duration: 0.24, ease: EASE }}
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-2xl flex-col border-l border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-5 rl-modal-shadow"
          >
            <div className="mb-3 flex items-center justify-between border-b border-[var(--rl-line)] pb-2">
              <span className="font-mono-tech text-xs font-bold text-[var(--rl-accent)]">CHEATSHEET // 公式速查</span>
              <button onClick={() => setCheatsheetOpen(false)}><X className="h-4 w-4" /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto"><RichNotePreview markdown={cheatsheetMarkdown} /></div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      <AnimatePresence>
      {analyticsOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--rl-overlay)] p-4 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.22, ease: EASE }}
            className="max-h-[85vh] w-full max-w-2xl overflow-y-auto border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-5 rl-modal-shadow text-xs"
          >
            <div className="mb-3 flex items-center justify-between border-b border-[var(--rl-line)] pb-2">
              <span className="font-mono-tech font-bold text-[var(--rl-accent)]">OVERVIEW // 复习诊断概览</span>
              <button onClick={() => setAnalyticsOpen(false)}><X className="h-4 w-4" /></button>
            </div>
            {!analyticsData ? (
              <div className="py-8 text-center text-[var(--rl-muted)]">正在计算...</div>
            ) : (
              <div className="space-y-4">
                <div>
                  <div className="mb-1.5 font-semibold text-[var(--rl-danger)]">最高优先级：高频但不会 / 模糊</div>
                  {analyticsData.high_freq_weak?.length === 0 ? <div className="text-[var(--rl-muted)]">暂无明显高频薄弱考点</div> : (
                    <div className="flex flex-wrap gap-1.5">
                      {analyticsData.high_freq_weak.map((t: any) => (
                        <span key={t.tag} className="border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] px-2 py-0.5 text-[var(--rl-danger)]">
                          {t.tag}（真题{t.past_freq}次 · 错{t.weak_count}题）
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <div className="mb-1.5 font-semibold">错因统计</div>
                  {analyticsData.root_causes?.length === 0 ? <div className="text-[var(--rl-muted)]">暂无错因标记</div> : (
                    <div className="flex flex-wrap gap-2">
                      {analyticsData.root_causes.map((r: any) => (
                        <span key={r.label} className="border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] px-2 py-0.5 text-[var(--rl-warn)]">{r.label}: {r.count}</span>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <div className="mb-1.5 font-semibold">章节掌握进度</div>
                  <div className="space-y-1.5">
                    {(analyticsData.session_progress || []).map((s: any) => {
                      const pct = s.total > 0 ? Math.round((s.mastered / s.total) * 100) : 0;
                      return (
                        <div key={s.session_folder} className="border border-[var(--rl-line)] p-2">
                          <div className="mb-1 flex justify-between"><span>{s.session_folder}</span><span className="font-mono-tech">{s.mastered}/{s.total} ({pct}%)</span></div>
                          <div className="h-1.5 w-full overflow-hidden bg-[var(--rl-line)]">
                            <motion.div
                              initial={{ width: 0 }}
                              animate={{ width: `${pct}%` }}
                              transition={{ duration: 0.42, ease: EASE }}
                              className="h-full bg-[var(--rl-ok)]"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      <AnimatePresence>
      {auditOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--rl-overlay)] p-4 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.22, ease: EASE }}
            className="max-h-[85vh] w-full max-w-2xl overflow-y-auto border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-5 rl-modal-shadow text-xs"
          >
            <div className="mb-3 flex items-center justify-between border-b border-[var(--rl-line)] pb-2">
              <span className="font-mono-tech font-bold text-[var(--rl-accent)]">AUDIT // 题库体检</span>
              <button onClick={() => setAuditOpen(false)}><X className="h-4 w-4" /></button>
            </div>
            {!auditData ? <div className="py-8 text-center">扫描中...</div> : (
              <div className="space-y-3">
                <div>缺答案题：<strong>{auditData.missing_answer?.length ?? 0}</strong> 题</div>
                <div>含图/表提示题：<strong>{auditData.figure_refs?.length ?? 0}</strong> 题</div>
                <div>疑似高度重复对：<strong>{auditData.duplicate_pairs?.length ?? 0}</strong> 组</div>
                {auditData.duplicate_pairs?.map((p: any, i: number) => (
                  <div key={i} className="border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] p-2">
                    <div>A: {p.stem_a}...</div>
                    <div>B: {p.stem_b}...</div>
                    <button type="button" onClick={() => void handleDeleteQuestion(p.id_b).then(() => openAudit())} className="mt-1 text-[var(--rl-danger)] hover:underline">删除重复项 B</button>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      <AnimatePresence>
      {mockModalOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--rl-overlay)] p-4 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.22, ease: EASE }}
            className="w-full max-w-md border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-5 rl-modal-shadow text-xs"
          >
            <div className="mb-3 flex items-center justify-between border-b border-[var(--rl-line)] pb-2">
              <span className="font-mono-tech font-bold">MOCK // 限时模考组卷</span>
              <button onClick={() => setMockModalOpen(false)}><X className="h-4 w-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="mb-1 block text-[var(--rl-muted)]">抽题范围</label><RhineSelect value={mockSource} onChange={(v) => setMockSource(v as any)} options={[{ value: "mixed", label: "全题库混合" }, { value: "past_only", label: "仅往年真题" }, { value: "weak_only", label: "仅错题/模糊" }]} /></div>
              <div><label className="mb-1 block text-[var(--rl-muted)]">题量</label><input type="number" min={1} max={100} value={mockCount} onChange={(e) => setMockCount(Number(e.target.value) || 10)} className="w-full border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1.5" /></div>
              <div><label className="mb-1 block text-[var(--rl-muted)]">限时(分钟)</label><input type="number" min={5} max={240} value={mockMinutes} onChange={(e) => setMockMinutes(Number(e.target.value) || 60)} className="w-full border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1.5" /></div>
              <div><label className="mb-1 block text-[var(--rl-muted)]">限定年份</label><RhineSelect value={mockYear} onChange={setMockYear} options={[{ value: "", label: "不限年份" }, ...(blueprint?.years ?? []).map((y) => ({ value: y, label: `${y} 年` }))]} /></div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setMockModalOpen(false)} className="border border-[var(--rl-line)] px-3 py-1.5">取消</button>
              <button type="button" onClick={() => void handleStartMockExam()} className="bg-[var(--rl-signal)] px-4 py-1.5 font-semibold text-[var(--rl-signal-ink)]">进入考场</button>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      <AnimatePresence>
      {examSession && (() => {
        const curQ = examSession.questions[examSession.idx];
        const mm = String(Math.floor(examSession.remainingSec / 60)).padStart(2, "0");
        const ss = String(examSession.remainingSec % 60).padStart(2, "0");
        return (
          <motion.div
            initial={{ opacity: 0, scale: 0.99 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.99 }}
            transition={{ duration: 0.22, ease: EASE }}
            className="fixed inset-0 z-50 flex flex-col bg-[var(--rl-bg)] text-[var(--rl-ink)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--rl-line)] bg-[var(--rl-surface)] px-5 py-3">
              <span className="font-mono-tech text-xs font-bold text-[var(--rl-accent)]">EXAM // {examSession.title}</span>
              <div className="flex items-center gap-2">
                {!examSession.submitted && (
                  <>
                    <button type="button" onClick={() => setExamSession((p) => (p ? { ...p, hideTimer: !p.hideTimer } : p))} className="border border-[var(--rl-line)] px-2.5 py-1 font-mono-tech text-xs tabular-nums">{examSession.hideTimer ? "显示计时" : `${mm}:${ss}`}</button>
                    <button type="button" onClick={() => setExamSession((p) => (p ? { ...p, submitted: true } : p))} className="bg-[var(--rl-signal)] px-3.5 py-1 text-xs font-semibold text-[var(--rl-signal-ink)]">交卷</button>
                  </>
                )}
                <button type="button" onClick={() => setExamSession(null)} className="border border-[var(--rl-line)] px-2.5 py-1 text-xs">退出</button>
              </div>
            </div>
            {examSession.submitted ? (() => {
              let objTotal = 0;
              let objRight = 0;
              for (const q of examSession.questions) {
                const isObj = q.type === "true_false" || q.options.length > 0 || q.type === "fill_blank";
                if (isObj) {
                  const v = evaluateObjectiveAnswer(q, examSession.answers[q.id] || "");
                  if (v !== null) {
                    objTotal += 1;
                    if (v) objRight += 1;
                  } else if (q.type === "true_false" || q.options.length > 0) {
                    objTotal += 1;
                  }
                }
              }
              return (
                <div className="mx-auto min-h-0 w-full max-w-4xl flex-1 space-y-3 overflow-y-auto p-6">
                  {objTotal > 0 && (
                    <div className="flex items-center justify-between border border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)]/30 px-4 py-3 text-xs">
                      <span className="font-mono-tech font-bold text-[var(--rl-accent)]">RESULT // 客观题得分</span>
                      <span className="font-mono-tech text-sm font-bold tabular-nums text-[var(--rl-ink)]">
                        {objRight} / {objTotal}（正确率 {Math.round((objRight / objTotal) * 100)}%）
                      </span>
                    </div>
                  )}
                  {examSession.questions.map((q, i) => {
                    const rawUser = examSession.answers[q.id] || "";
                    const displayUser = q.type === "true_false" ? (normalizeTrueFalse(rawUser) === "T" ? "正确" : normalizeTrueFalse(rawUser) === "F" ? "错误" : "未答") : (rawUser || "未答");
                    const verdict = evaluateObjectiveAnswer(q, rawUser);
                    return (
                      <RhinePanelFrame key={q.id} className="p-4 text-sm">
                        <div className="mb-1.5 flex items-center justify-between font-mono-tech text-[11px] text-[var(--rl-muted)]">
                          <span>第 {i + 1} 题 · {TYPE_LABEL[q.type]} · 你的作答：{displayUser}</span>
                          {verdict !== null && (
                            <span className={verdict ? "font-bold text-[var(--rl-ok)]" : "font-bold text-[var(--rl-danger)]"}>
                              {verdict ? "正确" : "错误"}
                            </span>
                          )}
                        </div>
                        <RichNotePreview markdown={q.stem} />
                        <div className="mt-2.5 border-t border-[var(--rl-line)] pt-2 text-xs text-[var(--rl-ok)]">
                          参考答案：{formatDisplayAnswer(q)}
                        </div>
                        {q.explanation && (
                          <div className="mt-1.5 text-xs text-[var(--rl-ink-2)]">
                            <RichNotePreview markdown={q.explanation} />
                          </div>
                        )}
                      </RhinePanelFrame>
                    );
                  })}
                </div>
              );
            })() : curQ && (
              <div className="flex min-h-0 flex-1 overflow-hidden">
                <aside className="w-52 shrink-0 overflow-y-auto border-r border-[var(--rl-line)] bg-[var(--rl-surface)] p-4">
                  <div className="grid grid-cols-5 gap-1.5">
                    {examSession.questions.map((q, i) => (
                      <button key={q.id} type="button" onClick={() => setExamSession((p) => (p ? { ...p, idx: i } : p))} className={`h-8 border font-mono-tech text-xs ${i === examSession.idx ? "border-[var(--rl-accent)] bg-[var(--rl-accent)] text-[var(--rl-signal-ink)]" : examSession.flags[q.id] ? "border-[var(--rl-warn)] text-[var(--rl-warn)]" : examSession.answers[q.id] ? "border-[var(--rl-ok)] text-[var(--rl-ok)]" : "border-[var(--rl-line)]"}`}>{i + 1}</button>
                    ))}
                  </div>
                </aside>
                <main className="mx-auto flex min-h-0 max-w-3xl flex-1 flex-col gap-4 overflow-y-auto p-6">
                  <div className="flex justify-between text-xs font-bold">
                    <span>第 {examSession.idx + 1} / {examSession.questions.length} 题（{TYPE_LABEL[curQ.type]}）</span>
                    <button type="button" onClick={() => setExamSession((p) => (p ? { ...p, flags: { ...p.flags, [curQ.id]: !p.flags[curQ.id] } } : p))} className="border border-[var(--rl-warn-line)] px-2 py-0.5 text-[var(--rl-warn)]">标记存疑</button>
                  </div>
                  <RichNotePreview markdown={curQ.stem} />
                  {curQ.type === "true_false" ? (
                    <div className="grid grid-cols-2 gap-3">
                      {([["T", "正确"], ["F", "错误"]] as const).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setExamSession((p) => (p ? { ...p, answers: { ...p.answers, [curQ.id]: val } } : p))}
                          className={`border py-3.5 text-sm font-semibold ${examSession.answers[curQ.id] === val ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]" : "border-[var(--rl-line)]"}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  ) : curQ.options.length > 0 ? curQ.options.map((opt, idx) => {
                    const letter = opt.trim().charAt(0).toUpperCase();
                    const picked = curQ.type === "multi_choice"
                      ? extractOptionLetters(examSession.answers[curQ.id] || "").includes(letter)
                      : examSession.answers[curQ.id] === letter;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setExamSession((p) => (p ? {
                          ...p,
                          answers: {
                            ...p.answers,
                            [curQ.id]: curQ.type === "multi_choice" ? toggleMultiLetter(p.answers[curQ.id] || "", letter) : letter,
                          },
                        } : p))}
                        className={`border p-3 text-left text-sm ${picked ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)]" : "border-[var(--rl-line)]"}`}
                      >
                        <RichNotePreview markdown={opt} />
                      </button>
                    );
                  }) : curQ.type === "fill_blank" ? (
                    <input
                      type="text"
                      value={examSession.answers[curQ.id] || ""}
                      onChange={(e) => setExamSession((p) => (p ? { ...p, answers: { ...p.answers, [curQ.id]: e.target.value } } : p))}
                      placeholder="输入填空答案..."
                      className="h-11 w-full border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 text-sm"
                    />
                  ) : (
                    <textarea value={examSession.answers[curQ.id] || ""} onChange={(e) => setExamSession((p) => (p ? { ...p, answers: { ...p.answers, [curQ.id]: e.target.value } } : p))} className="h-40 w-full border border-[var(--rl-line)] bg-[var(--rl-field)] p-3 text-sm" />
                  )}
                  <div className="mt-auto flex justify-between border-t border-[var(--rl-line)] pt-4">
                    <button type="button" disabled={examSession.idx <= 0} onClick={() => setExamSession((p) => (p ? { ...p, idx: p.idx - 1 } : p))} className="border border-[var(--rl-line)] px-4 py-1.5 text-xs disabled:opacity-40">上一题</button>
                    <button type="button" disabled={examSession.idx >= examSession.questions.length - 1} onClick={() => setExamSession((p) => (p ? { ...p, idx: p.idx + 1 } : p))} className="bg-[var(--rl-signal)] px-4 py-1.5 text-xs font-semibold text-[var(--rl-signal-ink)] disabled:opacity-40">下一题</button>
                  </div>
                </main>
              </div>
            )}
          </motion.div>
        );
      })()}
      </AnimatePresence>
    </div>
  );
};
