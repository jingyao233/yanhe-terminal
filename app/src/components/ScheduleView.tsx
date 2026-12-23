import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BookMarked,
  Check,
  CheckSquare,
  Download,
  Edit3,
  Folder,
  FolderPlus,
  Globe,
  ImagePlus,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import { RhineHeaderTelemetry, RhinePanelFrame, RhineSelect } from "./RhineDecorations";
import { RhineEmptyState } from "./RhinePageStates";
import { TechTooltip } from "./TechTooltip";
import type { CoursePlanItem } from "../store/useStudioStore";

interface ScheduleViewProps {
  engineUrl: string;
  courses: any[];
  items: CoursePlanItem[];
  onSaveItem: (payload: Record<string, any>, editingId: string | null) => Promise<boolean>;
  onToggleDone: (item: CoursePlanItem) => Promise<void>;
  onConfirmItem: (id: string) => Promise<void>;
  onConfirmAll?: () => Promise<void>;
  onClearPending?: () => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onExtractDdl: (target: string | { sessionDir?: string; courseName?: string }) => Promise<void>;
  onImportDdlImage?: (imagePath: string, courseName: string) => Promise<void>;
  onResetAll: () => Promise<boolean>;
  onImportBit: (items: any[]) => Promise<boolean>;
  onNotifyInfo: (msg: string) => void;
  onNotifyError: (raw: unknown, fallback?: string) => void;
}

const KIND_META: Record<string, { label: string; badgeClass: string }> = {
  ddl: {
    label: "DDL 截止",
    badgeClass: "border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]",
  },
  grading: {
    label: "考核要求",
    badgeClass: "border-[var(--rl-line-strong)] bg-[var(--rl-surface-soft)] text-[var(--rl-ink)]",
  },
  exam: {
    label: "考试安排",
    badgeClass: "border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] text-[var(--rl-danger)]",
  },
  plan: {
    label: "学习计划",
    badgeClass: "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-ink-2)]",
  },
};

export const ScheduleView: React.FC<ScheduleViewProps> = ({
  engineUrl,
  courses,
  items,
  onSaveItem,
  onToggleDone,
  onConfirmItem,
  onConfirmAll,
  onClearPending,
  onDeleteItem,
  onExtractDdl,
  onImportDdlImage,
  onResetAll,
  onImportBit,
  onNotifyInfo,
  onNotifyError,
}) => {
  const [customFolders, setCustomFolders] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("yanhe_course_folders");
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [activeFolder, setActiveFolder] = useState<string>("");
  const [newFolderName, setNewFolderName] = useState("");
  const [showNewFolder, setShowNewFolder] = useState(false);

  const [kindFilter, setKindFilter] = useState<"all" | "ddl" | "grading" | "exam" | "plan">("all");
  const [extractDir, setExtractDir] = useState("");
  const [importingImg, setImportingImg] = useState(false);
  const [syncingCas, setSyncingCas] = useState(false);

  // Add / Edit item form
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [kind, setKind] = useState<"ddl" | "grading" | "exam" | "plan">("ddl");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    localStorage.setItem("yanhe_course_folders", JSON.stringify(customFolders));
  }, [customFolders]);

  // Merge folders from archived courses + items + user-created custom folders
  const folders = useMemo(() => {
    const set = new Set<string>();
    courses.forEach((c: any) => {
      if (c?.course_name && c.course_name !== "延河课堂") set.add(c.course_name);
    });
    items.forEach((it) => {
      if (it.course_name) set.add(it.course_name);
    });
    customFolders.forEach((f) => {
      if (f.trim()) set.add(f.trim());
    });
    return Array.from(set);
  }, [courses, items, customFolders]);

  useEffect(() => {
    if (!activeFolder && folders.length > 0) {
      setActiveFolder(folders[0]);
    }
  }, [folders, activeFolder]);

  useEffect(() => {
    if (!activeFolder) return;
    const matched = courses.find(
      (c: any) => c.course_name === activeFolder && (c.sessions?.length ?? 0) > 0
    );
    if (matched) {
      setExtractDir(`course::${matched.course_name}`);
    }
  }, [activeFolder, courses]);

  const handleCreateFolder = () => {
    const name = newFolderName.trim();
    if (!name) return;
    if (!customFolders.includes(name)) {
      setCustomFolders((prev) => [...prev, name]);
    }
    setActiveFolder(name);
    setNewFolderName("");
    setShowNewFolder(false);
  };

  const handleSaveForm = async () => {
    const targetCourse = activeFolder || "通用课程";
    if (!title.trim()) {
      onNotifyError("请填写条目标题");
      return;
    }
    const payload = {
      kind,
      course_name: targetCourse,
      title: title.trim(),
      date: date.trim(),
      start_time: kind === "ddl" ? "23:59" : "09:00",
      end_time: kind === "ddl" ? "23:59" : "11:00",
      location: location.trim(),
      notes: notes.trim(),
      done: false,
      confirmed: true,
      source: "manual",
    };
    const ok = await onSaveItem(payload, editingId);
    if (ok) {
      setEditingId(null);
      setShowForm(false);
      setTitle("");
      setDate("");
      setLocation("");
      setNotes("");
    }
  };

  const startEdit = (it: CoursePlanItem) => {
    setEditingId(it.id);
    setKind(
      it.kind === "grading" || it.kind === "exam" || it.kind === "plan" ? it.kind : "ddl"
    );
    setTitle(it.title);
    setDate(it.date || "");
    setLocation(it.location || "");
    setNotes(it.notes || "");
    setShowForm(true);
  };

  const [extractingDdl, setExtractingDdl] = useState(false);

  const defaultExtractTarget = useMemo(() => {
    const preferred =
      courses.find((c: any) => c.course_name === activeFolder && (c.sessions?.length ?? 0) > 0) ??
      courses.find((c: any) => (c.sessions?.length ?? 0) > 0);
    return preferred ? `course::${preferred.course_name}` : "";
  }, [courses, activeFolder]);

  const handleExtractFromSession = async () => {
    const chosen = extractDir || defaultExtractTarget;
    if (!chosen) {
      onNotifyError("暂无已处理的课程录像或文字记录可供识取");
      return;
    }
    setExtractingDdl(true);
    try {
      if (chosen.startsWith("course::")) {
        await onExtractDdl({ courseName: chosen.slice("course::".length) });
      } else {
        await onExtractDdl({ sessionDir: chosen });
      }
    } finally {
      setExtractingDdl(false);
    }
  };

  const handleResetAllClick = async () => {
    const ok = await onResetAll();
    if (ok) setCustomFolders([]);
  };

  const handleCasImportExams = async () => {
    setSyncingCas(true);
    onNotifyInfo("请在弹出的统一教务门户完成登录并打开“考试安排”页面；检测到安排后会自动导入。");
    try {
      const casRes = await window.yanheDesktop?.importBitViaCas();
      if (!casRes || casRes.canceled) {
        onNotifyInfo("已取消 CAS 登录导入");
        return;
      }
      if (casRes.error) {
        onNotifyError(casRes.error, "CAS 导入失败，若在校外请先连接校园 VPN");
        return;
      }
      if (!casRes.items || casRes.items.length === 0) {
        onNotifyError("未在教务系统页面检测到考试安排记录");
        return;
      }
      await onImportBit(casRes.items);
    } finally {
      setSyncingCas(false);
    }
  };

  const handlePickImageImport = async () => {
    if (!onImportDdlImage) return;
    const picked = await window.yanheDesktop?.pickFile([
      { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] },
    ]);
    if (!picked) return;
    setImportingImg(true);
    try {
      await onImportDdlImage(picked, activeFolder || "通用课程");
    } finally {
      setImportingImg(false);
    }
  };

  const pending = items.filter((i) => !i.confirmed);
  const folderItems = items.filter(
    (i) =>
      i.confirmed &&
      (!activeFolder || i.course_name === activeFolder) &&
      (kindFilter === "all" || i.kind === kindFilter)
  );

  return (
    <div className="flex h-full flex-col gap-4">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--rl-line)] pb-3">
        <div className="flex items-center gap-3">
          <span className="font-mono-tech text-[11px] font-medium text-[var(--rl-accent)]">
            05 // PLANNER
          </span>
          <h2 className="text-lg font-bold text-[var(--rl-ink)]">课程规划文件夹</h2>
          <RhineHeaderTelemetry label="PLANNER // ACTIVE" className="hidden sm:inline-flex" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowNewFolder((v) => !v)}
            className="flex h-8 items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 text-xs font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
          >
            <FolderPlus className="h-3.5 w-3.5 text-[var(--rl-accent)]" /> 新建课程文件夹
          </button>
          <RhineSelect
            value={extractDir || defaultExtractTarget}
            onChange={(val) => setExtractDir(val)}
            options={courses.flatMap((c: any) => {
              const sess = c.sessions ?? [];
              if (sess.length === 0) return [];
              return [
                {
                  value: `course::${c.course_name}`,
                  label: `整门课扫描：${c.course_name} (${sess.length} 节)`,
                },
                ...sess.map((s: any) => ({
                  value: s.path,
                  label: `  └ ${c.course_name} / ${s.meta?.primary_title || s.label}`,
                })),
              ];
            })}
            placeholder="暂无可识取课次"
            className="w-60"
            menuClassName="w-80"
          />
          <TechTooltip termKey="schedule_extract_ddl">
            <button
              onClick={() => void handleExtractFromSession()}
              disabled={extractingDdl}
              className="flex h-8 items-center gap-1.5 border border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)] px-3 text-xs font-semibold text-[var(--rl-accent)] transition-colors hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)] disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {extractingDdl ? "识取提纯中..." : "自动识取 DDL/考核"}
            </button>
          </TechTooltip>
          {onImportDdlImage && (
            <TechTooltip compact label="选择通知截图、PPT照片或作业清单图，自动 OCR 识别并导入 DDL">
              <button
                onClick={() => void handlePickImageImport()}
                disabled={importingImg}
                className="flex h-8 items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 text-xs font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)] disabled:opacity-50"
              >
                <ImagePlus className="h-3.5 w-3.5 text-[var(--rl-accent)]" />
                {importingImg ? "识图导入中..." : "图片识别导入"}
              </button>
            </TechTooltip>
          )}
          <TechTooltip termKey="schedule_cas_import">
            <button
              onClick={() => void handleCasImportExams()}
              disabled={syncingCas}
              className="flex h-8 items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 text-xs font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)] disabled:opacity-50"
            >
              <Globe className="h-3.5 w-3.5 text-[var(--rl-accent)]" />
              {syncingCas ? "CAS 登录中..." : "CAS 导入考试"}
            </button>
          </TechTooltip>
          <TechTooltip compact label="导出 .ics 日历文件（可导入手机或系统日历）">
            <a
              href={`${engineUrl}/api/schedule/export-ics`}
              download="yanhe_schedule.ics"
              className="flex h-8 items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 text-xs font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
            >
              <Download className="h-3.5 w-3.5 text-[var(--rl-accent)]" /> 导出 .ics
            </a>
          </TechTooltip>
          <TechTooltip compact label="清空重置全部规划数据">
            <button
              onClick={() => void handleResetAllClick()}
              className="flex h-8 items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 text-xs text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-danger)] hover:text-[var(--rl-danger)]"
            >
              <RotateCcw className="h-3.5 w-3.5" /> 重置
            </button>
          </TechTooltip>
        </div>
      </div>

      <AnimatePresence>
        {showNewFolder && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          >
            <RhinePanelFrame className="flex items-center gap-2 p-3.5">
              <input
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleCreateFolder()}
                placeholder="输入课程文件夹名称（如：概率论与数理统计）"
                className="flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-1.5 text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
              />
              <button
                onClick={handleCreateFolder}
                className="rl-btn-primary px-4 py-1.5 text-xs font-semibold"
              >
                创建
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowNewFolder(false);
                  setNewFolderName("");
                }}
                className="rl-btn-ghost px-3 py-1.5 text-xs text-[var(--rl-muted)]"
              >
                取消
              </button>
            </RhinePanelFrame>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Pending Auto-Extracted Candidates */}
      {pending.length > 0 && (
        <RhinePanelFrame className="p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-tech text-[11px] font-semibold text-[var(--rl-accent)]">
              待确认的自动识取项（{pending.length}）
            </span>
            <div className="flex items-center gap-2">
              {onConfirmAll && (
                <button
                  type="button"
                  onClick={() => void onConfirmAll()}
                  className="border border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--rl-accent)] transition-colors hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
                >
                  全部收入
                </button>
              )}
              {onClearPending && (
                <button
                  type="button"
                  onClick={() => void onClearPending()}
                  className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-0.5 text-[11px] text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-danger)] hover:text-[var(--rl-danger)]"
                >
                  清空待确认
                </button>
              )}
            </div>
          </div>
          <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto pr-1">
            {pending.map((it) => {
              const meta = KIND_META[it.kind] ?? KIND_META.ddl;
              return (
              <div
                key={it.id}
                className="flex max-w-full flex-col gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 text-xs text-[var(--rl-ink)]"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`border px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold ${meta.badgeClass}`}>
                    {meta.label}
                  </span>
                  <span className="font-semibold text-[var(--rl-accent)]">[{it.course_name}]</span>
                  <span className="font-semibold">{it.title}</span>
                  {it.date && <span className="font-mono-tech text-[11px] text-[var(--rl-muted)]">{it.date}</span>}
                  {it.location && <span className="text-[11px] text-[var(--rl-muted)]">@{it.location}</span>}
                  <button
                    onClick={() => void onConfirmItem(it.id)}
                    className="ml-1 font-semibold text-[var(--rl-accent)] hover:underline"
                  >
                    <Check className="inline h-3.5 w-3.5" /> 收入文件夹
                  </button>
                  <button
                    onClick={() => void onDeleteItem(it.id)}
                    className="text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                  >
                    ×
                  </button>
                </div>
                {it.notes && (
                  <p className="text-[11px] leading-snug text-[var(--rl-ink-2)]">{it.notes}</p>
                )}
              </div>
              );
            })}
          </div>
        </RhinePanelFrame>
      )}

      {/* Two-Column Course Folders + Contents */}
      <div className="grid min-h-0 flex-1 grid-cols-12 gap-4">
        {/* Left: Course Folders */}
        <div className="col-span-12 lg:col-span-4">
          <RhinePanelFrame className="flex h-full flex-col p-4">
            <div className="mb-3 flex items-center justify-between border-b border-[var(--rl-line)] pb-2">
              <span className="font-mono-tech text-xs font-semibold text-[var(--rl-ink)]">
                课程文件夹 ({folders.length})
              </span>
              <span className="font-mono-tech text-[10px] text-[var(--rl-muted)]">
                AUTO + MANUAL
              </span>
            </div>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {folders.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--rl-muted)]">
                  暂无课程文件夹，请先处理课程或点击右上角新建。
                </div>
              ) : (
                folders.map((fname) => {
                  const count = items.filter(
                    (x) => x.confirmed && x.course_name === fname && !x.done
                  ).length;
                  const active = activeFolder === fname;
                  return (
                    <button
                      key={fname}
                      onClick={() => setActiveFolder(fname)}
                      className={`flex w-full items-center justify-between border px-3 py-2.5 text-left transition-colors ${
                        active
                          ? "border-[var(--rl-signal)] bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
                          : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Folder
                          className={`h-4 w-4 shrink-0 ${
                            active ? "text-[var(--rl-signal-ink)]" : "text-[var(--rl-accent)]"
                          }`}
                        />
                        <span className="truncate text-xs font-semibold">{fname}</span>
                      </span>
                      <span
                        className={`ml-2 shrink-0 font-mono-tech text-[11px] ${
                          active ? "opacity-85" : "text-[var(--rl-muted)]"
                        }`}
                      >
                        {count} 项待办
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </RhinePanelFrame>
        </div>

        {/* Right: Folder Items (DDL / Grading / Exam / Plan) */}
        <div className="col-span-12 lg:col-span-8">
          <RhinePanelFrame className="flex h-full flex-col p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rl-line)] pb-2.5">
              <div className="flex items-center gap-2">
                <BookMarked className="h-4 w-4 text-[var(--rl-accent)]" />
                <span className="text-sm font-bold text-[var(--rl-ink)]">
                  {activeFolder || "请选择课程文件夹"}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ["all", "全部"],
                    ["ddl", "DDL"],
                    ["grading", "考核要求"],
                    ["exam", "考试"],
                    ["plan", "学习计划"],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    onClick={() => setKindFilter(k)}
                    className={`relative z-10 border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      kindFilter === k
                        ? "border-transparent text-[var(--rl-signal-ink)]"
                        : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                    }`}
                  >
                    {kindFilter === k && (
                      <motion.span
                        layoutId="schedule-kind-pill"
                        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                        className="absolute inset-0 -z-10 bg-[var(--rl-signal)]"
                      />
                    )}
                    {label}
                  </button>
                ))}
                <button
                  onClick={() => {
                    setEditingId(null);
                    setShowForm((v) => !v);
                  }}
                  className="ml-1 flex items-center gap-1 bg-[var(--rl-signal)] px-3 py-1 text-xs font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
                >
                  <Plus className="h-3.5 w-3.5" /> 添加条目
                </button>
              </div>
            </div>

            <AnimatePresence>
              {showForm && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  className="mb-3 space-y-2.5 border border-[var(--rl-line)] bg-[var(--rl-field)] p-3.5"
                >
                <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
                  <RhineSelect
                    value={kind}
                    onChange={(val) => setKind(val as any)}
                    options={[
                      { value: "ddl", label: "DDL 截止" },
                      { value: "grading", label: "考核要求" },
                      { value: "exam", label: "考试安排" },
                      { value: "plan", label: "学习计划" },
                    ]}
                  />
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="标题（如：实验一报告 / 平时30%+期末70%）"
                    className="border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2.5 py-1.5 text-xs text-[var(--rl-ink)] md:col-span-2"
                  />
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2.5 py-1.5 font-mono-tech text-xs text-[var(--rl-ink)]"
                  />
                </div>
                <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
                  <input
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="地点 / 提交平台（可选）"
                    className="border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2.5 py-1.5 text-xs text-[var(--rl-ink)]"
                  />
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="详细备注、评分细则或复习范围（可选）"
                    className="border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2.5 py-1.5 text-xs text-[var(--rl-ink)] md:col-span-2"
                  />
                  <button
                    onClick={() => void handleSaveForm()}
                    className="rl-btn-primary px-3 py-1.5 text-xs font-semibold"
                  >
                    {editingId ? "保存修改" : "确认添加"}
                  </button>
                </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {folderItems.length === 0 ? (
                <RhineEmptyState
                  code="PLANNER // 暂无记录"
                  title="当前文件夹暂无规划条目"
                  description="可点击右上角「添加条目」手动新建，或使用「自动识取 DDL/考核」提取课内时间节点。"
                  className="my-2 border-dashed"
                />
              ) : (
                folderItems.map((it) => {
                  const meta = KIND_META[it.kind] ?? KIND_META.ddl;
                  return (
                    <div
                      key={it.id}
                      className="flex items-start justify-between gap-3 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3.5 py-2.5 transition-colors hover:border-[var(--rl-accent)]"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <button
                          onClick={() => void onToggleDone(it)}
                          className="mt-0.5 shrink-0 text-[var(--rl-muted)] hover:text-[var(--rl-accent)]"
                        >
                          {it.done ? (
                            <CheckSquare className="h-4 w-4 text-[var(--rl-accent)]" />
                          ) : (
                            <Square className="h-4 w-4" />
                          )}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`border px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                            <span
                              className={`text-xs font-semibold ${
                                it.done
                                  ? "text-[var(--rl-muted)] line-through"
                                  : "text-[var(--rl-ink)]"
                              }`}
                            >
                              {it.title}
                            </span>
                            {it.date && (
                              <span className="font-mono-tech text-[11px] text-[var(--rl-muted)]">
                                {it.date}
                              </span>
                            )}
                            {it.location && (
                              <span className="text-[11px] text-[var(--rl-muted)]">
                                @{it.location}
                              </span>
                            )}
                          </div>
                          {it.notes && (
                            <p className="mt-1 text-xs leading-relaxed text-[var(--rl-ink-2)]">
                              {it.notes}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <TechTooltip compact label="编辑日程条目">
                          <button
                            onClick={() => startEdit(it)}
                            className="p-1 text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                        </TechTooltip>
                        <TechTooltip compact label="删除日程条目">
                          <button
                            onClick={() => void onDeleteItem(it.id)}
                            className="p-1 text-[var(--rl-muted)] hover:text-[var(--rl-danger)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </TechTooltip>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </RhinePanelFrame>
        </div>
      </div>
    </div>
  );
};
