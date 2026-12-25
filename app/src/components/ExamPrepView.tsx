import React, { Suspense, lazy, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BookMarked,
  BookOpenCheck,
  CalendarClock,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileDown,
  FileText,
  Layers,
  ListChecks,
  PenLine,
  Printer,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Star,
  Upload,
  X,
} from "lucide-react";
import { RhinePanelFrame, RhineSelect } from "./RhineDecorations";
import { RichNotePreview } from "./RichNotePreview";
import { TechTooltip } from "./TechTooltip";
import { parseStructuredReview } from "../lib/examPrepParser";
import type { BannerTone, ExamPrepOverview, ExamPrepSessionItem } from "../store/storeHelpers";

const QuestionBankPanel = lazy(() =>
  import("./examPrep/QuestionBankPanel").then((m) => ({ default: m.QuestionBankPanel }))
);
const FavoriteSlidesPanel = lazy(() =>
  import("./examPrep/FavoriteSlidesPanel").then((m) => ({ default: m.FavoriteSlidesPanel }))
);

interface ExamPrepViewProps {
  courses: any[];
  overview: ExamPrepOverview | null;
  busy: boolean;
  engineOnline?: boolean;
  compactRunningSessionDir?: string | null;
  compactQueuedDirs?: string[];
  notice?: { tone: BannerTone; text: string } | null;
  onDismissNotice?: () => void;
  onLoadOverview: (courseDir: string) => Promise<ExamPrepOverview | null>;
  onGenerateCompact: (
    sessionDir: string,
    courseDir: string,
    options?: {
      density?: "concise" | "standard" | "derivation";
      customFocus?: string;
    }
  ) => Promise<unknown>;
  onSaveCompact: (sessionDir: string, courseDir: string, content: string) => Promise<boolean>;
  onBatchCompact: (
    courseDir: string,
    options?: {
      density?: "concise" | "standard" | "derivation";
      overwrite?: boolean;
    }
  ) => Promise<void>;
  onCancelBatchCompact?: () => void;
  onUpdateProgress: (
    courseDir: string,
    patch: { exam_date?: string; session_folder?: string; review_status?: "unread" | "reviewing" | "mastered" }
  ) => Promise<boolean>;
  onGenerateCheatsheet: (courseDir: string) => Promise<string | null>;
  onExportBundle: (courseDir: string, format?: "md" | "docx" | "html") => Promise<string | null>;
  onExportSessionCompact?: (sessionDir: string, format?: "docx" | "md") => Promise<string | null>;
  onSaveSyllabus: (courseDir: string, syllabusText: string) => Promise<boolean>;
  onUploadSyllabus: (courseDir: string, file: File) => Promise<string | null>;
  onImportMaterial?: (
    courseDir: string,
    payload: { file?: File; rawText?: string; title?: string }
  ) => Promise<string | null>;
  onDeleteSession?: (courseDir: string, folderName: string) => Promise<boolean>;
  onOpenInWorkbench: (sessionDir: string, slideNum?: number) => void;
  onLogPomodoro: (minutes: number, courseName: string) => Promise<void>;
  onNotifyInfo: (msg: string) => void;
}

const STATUS_META: Record<
  "unread" | "reviewing" | "mastered",
  { label: string; dotClass: string; next: "unread" | "reviewing" | "mastered" }
> = {
  unread: { label: "未复习", dotClass: "bg-[var(--rl-line-strong)]", next: "reviewing" },
  reviewing: { label: "模糊", dotClass: "bg-[var(--rl-warn)]", next: "mastered" },
  mastered: { label: "已过", dotClass: "bg-[var(--rl-ok)]", next: "unread" },
};

export const ExamPrepView: React.FC<ExamPrepViewProps> = ({
  courses,
  overview,
  busy,
  engineOnline = true,
  compactRunningSessionDir = null,
  compactQueuedDirs = [],
  notice,
  onDismissNotice,
  onLoadOverview,
  onGenerateCompact,
  onSaveCompact,
  onBatchCompact,
  onCancelBatchCompact,
  onUpdateProgress,
  onGenerateCheatsheet,
  onExportBundle,
  onExportSessionCompact,
  onSaveSyllabus,
  onUploadSyllabus,
  onImportMaterial,
  onDeleteSession,
  onOpenInWorkbench,
  onLogPomodoro,
  onNotifyInfo,
}) => {
  const [selectedCourseDir, setSelectedCourseDir] = useState<string>(() => {
    try {
      const saved = localStorage.getItem("yanhe.examPrepCourseDir") || "";
      if (saved && courses.some((c: any) => c.path === saved)) return saved;
    } catch {
      // ignore
    }
    return courses[0]?.path || "";
  });
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<string | null>(null);
  const [selectedView, setSelectedView] = useState<"cheatsheet" | string>("");
  const [courseSearchQuery, setCourseSearchQuery] = useState("");
  const [pendingScrollTarget, setPendingScrollTarget] = useState<{ secId: string; matchText?: string } | null>(null);
  const [syllabusOpen, setSyllabusOpen] = useState(false);
  const [syllabusDraft, setSyllabusDraft] = useState("");
  const [syllabusSaving, setSyllabusSaving] = useState(false);
  const syllabusFileRef = useRef<HTMLInputElement | null>(null);
  const [materialOpen, setMaterialOpen] = useState(false);
  const [materialTitle, setMaterialTitle] = useState("");
  const [materialText, setMaterialText] = useState("");
  const [materialBusy, setMaterialBusy] = useState(false);
  const materialFileRef = useRef<HTMLInputElement | null>(null);
  const [blurtOpen, setBlurtOpen] = useState(false);
  const [blurtInput, setBlurtInput] = useState("");
  const [blurtResult, setBlurtResult] = useState<{ hit: string[]; missed: string[] } | null>(null);
  const [bundleMenuOpen, setBundleMenuOpen] = useState(false);
  const [sessionExportOpen, setSessionExportOpen] = useState(false);
  const [density, setDensity] = useState<"concise" | "standard" | "derivation">("standard");
  const [customFocus, setCustomFocus] = useState("");
  const [clozeMode, setClozeMode] = useState(false);
  const [clozeResetSeq, setClozeResetSeq] = useState(0);
  const [clozeStats, setClozeStats] = useState<Record<string, { rev: number; tot: number }>>({});
  const [clozeMissed, setClozeMissed] = useState<Record<string, string[]>>({});
  const [editMode, setEditMode] = useState(false);
  const [draft, setDraft] = useState("");
  const [revealedHints, setRevealedHints] = useState<Record<number, boolean>>({});
  const [revealedQuiz, setRevealedQuiz] = useState<Record<number, boolean>>({});
  const [editingDate, setEditingDate] = useState(false);
  const [dateInput, setDateInput] = useState("");
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  const restoringScrollUntilRef = useRef<number>(0);
  const scrollSaveTimerRef = useRef<number | null>(null);

  const readSavedScroll = (courseDir: string, view: string): number => {
    if (!courseDir || !view) return 0;
    try {
      const raw = localStorage.getItem("yanhe.examPrepScrollMap");
      const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
      const val = map[`${courseDir}::${view}`];
      return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : 0;
    } catch {
      return 0;
    }
  };

  const writeSavedScroll = (courseDir: string, view: string, top: number) => {
    if (!courseDir || !view) return;
    try {
      const raw = localStorage.getItem("yanhe.examPrepScrollMap");
      const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
      map[`${courseDir}::${view}`] = Math.round(top);
      const keys = Object.keys(map);
      if (keys.length > 80) {
        delete map[keys[0]];
      }
      localStorage.setItem("yanhe.examPrepScrollMap", JSON.stringify(map));
    } catch {
      // ignore storage quota errors
    }
  };

  const readCourseSavedView = (courseDir: string): string => {
    try {
      const raw = localStorage.getItem("yanhe.examPrepViewMap");
      const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
      return typeof map[courseDir] === "string" ? map[courseDir] : "";
    } catch {
      return "";
    }
  };

  const writeCourseSavedView = (courseDir: string, view: string) => {
    if (!courseDir || !view) return;
    try {
      const raw = localStorage.getItem("yanhe.examPrepViewMap");
      const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
      map[courseDir] = view;
      localStorage.setItem("yanhe.examPrepViewMap", JSON.stringify(map));
    } catch {
      // ignore storage quota errors
    }
  };

  // Editable focus timer integrated directly into exam prep
  const [pomoMinutes, setPomoMinutes] = useState(() => {
    try {
      const saved = Number(localStorage.getItem("yanhe.examPrepPomoMins"));
      if (Number.isFinite(saved) && saved >= 5 && saved <= 120) return Math.round(saved);
    } catch {
      // ignore
    }
    return 25;
  });
  const [pomoLeftSec, setPomoLeftSec] = useState(() => pomoMinutes * 60);
  const [pomoActive, setPomoActive] = useState(false);
  const [editingPomo, setEditingPomo] = useState(false);
  const [pomoInput, setPomoInput] = useState(() => String(pomoMinutes));

  useEffect(() => {
    if (courses.length === 0) return;
    const valid = courses.some((c: any) => c.path === selectedCourseDir);
    if (!valid) {
      let fallback = courses[0].path;
      try {
        const saved = localStorage.getItem("yanhe.examPrepCourseDir") || "";
        if (saved && courses.some((c: any) => c.path === saved)) fallback = saved;
      } catch {
        // ignore
      }
      setSelectedCourseDir(fallback);
    }
  }, [courses, selectedCourseDir]);

  useEffect(() => {
    if (selectedCourseDir) {
      try {
        localStorage.setItem("yanhe.examPrepCourseDir", selectedCourseDir);
      } catch {
        // ignore
      }
      setSelectedView(readCourseSavedView(selectedCourseDir));
      setCourseSearchQuery("");
      void onLoadOverview(selectedCourseDir);
    }
  }, [selectedCourseDir]);

  // Auto-retry loading overview once backend engine becomes online after update/cold start
  useEffect(() => {
    if (!engineOnline || !selectedCourseDir) return;
    if (!overview || overview.course_dir !== selectedCourseDir) {
      void onLoadOverview(selectedCourseDir);
    }
  }, [engineOnline, selectedCourseDir]);

  useEffect(() => {
    if (!overview) return;
    setDateInput(overview.exam_date || "");
    if (selectedView !== "cheatsheet" && selectedView !== "qbank" && selectedView !== "favorites") {
      const exists = overview.sessions.some((s) => s.session_dir === selectedView);
      if (!exists && overview.sessions.length > 0) {
        const saved = readCourseSavedView(overview.course_dir);
        if (saved === "cheatsheet" || saved === "qbank" || saved === "favorites" || overview.sessions.some((s) => s.session_dir === saved)) {
          setSelectedView(saved);
        } else {
          const firstReady = overview.sessions.find((s) => s.has_compact) || overview.sessions[0];
          setSelectedView(firstReady.session_dir);
        }
      }
    }
  }, [overview]);

  useEffect(() => {
    if (selectedCourseDir && selectedView) {
      writeCourseSavedView(selectedCourseDir, selectedView);
    }
  }, [selectedCourseDir, selectedView]);

  useEffect(() => {
    const el = scrollAreaRef.current;
    if (!el || !selectedView || pendingScrollTarget) return;
    const savedTop = readSavedScroll(selectedCourseDir, selectedView);
    restoringScrollUntilRef.current = Date.now() + 260;
    const applyScroll = () => {
      if (scrollAreaRef.current) {
        scrollAreaRef.current.scrollTop = savedTop;
      }
    };
    const raf = window.requestAnimationFrame(applyScroll);
    const t2 = window.setTimeout(applyScroll, 120);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t2);
    };
  }, [selectedCourseDir, selectedView, draft, pendingScrollTarget]);

  const activeSession: ExamPrepSessionItem | null = useMemo(() => {
    if (!overview || selectedView === "cheatsheet" || selectedView === "qbank" || selectedView === "favorites") return null;
    return overview.sessions.find((s) => s.session_dir === selectedView) ?? null;
  }, [overview, selectedView]);

  useEffect(() => {
    setEditMode(false);
    setRevealedHints({});
    setRevealedQuiz({});
    setClozeStats({});
    setClozeMissed({});
    setBlurtInput("");
    setBlurtResult(null);
    if (selectedView === "cheatsheet") {
      setDraft(overview?.cheatsheet_markdown || "");
    } else {
      setDraft(activeSession?.compact_markdown || "");
    }
  }, [selectedView, activeSession?.compact_markdown, overview?.cheatsheet_markdown]);

  useEffect(() => {
    if (!pendingScrollTarget) return;
    const t = window.setTimeout(() => {
      scrollToTarget(pendingScrollTarget.secId, pendingScrollTarget.matchText);
      setPendingScrollTarget(null);
    }, 110);
    return () => window.clearTimeout(t);
  }, [pendingScrollTarget, selectedView, draft]);

  useEffect(() => {
    if (!pomoActive) return;
    const timer = setInterval(() => {
      setPomoLeftSec((prev) => {
        if (prev <= 1) {
          setPomoActive(false);
          void onLogPomodoro(pomoMinutes, overview?.course_name || "考前复习");
          onNotifyInfo(`FOCUS // 完成 ${pomoMinutes} 分钟专注，已记入学习时长`);
          return pomoMinutes * 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [pomoActive, pomoMinutes, overview?.course_name]);

  const stats = useMemo(() => {
    const list = overview?.sessions ?? [];
    const total = list.length;
    const compacted = list.filter((s) => s.has_compact).length;
    const mastered = list.filter((s) => s.review_status === "mastered").length;
    const pendingCompact = list.filter((s) => s.has_notes && !s.has_compact).length;
    return { total, compacted, mastered, pendingCompact };
  }, [overview]);

  const daysToExam = useMemo(() => {
    const d = overview?.exam_date;
    if (!d) return null;
    const target = new Date(`${d}T00:00:00`);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (Number.isNaN(target.getTime())) return null;
    return Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  }, [overview?.exam_date]);

  const deferredDraft = useDeferredValue(draft);
  const parsedView = useMemo(() => parseStructuredReview(deferredDraft), [deferredDraft]);

  const totalClozeProgress = useMemo(() => {
    let rev = 0;
    let tot = 0;
    for (const v of Object.values(clozeStats)) {
      rev += v.rev;
      tot += v.tot;
    }
    return { rev, tot };
  }, [clozeStats]);

  const allMissedClozeTerms = useMemo(() => {
    const merged = new Set<string>();
    for (const arr of Object.values(clozeMissed)) {
      for (const term of arr) merged.add(term);
    }
    return Array.from(merged);
  }, [clozeMissed]);

  const scrollToTarget = (secId: string, matchText?: string) => {
    const container = scrollAreaRef.current;
    if (!container) return;
    const secEl = container.querySelector<HTMLElement>(`[data-exam-sec="${secId}"]`);
    if (!secEl) return;
    if (matchText) {
      const needle = matchText
        .replace(/[*=`#>|]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 18);
      if (needle.length >= 2) {
        const candidates = Array.from(
          secEl.querySelectorAll<HTMLElement>("h3, h4, p, li, td, th, blockquote, pre")
        );
        const hitEl = candidates.find((node) =>
          (node.textContent || "").replace(/\s+/g, " ").includes(needle)
        );
        if (hitEl) {
          hitEl.scrollIntoView({ behavior: "smooth", block: "center" });
          hitEl.classList.add("ring-2", "ring-[var(--rl-accent)]", "bg-[var(--rl-accent-soft)]");
          window.setTimeout(() => {
            hitEl.classList.remove("ring-2", "ring-[var(--rl-accent)]", "bg-[var(--rl-accent-soft)]");
          }, 1800);
          return;
        }
      }
    }
    secEl.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const scrollToSection = (secId: string) => scrollToTarget(secId);

  const handleCopyMarkdown = async () => {
    if (!draft.trim()) return;
    try {
      await navigator.clipboard.writeText(draft);
      onNotifyInfo("SYNCED // 已复制当前精编讲义");
    } catch {
      onNotifyInfo("FAULT // 复制失败，请手动全选复制");
    }
  };

  const handlePrintSheet = () => {
    if (!draft.trim()) return;
    const prevTitle = document.title;
    const courseLabel = (overview?.course_name || "延河终端").replace(/[\\/:*?"<>|]+/g, "_");
    const partLabel =
      selectedView === "cheatsheet"
        ? "全课公式与对比总表"
        : (activeSession?.label || "考前精编").replace(/[\\/:*?"<>|]+/g, "_");
    document.title = `${courseLabel} - ${partLabel}`;
    const restore = () => {
      document.title = prevTitle;
      window.removeEventListener("afterprint", restore);
    };
    window.addEventListener("afterprint", restore);
    window.print();
    window.setTimeout(restore, 1800);
  };

  const handleExportAnki = () => {
    if (!draft.trim()) return;
    const rows: string[] = [];
    const lines = draft.split(/\r?\n/);
    for (const ln of lines) {
      if (!ln.includes("==")) continue;
      const matches = Array.from(ln.matchAll(/==([^=\n]+)==/g)).map((m) => m[1].trim()).filter(Boolean);
      if (matches.length === 0) continue;
      const front = ln
        .replace(/==([^=\n]+)==/g, "【______】")
        .replace(/\|+/g, " ")
        .replace(/[*`>#]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      const back = matches.join("；").replace(/\|+/g, " ").trim();
      if (front && back) {
        rows.push(`${front.replace(/\t+/g, " ")}\t${back.replace(/\t+/g, " ")}`);
      }
    }
    for (const card of parsedView.quizCards) {
      const q = card.question.replace(/\s+/g, " ").replace(/\t+/g, " ").trim();
      const a = card.answer.replace(/\s+/g, " ").replace(/\t+/g, " ").trim();
      if (q && a) rows.push(`${q}\t${a}`);
    }
    if (rows.length === 0) {
      onNotifyInfo("WARN // 当前讲义暂无可导出的考点挖空或自测题");
      return;
    }
    const content = `#separator:tab\n#html:false\n${rows.join("\n")}\n`;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName = (activeSession?.label || overview?.course_name || "exam_anki").replace(/[\\/:*?"<>|]/g, "_");
    a.href = url;
    a.download = `${safeName}_Anki卡片.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotifyInfo(`EXPORTED // 已导出 ${rows.length} 张 Anki 记忆卡`);
  };

  const keyTermsInDraft = useMemo(() => {
    const terms = new Set<string>();
    for (const m of draft.matchAll(/==([^=\n]+)==/g)) {
      const t = m[1].trim();
      if (t) terms.add(t);
    }
    return Array.from(terms);
  }, [draft]);

  const handleCheckBlurt = () => {
    const norm = (s: string) =>
      s
        .toLowerCase()
        .replace(/^(?:核心得分点|关键结论|得分点|核心前提)[：:]\s*/g, "")
        .replace(/[\s，。、；：,.;:()（）\[\]{}$\\*]+/g, "");
    const userNorm = norm(blurtInput);
    const hit: string[] = [];
    const missed: string[] = [];
    for (const term of keyTermsInDraft) {
      const tNorm = norm(term);
      if (!tNorm) continue;
      if (userNorm.includes(tNorm)) {
        hit.push(term);
        continue;
      }
      // For long sentence clozes, match by splitting into meaningful 2+ char keyword tokens (>=60% recall)
      const tokens = term
        .replace(/^(?:核心得分点|关键结论|得分点|核心前提)[：:]\s*/g, "")
        .split(/[\s，。、；：,.;:()（）→⇒=+\-*/<>≤≥$]+/)
        .map((x) => norm(x))
        .filter((x) => x.length >= 2);
      if (tokens.length >= 2) {
        const matchedCount = tokens.filter((tk) => userNorm.includes(tk)).length;
        if (matchedCount / tokens.length >= 0.6) {
          hit.push(term);
          continue;
        }
      }
      missed.push(term);
    }
    setBlurtResult({ hit, missed });
  };

  interface SearchHit {
    targetView: "cheatsheet" | string;
    sourceLabel: string;
    secId: string;
    secTitle: string;
    lineText: string;
  }

  const courseSearchHits = useMemo<SearchHit[]>(() => {
    const q = courseSearchQuery.trim().toLowerCase();
    if (!q || !overview) return [];
    const hits: SearchHit[] = [];

    const scanDoc = (targetView: "cheatsheet" | string, sourceLabel: string, md: string) => {
      if (!md.trim() || hits.length >= 45) return;
      const lines = md.split(/\r?\n/);
      let secIdx = 0;
      let curSecId = "sec_1";
      let curSecTitle = "概览";
      let inCode = false;
      for (const ln of lines) {
        const t = ln.trim();
        if (t.startsWith("```")) {
          inCode = !inCode;
          continue;
        }
        if (inCode || !t) continue;
        if (/^##\s+(.+)$/.test(t)) {
          const h = t.replace(/^##\s+/, "").trim();
          if (/闭卷(?:实战)?自测/.test(h)) {
            curSecId = "sec_quiz";
            curSecTitle = "闭卷实战自测";
          } else {
            secIdx += 1;
            curSecId = `sec_${secIdx}`;
            curSecTitle = h;
          }
          continue;
        }
        if (t.toLowerCase().includes(q)) {
          hits.push({
            targetView,
            sourceLabel,
            secId: curSecId,
            secTitle: curSecTitle,
            lineText: t.replace(/[*`>#=|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 96),
          });
          if (hits.length >= 45) break;
        }
      }
    };

    if (overview.cheatsheet_markdown) {
      scanDoc("cheatsheet", "全课公式与对比总表", overview.cheatsheet_markdown);
    }
    overview.sessions.forEach((s, idx) => {
      scanDoc(s.session_dir, `${String(idx + 1).padStart(2, "0")}. ${s.label}`, s.compact_markdown || "");
    });
    return hits;
  }, [overview, courseSearchQuery]);

  const pMm = String(Math.floor(pomoLeftSec / 60)).padStart(2, "0");
  const pSs = String(pomoLeftSec % 60).padStart(2, "0");

  if (courses.length === 0) {
    return (
      <RhinePanelFrame className="p-12 text-center text-sm text-[var(--rl-muted)]">
        暂无课程档案。请先在“总览控制台”拉取或导入课程后，再来此生成考前精编讲义。
      </RhinePanelFrame>
    );
  }

  return (
    <div className="rl-exam-print-root flex h-full flex-col gap-3">
      {/* Top Exam Dashboard + Clear Primary View Switcher */}
      <RhinePanelFrame className="rl-no-print flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono-tech text-[11px] font-bold text-[var(--rl-accent)]">
            04 // EXAM_PREP
          </span>
          <RhineSelect
            value={selectedCourseDir}
            onChange={(val) => setSelectedCourseDir(val)}
            options={courses.map((c: any) => ({ value: c.path, label: c.course_name }))}
            className="w-56"
          />
          <div className="relative flex items-center border border-[var(--rl-line-strong)] bg-[var(--rl-field)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                if (selectedView === "qbank" || selectedView === "favorites") {
                  setSelectedView(overview?.sessions?.[0]?.session_dir || "cheatsheet");
                }
              }}
              className={`relative z-10 px-4 py-1.5 font-medium transition-colors ${
                selectedView !== "qbank" && selectedView !== "favorites"
                  ? "font-semibold text-[var(--rl-signal-ink)]"
                  : "text-[var(--rl-ink-2)] hover:text-[var(--rl-ink)]"
              }`}
            >
              {selectedView !== "qbank" && selectedView !== "favorites" && (
                <motion.span
                  layoutId="examPrepPrimaryTabIndicator"
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="absolute inset-0 -z-10 bg-[var(--rl-signal)]"
                />
              )}
              精编讲义
            </button>
            <button
              type="button"
              onClick={() => setSelectedView("qbank")}
              className={`relative z-10 flex items-center gap-1.5 px-4 py-1.5 font-semibold transition-colors ${
                selectedView === "qbank"
                  ? "text-[var(--rl-signal-ink)]"
                  : "text-[var(--rl-accent)] hover:bg-[var(--rl-accent-soft)]/50"
              }`}
            >
              {selectedView === "qbank" && (
                <motion.span
                  layoutId="examPrepPrimaryTabIndicator"
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="absolute inset-0 -z-10 bg-[var(--rl-accent)]"
                />
              )}
              <ListChecks className="h-3.5 w-3.5" />
              题库专训
            </button>
            <button
              type="button"
              onClick={() => setSelectedView("favorites")}
              className={`relative z-10 flex items-center gap-1.5 px-3.5 py-1.5 font-semibold transition-colors ${
                selectedView === "favorites"
                  ? "text-[var(--rl-signal-ink)]"
                  : "text-[var(--rl-ink-2)] hover:text-[var(--rl-accent)]"
              }`}
            >
              {selectedView === "favorites" && (
                <motion.span
                  layoutId="examPrepPrimaryTabIndicator"
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="absolute inset-0 -z-10 bg-[var(--rl-accent)]"
                />
              )}
              <Star className={`h-3.5 w-3.5 ${selectedView === "favorites" ? "fill-current" : ""}`} />
              收藏 PPT
            </button>
          </div>

          <TechTooltip compact label="导入本课考试大纲，精编时适度标注大纲重点">
            <button
              type="button"
              onClick={() => {
                setSyllabusDraft(overview?.syllabus_text || "");
                setSyllabusOpen(true);
              }}
              className={`flex items-center gap-1.5 border px-2.5 py-1 font-mono-tech text-[11px] transition-colors ${
                overview?.has_syllabus
                  ? "border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                  : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)]"
              }`}
            >
              <BookMarked className="h-3.5 w-3.5" />
              <span>{overview?.has_syllabus ? "SYLLABUS // 考纲已载入" : "导入考纲"}</span>
            </button>
          </TechTooltip>

          {/* Countdown Chip */}
          <div className="flex items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1 text-xs">
            <CalendarClock
              className={`h-3.5 w-3.5 ${
                daysToExam !== null && daysToExam <= 3
                  ? "text-[var(--rl-danger)]"
                  : daysToExam !== null && daysToExam <= 10
                  ? "text-[var(--rl-warn)]"
                  : "text-[var(--rl-accent)]"
              }`}
            />
            {editingDate ? (
              <div className="flex items-center gap-1">
                <input
                  type="date"
                  value={dateInput}
                  onChange={(e) => setDateInput(e.target.value)}
                  className="border border-[var(--rl-line)] bg-[var(--rl-surface)] px-1.5 py-0.5 font-mono-tech text-[11px] text-[var(--rl-ink)]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await onUpdateProgress(selectedCourseDir, { exam_date: dateInput });
                    if (ok) setEditingDate(false);
                  }}
                  className="bg-[var(--rl-accent)] px-2 py-0.5 font-mono-tech text-[10px] font-bold text-[var(--rl-signal-ink)]"
                >
                  保存
                </button>
                <button
                  type="button"
                  onClick={() => setEditingDate(false)}
                  className="px-1.5 py-0.5 font-mono-tech text-[10px] text-[var(--rl-muted)]"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingDate(true)}
                className="flex items-center gap-1.5 text-left hover:text-[var(--rl-accent)]"
              >
                {daysToExam === null ? (
                  <span className="text-[var(--rl-muted)]">点击设置考试日期</span>
                ) : daysToExam > 0 ? (
                  <span className="font-mono-tech font-semibold tabular-nums">
                    距考试 {daysToExam} 天 <span className="text-[10px] text-[var(--rl-muted)]">({overview?.exam_date})</span>
                  </span>
                ) : daysToExam === 0 ? (
                  <span className="font-mono-tech font-bold text-[var(--rl-danger)]">EXAM // 今日考试</span>
                ) : (
                  <span className="font-mono-tech text-[var(--rl-muted)]">已过考试日 ({overview?.exam_date})</span>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Right Progress & Focus Timer */}
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-3 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-1 font-mono-tech text-[11px]">
            <span>
              已精编 <strong className="text-[var(--rl-accent)]">{stats.compacted}</strong>/{stats.total}
            </span>
            <span className="text-[var(--rl-line-strong)]">|</span>
            <span>
              已过关 <strong className="text-[var(--rl-ok)]">{stats.mastered}</strong>/{stats.total}
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setEditingPomo(false);
                setPomoActive((v) => !v);
              }}
              className={`flex items-center gap-1.5 border px-2.5 py-1 font-mono-tech text-[11px] font-semibold transition-colors ${
                pomoActive
                  ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                  : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)]"
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              <span>{pomoActive ? `专注中 ${pMm}:${pSs}` : `专注 ${pMm}:${pSs}`}</span>
            </button>
            {!pomoActive &&
              (editingPomo ? (
                <div className="flex items-center gap-1 border border-[var(--rl-accent)] bg-[var(--rl-field)] px-1.5 py-0.5">
                  <input
                    type="number"
                    min={5}
                    max={120}
                    value={pomoInput}
                    onChange={(e) => setPomoInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        const mins = Math.min(120, Math.max(5, Math.round(Number(pomoInput) || 25)));
                        setPomoMinutes(mins);
                        setPomoLeftSec(mins * 60);
                        setPomoInput(String(mins));
                        setEditingPomo(false);
                        try {
                          localStorage.setItem("yanhe.examPrepPomoMins", String(mins));
                        } catch {
                          // ignore
                        }
                      }
                    }}
                    className="w-12 bg-transparent text-center font-mono-tech text-[11px] text-[var(--rl-ink)] focus:outline-none"
                  />
                  <span className="font-mono-tech text-[10px] text-[var(--rl-muted)]">分</span>
                  <button
                    type="button"
                    onClick={() => {
                      const mins = Math.min(120, Math.max(5, Math.round(Number(pomoInput) || 25)));
                      setPomoMinutes(mins);
                      setPomoLeftSec(mins * 60);
                      setPomoInput(String(mins));
                      setEditingPomo(false);
                      try {
                        localStorage.setItem("yanhe.examPrepPomoMins", String(mins));
                      } catch {
                        // ignore
                      }
                    }}
                    className="bg-[var(--rl-accent)] px-1.5 py-0.5 font-mono-tech text-[10px] font-bold text-[var(--rl-signal-ink)]"
                  >
                    定
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setPomoInput(String(pomoMinutes));
                    setEditingPomo(true);
                  }}
                  className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-1.5 py-1 font-mono-tech text-[10px] text-[var(--rl-muted)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
                  title="修改专注分钟数"
                >
                  调时长
                </button>
              ))}
          </div>
        </div>
      </RhinePanelFrame>

      {/* Active Progress / Error Banner (no persistent banner for finished info) */}
      {notice && (notice.tone === "error" || /^(?:RUNNING|BATCH)\s*\/\//.test(notice.text)) && (
        <div
          className={`flex items-center justify-between gap-3 border px-4 py-2 font-mono-tech text-xs ${
            notice.tone === "error"
              ? "border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] text-[var(--rl-danger)]"
              : "border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)] text-[var(--rl-ink)]"
          }`}
        >
          <span className="truncate">{notice.text}</span>
          <div className="flex shrink-0 items-center gap-2">
            {busy && /^BATCH\s*\/\//.test(notice.text) && onCancelBatchCompact && (
              <button
                type="button"
                onClick={onCancelBatchCompact}
                className="border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--rl-danger)] hover:bg-[var(--rl-danger)] hover:text-[var(--rl-danger-ink)]"
              >
                停止批量
              </button>
            )}
            {onDismissNotice && (
              <button
                type="button"
                onClick={onDismissNotice}
                className="opacity-70 hover:opacity-100"
                aria-label="关闭提示"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Split Workspace / Full-Width QBank / Favorites */}
      {selectedView === "qbank" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense
            fallback={
              <RhinePanelFrame className="p-12 text-center text-sm text-[var(--rl-muted)]">
                正在载入考前题库模块...
              </RhinePanelFrame>
            }
          >
            <QuestionBankPanel
              courseDir={selectedCourseDir}
              courseName={overview?.course_name || courses.find((c: any) => c.path === selectedCourseDir)?.course_name || ""}
              sessions={overview?.sessions ?? []}
              cheatsheetMarkdown={overview?.cheatsheet_markdown || ""}
              onOpenInWorkbench={onOpenInWorkbench}
              onNotifyInfo={onNotifyInfo}
            />
          </Suspense>
        </div>
      ) : selectedView === "favorites" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense
            fallback={
              <RhinePanelFrame className="p-12 text-center text-sm text-[var(--rl-muted)]">
                正在载入收藏 PPT 面板...
              </RhinePanelFrame>
            }
          >
            <FavoriteSlidesPanel
              courseDir={selectedCourseDir}
              courseName={overview?.course_name || courses.find((c: any) => c.path === selectedCourseDir)?.course_name || ""}
              onOpenInWorkbench={onOpenInWorkbench}
              onNotifyInfo={onNotifyInfo}
            />
          </Suspense>
        </div>
      ) : (
      <div className="rl-exam-print-body flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        {/* Left Sidebar: Compact Course Chapters + Batch Controls */}
        <RhinePanelFrame className="rl-no-print flex min-h-0 w-full shrink-0 flex-col p-2.5 lg:w-64">
          <div className="mb-2.5 flex flex-col gap-1.5 border-b border-[var(--rl-line)] pb-2.5">
            <button
              type="button"
              disabled={busy || stats.pendingCompact === 0}
              onClick={() => void onBatchCompact(selectedCourseDir, { density, overwrite: false })}
              className="flex w-full items-center justify-center gap-1.5 border border-[var(--rl-accent)] bg-[var(--rl-accent)] px-2.5 py-1.5 font-mono-tech text-[11px] font-bold text-[var(--rl-signal-ink)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>
                {busy
                  ? "BATCH // 队列处理中..."
                  : stats.pendingCompact > 0
                  ? `一键批量精编 (${stats.pendingCompact} 节待生成)`
                  : "SYNCED // 本课已全部精编"}
              </span>
            </button>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={busy || stats.compacted === 0}
                onClick={async () => {
                  const res = await onGenerateCheatsheet(selectedCourseDir);
                  if (res) setSelectedView("cheatsheet");
                }}
                className="flex items-center justify-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 text-[11px] font-medium text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)] disabled:opacity-45"
              >
                <Layers className="h-3 w-3 text-[var(--rl-accent)]" /> 汇总总速查表
              </button>
              {onImportMaterial ? (
                <button
                  type="button"
                  disabled={!selectedCourseDir}
                  onClick={() => {
                    setMaterialTitle("");
                    setMaterialText("");
                    setMaterialOpen(true);
                  }}
                  className="flex items-center justify-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 text-[11px] font-medium text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)] disabled:opacity-45"
                >
                  <Upload className="h-3 w-3 text-[var(--rl-accent)]" /> 导入外部资料
                </button>
              ) : (
                <div />
              )}
            </div>
            <div className="relative">
              <button
                type="button"
                disabled={stats.compacted === 0}
                onClick={() => setBundleMenuOpen((v) => !v)}
                className="flex w-full items-center justify-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1.5 text-[11px] font-medium text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)] disabled:opacity-45"
              >
                <Download className="h-3 w-3 text-[var(--rl-accent)]" /> 导出全课总讲义 ▾
              </button>
              {bundleMenuOpen && (
                <div className="absolute left-0 top-8 z-30 w-full border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-1 rl-popover-shadow">
                  <button
                    type="button"
                    onClick={() => {
                      setBundleMenuOpen(false);
                      void onExportBundle(selectedCourseDir, "docx");
                    }}
                    className="block w-full px-2.5 py-1.5 text-left text-[11px] text-[var(--rl-ink)] hover:bg-[var(--rl-surface-soft)]"
                  >
                    Word 总讲义 (.docx)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBundleMenuOpen(false);
                      void onExportBundle(selectedCourseDir, "html");
                    }}
                    className="block w-full px-2.5 py-1.5 text-left text-[11px] text-[var(--rl-ink)] hover:bg-[var(--rl-surface-soft)]"
                  >
                    离线网页版 (.html)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBundleMenuOpen(false);
                      void onExportBundle(selectedCourseDir, "md");
                    }}
                    className="block w-full px-2.5 py-1.5 text-left text-[11px] text-[var(--rl-ink)] hover:bg-[var(--rl-surface-soft)]"
                  >
                    规范 Markdown (.md)
                  </button>
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSelectedView("cheatsheet")}
            className={`mb-2 flex items-center justify-between border px-2.5 py-2 text-left text-xs transition-colors ${
              selectedView === "cheatsheet"
                ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
            }`}
          >
            <span className="flex items-center gap-1.5 font-semibold">
              <BookOpenCheck className="h-3.5 w-3.5" /> 全课公式与对比总表
            </span>
            <span className="font-mono-tech text-[10px] opacity-75">
              {overview?.cheatsheet_markdown ? "已汇总" : "未生成"}
            </span>
          </button>

          <div className="relative mb-2">
            <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-[var(--rl-muted)]" />
            <input
              type="text"
              value={courseSearchQuery}
              onChange={(e) => setCourseSearchQuery(e.target.value)}
              placeholder="SEARCH // 跨课检索考点并直达板块"
              className="h-7 w-full border border-[var(--rl-line)] bg-[var(--rl-field)] pl-7 pr-6 text-[11px] text-[var(--rl-ink)] placeholder:text-[var(--rl-muted)] focus:border-[var(--rl-accent)] focus:outline-none"
            />
            {courseSearchQuery && (
              <button
                type="button"
                onClick={() => setCourseSearchQuery("")}
                className="absolute right-1.5 top-1.5 text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
            {courseSearchQuery.trim() ? (
              courseSearchHits.length === 0 ? (
                <div className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-5 text-center font-mono-tech text-[11px] text-[var(--rl-muted)]">
                  NO_MATCH // 未检出关联考点
                </div>
              ) : (
                courseSearchHits.map((hit, hIdx) => (
                  <button
                    key={`${hit.targetView}_${hit.secId}_${hIdx}`}
                    type="button"
                    onClick={() => {
                      setSelectedView(hit.targetView);
                      setPendingScrollTarget({ secId: hit.secId, matchText: hit.lineText });
                    }}
                    className="block w-full border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-2 text-left transition-colors hover:border-[var(--rl-accent)] hover:bg-[var(--rl-accent-soft)]/50"
                  >
                    <div className="flex items-center justify-between gap-1 font-mono-tech text-[10px] text-[var(--rl-accent)]">
                      <span className="truncate">{hit.sourceLabel}</span>
                      <span className="shrink-0 opacity-80">{hit.secTitle.slice(0, 10)}</span>
                    </div>
                    <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[var(--rl-ink-2)]">
                      {hit.lineText}
                    </div>
                  </button>
                ))
              )
            ) : (
              (overview?.sessions ?? []).map((sess, idx) => {
                const active = selectedView === sess.session_dir;
                const st = STATUS_META[sess.review_status] || STATUS_META.unread;
                const isRunningThis = compactRunningSessionDir === sess.session_dir;
                const qPos = compactQueuedDirs.indexOf(sess.session_dir);
                return (
                  <div
                    key={sess.session_dir}
                    onClick={() => setSelectedView(sess.session_dir)}
                    className={`group flex cursor-pointer items-center justify-between gap-2 border px-2.5 py-2 transition-colors ${
                      active
                        ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)]"
                        : "border-[var(--rl-line)] bg-[var(--rl-field)] hover:border-[var(--rl-line-strong)]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-[var(--rl-ink)]">
                        {String(idx + 1).padStart(2, "0")}. {sess.label}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 font-mono-tech text-[10px] text-[var(--rl-muted)]">
                        <span>
                          {isRunningThis
                            ? "RUN // 精编中..."
                            : qPos >= 0
                            ? `QUEUE // 排队 #${qPos + 1}`
                            : sess.has_compact
                            ? `有效 ${sess.compact_chars.toLocaleString()} 字`
                            : sess.has_notes
                            ? "待精编"
                            : "无长笔记"}
                        </span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <TechTooltip compact label={`复习状态：${st.label}（点击切换）`}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onUpdateProgress(selectedCourseDir, {
                              session_folder: sess.folder_name,
                              review_status: st.next,
                            });
                          }}
                          className="flex shrink-0 items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-1.5 py-0.5 font-mono-tech text-[10px] text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)]"
                        >
                          <span className={`h-1.5 w-1.5 ${st.dotClass}`} />
                          <span>{st.label}</span>
                        </button>
                      </TechTooltip>
                      {onDeleteSession && (sess.is_external || !sess.has_notes) && (
                        <TechTooltip compact label={confirmDeleteFolder === sess.folder_name ? "再次点击确认删除" : "删除此外部/残留单元"}>
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              if (confirmDeleteFolder !== sess.folder_name) {
                                setConfirmDeleteFolder(sess.folder_name);
                                return;
                              }
                              setConfirmDeleteFolder(null);
                              await onDeleteSession(selectedCourseDir, sess.folder_name);
                            }}
                            className={`border px-1 py-0.5 font-mono-tech text-[10px] transition-colors ${
                              confirmDeleteFolder === sess.folder_name
                                ? "border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] text-[var(--rl-danger)]"
                                : "border-transparent text-[var(--rl-muted)] opacity-50 hover:border-[var(--rl-danger-line)] hover:text-[var(--rl-danger)] hover:opacity-100"
                            }`}
                          >
                            {confirmDeleteFolder === sess.folder_name ? "删?" : "×"}
                          </button>
                        </TechTooltip>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </RhinePanelFrame>

        {/* Right Reader & Interactive Cards Area */}
        <RhinePanelFrame className="rl-exam-print-body flex min-h-0 min-w-0 flex-1 flex-col p-4">
          {/* Action Bar */}
          <div className="rl-no-print mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rl-line)] pb-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {selectedView !== "cheatsheet" && activeSession && (
                <>
                  <RhineSelect
                    value={density}
                    onChange={(v) => setDensity(v as "concise" | "standard" | "derivation")}
                    options={[
                      { value: "concise", label: "考前速览" },
                      { value: "standard", label: "标准精编（推荐）" },
                      { value: "derivation", label: "硬核深挖" },
                    ]}
                    className="w-40"
                  />
                  <input
                    type="text"
                    value={customFocus}
                    onChange={(e) => setCustomFocus(e.target.value)}
                    placeholder="可选微调（如：多出计算例题 / 保推导）"
                    className="h-8 w-56 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 text-xs text-[var(--rl-ink)] placeholder:text-[var(--rl-muted)] focus:border-[var(--rl-accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={
                      !activeSession.has_notes ||
                      compactRunningSessionDir === activeSession.session_dir ||
                      compactQueuedDirs.includes(activeSession.session_dir)
                    }
                    onClick={() =>
                      void onGenerateCompact(activeSession.session_dir, selectedCourseDir, {
                        density,
                        customFocus,
                      })
                    }
                    className="flex h-8 items-center gap-1.5 border border-[var(--rl-accent)] bg-[var(--rl-accent)] px-3 font-mono-tech text-[11px] font-bold text-[var(--rl-signal-ink)] transition-opacity hover:opacity-90 disabled:opacity-45"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>
                      {compactRunningSessionDir === activeSession.session_dir
                        ? "精编中..."
                        : compactQueuedDirs.includes(activeSession.session_dir)
                        ? "已入队列"
                        : compactRunningSessionDir
                        ? "加入精编队列"
                        : activeSession.has_compact
                        ? "重新生成"
                        : "生成精编讲义"}
                    </span>
                  </button>
                </>
              )}
              {selectedView === "cheatsheet" && (
                <button
                  type="button"
                  disabled={busy || stats.compacted === 0}
                  onClick={() => void onGenerateCheatsheet(selectedCourseDir)}
                  className="flex h-8 items-center gap-1.5 border border-[var(--rl-accent)] bg-[var(--rl-accent)] px-3 font-mono-tech text-[11px] font-bold text-[var(--rl-signal-ink)] disabled:opacity-45"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{busy ? "汇总中..." : overview?.cheatsheet_markdown ? "重新汇总全课速查表" : "生成全课速查表"}</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <TechTooltip compact label="将 AI 标记的 ==核心考点== 变为交互填空胶囊">
                <button
                  type="button"
                  onClick={() => setClozeMode((v) => !v)}
                  className={`flex h-8 items-center gap-1 border px-2.5 font-medium transition-colors ${
                    clozeMode
                      ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                      : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)]"
                  }`}
                >
                  {clozeMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  <span>
                    {clozeMode && totalClozeProgress.tot > 0
                      ? `考点挖空 (${totalClozeProgress.rev}/${totalClozeProgress.tot})`
                      : "考点挖空"}
                  </span>
                </button>
              </TechTooltip>

              {selectedView !== "cheatsheet" && activeSession && draft.trim() && (
                <>
                  <button
                    type="button"
                    onClick={() => setEditMode((v) => !v)}
                    className="flex h-8 items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)]"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>{editMode ? "预览" : "编辑"}</span>
                  </button>
                  {editMode && (
                    <button
                      type="button"
                      onClick={() =>
                        void onSaveCompact(activeSession.session_dir, selectedCourseDir, draft)
                      }
                      className="flex h-8 items-center gap-1 border border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] px-2.5 font-semibold text-[var(--rl-accent)]"
                    >
                      <Save className="h-3.5 w-3.5" /> 保存
                    </button>
                  )}
                </>
              )}

              {draft.trim() && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setSessionExportOpen((v) => !v)}
                    className="flex h-8 items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
                  >
                    <Download className="h-3.5 w-3.5 text-[var(--rl-accent)]" />
                    <span>导出本节 ▾</span>
                  </button>
                  {sessionExportOpen && (
                    <div className="absolute right-0 top-9 z-40 w-44 border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-1 rl-popover-shadow">
                      {selectedView !== "cheatsheet" && activeSession && onExportSessionCompact && (
                        <button
                          type="button"
                          onClick={() => {
                            setSessionExportOpen(false);
                            void onExportSessionCompact(activeSession.session_dir, "docx");
                          }}
                          className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] text-[var(--rl-ink)] hover:bg-[var(--rl-surface-soft)]"
                        >
                          <Download className="h-3.5 w-3.5 text-[var(--rl-muted)]" /> Word 讲义 (.docx)
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSessionExportOpen(false);
                          handlePrintSheet();
                        }}
                        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] text-[var(--rl-ink)] hover:bg-[var(--rl-surface-soft)]"
                      >
                        <Printer className="h-3.5 w-3.5 text-[var(--rl-muted)]" /> 打印 / 存为 PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSessionExportOpen(false);
                          handleExportAnki();
                        }}
                        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] text-[var(--rl-ink)] hover:bg-[var(--rl-surface-soft)]"
                      >
                        <FileDown className="h-3.5 w-3.5 text-[var(--rl-muted)]" /> Anki 记忆卡 (.txt)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSessionExportOpen(false);
                          void handleCopyMarkdown();
                        }}
                        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] text-[var(--rl-ink)] hover:bg-[var(--rl-surface-soft)]"
                      >
                        <Copy className="h-3.5 w-3.5 text-[var(--rl-muted)]" /> 复制 Markdown
                      </button>
                    </div>
                  )}
                </div>
              )}

              {selectedView !== "cheatsheet" && activeSession && (
                <button
                  type="button"
                  onClick={() => onOpenInWorkbench(activeSession.session_dir)}
                  className="flex h-8 items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 text-[var(--rl-accent)] hover:border-[var(--rl-accent)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> 看原稿/PPT
                </button>
              )}
            </div>
          </div>

          {/* Card-based Reader + Floating Section TOC */}
          <div className="rl-exam-print-body grid min-h-0 flex-1 grid-cols-12 gap-4">
            <div
              ref={scrollAreaRef}
              onScroll={(e) => {
                if (!selectedCourseDir || !selectedView) return;
                if (Date.now() < restoringScrollUntilRef.current) return;
                const top = e.currentTarget.scrollTop;
                if (scrollSaveTimerRef.current) window.clearTimeout(scrollSaveTimerRef.current);
                scrollSaveTimerRef.current = window.setTimeout(() => {
                  writeSavedScroll(selectedCourseDir, selectedView, top);
                }, 120);
              }}
              className={`rl-exam-print-scroll col-span-12 min-h-0 overflow-y-auto pr-2 ${
                draft.trim() && !editMode ? "xl:col-span-9" : "xl:col-span-12"
              }`}
            >
              {!draft.trim() ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-sm text-[var(--rl-muted)]">
                  <Sparkles className="h-8 w-8 text-[var(--rl-accent)] opacity-70" />
                  {selectedView === "cheatsheet" ? (
                    <p>
                      点击上方「生成全课速查表」，将已精编课次的必背公式、对比矩阵与高频陷阱聚合成一页总览。
                    </p>
                  ) : activeSession?.has_notes ? (
                    <p>
                      本节课尚未生成考前精编讲义。点击上方「生成精编讲义」，将为您重构为包含交互原理图解、典型例题与自测题的复习指南。
                    </p>
                  ) : (
                    <p>本节课尚未生成原版长笔记，请先到「总览控制台」或「学习工作台」完成笔记生成。</p>
                  )}
                </div>
              ) : editMode ? (
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  className="h-full min-h-[460px] w-full resize-none border border-[var(--rl-line)] bg-[var(--rl-field)] p-4 font-mono-tech text-xs leading-relaxed text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                />
              ) : (
                <div className="space-y-4 pb-10">
                  {parsedView.docTitle && (
                    <div className="border-b border-[var(--rl-line)] pb-3">
                      <h1 className="text-lg font-bold tracking-tight text-[var(--rl-ink)]">
                        {parsedView.docTitle}
                      </h1>
                    </div>
                  )}

                  {parsedView.sections.map((sec, sIdx) => (
                    <section
                      key={sec.id}
                      data-exam-sec={sec.id}
                      className="border border-[var(--rl-line)] bg-[var(--rl-field)] p-4 shadow-[0_2px_10px_var(--rl-shadow)]"
                    >
                      <div className="mb-3 flex items-center justify-between border-b border-[var(--rl-line)] pb-2">
                        <h2 className="flex items-center gap-2 text-[15px] font-bold text-[var(--rl-ink)]">
                          <span className="bg-[var(--rl-accent-soft)] px-1.5 py-0.5 font-mono-tech text-[10.5px] font-bold text-[var(--rl-accent)]">
                            SEC {String(sIdx + 1).padStart(2, "0")}
                          </span>
                          <span>{sec.title.replace(/^\d+[.、]\s*/, "")}</span>
                        </h2>
                      </div>
                      <RichNotePreview
                        markdown={sec.markdown}
                        wide
                        clozeMode={clozeMode}
                        clozeResetSeq={clozeResetSeq}
                        onSeekSlide={(slideNum) =>
                          activeSession && onOpenInWorkbench(activeSession.session_dir, slideNum)
                        }
                        onClozeRevealChange={(rev, tot) =>
                          setClozeStats((prev) => {
                            const cur = prev[sec.id];
                            if (cur && cur.rev === rev && cur.tot === tot) return prev;
                            return { ...prev, [sec.id]: { rev, tot } };
                          })
                        }
                        onClozeMissedChange={(terms) =>
                          setClozeMissed((prev) => {
                            const cur = prev[sec.id] || [];
                            if (cur.length === terms.length && cur.every((t, i) => t === terms[i])) return prev;
                            return { ...prev, [sec.id]: terms };
                          })
                        }
                      />
                    </section>
                  ))}

                  {/* Interactive Active-Recall Quiz Cards */}
                  {parsedView.quizCards.length > 0 && (
                    <section
                      data-exam-sec="sec_quiz"
                      className="border border-[var(--rl-accent)]/40 bg-[var(--rl-field)] p-4 shadow-[0_2px_10px_var(--rl-shadow)]"
                    >
                      <div className="mb-3 flex items-center justify-between border-b border-[var(--rl-line)] pb-2">
                        <h2 className="flex items-center gap-2 text-[15px] font-bold text-[var(--rl-ink)]">
                          <span className="bg-[var(--rl-accent)] px-1.5 py-0.5 font-mono-tech text-[10.5px] font-bold text-[var(--rl-signal-ink)]">
                            RECALL
                          </span>
                          <span>闭卷实战自测</span>
                        </h2>
                        <button
                          type="button"
                          onClick={() => {
                            setRevealedHints({});
                            setRevealedQuiz({});
                          }}
                          className="font-mono-tech text-[11px] text-[var(--rl-muted)] hover:text-[var(--rl-accent)]"
                        >
                          全部重新遮住
                        </button>
                      </div>
                      <div className="space-y-3">
                        {parsedView.quizCards.map((card, i) => {
                          const hintOpen = Boolean(revealedHints[i]);
                          const ansOpen = Boolean(revealedQuiz[i]);
                          return (
                            <div
                              key={i}
                              className="border border-[var(--rl-line)] bg-[var(--rl-surface)] p-3.5"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="flex min-w-0 flex-1 items-start gap-1.5 text-[13.5px] font-semibold leading-relaxed text-[var(--rl-ink)]">
                                  <span className="mt-0.5 shrink-0 font-mono-tech text-xs text-[var(--rl-accent)]">
                                    Q{i + 1}.
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <RichNotePreview markdown={card.question} wide />
                                  </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  {card.hint && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setRevealedHints((prev) => ({ ...prev, [i]: !prev[i] }))
                                      }
                                      className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1 font-mono-tech text-[11px] text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)]"
                                    >
                                      {hintOpen ? "收起思路" : "看思路提示"}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRevealedQuiz((prev) => ({ ...prev, [i]: !prev[i] }))
                                    }
                                    className="border border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)] px-2.5 py-1 font-mono-tech text-[11px] font-semibold text-[var(--rl-accent)] hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
                                  >
                                    {ansOpen ? "收起答案" : "揭晓答案"}
                                  </button>
                                </div>
                              </div>
                              <AnimatePresence initial={false}>
                                {hintOpen && card.hint && (
                                  <motion.div
                                    initial={{ opacity: 0, height: 0 }}
                                    animate={{ opacity: 1, height: "auto" }}
                                    exit={{ opacity: 0, height: 0 }}
                                    transition={{ duration: 0.16 }}
                                    className="overflow-hidden"
                                  >
                                    <div className="mt-2.5 border-l-2 border-[var(--rl-warn)] bg-[var(--rl-warn-soft)] px-3 py-2 text-[12.5px] text-[var(--rl-ink-2)]">
                                      <span className="font-mono-tech text-[11px] font-bold text-[var(--rl-warn)]">
                                        思路与踩分点：
                                      </span>
                                      <RichNotePreview markdown={card.hint} wide />
                                    </div>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                              <AnimatePresence initial={false}>
                                {ansOpen && (
                                  <motion.div
                                    initial={{ opacity: 0, height: 0 }}
                                    animate={{ opacity: 1, height: "auto" }}
                                    exit={{ opacity: 0, height: 0 }}
                                    transition={{ duration: 0.16 }}
                                    className="overflow-hidden"
                                  >
                                    <div className="mt-2.5 border-t border-[var(--rl-line)] pt-2.5 text-[13px] leading-relaxed text-[var(--rl-ink-2)]">
                                      <RichNotePreview markdown={card.answer} wide />
                                    </div>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {selectedView !== "cheatsheet" && activeSession && (
                    <div className="flex items-center justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateProgress(selectedCourseDir, {
                            session_folder: activeSession.folder_name,
                            review_status: "reviewing",
                          })
                        }
                        className="border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] px-3 py-1.5 font-mono-tech text-xs font-semibold text-[var(--rl-warn)] hover:bg-[var(--rl-warn)] hover:text-[var(--rl-signal-ink)]"
                      >
                        标记仍需巩固
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateProgress(selectedCourseDir, {
                            session_folder: activeSession.folder_name,
                            review_status: "mastered",
                          })
                        }
                        className="flex items-center gap-1.5 border border-[var(--rl-ok-line)] bg-[var(--rl-ok-soft)] px-3 py-1.5 font-mono-tech text-xs font-semibold text-[var(--rl-ok)] hover:bg-[var(--rl-ok)] hover:text-[var(--rl-ok-ink)]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> 标记本节已过关
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right Section Outline TOC */}
            {draft.trim() && !editMode && (
              <aside className="rl-no-print hidden min-h-0 flex-col border-l border-[var(--rl-line)] pl-3 xl:col-span-3 xl:flex">
                <div className="mb-2 flex items-center gap-1.5 font-mono-tech text-[11px] font-bold text-[var(--rl-accent)]">
                  <ListChecks className="h-3.5 w-3.5" />
                  <span>OUTLINE // 考点目录</span>
                </div>
                <div className="space-y-1 overflow-y-auto pr-1">
                  {parsedView.sections.map((sec, idx) => (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => scrollToSection(sec.id)}
                      className="block w-full truncate border border-transparent px-2 py-1.5 text-left text-xs text-[var(--rl-ink-2)] transition-colors hover:border-[var(--rl-line)] hover:bg-[var(--rl-field)] hover:text-[var(--rl-accent)]"
                    >
                      <span className="mr-1.5 font-mono-tech text-[10px] text-[var(--rl-muted)]">
                        {String(idx + 1).padStart(2, "0")}
                      </span>
                      {sec.title.replace(/^\d+[.、]\s*/, "")}
                    </button>
                  ))}
                  {parsedView.quizCards.length > 0 && (
                    <button
                      type="button"
                      onClick={() => scrollToSection("sec_quiz")}
                      className="block w-full truncate border border-transparent px-2 py-1.5 text-left text-xs font-semibold text-[var(--rl-accent)] transition-colors hover:border-[var(--rl-line)] hover:bg-[var(--rl-field)]"
                    >
                      RECALL · 闭卷实战自测 ({parsedView.quizCards.length})
                    </button>
                  )}
                </div>

                {clozeMode && (
                  <div className="mt-4 border border-[var(--rl-line)] bg-[var(--rl-field)] p-2.5 text-[11px] text-[var(--rl-muted)]">
                    <div className="mb-1 font-mono-tech font-bold text-[var(--rl-accent)]">
                      CLOZE // 考点背诵模式
                    </div>
                    <p className="leading-relaxed">
                      虚线胶囊为 AI 精选得分关键词：左键点击揭晓，右键标红“没记住”加入回炉清单。
                    </p>
                    {totalClozeProgress.tot > 0 && (
                      <div className="mt-2 font-mono-tech font-semibold text-[var(--rl-ink)]">
                        进度：{totalClozeProgress.rev} / {totalClozeProgress.tot}
                      </div>
                    )}
                    {allMissedClozeTerms.length > 0 && (
                      <div className="mt-2.5 border-t border-[var(--rl-line)] pt-2">
                        <div className="mb-1 flex items-center justify-between">
                          <span className="font-mono-tech text-[10px] font-bold text-[var(--rl-danger)]">
                            待回炉考点词 ({allMissedClozeTerms.length})
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(allMissedClozeTerms.join("、"));
                              onNotifyInfo("COPIED // 已复制待回炉考点词清单");
                            }}
                            className="font-mono-tech text-[10px] text-[var(--rl-accent)] hover:underline"
                          >
                            复制清单
                          </button>
                        </div>
                        <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
                          {allMissedClozeTerms.map((term) => (
                            <span
                              key={term}
                              className="border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] px-1.5 py-0.5 text-[10.5px] text-[var(--rl-danger)]"
                            >
                              {term}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setClozeMissed({});
                        setClozeResetSeq((s) => s + 1);
                      }}
                      className="mt-2 w-full border border-[var(--rl-line)] bg-[var(--rl-surface)] py-1 font-mono-tech text-[10px] text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)]"
                    >
                      重新遮住全部考点
                    </button>
                  </div>
                )}

                {keyTermsInDraft.length > 0 && (
                  <div className="mt-3 border border-[var(--rl-line)] bg-[var(--rl-field)] p-2.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setBlurtOpen((v) => !v)}
                      className="flex w-full items-center justify-between font-mono-tech font-bold text-[var(--rl-accent)]"
                    >
                      <span className="flex items-center gap-1">
                        <PenLine className="h-3 w-3" /> BLURT // 白纸默写
                      </span>
                      <span className="text-[10px] text-[var(--rl-muted)]">{blurtOpen ? "收起" : "展开"}</span>
                    </button>
                    <AnimatePresence initial={false}>
                      {blurtOpen && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.16 }}
                          className="overflow-hidden"
                        >
                          <div className="mt-2 space-y-2">
                            <textarea
                              value={blurtInput}
                              onChange={(e) => setBlurtInput(e.target.value)}
                              placeholder="闭卷默写本节核心词、公式或结论，系统自动核对遗漏..."
                              className="h-24 w-full resize-none border border-[var(--rl-line)] bg-[var(--rl-surface)] p-1.5 text-[11px] text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                            />
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={handleCheckBlurt}
                                className="flex-1 bg-[var(--rl-accent)] py-1 font-mono-tech text-[10px] font-bold text-[var(--rl-signal-ink)]"
                              >
                                核对遗漏
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setBlurtInput("");
                                  setBlurtResult(null);
                                }}
                                className="border border-[var(--rl-line)] px-2 py-1 font-mono-tech text-[10px] text-[var(--rl-muted)]"
                              >
                                清空
                              </button>
                            </div>
                            {blurtResult && (
                              <div className="space-y-1.5 border-t border-[var(--rl-line)] pt-1.5">
                                <div className="font-mono-tech text-[10px] text-[var(--rl-ink)]">
                                  召回命中{" "}
                                  <strong className="text-[var(--rl-ok)]">{blurtResult.hit.length}</strong> /{" "}
                                  {keyTermsInDraft.length} 项
                                </div>
                                {blurtResult.missed.length > 0 && (
                                  <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                                    {blurtResult.missed.slice(0, 18).map((term) => (
                                      <span
                                        key={term}
                                        className="border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] px-1 py-0.5 text-[10px] text-[var(--rl-danger)]"
                                      >
                                        {term}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}
              </aside>
            )}
          </div>
        </RhinePanelFrame>
      </div>
      )}

      {/* Course Syllabus Modal */}
      <AnimatePresence>
        {syllabusOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="rl-no-print fixed inset-0 z-50 flex items-center justify-center bg-[var(--rl-overlay)] p-4 backdrop-blur-[2px]"
          >
            <motion.div
              initial={{ opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.18 }}
              className="w-full max-w-2xl border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-5 rl-modal-shadow"
            >
              <div className="mb-3 flex items-center justify-between border-b border-[var(--rl-line)] pb-2.5">
                <div>
                  <div className="font-mono-tech text-xs font-bold text-[var(--rl-accent)]">
                    SYLLABUS // 考纲锚定配置
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-[var(--rl-muted)]">
                    载入后，精编讲义与总速查表会适度倾斜大纲考点并标注 [大纲重点]，同时保留核心基础脉络。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSyllabusOpen(false)}
                  className="text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mb-2.5 flex items-center justify-between gap-2">
                <input
                  ref={syllabusFileRef}
                  type="file"
                  accept=".txt,.md,.markdown,.docx,.pdf"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (!f || !selectedCourseDir) return;
                    const txt = await onUploadSyllabus(selectedCourseDir, f);
                    if (txt !== null) setSyllabusDraft(txt);
                  }}
                />
                <button
                  type="button"
                  onClick={() => syllabusFileRef.current?.click()}
                  className="flex items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-1.5 font-mono-tech text-[11px] text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)]"
                >
                  <Upload className="h-3.5 w-3.5 text-[var(--rl-accent)]" />
                  <span>导入大纲文件 (.txt / .md / .docx / .pdf)</span>
                </button>
                <span className="font-mono-tech text-[10.5px] text-[var(--rl-muted)]">
                  已输入 {syllabusDraft.trim().length.toLocaleString()} 字（支持直接上传文字版 PDF）
                </span>
              </div>

              <textarea
                value={syllabusDraft}
                onChange={(e) => setSyllabusDraft(e.target.value)}
                placeholder="在此粘贴考试范围、题型分值与章节重点要求..."
                className="h-64 w-full resize-none border border-[var(--rl-line)] bg-[var(--rl-field)] p-3 font-mono-tech text-xs leading-relaxed text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
              />

              <div className="mt-3 flex items-center justify-between">
                <button
                  type="button"
                  disabled={syllabusSaving}
                  onClick={async () => {
                    if (!selectedCourseDir) return;
                    setSyllabusSaving(true);
                    const ok = await onSaveSyllabus(selectedCourseDir, "");
                    setSyllabusSaving(false);
                    if (ok) {
                      setSyllabusDraft("");
                      setSyllabusOpen(false);
                    }
                  }}
                  className="border border-[var(--rl-line)] px-3 py-1.5 font-mono-tech text-[11px] text-[var(--rl-muted)] hover:border-[var(--rl-danger-line)] hover:text-[var(--rl-danger)]"
                >
                  清空大纲
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSyllabusOpen(false)}
                    className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-1.5 font-mono-tech text-[11px] text-[var(--rl-ink-2)]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={syllabusSaving}
                    onClick={async () => {
                      if (!selectedCourseDir) return;
                      setSyllabusSaving(true);
                      const ok = await onSaveSyllabus(selectedCourseDir, syllabusDraft);
                      setSyllabusSaving(false);
                      if (ok) setSyllabusOpen(false);
                    }}
                    className="bg-[var(--rl-accent)] px-4 py-1.5 font-mono-tech text-[11px] font-bold text-[var(--rl-signal-ink)] disabled:opacity-50"
                  >
                    {syllabusSaving ? "保存中..." : "保存大纲"}
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* External Material Import Modal */}
      <AnimatePresence>
        {materialOpen && onImportMaterial && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--rl-overlay)] p-4 backdrop-blur-sm"
            onClick={() => setMaterialOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.98, y: 6 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.98, y: 6 }}
              onClick={(e) => e.stopPropagation()}
              className="flex w-full max-w-xl flex-col gap-3 border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-5 rl-modal-shadow"
            >
              <div className="flex items-center justify-between border-b border-[var(--rl-line)] pb-2.5">
                <div className="font-mono-tech text-xs font-bold tracking-wider text-[var(--rl-accent)]">
                  IMPORT // 导入外部复习资料（PPTX / PDF / Word / 文本）
                </div>
                <button type="button" onClick={() => setMaterialOpen(false)} className="text-[var(--rl-muted)] hover:text-[var(--rl-ink)]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <input
                type="text"
                value={materialTitle}
                onChange={(e) => setMaterialTitle(e.target.value)}
                placeholder="章节标题（可选，默认使用文件名）"
                className="h-8 w-full border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
              />
              <div className="flex items-center gap-2">
                <input
                  ref={materialFileRef}
                  type="file"
                  accept=".pptx,.pdf,.docx,.txt,.md"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (!f || !selectedCourseDir) return;
                    setMaterialBusy(true);
                    const newDir = await onImportMaterial(selectedCourseDir, { file: f, title: materialTitle });
                    setMaterialBusy(false);
                    if (newDir) {
                      setSelectedView(newDir);
                      setMaterialOpen(false);
                    }
                  }}
                />
                <button
                  type="button"
                  disabled={materialBusy}
                  onClick={() => materialFileRef.current?.click()}
                  className="flex items-center gap-1.5 border border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] px-3 py-1.5 font-mono-tech text-[11px] font-semibold text-[var(--rl-accent)] hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)] disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{materialBusy ? "解析中..." : "选择 PPTX / PDF / Word / TXT 文件直接导入"}</span>
                </button>
              </div>
              <textarea
                value={materialText}
                onChange={(e) => setMaterialText(e.target.value)}
                rows={8}
                placeholder="或者直接在此粘贴别人整理的复习提纲、讲义文本，点击右下角「导入并建立复习单元」..."
                className="w-full resize-y border border-[var(--rl-line)] bg-[var(--rl-field)] p-3 text-xs leading-relaxed text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setMaterialOpen(false)}
                  className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-1.5 font-mono-tech text-[11px] text-[var(--rl-ink-2)]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={materialBusy || !materialText.trim()}
                  onClick={async () => {
                    if (!selectedCourseDir || !materialText.trim()) return;
                    setMaterialBusy(true);
                    const newDir = await onImportMaterial(selectedCourseDir, {
                      rawText: materialText,
                      title: materialTitle || "外部整理资料",
                    });
                    setMaterialBusy(false);
                    if (newDir) {
                      setSelectedView(newDir);
                      setMaterialOpen(false);
                    }
                  }}
                  className="bg-[var(--rl-accent)] px-4 py-1.5 font-mono-tech text-[11px] font-bold text-[var(--rl-signal-ink)] disabled:opacity-50"
                >
                  {materialBusy ? "导入中..." : "导入并建立复习单元"}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
