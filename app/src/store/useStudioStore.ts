import { useEffect, useRef, useState } from "react";
import type { SessionDetail } from "../components/WorkbenchView";
import type { TelemetryEvent } from "../components/TelemetryProgressPanel";

import type { ThemeMode } from "../themeRegistry";
import { isValidThemeMode } from "../themeRegistry";

export type Tier = "overview" | "courses" | "workbench" | "schedule" | "modules" | "settings";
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
  downloadUrl: string;
}

export const ENGINE_URL = window.yanheDesktop?.engineUrl ?? "http://127.0.0.1:18765";
export const WS_URL = window.yanheDesktop?.wsUrl ?? "ws://127.0.0.1:18765/ws/progress";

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

export function useStudioStore() {
  const [tier, setTier] = useState<Tier>("overview");
  const [sourceMode, setSourceMode] = useState<SourceMode>("yanhe");
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem("yanhe_theme");
    return isValidThemeMode(saved) ? saved : "light";
  });
  const [motionDecor, setMotionDecor] = useState<boolean>(() => {
    const saved = localStorage.getItem("yanhe_motion_decor");
    return saved === null ? true : saved === "true";
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("yanhe_theme", theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.motionDecor = String(motionDecor);
    localStorage.setItem("yanhe_motion_decor", String(motionDecor));
  }, [motionDecor]);

  const [hardware, setHardware] = useState<HardwareInfo | null>(null);
  const [downloadRoot, setDownloadRoot] = useState<string>("./download");
  const [config, setConfig] = useState<any>(null);
  const [appUpdate, setAppUpdate] = useState<AppUpdateState>({
    mode: "source",
    localVersion: "0.1.0",
    remoteVersion: "0.1.0",
    hasUpdate: false,
    status: "idle",
    percent: 0,
    message: "点击「检查更新」即可比对 GitHub 最新版本",
    releaseNotes: "",
    downloadUrl: "",
  });
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string>(
    () => localStorage.getItem("yanhe_dismissed_update_ver") || ""
  );
  const didAutoCheckUpdateRef = useRef(false);
  const dismissAppUpdate = (ver: string) => {
    setDismissedUpdateVersion(ver);
    localStorage.setItem("yanhe_dismissed_update_ver", ver);
  };
  const [plugins, setPlugins] = useState<any[]>([]);
  const [courses, setCourses] = useState<any[]>([]);
  const [scheduleItems, setScheduleItems] = useState<CoursePlanItem[]>([]);
  const scheduleCount = scheduleItems.length;

  const [progress, setProgress] = useState<TelemetryEvent | null>(() => {
    try {
      const raw = sessionStorage.getItem("yanhe.latestProgress");
      return raw ? (JSON.parse(raw) as TelemetryEvent) : null;
    } catch {
      return null;
    }
  });
  const [progressHistory, setProgressHistory] = useState<TelemetryEvent[]>(() => {
    try {
      const raw = sessionStorage.getItem("yanhe.progressHistory");
      return raw ? (JSON.parse(raw) as TelemetryEvent[]) : [];
    } catch {
      return [];
    }
  });
  const [running, setRunning] = useState(() => {
    try {
      const raw = sessionStorage.getItem("yanhe.latestProgress");
      if (!raw) return false;
      const p = JSON.parse(raw) as TelemetryEvent;
      return p.stage !== "done" && p.stage !== "error" && p.percent > 0 && p.percent < 100;
    } catch {
      return false;
    }
  });
  const [statusBanner, setStatusBannerState] = useState<string | null>(null);
  const [bannerTone, setBannerTone] = useState<BannerTone>("info");
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const [desktopNotify, setDesktopNotifyState] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("yanhe_desktop_notify");
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });
  const setDesktopNotify = (v: boolean) => {
    setDesktopNotifyState(v);
    try {
      localStorage.setItem("yanhe_desktop_notify", String(v));
    } catch {
      // ignore storage errors
    }
  };

  const setStatusBanner = (msg: string | null, tone: BannerTone = "info") => {
    if (bannerTimerRef.current) {
      clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    setStatusBannerState(msg);
    setBannerTone(tone);
    if (msg) {
      const timeoutMs = tone === "error" ? 10000 : 5000;
      bannerTimerRef.current = setTimeout(() => {
        setStatusBannerState(null);
        bannerTimerRef.current = null;
      }, timeoutMs);
    }
  };
  const notifyInfo = (msg: string) => setStatusBanner(msg, "info");
  const notifyError = (raw: unknown, fallback = "操作失败，请稍后重试") =>
    setStatusBanner(toFriendlyError(raw, fallback), "error");

  const formatApiCostHint = (usage: any): string => {
    if (!usage || Number(usage.calls ?? 0) <= 0) {
      return " · 本次未消耗 API 额度（¥0.00）";
    }
    const totalTok = Number(usage.total_tokens ?? 0);
    const tokLabel =
      totalTok >= 10000
        ? `${(totalTok / 10000).toFixed(2)} 万 Token`
        : `${totalTok} Token`;
    const rmb = Number(usage.estimated_cost_rmb ?? 0);
    const rmbLabel = rmb === 0 ? "¥0.00" : `约 ¥${rmb.toFixed(3)}`;
    return ` · API 花费${rmbLabel}（${tokLabel}）`;
  };

  const notifyTaskComplete = (title: string, detail: string) => {
    notifyInfo(`${title}：${detail}`);
    if (!desktopNotify) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
          audioCtxRef.current = new AudioCtx();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === "suspended") {
          void ctx.resume();
        }
        const now = ctx.currentTime;
        [587.33, 880].forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.value = freq;
          gain.gain.setValueAtTime(0.05, now + idx * 0.12);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.12 + 0.22);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + idx * 0.12);
          osc.stop(now + idx * 0.12 + 0.24);
        });
      }
    } catch {
      // ignore audio context restrictions
    }
    try {
      if (typeof Notification !== "undefined") {
        if (Notification.permission === "granted") {
          new Notification(title, { body: detail });
        } else if (Notification.permission !== "denied") {
          void Notification.requestPermission().then((perm) => {
            if (perm === "granted") new Notification(title, { body: detail });
          });
        }
      }
    } catch {
      // ignore notification errors
    }
  };

  const [yanheToken, setYanheToken] = useState("");
  const [hasSavedToken, setHasSavedToken] = useState(false);
  const [llmApiKey, setLlmApiKey] = useState("");
  const [modelKeyMasked, setModelKeyMasked] = useState("");
  const [asrApiKey, setAsrApiKey] = useState("");
  const [asrKeyMasked, setAsrKeyMasked] = useState("");

  const [yanheSessionId, setYanheSessionId] = useState("");
  const [yanheInspectInfo, setYanheInspectInfo] = useState<{ title: string; course_name: string } | null>(null);
  const [uploadedTranscript, setUploadedTranscript] = useState("");

  const [batchSubMode, setBatchSubMode] = useState<"course" | "ids">("course");
  const [courseIdInput, setCourseIdInput] = useState("");
  const [courseSessions, setCourseSessions] = useState<Array<{ session_id: string; title: string }>>([]);
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [batchCourseName, setBatchCourseName] = useState("延河课程");
  const [rawSessionIdsText, setRawSessionIdsText] = useState("");

  const [videoPath, setVideoPath] = useState("");
  const [localSlidesPath, setLocalSlidesPath] = useState("");
  const [localCourseName, setLocalCourseName] = useState("本地导入课程");
  const [localSessionLabel, setLocalSessionLabel] = useState("本地录播");
  const [pipelineOptions, setPipelineOptions] = useState<PipelineStepOptions>({
    extractSlides: true,
    transcribeAsr: true,
    aiProofread: true,
    generateNotes: true,
  });

  const [activeSessionDir, setActiveSessionDirState] = useState<string | null>(() => {
    const fromQuery = new URLSearchParams(window.location.search).get("session");
    if (fromQuery) return fromQuery;
    try {
      return localStorage.getItem("yanhe.lastSessionDir");
    } catch {
      return null;
    }
  });
  const activeSessionDirRef = useRef<string | null>(activeSessionDir);
  const setActiveSessionDir = (dir: string | null) => {
    activeSessionDirRef.current = dir;
    setActiveSessionDirState(dir);
  };
  const [sessionDetail, setSessionDetail] = useState<SessionDetail | null>(null);
  const [notesDraft, setNotesDraft] = useState("");
  const [aiAnswer, setAiAnswer] = useState<{ answer: string; citations: any[] } | null>(null);
  const [askingAi, setAskingAi] = useState(false);

  const [linkedTimeSec, setLinkedTimeSec] = useState<number>(0);
  const [linkedSlideIndex, setLinkedSlideIndex] = useState<number | null>(null);
  const [syncPulse, setSyncPulse] = useState<number>(0);

  const [mistakes, setMistakes] = useState<any[]>([]);
  const [pomoStats, setPomoStats] = useState<{ total_minutes: number; sessions_count: number }>({
    total_minutes: 0,
    sessions_count: 0,
  });
  const [packResult, setPackResult] = useState<any>(null);
  const [costInfo, setCostInfo] = useState<any>(null);

  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [movingSessionDir, setMovingSessionDir] = useState<string | null>(null);
  const [moveTargetCourse, setMoveTargetCourse] = useState("");
  const [tokenStatus, setTokenStatus] = useState<{
    has_token?: boolean;
    valid?: boolean;
    expired?: boolean;
    message?: string;
  } | null>(null);
  const [taskStartedAt, setTaskStartedAt] = useState<number | null>(null);

  const requestJson = async <T = any>(
    path: string,
    init?: RequestInit,
    fallbackError = "请求失败，请检查后台引擎状态"
  ): Promise<{ ok: true; data: T } | { ok: false; error: string }> => {
    try {
      const res = await fetch(`${ENGINE_URL}${path}`, init);
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = toFriendlyError(data?.detail ?? `错误代码 ${res.status}`, fallbackError);
        notifyError(msg, fallbackError);
        return { ok: false, error: msg };
      }
      return { ok: true, data: data as T };
    } catch (e) {
      const msg = toFriendlyError(e, fallbackError);
      notifyError(msg, fallbackError);
      return { ok: false, error: msg };
    }
  };

  const loadSessionDetail = async (dir: string, silent = false) => {
    try {
      const res = await fetch(`${ENGINE_URL}/api/session/detail?session_dir=${encodeURIComponent(dir)}`);
      if (res.ok) {
        const detail = (await res.json()) as SessionDetail;
        setSessionDetail(detail);
        setNotesDraft(detail.notes_markdown ?? "");
      } else if (!silent) {
        const err = await res.json().catch(() => null);
        notifyError(err?.detail, "读取课次详情失败");
      }
    } catch (e) {
      if (!silent) notifyError(e, "读取课次详情失败，请检查后台引擎");
    }
  };

  const loadSchedule = async (silent = false) => {
    try {
      const res = await fetch(`${ENGINE_URL}/api/schedule`);
      if (res.ok) {
        const data = await res.json();
        setScheduleItems(data.items ?? []);
      } else if (!silent) {
        notifyError("读取课程规划失败", "读取课程规划失败");
      }
    } catch (e) {
      if (!silent) notifyError(e, "读取课程规划失败");
    }
  };

  const loadStudyData = async () => {
    try {
      const [pomoRes, misRes] = await Promise.all([
        fetch(`${ENGINE_URL}/api/study/pomodoro`),
        fetch(`${ENGINE_URL}/api/study/mistakes`),
      ]);
      if (pomoRes.ok) setPomoStats(await pomoRes.json());
      if (misRes.ok) {
        const d = await misRes.json();
        setMistakes(d.items || []);
      }
    } catch {
      // ignore during boot
    }
  };

  const refreshCoursesList = async () => {
    try {
      const cRes = await fetch(`${ENGINE_URL}/api/courses`);
      if (cRes.ok) {
        const cData = await cRes.json();
        const list = cData.courses ?? [];
        setCourses(list);
        if (!activeSessionDirRef.current && list[0]?.sessions?.[0]?.path) {
          const firstDir = list[0].sessions[0].path as string;
          setActiveSessionDir(firstDir);
          await loadSessionDetail(firstDir, true);
        }
      }
    } catch {
      // ignore background refresh error
    }
  };

  const refreshEngineState = async (preferredDir?: string | null) => {
    try {
      const [hRes, cfgRes, pRes, cRes, authRes, authStatusRes, modelRes, asrAuthRes, schRes, progRes] = await Promise.all([
        fetch(`${ENGINE_URL}/api/health`),
        fetch(`${ENGINE_URL}/api/config`),
        fetch(`${ENGINE_URL}/api/plugins`),
        fetch(`${ENGINE_URL}/api/courses`),
        fetch(`${ENGINE_URL}/api/auth/yanhe`),
        fetch(`${ENGINE_URL}/api/auth/yanhe/status`),
        fetch(`${ENGINE_URL}/api/auth/model`),
        fetch(`${ENGINE_URL}/api/auth/asr`),
        fetch(`${ENGINE_URL}/api/schedule`),
        fetch(`${ENGINE_URL}/api/progress`),
      ]);
      if (hRes.ok) {
        const hData = await hRes.json();
        setHardware(hData.hardware);
        setDownloadRoot(hData.download_root);
      }
      if (cfgRes.ok) {
        const cfgData = await cfgRes.json();
        setConfig(cfgData);
        // 后端在配置文件损坏并自动恢复默认时，会带一条一次性中文说明，这里如实弹给用户看。
        if (cfgData && typeof cfgData._warning === "string" && cfgData._warning) {
          notifyInfo(cfgData._warning);
        }
      }
      if (pRes.ok) setPlugins(await pRes.json());
      if (authRes.ok) {
        const aData = await authRes.json();
        setHasSavedToken(Boolean(aData.has_token));
        if (aData.token) setYanheToken((prev) => prev || aData.token);
      }
      if (authStatusRes.ok) {
        const tsData = await authStatusRes.json();
        setTokenStatus(tsData);
        if (tsData.expired) {
          notifyInfo(`提醒：${tsData.message}`);
        }
      }
      if (modelRes.ok) {
        const mData = await modelRes.json();
        setModelKeyMasked(mData.masked || "");
      }
      if (asrAuthRes.ok) {
        const asrData = await asrAuthRes.json();
        setAsrKeyMasked(asrData.masked || "");
      }
      if (schRes.ok) {
        const sData = await schRes.json();
        setScheduleItems(sData.items ?? []);
      }
      if (progRes.ok) {
        const prData = await progRes.json();
        if (prData.latest) {
          const latest: TelemetryEvent = {
            ...prData.latest,
            timestampMs: prData.latest.server_ts ? prData.latest.server_ts * 1000 : Date.now(),
          };
          setProgress(latest);
          const isActive = latest.stage !== "done" && latest.stage !== "error" && latest.percent > 0 && latest.percent < 100;
          setRunning(isActive);
          if (isActive) {
            setTaskStartedAt((prev) => prev ?? (Date.now() - Math.round((latest.elapsed_sec ?? 0) * 1000)));
          }
          try {
            sessionStorage.setItem("yanhe.latestProgress", JSON.stringify(latest));
          } catch {
            // ignore
          }
        }
        if (Array.isArray(prData.history) && prData.history.length > 0) {
          const hist: TelemetryEvent[] = prData.history.map((item: any) => ({
            ...item,
            timestampMs: item.server_ts ? item.server_ts * 1000 : Date.now(),
          }));
          setProgressHistory(hist);
          try {
            sessionStorage.setItem("yanhe.progressHistory", JSON.stringify(hist));
          } catch {
            // ignore
          }
        }
      }
      if (cRes.ok) {
        const cData = await cRes.json();
        const list = cData.courses ?? [];
        setCourses(list);
        const allPaths = new Set<string>(
          list.flatMap((c: any) => (c.sessions ?? []).map((s: any) => s.path as string))
        );
        const currentDir = preferredDir ?? activeSessionDirRef.current;
        const targetDir =
          currentDir && allPaths.has(currentDir)
            ? currentDir
            : (list[0]?.sessions?.[0]?.path ?? null);
        if (targetDir !== activeSessionDirRef.current) {
          setActiveSessionDir(targetDir);
        }
        if (targetDir) {
          await loadSessionDetail(targetDir, true);
        }
      }
      await loadStudyData();
    } catch {
      // Engine booting
    }
  };
  const refreshEngineStateRef = useRef(refreshEngineState);
  refreshEngineStateRef.current = refreshEngineState;
  const refreshCoursesListRef = useRef(refreshCoursesList);
  refreshCoursesListRef.current = refreshCoursesList;

  useEffect(() => {
    let active = true;
    let loaded = false;
    const poll = async () => {
      if (!active || loaded) return;
      try {
        const hRes = await fetch(`${ENGINE_URL}/api/health`);
        if (hRes.ok) {
          loaded = true;
          await refreshEngineState();
        }
      } catch {
        // Engine still booting
      }
    };
    poll();
    const timer = setInterval(poll, 250);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connectWs = () => {
      if (disposed) return;
      try {
        ws = new WebSocket(WS_URL);
        ws.onmessage = (ev) => {
          try {
            const raw = JSON.parse(ev.data) as TelemetryEvent;
            if (raw.stage === "prefetch") {
              setProgress((prev) =>
                prev
                  ? {
                      ...prev,
                      prefetch_index: raw.prefetch_index,
                      prefetch_total: raw.prefetch_total,
                      prefetch_label: raw.prefetch_label,
                      prefetch_percent: raw.prefetch_percent,
                      prefetch_message: raw.prefetch_message,
                    }
                  : prev
              );
              return;
            }
            const stamped: TelemetryEvent = { ...raw, timestampMs: Date.now() };
            setProgress((prev) => {
              const keepPrefetch =
                prev &&
                raw.stage !== "done" &&
                raw.stage !== "error" &&
                typeof prev.prefetch_index === "number" &&
                prev.prefetch_index > (stamped.item_index ?? 0);
              return keepPrefetch
                ? {
                    ...stamped,
                    prefetch_index: prev.prefetch_index,
                    prefetch_total: prev.prefetch_total,
                    prefetch_label: prev.prefetch_label,
                    prefetch_percent: prev.prefetch_percent,
                    prefetch_message: prev.prefetch_message,
                  }
                : stamped;
            });
            if (stamped.stage === "app_update") {
              setAppUpdate((prev) => ({
                ...prev,
                status: prev.status === "ready_restart" ? "ready_restart" : "updating",
                percent: typeof stamped.percent === "number" ? stamped.percent : prev.percent,
                message: stamped.message || prev.message,
              }));
              return;
            }
            try {
              sessionStorage.setItem("yanhe.latestProgress", JSON.stringify(stamped));
            } catch {
              // ignore
            }
            setProgressHistory((prev) => {
              const last = prev[prev.length - 1];
              const next =
                last && last.stage === stamped.stage && last.message === stamped.message
                  ? [...prev.slice(0, -1), stamped]
                  : [...prev.slice(-11), stamped];
              try {
                sessionStorage.setItem("yanhe.progressHistory", JSON.stringify(next));
              } catch {
                // ignore
              }
              return next;
            });
            if (stamped.percent > 0 && stamped.percent < 100 && stamped.stage !== "error") {
              setRunning(true);
              setTaskStartedAt((prev) => prev ?? Date.now());
            }
            if (stamped.item_completed) {
              if (stamped.completed_session_id) {
                setSelectedBatchIds((prev) =>
                  prev.filter((id) => id !== stamped.completed_session_id)
                );
              }
              void refreshCoursesListRef.current();
            }
            if (stamped.stage === "done" || stamped.stage === "error" || stamped.stage === "cancelled") {
              setRunning(false);
              setTaskStartedAt(null);
              void refreshEngineStateRef.current();
            }
          } catch {
            // ignore
          }
        };
        ws.onclose = () => {
          if (!disposed) {
            reconnectTimer = setTimeout(connectWs, 2500);
          }
        };
      } catch {
        if (!disposed) {
          reconnectTimer = setTimeout(connectWs, 2500);
        }
      }
    };

    connectWs();
    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    window.yanheDesktop?.getUpdateMode?.().then((info) => {
      if (!alive || !info) return;
      setAppUpdate((prev) => ({
        ...prev,
        mode: info.mode === "packaged" ? "packaged" : "source",
        localVersion: info.version || prev.localVersion,
        remoteVersion: info.version || prev.remoteVersion,
      }));
    }).catch(() => {});

    const unsub = window.yanheDesktop?.onUpdateEvent?.((ev) => {
      if (!alive || !ev) return;
      if (ev.type === "progress") {
        setAppUpdate((prev) => ({
          ...prev,
          status: "updating",
          percent: Number(ev.percent || 0),
          message: String(ev.message || "正在下载更新..."),
        }));
      } else if (ev.type === "downloaded") {
        setAppUpdate((prev) => ({
          ...prev,
          status: "ready_restart",
          percent: 100,
          remoteVersion: String(ev.version || prev.remoteVersion),
          message: String(ev.message || "安装包已就绪，请重启完成升级"),
        }));
      } else if (ev.type === "error") {
        setAppUpdate((prev) => ({
          ...prev,
          status: "error",
          message: String(ev.message || "更新失败，请稍后重试"),
        }));
      }
    });

    return () => {
      alive = false;
      unsub?.();
    };
  }, []);

  useEffect(() => {
    setAiAnswer(null);
    setPackResult(null);
    setCostInfo(null);
    setLinkedTimeSec(0);
    setLinkedSlideIndex(null);
    setSyncPulse(0);
    if (activeSessionDir) {
      try {
        localStorage.setItem("yanhe.lastSessionDir", activeSessionDir);
      } catch {
        // ignore
      }
      loadSessionDetail(activeSessionDir, true);
    }
  }, [activeSessionDir]);

  const saveConfigPatch = async (updater: (prev: any) => any) => {
    if (!config) return;
    const prevCfg = config;
    const next = updater(config);
    setConfig(next);
    const res = await requestJson(
      "/api/config",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      },
      "保存系统设置失败"
    );
    if (!res.ok) {
      setConfig(prevCfg);
      return;
    }
    notifyInfo("系统设置已保存");
    await refreshEngineState();
  };

  const handleSaveToken = async (tokenOverride?: string) => {
    const raw = typeof tokenOverride === "string" ? tokenOverride : yanheToken;
    const cleaned = raw.trim().replace(/^Bearer\s+/i, "").replace(/^['"]+|['"]+$/g, "").trim();
    if (!cleaned) {
      notifyError("请先输入延河课堂登录凭证");
      return;
    }
    setYanheToken(cleaned);
    const res = await requestJson(
      "/api/auth/yanhe",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: cleaned }),
      },
      "保存延河课堂凭证失败"
    );
    if (res.ok) {
      setHasSavedToken(true);
      notifyInfo("延河课堂凭证已加密保存");
      await refreshEngineState();
    }
  };

  const handleSaveModelKey = async () => {
    if (!llmApiKey.trim()) {
      notifyError("请先输入大模型 API Key");
      return;
    }
    const res = await requestJson(
      "/api/auth/model",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: llmApiKey }),
      },
      "保存大模型密钥失败"
    );
    if (res.ok) {
      setLlmApiKey("");
      notifyInfo("文字总结大模型密钥已加密保存");
      await refreshEngineState();
    }
  };

  const handleSaveAsrKey = async () => {
    if (!asrApiKey.trim()) {
      notifyError("请先输入语音识别 API Key");
      return;
    }
    const res = await requestJson(
      "/api/auth/asr",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: asrApiKey }),
      },
      "保存语音识别密钥失败"
    );
    if (res.ok) {
      setAsrApiKey("");
      notifyInfo("语音识别密钥已加密保存");
      await refreshEngineState();
    }
  };

  const isPluginEnabled = (pluginId: string): boolean => {
    const p = plugins.find((x) => x.id === pluginId);
    return p ? Boolean(p.enabled) : true;
  };

  const handleToggleMotionDecor = async (enabled: boolean) => {
    setMotionDecor(enabled);
    const fxPlugin = plugins.find((x) => x.id === "rhine-fx");
    if (fxPlugin && Boolean(fxPlugin.enabled) !== enabled) {
      const res = await requestJson(
        "/api/plugins/rhine-fx/toggle",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled }),
        },
        "同步动效模块状态失败"
      );
      if (res.ok) {
        await refreshEngineState();
      }
    }
  };

  const handleTogglePlugin = async (plugin: any) => {
    if (plugin?.optional === false && plugin?.enabled) {
      notifyError(`「${plugin.name ?? plugin.id}」属于核心底座模块，不可停用`);
      return;
    }
    const nextEnabled = !plugin.enabled;
    const res = await requestJson(
      `/api/plugins/${plugin.id}/toggle`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: nextEnabled }),
      },
      "切换模块开关失败"
    );
    if (res.ok) {
      if (plugin?.id === "rhine-fx") {
        setMotionDecor(nextEnabled);
      }
      notifyInfo(`已${nextEnabled ? "开启" : "停用"}模块「${plugin.name ?? plugin.id}」，相关页面入口已同步刷新`);
      await refreshEngineState();
    }
  };

  const handleApplyPluginPreset = async (mode: "full" | "eco") => {
    const targetMap: Record<string, boolean> =
      mode === "full"
        ? {
            "3d-cabinet": true,
            "rich-notes": true,
            "knowledge-graph": true,
            "study-loop": true,
            "rhine-fx": true,
          }
        : {
            "3d-cabinet": false,
            "rich-notes": false,
            "knowledge-graph": false,
            "study-loop": true,
            "rhine-fx": false,
          };
    for (const p of plugins) {
      if (p.optional === false) continue;
      const desired = targetMap[p.id];
      if (typeof desired === "boolean" && Boolean(p.enabled) !== desired) {
        await requestJson(
          `/api/plugins/${p.id}/toggle`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled: desired }),
          },
          `切换模块「${p.name ?? p.id}」失败`
        );
      }
    }
    await refreshEngineState();
    setMotionDecor(mode === "full");
    notifyInfo(
      mode === "full"
        ? "已切换为「全功能科研模式」：5 大扩展模块已全部激活"
        : "已切换为「轻量化省电模式」：已收起 3D 展柜、3D/图表富媒体、知识图谱与重度动效"
    );
  };

  const handleChangeDownloadRoot = async () => {
    const dir = await window.yanheDesktop?.pickDirectory();
    if (!dir) return;
    const res = await requestJson(
      "/api/storage/root",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storage_root: dir }),
      },
      "切换存储路径失败"
    );
    if (res.ok) {
      notifyInfo(`存储路径已切换至 ${dir}`);
      await refreshEngineState();
    }
  };

  const handleInspectYanhe = async () => {
    setStatusBanner(null);
    if (!yanheSessionId.trim()) {
      notifyError("请先填写课次编号");
      return;
    }
    const res = await requestJson(
      "/api/yanhe/inspect",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: yanheSessionId, token: yanheToken }),
      },
      "校验失败，请检查系统设置中的登录凭证"
    );
    if (res.ok) {
      setYanheInspectInfo({ title: res.data.title, course_name: res.data.course_name });
      notifyInfo(`已确认课次：${res.data.course_name} · ${res.data.title}`);
    }
  };

  const normalizeCompareSegment = (raw: string): string =>
    raw
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .trim()
      .replace(/^\.+|\.+$/g, "");

  const normalizeSessionKey = (raw: string): string => {
    const collapsed = raw.replace(/[\s\u3000]+/g, " ").trim();
    const unified = collapsed.replace(
      /第\s*(\d+)\s*周\s*(星期[一二三四五六日天]|周[一二三四五六日天])\s*第\s*(\d+)\s*大节/g,
      (_m, w, wd: string, slot) => {
        const weekday = wd.startsWith("周") ? `星期${wd.slice(1)}` : wd;
        return `第${w}周 ${weekday} 第${slot}大节`;
      }
    );
    return normalizeCompareSegment(unified);
  };

  const extractWeekSlotKey = (raw: string): string => {
    const m = raw.match(
      /第\s*(\d+)\s*周\s*(星期[一二三四五六日天]|周[一二三四五六日天])\s*第\s*(\d+)\s*大节/
    );
    if (!m) return "";
    const wd = m[2].startsWith("周") ? `星期${m[2].slice(1)}` : m[2];
    return `第${m[1]}周 ${wd} 第${m[3]}大节`;
  };

  const isSessionArchived = (
    courseName: string,
    sessionTitle: string,
    sessionId?: string
  ): boolean => {
    const normTitle = normalizeSessionKey(sessionTitle);
    const titleSlot = extractWeekSlotKey(sessionTitle);
    const normCourse = normalizeCompareSegment(courseName);
    const ignoreCourseFilter =
      !normCourse || normCourse === "延河课程" || normCourse.startsWith("课程_");
    for (const c of courses) {
      const cName = normalizeCompareSegment(String(c.course_name ?? ""));
      if (!ignoreCourseFilter && cName !== normCourse) {
        continue;
      }
      for (const s of c.sessions ?? []) {
        const primary = normalizeSessionKey(String(s.meta?.primary_title ?? ""));
        const slot = normalizeSessionKey(String(s.meta?.time_slot ?? ""));
        const label = normalizeSessionKey(String(s.label ?? ""));
        const localSlot = extractWeekSlotKey(slot || label);
        const metaSid = String(s.meta?.session_id ?? "").trim();
        if (
          (normTitle && (label === normTitle || primary === normTitle || slot === normTitle)) ||
          (titleSlot && localSlot && titleSlot === localSlot) ||
          (sessionId && (metaSid === sessionId || label.includes(sessionId) || slot.includes(sessionId)))
        ) {
          return true;
        }
      }
    }
    return false;
  };

  const handleInspectCourse = async () => {
    setStatusBanner(null);
    if (!courseIdInput.trim()) {
      notifyError("请先填写课程码");
      return;
    }
    const res = await requestJson(
      "/api/yanhe/inspect-course",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_id: courseIdInput, token: yanheToken }),
      },
      "课程查询失败，请检查课程码和登录凭证"
    );
    if (res.ok) {
      const cName = res.data.course_name || "延河课程";
      const fetched: Array<{ session_id: string; title: string }> = res.data.sessions || [];
      setBatchCourseName(cName);
      setCourseSessions(fetched);
      const unarchivedIds = fetched
        .filter((s) => !isSessionArchived(cName, s.title, s.session_id))
        .map((s) => s.session_id);
      const archivedCount = fetched.length - unarchivedIds.length;
      setSelectedBatchIds(unarchivedIds);
      notifyInfo(
        archivedCount > 0
          ? `已读取《${cName}》共 ${fetched.length} 节（已自动取消勾选 ${archivedCount} 节已归档课次）`
          : `已读取《${cName}》共 ${fetched.length} 节课次`
      );
    }
  };

  const parsedManualIds = rawSessionIdsText
    .split(/[\s,，;；]+/)
    .map((raw) => {
      const s = raw.trim();
      if (!s) return "";
      if (/^\d+$/.test(s)) return s;
      const m =
        s.match(/(?:session_id|video_id|sessionId|id)=([0-9]{4,})/i) ||
        s.match(/\/(?:video|session|live|playback)\/([0-9]{4,})/i) ||
        s.match(/\/([0-9]{5,})(?:[/?#]|$)/);
      return m ? m[1] : s;
    })
    .filter(Boolean);

  const handleRunPipeline = async () => {
    setRunning(true);
    setStatusBanner(null);
    setProgress({ stage: "init", percent: 1, message: "正在初始化处理任务..." });
    try {
      const stepFlags = {
        extract_slides: pipelineOptions.extractSlides,
        transcribe_asr: pipelineOptions.transcribeAsr,
        ai_proofread: pipelineOptions.aiProofread,
        generate_notes: pipelineOptions.generateNotes,
      };
      if (sourceMode === "batch") {
        const ids = batchSubMode === "course" ? selectedBatchIds : parsedManualIds;
        const res = await requestJson(
          "/api/yanhe/batch-run",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              session_ids: ids,
              token: yanheToken,
              semester: "2026-2027-1",
              course_name: batchSubMode === "course" ? batchCourseName : "延河课堂",
              ...stepFlags,
            }),
          },
          "批量拉流失败，请检查网络与登录凭证"
        );
        if (res.ok) {
          const data = res.data;
          if (data.status === "cancelled") {
            notifyInfo(`批量队列已终止：已完成 ${data.count ?? 0} 节，未开始任务已清理`);
          } else {
            const failedCount = Number(data.failed_count ?? 0);
            if (failedCount > 0) {
              const firstFew = (data.failed ?? [])
                .slice(0, 2)
                .map((f: any) => `${f.title || f.session_id}`)
                .join("、");
              notifyError(
                `批量队列完成：成功 ${data.count} 节，跳过 ${failedCount} 节（${firstFew}${failedCount > 2 ? " 等" : ""}）`
              );
            } else {
              notifyTaskComplete(
                "批量课程处理完成",
                `共成功归档 ${data.count} 节课程${formatApiCostHint(data.api_usage)}`
              );
            }
          }
          if (batchSubMode === "course") {
            const failedSet = new Set<string>(
              (data.failed ?? []).map((f: any) => String(f.session_id ?? ""))
            );
            setSelectedBatchIds((prev) => prev.filter((id) => failedSet.has(id)));
          }
          const lastCompletedDir =
            Array.isArray(data.results) && data.results.length > 0
              ? (data.results[data.results.length - 1]?.session_dir as string | undefined)
              : undefined;
          if (lastCompletedDir) {
            setActiveSessionDir(lastCompletedDir);
          }
          await refreshEngineState(lastCompletedDir ?? activeSessionDirRef.current);
        }
        setRunning(false);
        return;
      }

      const endpoint =
        sourceMode === "yanhe" ? "/api/yanhe/fetch-and-run" : "/api/pipeline/run-local";
      const body =
        sourceMode === "yanhe"
          ? {
              session_id: yanheSessionId,
              token: yanheToken,
              semester: "2026-2027-1",
              course_name: yanheInspectInfo?.course_name ?? "延河课堂",
              session_label: yanheInspectInfo?.title ?? undefined,
              transcript_path: uploadedTranscript || null,
              slides_file: localSlidesPath || null,
              ...stepFlags,
            }
          : {
              video_path: videoPath,
              transcript_json: uploadedTranscript || null,
              slides_file: localSlidesPath || null,
              semester: "2026-2027-1",
              course_name: localCourseName.trim() || "本地导入课程",
              session_label: localSessionLabel.trim() || "本地录播",
              ...stepFlags,
            };

      const res = await requestJson(
        endpoint,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
        "课程处理失败，请检查输入信息与后台设置"
      );
      if (res.ok) {
        const newDir = res.data.session_dir as string;
        if (res.data.status === "cancelled") {
          notifyInfo("任务已终止，当前进度已保留（可在档案库继续处理）");
          setRunning(false);
          await refreshEngineState();
        } else {
          setActiveSessionDir(newDir);
          notifyTaskComplete(
            "课程处理完成",
            `已完成识别与笔记整理，并归档至课程库${formatApiCostHint(res.data.metrics?.api_usage)}`
          );
          await refreshEngineState(newDir);
        }
      } else {
        setRunning(false);
      }
    } catch (e) {
      notifyError(e, "任务运行失败");
      setRunning(false);
    }
  };

  const handleExport = async (fmt: "pdf" | "pptx" | "docx" | "md" | "txt" | "srt") => {
    if (!sessionDetail) return;
    const res = await requestJson(
      "/api/session/export",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDetail.session_dir, format: fmt }),
      },
      `导出 ${fmt.toUpperCase()} 失败`
    );
    if (res.ok) {
      notifyInfo(`已导出 ${fmt.toUpperCase()}`);
      window.yanheDesktop?.openPath(res.data.path);
    }
  };

  const handleDeleteCourse = async (courseDir: string, courseName: string) => {
    const key = `course:${courseDir}`;
    if (confirmDeleteKey !== key) {
      setConfirmDeleteKey(key);
      window.setTimeout(() => setConfirmDeleteKey((prev) => (prev === key ? null : prev)), 3000);
      return;
    }
    setConfirmDeleteKey(null);
    if (activeSessionDir && activeSessionDir.toLowerCase().startsWith(courseDir.toLowerCase())) {
      setActiveSessionDir(null);
      setSessionDetail(null);
      await new Promise((r) => window.setTimeout(r, 120));
    }
    const res = await requestJson(
      `/api/course?course_dir=${encodeURIComponent(courseDir)}`,
      { method: "DELETE" },
      "删除课程失败"
    );
    if (res.ok) {
      notifyInfo(`已删除课程《${courseName}》`);
      await refreshEngineState();
    }
  };

  const handleDeleteSession = async (sessionDir: string, label: string) => {
    const key = `session:${sessionDir}`;
    if (confirmDeleteKey !== key) {
      setConfirmDeleteKey(key);
      window.setTimeout(() => setConfirmDeleteKey((prev) => (prev === key ? null : prev)), 3000);
      return;
    }
    setConfirmDeleteKey(null);
    if (activeSessionDir === sessionDir) {
      setActiveSessionDir(null);
      setSessionDetail(null);
      await new Promise((r) => window.setTimeout(r, 120));
    }
    const res = await requestJson(
      `/api/session?session_dir=${encodeURIComponent(sessionDir)}`,
      { method: "DELETE" },
      "删除课次失败"
    );
    if (res.ok) {
      notifyInfo(`已删除课次「${label}」`);
      await refreshEngineState();
    }
  };

  useEffect(() => {
    if (!config || didAutoCheckUpdateRef.current) return;
    didAutoCheckUpdateRef.current = true;
    const timer = window.setTimeout(() => {
      void handleCheckAppUpdate(undefined, undefined, undefined, true);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [config]);

  const handleResumeSession = async (
    sessionDir: string,
    label: string,
    options?: { forceRun?: boolean; mode?: "full" | "notes_only" }
  ) => {
    const forceRun = Boolean(options?.forceRun);
    const mode = options?.mode ?? "full";
    const actionText = mode === "notes_only" ? "重做 AI 笔记" : forceRun ? "强制完整识别" : "重跑完整流程";
    setRunning(true);
    setTier("overview");
    notifyInfo(`正在对「${label}」执行${actionText}...`);
    setProgress({ stage: "init", percent: 2, message: `正在准备「${label}」(${actionText})...` });
    const res = await requestJson(
      "/api/session/resume",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDir, force_run: forceRun, mode }),
      },
      `「${label}」${actionText}失败`
    );
    if (res.ok) {
      if (res.data?.status === "cancelled") {
        notifyInfo(`「${label}」已终止，当前断点已保留`);
        setRunning(false);
        await refreshEngineState();
      } else {
        setActiveSessionDir(sessionDir);
        notifyInfo(`「${label}」${actionText}完成`);
        await refreshEngineState();
      }
    } else {
      setRunning(false);
    }
  };

  const handleMoveSession = async (sessionDir: string) => {
    const target = moveTargetCourse.trim();
    if (!target) {
      notifyError("请输入目标课程名称");
      return;
    }
    const res = await requestJson(
      "/api/session/move",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDir, target_course: target }),
      },
      "转移课次失败"
    );
    if (res.ok) {
      if (activeSessionDir === sessionDir && res.data.session_dir) {
        setActiveSessionDir(res.data.session_dir);
      }
      setMovingSessionDir(null);
      setMoveTargetCourse("");
      notifyInfo(`已转移至课程文件夹《${target}》`);
      await refreshEngineState();
    }
  };

  const handleDragMoveSession = async (sessionDir: string, targetCourse: string) => {
    const target = targetCourse.trim();
    if (!target) return;
    const res = await requestJson(
      "/api/session/move",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDir, target_course: target }),
      },
      "跨课程移动失败"
    );
    if (res.ok) {
      if (activeSessionDir === sessionDir && res.data.session_dir) {
        setActiveSessionDir(res.data.session_dir);
      }
      notifyInfo(`已移动到课程《${target}》`);
      await refreshEngineState();
    }
  };

  const handleRenameCourse = async (courseDir: string, newName: string): Promise<boolean> => {
    const trimmed = newName.trim();
    if (!trimmed) {
      notifyError("课程名称不能为空");
      return false;
    }
    const res = await requestJson(
      "/api/course/rename",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_dir: courseDir, new_name: trimmed }),
      },
      "重命名课程失败"
    );
    if (res.ok) {
      const oldDir = String(res.data.old_course_dir ?? courseDir);
      const newDir = String(res.data.course_dir ?? courseDir);
      if (activeSessionDir && activeSessionDir.toLowerCase().startsWith(oldDir.toLowerCase())) {
        const suffix = activeSessionDir.slice(oldDir.length);
        setActiveSessionDir(`${newDir}${suffix}`);
      }
      notifyInfo(`已重命名课程为《${res.data.course_name}》`);
      await refreshEngineState();
      return true;
    }
    return false;
  };

  const handleRenameSession = async (sessionDir: string, newLabel: string): Promise<boolean> => {
    const trimmed = newLabel.trim();
    if (!trimmed) {
      notifyError("课次名称不能为空");
      return false;
    }
    const res = await requestJson(
      "/api/session/rename",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDir, new_label: trimmed }),
      },
      "重命名课次失败"
    );
    if (res.ok) {
      if (activeSessionDir === sessionDir && res.data.session_dir) {
        setActiveSessionDir(res.data.session_dir);
      }
      notifyInfo(`已重命名课次为「${trimmed}」`);
      await refreshEngineState();
      return true;
    }
    return false;
  };

  const handleReorderCourses = async (orderedPaths: string[]) => {
    const res = await requestJson(
      "/api/courses/reorder",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ordered_paths: orderedPaths }),
      },
      "保存课程排序失败"
    );
    if (res.ok) {
      await refreshEngineState();
    }
  };

  const handleReorderCourseSessions = async (courseDir: string, orderedLabels: string[]) => {
    const res = await requestJson(
      "/api/course/sessions/reorder",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_dir: courseDir, ordered_labels: orderedLabels }),
      },
      "保存课次排序失败"
    );
    if (res.ok) {
      await refreshEngineState();
    }
  };

  const handleBackupLibrary = async (includeMedia = false) => {
    const res = await requestJson(
      "/api/storage/backup",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ include_media: includeMedia }),
      },
      "整库备份失败"
    );
    if (res.ok) {
      notifyInfo(`已备份 ${res.data.file_count} 个文件至 ${res.data.path}`);
    }
  };

  // --- Workbench Unified Actions ---
  const handleSaveNotes = async () => {
    if (!sessionDetail) return;
    const res = await requestJson(
      "/api/notes/save",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDetail.session_dir, content: notesDraft }),
      },
      "保存笔记失败，请检查文件权限或磁盘空间"
    );
    if (res.ok) {
      notifyInfo("笔记已保存至本地");
      await loadSessionDetail(sessionDetail.session_dir, true);
    }
  };

  const handleCaptureSlide = async (timestampSec: number) => {
    if (!sessionDetail) return;
    const res = await requestJson(
      "/api/slides/capture",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDetail.session_dir, timestamp_sec: timestampSec }),
      },
      "补截当前视频帧失败"
    );
    if (res.ok) {
      notifyInfo(`已在 ${Math.round(timestampSec)} 秒处补截一页 PPT`);
      await loadSessionDetail(sessionDetail.session_dir, true);
    }
  };

  const handleReorderSlides = async (orderedIds: string[]) => {
    if (!sessionDetail) return;
    const res = await requestJson(
      "/api/slides/reorder",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDetail.session_dir, ordered_ids: orderedIds }),
      },
      "调整 PPT 顺序失败"
    );
    if (res.ok) {
      notifyInfo("PPT 顺序已更新");
      await loadSessionDetail(sessionDetail.session_dir, true);
    }
  };

  const handleDeleteSlide = async (slideId: string) => {
    if (!sessionDetail) return;
    const res = await requestJson(
      "/api/slides/delete",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDetail.session_dir, slide_id: slideId }),
      },
      "删除 PPT 页面失败"
    );
    if (res.ok) {
      notifyInfo(`已删除幻灯片 ${slideId}`);
      await loadSessionDetail(sessionDetail.session_dir, true);
    }
  };

  const handleEnhanceSlide = async (slideId: string): Promise<boolean> => {
    if (!sessionDetail) return false;
    const res = await requestJson(
      "/api/slides/enhance",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDetail.session_dir, slide_id: slideId }),
      },
      "增强 PPT 画面失败"
    );
    if (res.ok) {
      notifyInfo(`已增强幻灯片 ${slideId}`);
      await loadSessionDetail(sessionDetail.session_dir, true);
      return true;
    }
    return false;
  };

  const handleImportSlides = async (
    filePath: string,
    mode: "replace" | "append" = "replace"
  ): Promise<boolean> => {
    if (!sessionDetail) return false;
    const res = await requestJson(
      "/api/slides/import",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_dir: sessionDetail.session_dir,
          file_path: filePath,
          mode,
        }),
      },
      "导入 PPT 失败"
    );
    if (res.ok) {
      notifyInfo(
        `已${mode === "append" ? "追加" : "导入"} ${res.data.imported_count ?? 0} 页 PPT（当前共 ${res.data.total_slides ?? 0} 页）`
      );
      await loadSessionDetail(sessionDetail.session_dir, true);
      await refreshCoursesList();
      return true;
    }
    return false;
  };

  const handleMergeSlides = async (slideIdA: string, slideIdB: string): Promise<boolean> => {
    if (!sessionDetail) return false;
    const res = await requestJson(
      "/api/slides/merge",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_dir: sessionDetail.session_dir,
          slide_id_a: slideIdA,
          slide_id_b: slideIdB,
        }),
      },
      "合并 PPT 页面失败"
    );
    if (res.ok) {
      notifyInfo(`已合并 ${slideIdA} 与 ${slideIdB}`);
      await loadSessionDetail(sessionDetail.session_dir, true);
      return true;
    }
    return false;
  };

  const handleExportHandout = async () => {
    if (!sessionDetail) return;
    const res = await requestJson(
      "/api/session/export-handout",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDetail.session_dir, grid: "2x2", invert_ink: true }),
      },
      "导出省墨讲义失败"
    );
    if (res.ok) {
      notifyInfo("省墨讲义 PDF 已生成");
      if (res.data.path) window.yanheDesktop?.openPath(res.data.path);
    }
  };

  const handleAskAi = async (
    question: string,
    selectedText: string,
    target?: { slideId?: string; imageDataUrl?: string; timeSec?: number }
  ) => {
    if (!sessionDetail || !question.trim()) return;
    setAskingAi(true);
    try {
      const res = await requestJson(
        "/api/notes/ask-ai",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            session_dir: sessionDetail.session_dir,
            question,
            selected_text: selectedText,
            slide_id: target?.slideId ?? "",
            image_data_url: target?.imageDataUrl ?? "",
            time_sec: target?.timeSec ?? null,
          }),
        },
        "AI 提问失败，请检查大模型配置"
      );
      if (res.ok) setAiAnswer(res.data);
    } finally {
      setAskingAi(false);
    }
  };

  const handleReproofTranscript = async () => {
    if (!sessionDetail) return;
    notifyInfo("AI 正在重新整理逐字稿，请稍候...");
    const res = await requestJson(
      "/api/transcript/reproof",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDetail.session_dir }),
      },
      "AI 校对失败，请检查大模型设置"
    );
    if (res.ok) {
      const report = res.data.report ?? {};
      const failed = Number(report.windows_failed ?? 0);
      notifyInfo(
        `AI 校对完成：${report.windows_ok ?? 0}/${report.windows_total ?? 0} 窗口成功，共 ${res.data.segments?.length ?? 0} 句` +
          (failed ? `（${failed} 窗口回退本地整理）` : "")
      );
      await loadSessionDetail(sessionDetail.session_dir, true);
    }
  };

  const resolveSlideIndexByTime = (
    sec: number,
    slides: SessionDetail["slides"]
  ): number | null => {
    if (!slides || slides.length === 0) return null;
    for (let i = 0; i < slides.length; i++) {
      const segs = slides[i].segments ?? [];
      if (segs.some((seg) => sec >= seg.start_sec - 0.5 && sec <= seg.end_sec + 0.5)) {
        return i + 1;
      }
    }
    let bestIdx: number | null = null;
    let bestStart = -1;
    for (let i = 0; i < slides.length; i++) {
      for (const seg of slides[i].segments ?? []) {
        if (seg.start_sec <= sec && seg.start_sec >= bestStart) {
          bestStart = seg.start_sec;
          bestIdx = i + 1;
        }
      }
    }
    return bestIdx ?? 1;
  };

  const jumpToTime = (sec: number) => {
    const safeSec = Math.max(0, Number.isFinite(sec) ? sec : 0);
    setLinkedTimeSec(safeSec);
    setLinkedSlideIndex(resolveSlideIndexByTime(safeSec, sessionDetail?.slides ?? []));
    setSyncPulse((p) => p + 1);
  };

  const jumpToSlide = (slideIndexOrId: number | string) => {
    const slides = sessionDetail?.slides ?? [];
    if (slides.length === 0) return;
    let targetIdx = -1;
    if (typeof slideIndexOrId === "number") {
      const num = Math.round(slideIndexOrId);
      const expectedId = `slide_${String(num).padStart(3, "0")}`;
      targetIdx = slides.findIndex((s) => s.slide_id === expectedId);
      if (targetIdx < 0) {
        targetIdx = Math.max(0, Math.min(slides.length - 1, num - 1));
      }
    } else {
      targetIdx = slides.findIndex((s) => s.slide_id === slideIndexOrId);
    }
    if (targetIdx < 0) return;
    const targetSlide = slides[targetIdx];
    const startSec = Number(targetSlide.segments?.[0]?.start_sec ?? 0);
    setLinkedSlideIndex(targetIdx + 1);
    setLinkedTimeSec(Math.max(0, startSec));
    setSyncPulse((p) => p + 1);
  };

  // --- Study Toolbox Unified Actions ---
  const handleGenerateStudyPack = async () => {
    if (!sessionDetail) return;
    const [packRes, costRes] = await Promise.all([
      requestJson(
        "/api/notes/study-pack",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ session_dir: sessionDetail.session_dir, notes_markdown: notesDraft }),
        },
        "生成复习包失败"
      ),
      requestJson(
        "/api/notes/estimate-cost",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: notesDraft }),
        },
        "估算 Token 用量失败"
      ),
    ]);
    if (packRes.ok) {
      setPackResult(packRes.data);
      notifyInfo("Quiz / Anki / 速查表已生成");
    }
    if (costRes.ok) setCostInfo(costRes.data);
  };

  const handleRefineNotesSelection = async () => {
    const res = await requestJson(
      "/api/notes/refine-selection",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selected_text: notesDraft, instruction: "精炼并补充考点标注与LaTeX" }),
      },
      "公式与考点标注失败"
    );
    if (res.ok && res.data.refined_text) {
      setNotesDraft(res.data.refined_text);
      notifyInfo("已完成公式与考点标注（记得点击保存）");
    }
  };

  const handleExportEcosystem = async (target: "obsidian" | "notion" | "yuque") => {
    if (!sessionDetail) return;
    const res = await requestJson(
      "/api/session/export-ecosystem",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: sessionDetail.session_dir, target, notes_markdown: notesDraft }),
      },
      `导出 ${target} 格式失败`
    );
    if (res.ok) {
      notifyInfo(`已导出 ${target === "obsidian" ? "Obsidian" : target === "notion" ? "Notion" : "语雀"} 格式`);
      if (res.data.path) window.yanheDesktop?.openPath(res.data.path);
    }
  };

  const handleLogPomodoro = async (minutes: number, courseName: string) => {
    const res = await requestJson(
      "/api/study/pomodoro",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ minutes, course_name: courseName }),
      },
      "记录番茄钟专注时长失败"
    );
    if (res.ok) {
      setPomoStats(res.data);
      notifyInfo(`已完成 ${minutes} 分钟番茄专注`);
    }
  };

  const handleAddMistake = async (courseName: string, question: string, analysis: string) => {
    if (!question.trim()) {
      notifyError("请先输入错题或易错知识点");
      return false;
    }
    const res = await requestJson(
      "/api/study/mistakes",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_name: courseName, question: question.trim(), analysis: analysis.trim() }),
      },
      "记入错题本失败"
    );
    if (res.ok) {
      setMistakes(res.data.items || []);
      notifyInfo("已记入错题本");
      return true;
    }
    return false;
  };

  const handleDeleteMistake = async (id: string) => {
    const res = await requestJson(
      `/api/study/mistakes/${id}`,
      { method: "DELETE" },
      "删除错题记录失败"
    );
    if (res.ok) {
      setMistakes(res.data.items || []);
      notifyInfo("已删除该条错题记录");
    }
  };

  // --- Schedule Unified Actions ---
  const handleSaveScheduleItem = async (payload: Record<string, any>, editingId: string | null): Promise<boolean> => {
    const res = editingId
      ? await requestJson(
          `/api/schedule/${editingId}`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
          "修改规划条目失败"
        )
      : await requestJson(
          "/api/schedule",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
          "新增规划条目失败"
        );
    if (res.ok) {
      setScheduleItems(res.data.items ?? []);
      notifyInfo(editingId ? "规划条目已更新" : "已添加新规划条目");
      return true;
    }
    return false;
  };

  const handleToggleScheduleDone = async (item: CoursePlanItem) => {
    const res = await requestJson(
      `/api/schedule/${item.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ done: !item.done }),
      },
      "更新完成状态失败"
    );
    if (res.ok) {
      setScheduleItems(res.data.items ?? []);
    }
  };

  const handleConfirmScheduleItem = async (id: string) => {
    const res = await requestJson(
      `/api/schedule/${id}/confirm`,
      { method: "POST" },
      "确认收入文件夹失败"
    );
    if (res.ok) {
      setScheduleItems(res.data.items ?? []);
      notifyInfo("已收入对应课程文件夹");
    }
  };

  const handleDeleteScheduleItem = async (id: string) => {
    const res = await requestJson(
      `/api/schedule/${id}`,
      { method: "DELETE" },
      "删除规划条目失败"
    );
    if (res.ok) {
      setScheduleItems(res.data.items ?? []);
      notifyInfo("已删除规划条目");
    }
  };

  const handleConfirmAllSchedule = async () => {
    const res = await requestJson(
      "/api/schedule/confirm-all",
      { method: "POST" },
      "批量收入文件夹失败"
    );
    if (res.ok) {
      setScheduleItems(res.data.items ?? []);
      notifyInfo(`已将 ${res.data.confirmed ?? 0} 条待确认项全部收入课程文件夹`);
    }
  };

  const handleClearPendingSchedule = async () => {
    const res = await requestJson(
      "/api/schedule/clear-pending",
      { method: "POST" },
      "清空待确认项失败"
    );
    if (res.ok) {
      setScheduleItems(res.data.items ?? []);
      notifyInfo(`已清空 ${res.data.removed ?? 0} 条待确认候选项`);
    }
  };

  const handleExtractDdlFromSession = async (
    target: string | { sessionDir?: string; courseName?: string }
  ) => {
    const body =
      typeof target === "string"
        ? { session_dir: target }
        : {
            session_dir: target.sessionDir ?? "",
            course_name: target.courseName ?? "",
          };
    const res = await requestJson(
      "/api/schedule/extract-ddl",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      "自动识取 DDL 失败"
    );
    if (res.ok) {
      setScheduleItems(res.data.items ?? []);
      const modeTag = res.data.used_ai ? "AI 提纯" : "本地规则";
      const scanned = res.data.scanned_sessions ?? 1;
      notifyInfo(
        `自动识取完成（${modeTag} · 扫描 ${scanned} 节）：新增 ${res.data.added ?? 0} 条待确认候选项`
      );
    }
  };

  const handleImportDdlImage = async (imagePath: string, courseName: string) => {
    const res = await requestJson(
      "/api/schedule/import-image",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_path: imagePath, course_name: courseName }),
      },
      "图片识别导入 DDL 失败"
    );
    if (res.ok) {
      setScheduleItems(res.data.items ?? []);
      const modeTag = res.data.used_ai ? "OCR + AI 提纯" : "OCR + 本地规则";
      notifyInfo(`图片识取完成（${modeTag}）：新增 ${res.data.added ?? 0} 条待确认候选项`);
    }
  };

  const handleResetSchedule = async () => {
    const res = await requestJson(
      "/api/schedule/reset",
      { method: "POST" },
      "重置课程规划失败"
    );
    if (res.ok) {
      setScheduleItems(res.data.items ?? []);
      notifyInfo("已清空并重置所有课程规划数据");
      return true;
    }
    return false;
  };

  const handleImportBitSchedule = async (items: any[]) => {
    const res = await requestJson(
      "/api/schedule/import-bit",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      },
      "导入教务考试安排失败"
    );
    if (res.ok) {
      setScheduleItems(res.data.items ?? []);
      notifyInfo(`已导入考试安排：新增 ${res.data.added ?? items.length} 条记录`);
      return true;
    }
    return false;
  };

  const handleCheckAppUpdate = async (
    repoOverride?: string,
    branchOverride?: string,
    mirrorOverride?: string,
    silent = false
  ) => {
    const repo = (repoOverride ?? config?.update?.repo ?? "").trim();
    const branch = (branchOverride ?? config?.update?.branch ?? "main").trim() || "main";
    const mirror = (
      mirrorOverride ??
      config?.update?.mirror_prefix ??
      localStorage.getItem("yanhe_update_mirror") ??
      ""
    ).trim();

    if (!silent) {
      setAppUpdate((prev) => ({
        ...prev,
        status: "checking",
        percent: 0,
        message: mirror ? "正在通过加速镜像检查最新版本..." : "正在连接 GitHub 检查最新版本...",
      }));
    }

    try {
      if (appUpdate.mode === "packaged" && window.yanheDesktop?.checkPackagedUpdate) {
        const res = await window.yanheDesktop.checkPackagedUpdate(
          repo || undefined,
          mirror || undefined
        );
        if (silent && !res.ok) return;
        setAppUpdate((prev) => ({
          ...prev,
          localVersion: res.local_version || prev.localVersion,
          remoteVersion: res.remote_version || prev.localVersion,
          hasUpdate: Boolean(res.has_update),
          updateKind: res.update_kind ?? "none",
          status: res.ok ? (res.has_update ? "available" : "idle") : "error",
          releaseNotes: res.release_notes || "",
          downloadUrl: "",
          message: res.message || "检查完成",
        }));
        return;
      }

      const params = new URLSearchParams();
      if (repo) params.set("repo", repo);
      if (branch) params.set("branch", branch);
      if (mirror) params.set("mirror_prefix", mirror);
      const res = await fetch(`${ENGINE_URL}/api/system/update/check?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.detail || `检查更新失败（状态码 ${res.status}）`);
      }
      if (silent && !data.ok) return;
      setAppUpdate((prev) => ({
        ...prev,
        localVersion: data.local_version || prev.localVersion,
        remoteVersion: data.remote_version || prev.localVersion,
        hasUpdate: Boolean(data.has_update),
        status: data.ok ? (data.has_update ? "available" : "idle") : "error",
        releaseNotes: data.release_notes || "",
        downloadUrl: data.download_url || "",
        message: data.message || "检查完成",
      }));
    } catch (err) {
      if (silent) return;
      setAppUpdate((prev) => ({
        ...prev,
        status: "error",
        message: toFriendlyError(err, "检查更新失败，请确认网络或仓库配置"),
      }));
    }
  };

  const handleApplyAppUpdate = async (
    repoOverride?: string,
    branchOverride?: string,
    mirrorOverride?: string
  ) => {
    const repo = (repoOverride ?? config?.update?.repo ?? "").trim();
    const branch = (branchOverride ?? config?.update?.branch ?? "main").trim() || "main";
    const mirror = (
      mirrorOverride ??
      config?.update?.mirror_prefix ??
      localStorage.getItem("yanhe_update_mirror") ??
      ""
    ).trim();

    setAppUpdate((prev) => ({
      ...prev,
      status: "updating",
      percent: 5,
      message:
        prev.mode === "packaged"
          ? prev.updateKind === "ui_bundle"
            ? "正在启动轻量界面包下载..."
            : "正在启动完整安装包下载..."
          : "正在准备下载最新源码...",
    }));

    try {
      if (appUpdate.mode === "packaged" && window.yanheDesktop?.downloadPackagedUpdate) {
        const res = await window.yanheDesktop.downloadPackagedUpdate(mirror || undefined);
        if (!res.ok) {
          throw new Error(res.message || "下载更新包失败");
        }
        return;
      }

      const res = await fetch(`${ENGINE_URL}/api/system/update/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          download_url: appUpdate.downloadUrl,
          repo,
          branch,
          mirror_prefix: mirror,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.detail || `更新失败（状态码 ${res.status}）`);
      }
      setAppUpdate((prev) => ({
        ...prev,
        status: "ready_restart",
        percent: 100,
        remoteVersion: data.new_version || prev.remoteVersion,
        hasUpdate: false,
        message: `源码已更新并重新编译完成（共更新 ${data.updated_files ?? 0} 个文件），点击「立即重启生效」即可使用新版！`,
      }));
    } catch (err) {
      setAppUpdate((prev) => ({
        ...prev,
        status: "error",
        message: toFriendlyError(err, "自动更新未完成，原软件未受影响，请稍后重试"),
      }));
    }
  };

  const handleRestartAfterUpdate = async () => {
    if (appUpdate.mode === "packaged" && window.yanheDesktop?.installPackagedUpdate) {
      await window.yanheDesktop.installPackagedUpdate();
      return;
    }
    if (window.yanheDesktop?.relaunchApp) {
      await window.yanheDesktop.relaunchApp();
    }
  };

  return {
    tier,
    setTier,
    sourceMode,
    setSourceMode,
    theme,
    setTheme,
    motionDecor,
    setMotionDecor: handleToggleMotionDecor,
    rawSetMotionDecor: setMotionDecor,
    hardware,
    downloadRoot,
    config,
    plugins,
    isPluginEnabled,
    handleApplyPluginPreset,
    courses,
    scheduleItems,
    scheduleCount,
    progress,
    progressHistory,
    running,
    statusBanner,
    bannerTone,
    setStatusBanner,
    notifyInfo,
    notifyError,
    yanheToken,
    setYanheToken,
    hasSavedToken,
    llmApiKey,
    setLlmApiKey,
    modelKeyMasked,
    asrApiKey,
    setAsrApiKey,
    asrKeyMasked,
    yanheSessionId,
    setYanheSessionId,
    yanheInspectInfo,
    setYanheInspectInfo,
    uploadedTranscript,
    setUploadedTranscript,
    batchSubMode,
    setBatchSubMode,
    courseIdInput,
    setCourseIdInput,
    courseSessions,
    selectedBatchIds,
    setSelectedBatchIds,
    batchCourseName,
    rawSessionIdsText,
    setRawSessionIdsText,
    parsedManualIds,
    videoPath,
    setVideoPath,
    localSlidesPath,
    setLocalSlidesPath,
    localCourseName,
    setLocalCourseName,
    localSessionLabel,
    setLocalSessionLabel,
    pipelineOptions,
    setPipelineOptions,
    isSessionArchived,
    activeSessionDir,
    setActiveSessionDir,
    sessionDetail,
    notesDraft,
    setNotesDraft,
    aiAnswer,
    askingAi,
    linkedTimeSec,
    linkedSlideIndex,
    syncPulse,
    jumpToTime,
    jumpToSlide,
    mistakes,
    pomoStats,
    packResult,
    costInfo,
    confirmDeleteKey,
    movingSessionDir,
    setMovingSessionDir,
    moveTargetCourse,
    setMoveTargetCourse,
    tokenStatus,
    taskStartedAt,
    loadSessionDetail,
    loadSchedule,
    saveConfigPatch,
    handleSaveToken,
    handleSaveModelKey,
    handleSaveAsrKey,
    handleTogglePlugin,
    handleChangeDownloadRoot,
    handleInspectYanhe,
    handleInspectCourse,
    handleRunPipeline,
    handleExport,
    handleDeleteCourse,
    handleDeleteSession,
    handleResumeSession,
    handleMoveSession,
    handleDragMoveSession,
    handleRenameCourse,
    handleRenameSession,
    handleReorderCourses,
    handleReorderCourseSessions,
    handleBackupLibrary,
    handleSaveNotes,
    handleCaptureSlide,
    handleReorderSlides,
    handleDeleteSlide,
    handleEnhanceSlide,
    handleImportSlides,
    handleMergeSlides,
    handleExportHandout,
    handleAskAi,
    handleReproofTranscript,
    handleGenerateStudyPack,
    handleRefineNotesSelection,
    handleExportEcosystem,
    handleLogPomodoro,
    handleAddMistake,
    handleDeleteMistake,
    handleSaveScheduleItem,
    handleToggleScheduleDone,
    handleConfirmScheduleItem,
    handleConfirmAllSchedule,
    handleClearPendingSchedule,
    handleDeleteScheduleItem,
    handleExtractDdlFromSession,
    handleImportDdlImage,
    handleResetSchedule,
    handleImportBitSchedule,
    desktopNotify,
    setDesktopNotify,
    appUpdate,
    dismissedUpdateVersion,
    dismissAppUpdate,
    handleCheckAppUpdate,
    handleApplyAppUpdate,
    handleRestartAfterUpdate,
  };
}
