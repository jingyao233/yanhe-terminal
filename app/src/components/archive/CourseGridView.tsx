import React, { useState } from "react";
import { Check, GripVertical, Pencil, RotateCcw, X } from "lucide-react";
import { RhinePanelFrame } from "../RhineDecorations";
import { TechTooltip } from "../TechTooltip";
import { handleDragEdgeAutoScroll } from "../../lib/dragAutoScroll";

interface CourseGridViewProps {
  courses: any[];
  confirmDeleteKey: string | null;
  onOpenSession: (sessionPath: string) => void;
  onResumeSession: (
    sessionPath: string,
    title: string,
    options?: { forceRun?: boolean; mode?: "full" | "notes_only" }
  ) => void;
  onDragMoveSession: (sessionPath: string, targetCourse: string) => Promise<void>;
  onRenameCourse: (coursePath: string, newName: string) => Promise<boolean>;
  onRenameSession: (sessionPath: string, newLabel: string) => Promise<boolean>;
  onReorderCourses: (orderedPaths: string[]) => Promise<void>;
  onReorderCourseSessions: (coursePath: string, orderedLabels: string[]) => Promise<void>;
  onDeleteSession: (sessionPath: string, title: string) => void;
  onDeleteCourse: (coursePath: string, courseName: string) => void;
}

type DragPayload =
  | { type: "course"; coursePath: string }
  | { type: "session"; sessionPath: string; sourceCoursePath: string; label: string }
  | null;

export const CourseGridView: React.FC<CourseGridViewProps> = ({
  courses,
  confirmDeleteKey,
  onOpenSession,
  onResumeSession,
  onDragMoveSession,
  onRenameCourse,
  onRenameSession,
  onReorderCourses,
  onReorderCourseSessions,
  onDeleteSession,
  onDeleteCourse,
}) => {
  const [dragPayload, setDragPayload] = useState<DragPayload>(null);
  const [hoverCoursePath, setHoverCoursePath] = useState<string | null>(null);
  const [editingCoursePath, setEditingCoursePath] = useState<string | null>(null);
  const [courseDraftName, setCourseDraftName] = useState("");
  const [editingSessionPath, setEditingSessionPath] = useState<string | null>(null);
  const [sessionDraftLabel, setSessionDraftLabel] = useState("");

  const submitCourseRename = async (coursePath: string) => {
    const ok = await onRenameCourse(coursePath, courseDraftName);
    if (ok) setEditingCoursePath(null);
  };

  const submitSessionRename = async (sessionPath: string) => {
    const ok = await onRenameSession(sessionPath, sessionDraftLabel);
    if (ok) setEditingSessionPath(null);
  };

  const handleCourseDrop = async (targetCourse: any) => {
    setHoverCoursePath(null);
    if (!dragPayload) return;
    if (dragPayload.type === "course" && dragPayload.coursePath !== targetCourse.path) {
      const paths = courses.map((c) => c.path as string);
      const fromIdx = paths.indexOf(dragPayload.coursePath);
      const toIdx = paths.indexOf(targetCourse.path);
      if (fromIdx >= 0 && toIdx >= 0) {
        const next = [...paths];
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        setDragPayload(null);
        await onReorderCourses(next);
        return;
      }
    }
    if (dragPayload.type === "session" && dragPayload.sourceCoursePath !== targetCourse.path) {
      const srcPath = dragPayload.sessionPath;
      setDragPayload(null);
      await onDragMoveSession(srcPath, targetCourse.course_name);
      return;
    }
    setDragPayload(null);
  };

  const handleSessionDrop = async (
    e: React.DragEvent,
    targetCourse: any,
    targetLabel: string
  ) => {
    if (!dragPayload) return;
    if (dragPayload.type === "session" && dragPayload.sourceCoursePath === targetCourse.path) {
      e.stopPropagation();
      setHoverCoursePath(null);
      if (dragPayload.label === targetLabel) {
        setDragPayload(null);
        return;
      }
      const labels = (targetCourse.sessions ?? []).map((s: any) => s.label as string);
      const fromIdx = labels.indexOf(dragPayload.label);
      const toIdx = labels.indexOf(targetLabel);
      if (fromIdx >= 0 && toIdx >= 0) {
        const next = [...labels];
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        setDragPayload(null);
        await onReorderCourseSessions(targetCourse.path, next);
        return;
      }
      setDragPayload(null);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
      {courses.map((c, idx) => {
        const isCourseHover =
          hoverCoursePath === c.path &&
          dragPayload?.type === "session" &&
          dragPayload.sourceCoursePath !== c.path;
        return (
          <div
            key={c.path || idx}
            draggable={editingCoursePath !== c.path && editingSessionPath === null}
            onDragStart={() => setDragPayload({ type: "course", coursePath: c.path })}
            onDragOver={(e) => {
              e.preventDefault();
              handleDragEdgeAutoScroll(e, null);
              if (hoverCoursePath !== c.path) setHoverCoursePath(c.path);
            }}
            onDragLeave={() => {
              if (hoverCoursePath === c.path) setHoverCoursePath(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              void handleCourseDrop(c);
            }}
            onDragEnd={() => {
              setDragPayload(null);
              setHoverCoursePath(null);
            }}
            className="h-full"
          >
            <RhinePanelFrame
              variant="paper"
              className={`rhine-chamfer flex h-full flex-col p-5 transition-all ${
                isCourseHover ? "ring-2 ring-[var(--rl-accent)]" : ""
              }`}
            >
              <div className="flex items-center justify-between font-mono-tech text-[11px] font-semibold text-[var(--rl-accent)]">
                <span className="flex items-center gap-1.5">
                  <GripVertical className="h-3.5 w-3.5 cursor-grab opacity-55" />
                  <span>{c.semester}</span>
                </span>
                <div className="flex items-center gap-2">
                  <span className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-1.5 py-0.5 text-[10px] text-[var(--rl-muted)]">
                    {c.sessions?.length ?? 0} 节
                  </span>
                  <span>ARCHIVE #{String(idx + 1).padStart(2, "0")}</span>
                  <TechTooltip compact label="删除整门课程（点击两次确认）">
                    <button
                      onClick={() => onDeleteCourse(c.path, c.course_name)}
                      className={`px-1 font-sans text-xs leading-none transition-colors ${
                        confirmDeleteKey === `course:${c.path}`
                          ? "bg-[var(--rl-danger-soft)] text-[var(--rl-danger)]"
                          : "text-[var(--rl-muted)] opacity-50 hover:text-[var(--rl-danger)] hover:opacity-100"
                      }`}
                    >
                      {confirmDeleteKey === `course:${c.path}` ? "确认删除?" : "×"}
                    </button>
                  </TechTooltip>
                </div>
              </div>

              <div className="mt-1.5 flex items-center justify-between gap-2">
                {editingCoursePath === c.path ? (
                  <div className="flex flex-1 items-center gap-1.5">
                    <input
                      autoFocus
                      value={courseDraftName}
                      onChange={(e) => setCourseDraftName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void submitCourseRename(c.path);
                        if (e.key === "Escape") setEditingCoursePath(null);
                      }}
                      className="min-w-0 flex-1 border border-[var(--rl-accent)] bg-[var(--rl-field)] px-2 py-1 text-sm font-bold text-[var(--rl-ink)] focus:outline-none"
                    />
                    <TechTooltip compact label="保存课程名" shortcut="Enter">
                      <button
                        onClick={() => void submitCourseRename(c.path)}
                        className="border border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] p-1 text-[var(--rl-accent)]"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    </TechTooltip>
                    <TechTooltip compact label="取消" shortcut="Esc">
                      <button
                        onClick={() => setEditingCoursePath(null)}
                        className="border border-[var(--rl-line)] p-1 text-[var(--rl-muted)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </TechTooltip>
                  </div>
                ) : (
                  <div className="group flex min-w-0 flex-1 items-center gap-1.5">
                    <div className="truncate text-lg font-bold text-[var(--rl-ink)]">
                      {c.course_name}
                    </div>
                    <TechTooltip compact label="重命名课程（同步修改本地文件夹）">
                      <button
                        onClick={() => {
                          setEditingCoursePath(c.path);
                          setCourseDraftName(c.course_name);
                        }}
                        className="shrink-0 p-1 text-[var(--rl-muted)] opacity-0 transition-opacity group-hover:opacity-80 hover:!text-[var(--rl-accent)] hover:!opacity-100"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </TechTooltip>
                  </div>
                )}
              </div>

              {isCourseHover && (
                <div className="mt-2 border border-dashed border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] px-2.5 py-1 text-center font-mono-tech text-[11px] font-semibold text-[var(--rl-accent)]">
                  松手移入《{c.course_name}》
                </div>
              )}

              <div className="mt-3.5 max-h-[280px] space-y-2 overflow-y-auto pr-1">
                {c.sessions?.map((s: any, sIdx: number) => {
                  const primaryTitle = s.meta?.primary_title || s.label;
                  const timeBadge = s.meta?.time_slot || s.label;
                  const isSkippedEmpty = Boolean(s.skipped_empty || s.meta?.skipped_empty);
                  const isInterrupted = Boolean(s.interrupted || s.meta?.status === "interrupted");
                  return (
                    <div
                      key={s.path || sIdx}
                      draggable={editingSessionPath !== s.path}
                      onDragStart={(e) => {
                        e.stopPropagation();
                        setDragPayload({
                          type: "session",
                          sessionPath: s.path,
                          sourceCoursePath: c.path,
                          label: s.label,
                        });
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        handleDragEdgeAutoScroll(e, null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        void handleSessionDrop(e, c, s.label);
                      }}
                      className="space-y-1.5"
                    >
                      <div className="rl-card-interactive group flex w-full items-center justify-between border border-[var(--rl-line)] bg-[var(--rl-field)] transition-all duration-200 hover:border-[var(--rl-accent)] hover:bg-[var(--rl-surface)]">
                        <TechTooltip compact label="拖动排序或跨课程拖拽归类">
                          <span className="cursor-grab pl-2 text-[var(--rl-muted)] opacity-50 group-hover:opacity-100">
                            <GripVertical className="h-3.5 w-3.5" />
                          </span>
                        </TechTooltip>
                        {editingSessionPath === s.path ? (
                          <div className="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-2">
                            <input
                              autoFocus
                              value={sessionDraftLabel}
                              onChange={(e) => setSessionDraftLabel(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") void submitSessionRename(s.path);
                                if (e.key === "Escape") setEditingSessionPath(null);
                              }}
                              className="min-w-0 flex-1 border border-[var(--rl-accent)] bg-[var(--rl-surface)] px-2 py-0.5 text-xs font-semibold text-[var(--rl-ink)] focus:outline-none"
                            />
                            <TechTooltip compact label="保存课次名" shortcut="Enter">
                              <button
                                onClick={() => void submitSessionRename(s.path)}
                                className="border border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] p-1 text-[var(--rl-accent)]"
                              >
                                <Check className="h-3 w-3" />
                              </button>
                            </TechTooltip>
                            <TechTooltip compact label="取消" shortcut="Esc">
                              <button
                                onClick={() => setEditingSessionPath(null)}
                                className="border border-[var(--rl-line)] p-1 text-[var(--rl-muted)]"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </TechTooltip>
                          </div>
                        ) : (
                          <button
                            onClick={() => onOpenSession(s.path)}
                            className="min-w-0 flex-1 px-2.5 py-2 text-left"
                          >
                            <TechTooltip compact label={primaryTitle}>
                              <div className="truncate text-sm font-semibold text-[var(--rl-ink)]">
                                {primaryTitle}
                              </div>
                            </TechTooltip>
                            {(timeBadge !== primaryTitle || isSkippedEmpty || isInterrupted) && (
                              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                {timeBadge !== primaryTitle && (
                                  <span className="truncate font-mono-tech text-[11px] tabular-nums text-[var(--rl-muted)]">
                                    {timeBadge}
                                  </span>
                                )}
                                {isSkippedEmpty && (
                                  <TechTooltip termKey="session_skip_empty">
                                    <span className="shrink-0 border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] px-1.5 py-0.5 font-mono-tech text-[9px] font-bold text-[var(--rl-warn)]">
                                      SKIP // 空课
                                    </span>
                                  </TechTooltip>
                                )}
                                {!isSkippedEmpty && isInterrupted && (
                                  <TechTooltip termKey="session_pause_resume">
                                    <span className="shrink-0 border border-[var(--rl-info-line)] bg-[var(--rl-info-soft)] px-1.5 py-0.5 font-mono-tech text-[9px] font-bold text-[var(--rl-info)]">
                                      PAUSE // 可续跑
                                    </span>
                                  </TechTooltip>
                                )}
                              </div>
                            )}
                          </button>
                        )}
                        <div className="flex shrink-0 items-center gap-1 pr-2">
                          <TechTooltip compact label="重命名课次（同步修改本地文件夹）">
                            <button
                              onClick={() => {
                                setEditingSessionPath(s.path);
                                setSessionDraftLabel(primaryTitle);
                              }}
                              className="p-1 text-[var(--rl-muted)] opacity-0 transition-opacity group-hover:opacity-75 hover:!text-[var(--rl-accent)] hover:!opacity-100"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          </TechTooltip>
                          <TechTooltip
                            compact
                            label={
                              isSkippedEmpty
                                ? "绕过空课阈值 · 全量重跑"
                                : isInterrupted
                                  ? "从断点继续处理"
                                  : "重跑解析流程"
                            }
                          >
                            <button
                              onClick={() =>
                                onResumeSession(
                                  s.path,
                                  primaryTitle,
                                  isSkippedEmpty ? { forceRun: true, mode: "full" } : { mode: "full" }
                                )
                              }
                              className={
                                isSkippedEmpty
                                  ? "border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold text-[var(--rl-warn)] transition-colors hover:bg-[var(--rl-warn)] hover:text-[var(--rl-signal-ink)]"
                                  : isInterrupted
                                    ? "border border-[var(--rl-info-line)] bg-[var(--rl-info-soft)] px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold text-[var(--rl-info)] transition-colors hover:bg-[var(--rl-info)] hover:text-[var(--rl-signal-ink)]"
                                    : "p-1 text-[var(--rl-muted)] opacity-0 transition-opacity group-hover:opacity-75 hover:!text-[var(--rl-accent)] hover:!opacity-100"
                              }
                            >
                              {isSkippedEmpty ? "强制解析" : isInterrupted ? "继续处理" : <RotateCcw className="h-3 w-3" />}
                            </button>
                          </TechTooltip>
                          <TechTooltip compact label="进入学习工作台">
                            <button
                              onClick={() => onOpenSession(s.path)}
                              className="px-1.5 py-0.5 font-mono-tech text-[11px] font-semibold text-[var(--rl-accent)] transition-transform group-hover:translate-x-0.5"
                            >
                              进入 →
                            </button>
                          </TechTooltip>
                          <TechTooltip compact label="删除该节课程（点击两次确认）">
                            <button
                              onClick={() => onDeleteSession(s.path, primaryTitle)}
                              className={`px-1.5 py-0.5 text-xs leading-none transition-all ${
                                confirmDeleteKey === `session:${s.path}`
                                  ? "bg-[var(--rl-danger-soft)] font-semibold text-[var(--rl-danger)] opacity-100"
                                  : "text-[var(--rl-muted)] opacity-0 group-hover:opacity-60 hover:!text-[var(--rl-danger)] hover:!opacity-100"
                              }`}
                            >
                              {confirmDeleteKey === `session:${s.path}` ? "确认删除?" : "×"}
                            </button>
                          </TechTooltip>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </RhinePanelFrame>
          </div>
        );
      })}
    </div>
  );
};
