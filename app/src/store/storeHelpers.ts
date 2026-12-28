import type { ThemeMode } from "../themeRegistry";

export type Tier = "overview" | "courses" | "workbench" | "exam_prep" | "schedule" | "modules" | "settings";

export interface ExamPrepSessionItem {
  session_dir: string;
  folder_name: string;
  label: string;
  time_slot: string;
  has_notes: boolean;
  has_compact: boolean;
  compact_chars: number;
  compact_markdown: string;
  review_status: "unread" | "reviewing" | "mastered";
  is_external?: boolean;
}

export interface ExamPrepOverview {
  course_dir: string;
  course_name: string;
  exam_date: string;
  exam_date_source: "manual" | "schedule" | "";
  has_syllabus?: boolean;
  syllabus_text?: string;
  cheatsheet_markdown: string;
  sessions: ExamPrepSessionItem[];
}
export type SourceMode = "yanhe" | "batch" | "local";
export type { ThemeMode };
export type BannerTone = "info" | "error";

export interface PipelineStepOptions {
  extractSlides: boolean;
  transcribeAsr: boolean;
  aiProofread: boolean;
  generateNotes: boolean;
}

export interface HardwareInfo {
  gpu_available: boolean;
  backend: string;
  device_name: string;
  vram_mb: number | null;
  notes: string;
}

export type ScheduleItemKind = "ddl" | "grading" | "exam" | "plan" | "class" | "study";

export interface CoursePlanItem {
  id: string;
  kind: ScheduleItemKind;
  course_name: string;
  title: string;
  date: string;
  start_time: string;
  end_time: string;
  location: string;
  notes?: string;
  done?: boolean;
  confirmed: boolean;
  source: "manual" | "auto";
}

export interface AppUpdateState {
  mode: "source" | "packaged";
  localVersion: string;
  remoteVersion: string;
  hasUpdate: boolean;
  updateKind?: "ui_bundle" | "full_installer" | "none";
  status: "idle" | "checking" | "available" | "updating" | "ready_restart" | "error";
  percent: number;
  message: string;
  releaseNotes: string;
  currentReleaseNotes?: string;
  downloadUrl: string;
}

const desktopEnv = typeof window !== "undefined" ? (window as any).yanheDesktop : undefined;
export const ENGINE_URL: string = desktopEnv?.engineUrl ?? "http://127.0.0.1:18765";
export const WS_URL: string = desktopEnv?.wsUrl ?? "ws://127.0.0.1:18765/ws/progress";

export function toFriendlyError(raw: unknown, fallback = "操作未完成，请稍后重试"): string {
  const text = typeof raw === "string" ? raw : raw instanceof Error ? raw.message : "";
  const cleaned = text.trim();
  if (!cleaned) return fallback;
  const lower = cleaned.toLowerCase();
  if (lower.includes("failed to fetch") || lower.includes("networkerror") || lower.includes("load failed")) {
    return "无法连接后台引擎，请确认后台服务正在运行";
  }
  if (lower.includes("permission pre-flight rejected") || lower.includes("allowed=false")) {
    return "延河课堂权限校验未通过（Token 可能已过期/未配置，或当前账号无权观看该课次），请前往「系统设置」重新保存延河课堂 Token 后重试";
  }
  if (lower.includes("traceback") || /file\s+"[^"]+"/i.test(cleaned) || /[a-z]:\\[^\s]+/i.test(cleaned)) {
    const firstChineseLine = cleaned
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => /[\u4e00-\u9fa5]/.test(l) && !/file\s+"/i.test(l) && !/[a-z]:\\/i.test(l));
    return firstChineseLine ? firstChineseLine.slice(0, 100) : fallback;
  }
  const firstLine = cleaned.split(/\r?\n/)[0].trim();
  if (/^[a-z0-9_.\s:/-]+$/i.test(firstLine) && !/[\u4e00-\u9fa5]/.test(firstLine)) {
    return fallback;
  }
  return firstLine.slice(0, 120);
}
