import React, { lazy } from "react";
import { motion } from "framer-motion";
import { RhineHeaderTelemetry, RhinePanelFrame } from "../RhineDecorations";
import { TechTooltip } from "../TechTooltip";
import { CourseGridView } from "./CourseGridView";

const CourseCassetteCabinet = lazy(() =>
  import("../CourseCassetteCabinet").then((m) => ({ default: m.CourseCassetteCabinet }))
);

interface CourseArchiveViewProps {
  courses: any[];
  downloadRoot: string;
  cabinet3dEnabled?: boolean;
  archiveViewMode: "cabinet" | "grid";
  setArchiveViewMode: (m: "cabinet" | "grid") => void;
  confirmDeleteKey: string | null;
  movingSessionDir: string | null;
  moveTargetCourse: string;
  setMovingSessionDir: (dir: string | null) => void;
  setMoveTargetCourse: (name: string) => void;
  onOpenSession: (sessionPath: string) => void;
  onResumeSession: (
    sessionPath: string,
    title: string,
    options?: { forceRun?: boolean; mode?: "full" | "notes_only" }
  ) => void;
  onMoveSession: (sessionPath: string) => void;
  onDragMoveSession: (sessionPath: string, targetCourse: string) => Promise<void>;
  onRenameCourse: (coursePath: string, newName: string) => Promise<boolean>;
  onRenameSession: (sessionPath: string, newLabel: string) => Promise<boolean>;
  onReorderCourses: (orderedPaths: string[]) => Promise<void>;
  onReorderCourseSessions: (coursePath: string, orderedLabels: string[]) => Promise<void>;
  onDeleteSession: (sessionPath: string, title: string) => void;
  onDeleteCourse: (coursePath: string, courseName: string) => void;
}

const SERENE_EASE = [0.22, 1, 0.36, 1] as const;

export const CourseArchiveView: React.FC<CourseArchiveViewProps> = ({
  courses,
  downloadRoot,
  cabinet3dEnabled = true,
  archiveViewMode,
  setArchiveViewMode,
  confirmDeleteKey,
  movingSessionDir,
  moveTargetCourse,
  setMovingSessionDir,
  setMoveTargetCourse,
  onOpenSession,
  onResumeSession,
  onMoveSession,
  onDragMoveSession,
  onRenameCourse,
  onRenameSession,
  onReorderCourses,
  onReorderCourseSessions,
  onDeleteSession,
  onDeleteCourse,
}) => {
  return (
    <motion.div
      key="courses"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.24, ease: SERENE_EASE }}
      className="space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--rl-line)] pb-3.5">
        <div>
          <div className="flex items-center gap-3 font-mono-tech text-[11px] font-medium text-[var(--rl-accent)]">
            <span>02 // COURSE ARCHIVE</span>
            <RhineHeaderTelemetry label="INDEX // READY" />
          </div>
          <h2 className="mt-0.5 text-xl font-bold text-[var(--rl-ink)]">课程档案库</h2>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          {cabinet3dEnabled && (
            <div className="flex items-center gap-1">
              <button
                onClick={() => setArchiveViewMode("cabinet")}
                className={`border px-2.5 py-1 font-mono-tech text-[11px] font-semibold transition-colors ${
                  archiveViewMode === "cabinet"
                    ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                    : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)]"
                }`}
              >
                3D 唱片展柜
              </button>
              <button
                onClick={() => setArchiveViewMode("grid")}
                className={`border px-2.5 py-1 font-mono-tech text-[11px] font-semibold transition-colors ${
                  archiveViewMode === "grid"
                    ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                    : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)]"
                }`}
              >
                网格卡片
              </button>
            </div>
          )}
          <TechTooltip compact label={downloadRoot}>
            <span className="max-w-[260px] truncate font-mono-tech text-xs text-[var(--rl-muted)]">
              ROOT: {downloadRoot}
            </span>
          </TechTooltip>
        </div>
      </div>

      {courses.length === 0 ? (
        <RhinePanelFrame className="p-10 text-center text-sm text-[var(--rl-muted)]">
          当前 <code>download/</code> 暂无归档课程。
        </RhinePanelFrame>
      ) : archiveViewMode === "cabinet" ? (
        <CourseCassetteCabinet
          courses={courses}
          confirmDeleteKey={confirmDeleteKey}
          movingSessionDir={movingSessionDir}
          moveTargetCourse={moveTargetCourse}
          setMovingSessionDir={setMovingSessionDir}
          setMoveTargetCourse={setMoveTargetCourse}
          onOpenSession={onOpenSession}
          onResumeSession={onResumeSession}
          onMoveSession={onMoveSession}
          onDeleteSession={onDeleteSession}
          onDeleteCourse={onDeleteCourse}
        />
      ) : (
        <CourseGridView
          courses={courses}
          confirmDeleteKey={confirmDeleteKey}
          onOpenSession={onOpenSession}
          onResumeSession={onResumeSession}
          onDragMoveSession={onDragMoveSession}
          onRenameCourse={onRenameCourse}
          onRenameSession={onRenameSession}
          onReorderCourses={onReorderCourses}
          onReorderCourseSessions={onReorderCourseSessions}
          onDeleteSession={onDeleteSession}
          onDeleteCourse={onDeleteCourse}
        />
      )}
    </motion.div>
  );
};
