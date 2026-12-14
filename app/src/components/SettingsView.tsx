import React, { useEffect, useState } from "react";
import { Archive, Copy, Download, FolderOpen, KeyRound, Palette, RefreshCw, RotateCw, Settings, Sparkles, Star, Trash2, Wifi, Zap } from "lucide-react";
import { RhineHeaderTelemetry, RhinePanelFrame, RhineSelect, RhineToggle } from "./RhineDecorations";
import { BOOT_INTRO_MODE_KEY, type BootIntroMode } from "./RhineBootIntro";
import { TechTooltip } from "./TechTooltip";
import type { ThemeMode } from "../App";
import { THEME_REGISTRY } from "../themeRegistry";
import type { AppUpdateState } from "../store/useStudioStore";

interface SettingsViewProps {
  engineUrl: string;
  tokenStatus?: { has_token?: boolean; valid?: boolean; expired?: boolean; message?: string } | null;
  config: any;
  downloadRoot: string;
  onChangeDownloadRoot: () => Promise<void>;
  saveConfigPatch: (updater: (prev: any) => any) => Promise<void>;
  yanheToken: string;
  setYanheToken: (v: string) => void;
  hasSavedToken: boolean;
  onSaveToken: (tokenOverride?: string) => Promise<void>;
  llmApiKey: string;
  setLlmApiKey: (v: string) => void;
  modelKeyMasked: string;
  onSaveModelKey: () => Promise<void>;
  asrApiKey: string;
  setAsrApiKey: (v: string) => void;
  asrKeyMasked: string;
  onSaveAsrKey: () => Promise<void>;
  theme: ThemeMode;
  setTheme: (t: ThemeMode) => void;
  motionDecor: boolean;
  setMotionDecor: (v: boolean) => void;
  desktopNotify: boolean;
  setDesktopNotify: (v: boolean) => void;
  appUpdate: AppUpdateState;
  onCheckAppUpdate: (repo?: string, branch?: string, mirror?: string) => Promise<void>;
  onApplyAppUpdate: (repo?: string, branch?: string, mirror?: string) => Promise<void>;
  onRestartAppUpdate: () => Promise<void>;
  onReplayOnboarding?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  engineUrl,
  tokenStatus,
  config,
  downloadRoot,
  onChangeDownloadRoot,
  saveConfigPatch,
  yanheToken,
  setYanheToken,
  hasSavedToken,
  onSaveToken,
  llmApiKey,
  setLlmApiKey,
  modelKeyMasked,
  onSaveModelKey,
  asrApiKey,
  setAsrApiKey,
  asrKeyMasked,
  onSaveAsrKey,
  theme,
  setTheme,
  motionDecor,
  setMotionDecor,
  desktopNotify,
  setDesktopNotify,
  appUpdate,
  onCheckAppUpdate,
  onApplyAppUpdate,
  onRestartAppUpdate,
  onReplayOnboarding,
}) => {
  const [tokenCopied, setTokenCopied] = useState(false);
  const [fetchingToken, setFetchingToken] = useState(false);
  const [diagResult, setDiagResult] = useState<any>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [backupResult, setBackupResult] = useState<{ path: string; size_bytes: number; file_count: number } | null>(null);
  const [junkLoading, setJunkLoading] = useState(false);
  const [junkMessage, setJunkMessage] = useState<string | null>(null);
  const [backupLoading, setBackupLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [updateMirror, setUpdateMirror] = useState<string>("");
  const [updateConfigSaved, setUpdateConfigSaved] = useState(false);
  const [customLlmModelMode, setCustomLlmModelMode] = useState(false);
  const [gpuStatus, setGpuStatus] = useState<any>(null);
  const [gpuBusy, setGpuBusy] = useState(false);
  const [gpuPercent, setGpuPercent] = useState(0);
  const [gpuMessage, setGpuMessage] = useState("");
  const [gpuError, setGpuError] = useState<string | null>(null);
  const [asrTest, setAsrTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [asrTesting, setAsrTesting] = useState(false);
  const [promoCopied, setPromoCopied] = useState(false);

  const GITHUB_REPO_URL = "https://github.com/jingyao233/yanhe-terminal";
  const GITHUB_ISSUE_URL = "https://github.com/jingyao233/yanhe-terminal/issues/new/choose";
  const PROMO_TEXT =
    "推荐一个延河课堂录播整理工具「延河终端」：单节/批量拉课，自动抽 PPT 去重，显卡加速语音转写，AI 生成带公式和流程图的笔记，还能全库检索。全程本地保存，开源免费。\n" +
    "https://github.com/jingyao233/yanhe-terminal";

  const openExternalLink = (url: string) => {
    const api = window.yanheDesktop?.openExternal;
    if (api) {
      void api(url);
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleCopyPromo = async () => {
    try {
      await navigator.clipboard.writeText(PROMO_TEXT);
      setPromoCopied(true);
      setTimeout(() => setPromoCopied(false), 2200);
    } catch {
      setPromoCopied(false);
    }
  };

  const llmPresets = [
    {
      id: "dashscope",
      label: "阿里云百炼（通义千问 · 推荐）",
      baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      models: [
        { value: "qwen3.5-flash", label: "qwen3.5-flash（极速高性价比 · 默认）" },
        { value: "qwen3.5-plus", label: "qwen3.5-plus（综合笔记最强）" },
        { value: "qwen-max", label: "qwen-max（旗舰深度推理）" },
        { value: "qwen-vl-max", label: "qwen-vl-max（强视觉看图问 AI）" },
      ],
    },
    {
      id: "deepseek",
      label: "DeepSeek（深度求索）",
      baseUrl: "https://api.deepseek.com/v1",
      models: [
        { value: "deepseek-flash", label: "deepseek-flash（DeepSeek-V4.1-Flash · 默认）" },
        { value: "deepseek-v4-pro", label: "deepseek-v4-pro（DeepSeek-V4-Pro · 深度推理）" },
      ],
    },
    {
      id: "siliconflow",
      label: "硅基流动（SiliconFlow）",
      baseUrl: "https://api.siliconflow.cn/v1",
      models: [
        { value: "Qwen/Qwen2.5-72B-Instruct", label: "Qwen2.5-72B-Instruct" },
        { value: "deepseek-ai/DeepSeek-V3", label: "DeepSeek-V3" },
        { value: "deepseek-ai/DeepSeek-R1", label: "DeepSeek-R1" },
      ],
    },
    {
      id: "zhipu",
      label: "智谱清言（BigModel）",
      baseUrl: "https://open.bigmodel.cn/api/paas/v4",
      models: [
        { value: "glm-4-flash", label: "glm-4-flash（免费高速）" },
        { value: "glm-4-plus", label: "glm-4-plus（高精推理）" },
      ],
    },
    {
      id: "openai",
      label: "OpenAI / 兼容中转",
      baseUrl: "https://api.openai.com/v1",
      models: [
        { value: "gpt-4o-mini", label: "gpt-4o-mini" },
        { value: "gpt-4o", label: "gpt-4o" },
        { value: "gpt-4.1", label: "gpt-4.1" },
      ],
    },
    {
      id: "custom",
      label: "自定义兼容接口（Ollama / 其他）",
      baseUrl: "",
      models: [],
    },
  ];

  const matchedLlmPreset =
    llmPresets.find((p) => p.baseUrl && config?.llm?.base_url?.trim() === p.baseUrl) ??
    llmPresets[llmPresets.length - 1];
  const presetModelValues = matchedLlmPreset.models.map((m) => m.value);
  const currentLlmModel = config?.llm?.model ?? "";
  const isCustomLlmModel =
    customLlmModelMode ||
    matchedLlmPreset.id === "custom" ||
    (Boolean(currentLlmModel) && !presetModelValues.includes(currentLlmModel));

  const mirrorPresets = [
    { id: "auto", label: "自动并发选最快线路（推荐）", prefix: "auto" },
    { id: "direct", label: "GitHub 官方直连", prefix: "" },
    { id: "ghfast", label: "ghfast.top 镜像加速（常用稳定）", prefix: "https://ghfast.top/" },
    { id: "gh_proxy_com", label: "gh-proxy.com 镜像加速", prefix: "https://gh-proxy.com/" },
    { id: "githubproxy_cc", label: "githubproxy.cc 镜像加速", prefix: "https://githubproxy.cc/" },
    { id: "ghproxy", label: "ghproxy.net 备用镜像", prefix: "https://ghproxy.net/" },
  ];

  useEffect(() => {
    const cfgMirror = config?.update?.mirror_prefix;
    if (typeof cfgMirror === "string" && cfgMirror.trim()) {
      setUpdateMirror(cfgMirror);
      localStorage.setItem("yanhe_update_mirror", cfgMirror);
    } else {
      const saved = localStorage.getItem("yanhe_update_mirror");
      // 未显式选择过就默认「自动挑最快线路」
      setUpdateMirror(saved && saved.trim() ? saved : "auto");
    }
  }, [config?.update?.mirror_prefix]);

  const handleSaveUpdateConfig = async (mirrorVal = updateMirror) => {
    setActionError(null);
    const trimmed = mirrorVal.trim();
    localStorage.setItem("yanhe_update_mirror", trimmed);
    try {
      await saveConfigPatch((c) => ({
        ...c,
        update: {
          ...(c?.update || {}),
          mirror_prefix: trimmed,
        },
      }));
      setUpdateConfigSaved(true);
      setTimeout(() => setUpdateConfigSaved(false), 1800);
    } catch {
      setUpdateConfigSaved(true);
      setTimeout(() => setUpdateConfigSaved(false), 1800);
    }
  };
  const [bootIntroMode, setBootIntroMode] = useState<BootIntroMode>(() => {
    try {
      const raw = localStorage.getItem(BOOT_INTRO_MODE_KEY);
      return raw === "always" || raw === "off" || raw === "daily" ? raw : "daily";
    } catch {
      return "daily";
    }
  });

  const handleBootIntroChange = (mode: BootIntroMode) => {
    setBootIntroMode(mode);
    try {
      localStorage.setItem(BOOT_INTRO_MODE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  };

  const handleRunDiagnostics = async () => {
    setDiagLoading(true);
    setActionError(null);
    try {
      const res = await fetch(`${engineUrl}/api/system/diagnostics`);
      if (res.ok) {
        setDiagResult(await res.json());
      } else {
        setActionError(`网络诊断请求失败（状态码 ${res.status}），请确认后端引擎是否正常运行。`);
      }
    } catch {
      setActionError("无法连接本地引擎执行网络诊断，请稍后重试。");
    } finally {
      setDiagLoading(false);
    }
  };

  const handleRunBackup = async () => {
    setBackupLoading(true);
    setActionError(null);
    try {
      const res = await fetch(`${engineUrl}/api/storage/backup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ include_media: false }),
      });
      if (res.ok) {
        setBackupResult(await res.json());
      } else {
        setActionError(`整库备份失败（状态码 ${res.status}），请检查磁盘空间或存储路径。`);
      }
    } catch {
      setActionError("无法连接本地引擎执行备份，请稍后重试。");
    } finally {
      setBackupLoading(false);
    }
  };

  const themeChoices = THEME_REGISTRY;

  const handleScanAndCleanJunk = async () => {
    setJunkLoading(true);
    setActionError(null);
    setJunkMessage(null);
    try {
      const scanRes = await fetch(`${engineUrl}/api/storage/junk-scan`);
      if (!scanRes.ok) {
        setActionError("扫描无用缓存失败，请稍后重试。");
        return;
      }
      const scanData = await scanRes.json();
      if (!scanData.count) {
        setJunkMessage("CLEAN // 未检测到冗余缓存或残留媒体");
        return;
      }
      const cleanRes = await fetch(`${engineUrl}/api/storage/junk-clean`, { method: "POST" });
      if (!cleanRes.ok) {
        setActionError("FAULT // 缓存清理失败，请检查文件是否正被占用");
        return;
      }
      const cleanData = await cleanRes.json();
      setJunkMessage(`CLEAN // 已清理 ${cleanData.removed_count} 项冗余文件，释放 ${cleanData.freed_mb} MB`);
    } catch {
      setActionError("FAULT // 本地引擎离线，无法执行清理");
    } finally {
      setJunkLoading(false);
    }
  };

  const refreshGpuStatus = React.useCallback(async () => {
    try {
      const res = await fetch(`${engineUrl}/api/gpu/status`);
      if (res.ok) setGpuStatus(await res.json());
    } catch {
      // 引擎尚未就绪时静默忽略，等下一次轮询
    }
  }, [engineUrl]);

  useEffect(() => {
    void refreshGpuStatus();
  }, [refreshGpuStatus]);

  useEffect(() => {
    const unsubscribe = window.yanheDesktop?.onGpuProgress?.((ev: any) => {
      if (typeof ev?.percent === "number") setGpuPercent(ev.percent);
      if (ev?.message) setGpuMessage(String(ev.message));
    });
    return () => unsubscribe?.();
  }, []);

  const installGpuZip = async (zipPath: string) => {
    setGpuMessage("正在校验并解压加速包（约需 1 分钟）...");
    const res = await fetch(`${engineUrl}/api/gpu/install`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ zip_path: zipPath }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.detail || `安装失败（HTTP ${res.status}）`);
    return data;
  };

  const handleDownloadGpuPack = async () => {
    setGpuError(null);
    if (!window.yanheDesktop?.downloadGpuPack) {
      setGpuError("当前环境不支持自动下载（源码模式请改用「从本地文件安装」）");
      return;
    }
    setGpuBusy(true);
    setGpuPercent(0);
    setGpuMessage("准备下载显卡加速包...");
    try {
      const res = await window.yanheDesktop.downloadGpuPack(undefined, updateMirror || undefined);
      if (!res?.ok || !res.path) throw new Error(res?.message || "下载失败");
      await installGpuZip(res.path);
      await refreshGpuStatus();
      setGpuMessage("加速包安装完成，下次语音识别会自动改用显卡");
    } catch (err: any) {
      setGpuError(err?.message || String(err));
    } finally {
      setGpuBusy(false);
    }
  };

  const handleInstallGpuFromFile = async () => {
    setGpuError(null);
    const picked = await window.yanheDesktop?.pickFile([{ name: "显卡加速包", extensions: ["zip"] }]);
    if (!picked) return;
    setGpuBusy(true);
    try {
      await installGpuZip(picked);
      await refreshGpuStatus();
      setGpuMessage("加速包安装完成，下次语音识别会自动改用显卡");
    } catch (err: any) {
      setGpuError(err?.message || String(err));
    } finally {
      setGpuBusy(false);
    }
  };

  const handleUninstallGpuPack = async () => {
    setGpuError(null);
    setGpuBusy(true);
    setGpuMessage("正在卸载加速包...");
    try {
      const res = await fetch(`${engineUrl}/api/gpu/uninstall`, { method: "POST" });
      if (!res.ok) throw new Error(`卸载失败（HTTP ${res.status}）`);
      await refreshGpuStatus();
      setGpuMessage("已卸载，语音识别回退到 CPU 模式");
    } catch (err: any) {
      setGpuError(err?.message || String(err));
    } finally {
      setGpuBusy(false);
    }
  };

  const handleTestAsr = async () => {
    setAsrTesting(true);
    setAsrTest(null);
    try {
      const res = await fetch(`${engineUrl}/api/asr/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          base_url: config?.asr?.base_url ?? "",
          api_key: asrApiKey,
          model: config?.asr?.model ?? "",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAsrTest({ ok: false, message: String(data?.detail || `测试失败（HTTP ${res.status}）`) });
      } else {
        setAsrTest({ ok: true, message: String(data?.message || "连接正常") });
      }
    } catch {
      setAsrTest({ ok: false, message: "无法连接本地引擎，请确认软件正在运行" });
    } finally {
      setAsrTesting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between border-b border-[var(--rl-line)] pb-3.5">
        <div>
          <div className="flex items-center gap-3 font-mono-tech text-[11px] font-medium text-[var(--rl-accent)]">
            <span>06 // CONFIG</span>
            <RhineHeaderTelemetry label="CONFIG // SYNCED" />
          </div>
          <h2 className="mt-0.5 text-xl font-bold text-[var(--rl-ink)]">系统设置与统一模型中心</h2>
        </div>
        <Settings className="h-5 w-5 text-[var(--rl-muted)]" />
      </div>

      {/* Appearance & Motion Preferences */}
      <RhinePanelFrame className="p-6">
        <div className="mb-3.5 flex items-center justify-between gap-2 border-b border-[var(--rl-line)] pb-2.5 text-sm font-bold text-[var(--rl-ink)]">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-[var(--rl-accent)]" />
            <span>界面风格与机能动效</span>
          </div>
          {onReplayOnboarding && (
            <button
              type="button"
              onClick={onReplayOnboarding}
              className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1 text-[11px] font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
            >
              重播新手引导
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <TechTooltip termKey="setting_theme_mode" indicator>
              <div className="mb-2 text-xs font-medium text-[var(--rl-muted)]">色彩主题</div>
            </TechTooltip>
            <div className="grid grid-cols-3 gap-2">
              {themeChoices.map((t) => {
                const active = theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTheme(t.id)}
                    className={`border px-2.5 py-2 text-left transition-all ${
                      active
                        ? "border-[var(--rl-signal)] bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
                        : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-bold">{t.label}</span>
                      <span className="flex items-center gap-0.5" aria-hidden="true">
                        {t.swatches.map((hex, i) => (
                          <span
                            key={i}
                            className="h-2 w-2 border border-black/20"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </span>
                    </div>
                    <div
                      className={`mt-1 text-[10px] ${
                        active ? "opacity-85" : "text-[var(--rl-muted)]"
                      }`}
                    >
                      {t.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex flex-col justify-end space-y-2.5">
            <RhineToggle
              checked={motionDecor}
              onChange={setMotionDecor}
              label="界面机能动效装饰"
              sublabel="开启轨道星环旋转与遥测扫光线；关闭后保持静态极简"
            />
            <RhineToggle
              checked={desktopNotify}
              onChange={setDesktopNotify}
              label="课程完成 Windows 系统提醒"
              sublabel="单节或批量课程跑完时弹出 Windows 桌面通知并播放提示音"
            />
            <div className="flex flex-wrap items-center justify-between gap-3 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3.5 py-2.5">
              <div>
                <TechTooltip termKey="setting_boot_intro" indicator>
                  <div className="text-[13px] font-medium text-[var(--rl-ink)]">启动开屏动画</div>
                </TechTooltip>
                <div className="mt-0.5 text-[11px] text-[var(--rl-muted)]">控制每次打开软件时的莱茵启动动画频次</div>
              </div>
              <div className="flex items-center gap-1">
                {(
                  [
                    ["daily", "每天首次"],
                    ["always", "每次启动"],
                    ["off", "关闭"],
                  ] as const
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => handleBootIntroChange(m)}
                    className={`border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      bootIntroMode === m
                        ? "border-[var(--rl-signal)] bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
                        : "border-[var(--rl-line)] bg-[var(--rl-surface)] text-[var(--rl-muted)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </RhinePanelFrame>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Storage Root + Credentials + Unified Model Hub */}
        <RhinePanelFrame className="flex h-full flex-col space-y-4 p-6">
          {/* Storage location changer */}
          <div className="space-y-2 border-b border-[var(--rl-line)] pb-4">
            <div className="flex items-center justify-between text-sm font-bold text-[var(--rl-ink)]">
              <span className="flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-[var(--rl-accent)]" />
                <TechTooltip termKey="local_first">本地存储根目录</TechTooltip>
              </span>
              <button
                onClick={onChangeDownloadRoot}
                className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-1 text-xs font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
              >
                更改保存位置
              </button>
            </div>
            <div className="truncate border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink-2)]">
              {downloadRoot}
            </div>
          </div>

          <div className="flex items-center gap-2 text-sm font-bold text-[var(--rl-ink)]">
            <KeyRound className="h-4 w-4 text-[var(--rl-accent)]" />
            <span>延河课堂登录凭证</span>
            <span
              className={`ml-auto px-2.5 py-0.5 font-mono-tech text-[11px] font-medium ${
                hasSavedToken
                  ? "bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
                  : "border border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
              }`}
            >
              {hasSavedToken ? "已加密保存" : "未配置"}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--rl-muted)]">
            <TechTooltip termKey="yanhe_token">
              auth.token（保存后自动填入，无需重复填写）
            </TechTooltip>
            <div className="flex items-center gap-2">
              {window.yanheDesktop?.fetchYanheTokenViaLogin && (
                <button
                  type="button"
                  disabled={fetchingToken}
                  onClick={async () => {
                    setFetchingToken(true);
                    setActionError(null);
                    try {
                      const res = await window.yanheDesktop?.fetchYanheTokenViaLogin?.();
                      if (res?.token) {
                        setYanheToken(res.token);
                        await onSaveToken(res.token);
                      } else if (res?.error) {
                        setActionError(`自动登录提取失败：${res.error}`);
                      }
                    } finally {
                      setFetchingToken(false);
                    }
                  }}
                  className="border border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--rl-accent)] transition-colors hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)] disabled:opacity-50"
                >
                  {fetchingToken ? "正在等待登录..." : "一键登录自动提取"}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(
                    '(() => { const t = JSON.parse(localStorage.getItem("auth") || "{}").token || ""; if (!t) return "未登录延河课堂"; try { copy(t); return "已复制纯净 Token，回软件粘贴即可"; } catch { return t; } })()'
                  );
                  setTokenCopied(true);
                  setTimeout(() => setTokenCopied(false), 2000);
                }}
                className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1 font-mono-tech text-[11px] text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
              >
                {tokenCopied ? "已复制控制台代码 ✓" : "复制手动代码"}
              </button>
            </div>
          </div>
          <div className="flex gap-2">
            <input
              type="password"
              value={yanheToken}
              onChange={(e) => setYanheToken(e.target.value)}
              placeholder="粘贴 localStorage.auth.token（或点击上方「一键登录自动提取」）"
              className="flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
            />
            <button
              onClick={() => void onSaveToken()}
              className="bg-[var(--rl-signal)] px-4 py-2 text-xs font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
            >
              保存
            </button>
          </div>

          {config && (
            <div className="space-y-4 border-t border-[var(--rl-line)] pt-4">
              {/* 1) 文字总结 LLM API */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-[var(--rl-ink)]">
                    <Sparkles className="h-4 w-4 text-[var(--rl-accent)]" />
                    <TechTooltip termKey="unified_ai">文字总结大模型 (LLM API)</TechTooltip>
                  </div>
                  <RhineSelect
                    value={matchedLlmPreset.id}
                    onChange={(pid) => {
                      const next = llmPresets.find((p) => p.id === pid) ?? llmPresets[0];
                      setCustomLlmModelMode(next.id === "custom");
                      if (next.id === "custom") return;
                      saveConfigPatch((c) => ({
                        ...c,
                        llm: {
                          ...c.llm,
                          base_url: next.baseUrl,
                          model: next.models[0]?.value ?? c.llm.model,
                        },
                      }));
                    }}
                    options={llmPresets.map((p) => ({ value: p.id, label: p.label }))}
                    className="w-72 max-w-full"
                    menuClassName="right-0 left-auto w-72"
                  />
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    value={config.llm.base_url}
                    onChange={(e) =>
                      saveConfigPatch((c) => ({ ...c, llm: { ...c.llm, base_url: e.target.value } }))
                    }
                    placeholder="LLM Base URL"
                    className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                  />
                  {matchedLlmPreset.models.length > 0 ? (
                    <RhineSelect
                      value={isCustomLlmModel ? "__custom__" : currentLlmModel}
                      onChange={(val) => {
                        if (val === "__custom__") {
                          setCustomLlmModelMode(true);
                          return;
                        }
                        setCustomLlmModelMode(false);
                        saveConfigPatch((c) => ({ ...c, llm: { ...c.llm, model: val } }));
                      }}
                      options={[
                        ...matchedLlmPreset.models,
                        { value: "__custom__", label: "自定义其他模型名..." },
                      ]}
                      className="w-full font-mono-tech"
                    />
                  ) : (
                    <input
                      value={config.llm.model}
                      onChange={(e) =>
                        saveConfigPatch((c) => ({ ...c, llm: { ...c.llm, model: e.target.value } }))
                      }
                      placeholder="输入模型名 (如 qwen3.5-plus / llama3)"
                      className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                    />
                  )}
                </div>
                {matchedLlmPreset.models.length > 0 && isCustomLlmModel && (
                  <input
                    value={config.llm.model}
                    onChange={(e) =>
                      saveConfigPatch((c) => ({ ...c, llm: { ...c.llm, model: e.target.value } }))
                    }
                    placeholder="输入自定义模型名称 (如 qwen3-235b-a22b)"
                    className="w-full border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                  />
                )}
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={llmApiKey}
                    onChange={(e) => setLlmApiKey(e.target.value)}
                    placeholder={
                      modelKeyMasked
                        ? `LLM Key 已保存 (${modelKeyMasked})，输入新 Key 可覆盖`
                        : "输入文字总结 LLM API Key"
                    }
                    className="flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                  />
                  <button
                    onClick={onSaveModelKey}
                    className="bg-[var(--rl-signal)] px-4 py-2 text-xs font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
                  >
                    保存 LLM Key
                  </button>
                </div>
              </div>

              {/* 2) 语音识别 ASR API（独立配置） */}
              <div className="space-y-2.5 border-t border-[var(--rl-line)] pt-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <TechTooltip termKey="asr_engine">
                    <span className="text-sm font-bold text-[var(--rl-ink)]">语音识别模型 (ASR 独立 API)</span>
                  </TechTooltip>
                  <RhineSelect
                    value={config.asr?.provider ?? "local"}
                    onChange={(p) => {
                      const presets: Record<string, { engine: string; base_url: string; model: string }> = {
                        local: { engine: "faster-whisper", base_url: "", model: "small" },
                        siliconflow: {
                          engine: "sensevoice",
                          base_url: "https://api.siliconflow.cn/v1",
                          model: "FunAudioLLM/SenseVoiceSmall",
                        },
                        groq: {
                          engine: "groq-whisper",
                          base_url: "https://api.groq.com/openai/v1",
                          model: "whisper-large-v3-turbo",
                        },
                        "aliyun-paraformer": {
                          engine: "paraformer",
                          base_url: "https://dashscope.aliyuncs.com/api/v1",
                          model: "paraformer-v2",
                        },
                      };
                      const chosen = presets[p] ?? presets.local;
                      saveConfigPatch((c) => ({
                        ...c,
                        asr: {
                          ...c.asr,
                          provider: p,
                          engine: chosen.engine,
                          base_url: chosen.base_url,
                          model: chosen.model,
                        },
                      }));
                    }}
                    options={[
                      { value: "local", label: "本地高精度离线模型（Faster-Whisper / SenseVoice）" },
                      { value: "siliconflow", label: "硅基流动 SenseVoiceSmall（国内直连推荐）" },
                      { value: "groq", label: "Groq whisper-large-v3-turbo（极速免费层）" },
                      { value: "aliyun-paraformer", label: "阿里云百炼 Paraformer-v2（热词最强）" },
                    ]}
                    className="w-72 max-w-full"
                    menuClassName="right-0 left-auto w-80"
                  />
                </div>

                {(config.asr?.provider ?? "local") === "local" ? (
                  <div className="flex items-center justify-between gap-3 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 text-xs">
                    <span className="shrink-0 font-medium text-[var(--rl-ink-2)]">本地模型规格</span>
                    <RhineSelect
                      value={config.asr?.engine === "sensevoice" ? "sensevoice-local" : (config.asr?.whisper_model_size ?? "small")}
                      onChange={(val) => {
                        if (val === "sensevoice-local") {
                          saveConfigPatch((c) => ({ ...c, asr: { ...c.asr, engine: "sensevoice" } }));
                        } else {
                          saveConfigPatch((c) => ({
                            ...c,
                            asr: { ...c.asr, engine: "faster-whisper", whisper_model_size: val },
                          }));
                        }
                      }}
                      options={[
                        { value: "base", label: "Faster-Whisper base（轻量快速）" },
                        { value: "small", label: "Faster-Whisper small（均衡推荐）" },
                        { value: "medium", label: "Faster-Whisper medium（高精中文）" },
                        { value: "large-v3-turbo", label: "Faster-Whisper large-v3-turbo（本地最强 · 8G+ 显存）" },
                        { value: "sensevoice-local", label: "FunASR SenseVoice-Small（本地中文专精）" },
                      ]}
                      className="w-72 max-w-full font-mono-tech"
                      menuClassName="right-0 left-auto w-80"
                    />
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <input
                        value={config.asr?.base_url ?? ""}
                        onChange={(e) =>
                          saveConfigPatch((c) => ({ ...c, asr: { ...c.asr, base_url: e.target.value } }))
                        }
                        placeholder="ASR Base URL"
                        className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                      />
                      <input
                        value={config.asr?.model ?? ""}
                        onChange={(e) =>
                          saveConfigPatch((c) => ({ ...c, asr: { ...c.asr, model: e.target.value } }))
                        }
                        placeholder="ASR 模型名"
                        className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                      />
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={asrApiKey}
                        onChange={(e) => setAsrApiKey(e.target.value)}
                        placeholder={
                          asrKeyMasked
                            ? `ASR Key 已保存 (${asrKeyMasked})，输入新 Key 可覆盖`
                            : "输入语音识别 ASR API Key"
                        }
                        className="flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                      />
                      <button
                        onClick={onSaveAsrKey}
                        className="bg-[var(--rl-signal)] px-4 py-2 text-xs font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
                      >
                        保存 ASR Key
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleTestAsr()}
                        disabled={asrTesting}
                        className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-3 py-1.5 text-[11px] font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)] disabled:opacity-50"
                      >
                        <Wifi className="h-3 w-3" /> {asrTesting ? "测试中..." : "测试连接"}
                      </button>
                      {asrTest && (
                        <span
                          className={`text-[11px] font-semibold ${
                            asrTest.ok ? "text-emerald-500" : "text-red-500"
                          }`}
                        >
                          {asrTest.ok ? "✓ " : "✗ "}
                          {asrTest.message}
                        </span>
                      )}
                      {!asrTest && (
                        <span className="text-[11px] text-[var(--rl-muted)]">
                          云端识别可达 100 倍以上速度，按量计费；本地加速包则完全离线
                        </span>
                      )}
                    </div>
                  </>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                {(
                  [
                    ["enable_ai_title", "AI 课程主标题"],
                    ["enable_ai_hotwords", "AI 提炼热词"],
                  ] as const
                ).map(([key, label]) => {
                  const active = config.llm[key];
                  return (
                    <button
                      key={key}
                      onClick={() =>
                        saveConfigPatch((c) => ({ ...c, llm: { ...c.llm, [key]: !active } }))
                      }
                      className={`border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                        active
                          ? "border-[var(--rl-signal)] bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
                          : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                      }`}
                    >
                      {active ? "✓ " : ""}
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </RhinePanelFrame>

        {/* Hardware, Processing & Retention */}
        {config && (
          <RhinePanelFrame className="flex h-full flex-col space-y-3 p-6">
            <div className="border-b border-[var(--rl-line)] pb-2.5 text-sm font-bold text-[var(--rl-ink)]">
              硬件加速、处理策略与保留开关
            </div>
            <RhineToggle
              checked={config.hardware.prefer_gpu}
              onChange={(v) =>
                saveConfigPatch((c) => ({ ...c, hardware: { ...c.hardware, prefer_gpu: v } }))
              }
              label={<TechTooltip termKey="gpu_accel">GPU 硬件加速（硬解抽帧 + CUDA）</TechTooltip>}
              accent="lime"
            />
            <div className="border border-[var(--rl-line)] bg-[var(--rl-field)] p-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[var(--rl-ink-2)]">
                  <Zap className="h-3.5 w-3.5 text-[var(--rl-accent)]" />
                  语音识别显卡加速包（可选）
                </div>
                <button
                  type="button"
                  onClick={() => void refreshGpuStatus()}
                  className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2 py-0.5 text-[11px] font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
                >
                  <RefreshCw className="h-3 w-3" /> 重新检测
                </button>
              </div>
              <div className="mb-2 text-[11px] leading-relaxed text-[var(--rl-muted)]">
                {gpuStatus?.installed
                  ? `已就绪（${gpuStatus?.size_mb ?? 0} MB）· CUDA 显卡加速已启用`
                  : "未安装 · 仅 CPU 转写（单课约 40 分钟）；加载 CUDA 加速包（~0.9 GB，长期复用）后可提速至约 5 分钟"}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {gpuStatus?.installed ? (
                  <>
                    <span className="border border-emerald-500/60 bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-500">
                      ✓ 显卡加速已就绪
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleUninstallGpuPack()}
                      disabled={gpuBusy}
                      className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--rl-muted)] transition-colors hover:border-red-400 hover:text-red-500 disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" /> 卸载加速包
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleDownloadGpuPack()}
                      disabled={gpuBusy}
                      className="flex items-center gap-1 bg-[var(--rl-signal)] px-3 py-1 text-[11px] font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)] disabled:opacity-50"
                    >
                      <Download className="h-3 w-3" /> 下载并安装
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleInstallGpuFromFile()}
                      disabled={gpuBusy}
                      className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-3 py-1 text-[11px] font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)] disabled:opacity-50"
                    >
                      <FolderOpen className="h-3 w-3" /> 从本地文件安装
                    </button>
                  </>
                )}
              </div>
              {gpuBusy && (
                <div className="mt-2">
                  <div className="h-1.5 w-full bg-[var(--rl-line)]">
                    <div
                      className="h-full bg-[var(--rl-signal)] transition-all"
                      style={{ width: `${Math.max(3, Math.min(100, gpuPercent))}%` }}
                    />
                  </div>
                  <div className="mt-1 font-mono-tech text-[10px] text-[var(--rl-muted)]">
                    {gpuMessage || "处理中..."}
                  </div>
                </div>
              )}
              {!gpuBusy && gpuMessage && (
                <div className="mt-1.5 text-[11px] text-[var(--rl-muted)]">{gpuMessage}</div>
              )}
              {gpuError && (
                <div className="mt-1.5 text-[11px] font-semibold text-red-500">{gpuError}</div>
              )}
            </div>
            <RhineToggle
              checked={config.slides.non_ppt_filter_enabled}
              onChange={(v) =>
                saveConfigPatch((c) => ({
                  ...c,
                  slides: { ...c.slides, non_ppt_filter_enabled: v },
                }))
              }
              label={<TechTooltip termKey="non_ppt_filter">非 PPT 切屏过滤（本地）</TechTooltip>}
            />
            <RhineToggle
              checked={config.slides.dedup_revisit_enabled}
              onChange={(v) =>
                saveConfigPatch((c) => ({
                  ...c,
                  slides: { ...c.slides, dedup_revisit_enabled: v },
                }))
              }
              label={<TechTooltip termKey="revisit_dedup">PPT 回退去重（本地）</TechTooltip>}
            />
            <RhineToggle
              checked={config.asr.local_homophone_correction}
              onChange={(v) =>
                saveConfigPatch((c) => ({
                  ...c,
                  asr: { ...c.asr, local_homophone_correction: v },
                }))
              }
              label={<TechTooltip termKey="asr_cleanup">ASR 清洗与同音词典</TechTooltip>}
              accent="lime"
            />
            <RhineToggle
              checked={Boolean(config.hardware?.low_power_mode)}
              onChange={(v) =>
                saveConfigPatch((c) => ({
                  ...c,
                  hardware: { ...c.hardware, low_power_mode: v, max_workers: v ? 1 : 4 },
                }))
              }
              label={<TechTooltip termKey="low_power_mode">低配后台限核模式（CPU 省电）</TechTooltip>}
            />
            <RhineToggle
              checked={Boolean(config.auto_poll_enabled)}
              onChange={(v) =>
                saveConfigPatch((c) => ({
                  ...c,
                  auto_poll_enabled: v,
                }))
              }
              label={<TechTooltip termKey="auto_poll">新回放自动轮询提醒</TechTooltip>}
            />

            <div className="border border-[var(--rl-line)] bg-[var(--rl-field)] p-3.5">
              <div className="mb-2.5 flex items-center justify-between gap-2 text-xs font-medium text-[var(--rl-ink-2)]">
                <TechTooltip termKey="retention_switch">事后媒体保留 &amp; 笔记风格</TechTooltip>
                <RhineSelect
                  value={config.llm.note_preset}
                  onChange={(val) =>
                    saveConfigPatch((c) => ({ ...c, llm: { ...c.llm, note_preset: val } }))
                  }
                  options={[
                    { value: "detailed", label: "详尽实录" },
                    { value: "exam", label: "考前提纲" },
                    { value: "formula", label: "公式推导" },
                    { value: "code", label: "实验代码" },
                  ]}
                  className="w-32"
                  menuClassName="right-0 left-auto"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    ["keep_video", "保留原视频"],
                    ["keep_audio", "保留提取音频"],
                  ] as const
                ).map(([key, name]) => {
                  const active = config.retention[key];
                  return (
                    <button
                      key={key}
                      onClick={() =>
                        saveConfigPatch((c) => ({
                          ...c,
                          retention: { ...c.retention, [key]: !active },
                        }))
                      }
                      className={`border px-3 py-1 text-xs font-semibold transition-colors ${
                        active
                          ? "border-[var(--rl-signal)] bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
                          : "border-[var(--rl-line)] bg-[var(--rl-surface)] text-[var(--rl-muted)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                      }`}
                    >
                      {active ? "✓ " : ""}
                      {name}
                    </button>
                  );
                })}
                <span className="ml-auto text-[11px] text-[var(--rl-muted)]">
                  PPT / 转写 / AI 校对 / 笔记请在总览页勾选
                </span>
              </div>
            </div>
          </RhinePanelFrame>
        )}

        <RhinePanelFrame className="space-y-4 p-5 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-[var(--rl-ink-2)]">
              <Wifi className="h-4 w-4 text-[var(--rl-accent)]" /> 校园网 / VPN 一键诊断 &amp; 整库打包备份
            </div>
            <div className="flex items-center gap-2">
              {tokenStatus && (
                <span
                  className={`border px-2 py-0.5 font-mono-tech text-[11px] ${
                    tokenStatus.expired
                      ? "border-red-400 bg-red-500/10 text-red-500"
                      : tokenStatus.valid
                        ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-600"
                        : "border-[var(--rl-line)] text-[var(--rl-muted)]"
                  }`}
                >
                  {tokenStatus.message}
                </span>
              )}
              <TechTooltip termKey="campus_diag">
                <button
                  onClick={handleRunDiagnostics}
                  disabled={diagLoading}
                  className="flex h-8 items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 text-xs font-semibold text-[var(--rl-ink)] hover:border-[var(--rl-accent)] disabled:opacity-50"
                >
                  <Wifi className="h-3.5 w-3.5 text-[var(--rl-accent)]" />
                  {diagLoading ? "正在探测..." : "校园网 / VPN 诊断"}
                </button>
              </TechTooltip>
              <TechTooltip termKey="library_backup">
                <button
                  onClick={handleRunBackup}
                  disabled={backupLoading}
                  className="flex h-8 items-center gap-1.5 border border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)] px-3 text-xs font-semibold text-[var(--rl-accent)] hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)] disabled:opacity-50"
                >
                  <Archive className="h-3.5 w-3.5" />
                  {backupLoading ? "打包中..." : "整库打包备份 (ZIP)"}
                </button>
              </TechTooltip>
              <button
                onClick={handleScanAndCleanJunk}
                disabled={junkLoading}
                className="flex h-8 items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 text-xs font-semibold text-[var(--rl-ink)] hover:border-[var(--rl-accent)] disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5 text-[var(--rl-accent)]" />
                {junkLoading ? "扫描清理中..." : "清理无用缓存"}
              </button>
            </div>
          </div>

          {junkMessage && (
            <div className="border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-[var(--rl-ink)]">
              {junkMessage}
            </div>
          )}

          {actionError && (
            <div className="border border-red-500/60 bg-red-500/10 px-3 py-2 text-xs text-red-500">
              {actionError}
            </div>
          )}

          {diagResult && (
            <div className="space-y-2 border border-[var(--rl-line)] bg-[var(--rl-field)] p-3 text-xs">
              <div className="font-semibold text-[var(--rl-ink)]">{diagResult.summary}</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
                {(diagResult.probes || []).map((p: any) => (
                  <div key={p.url} className="border border-[var(--rl-line)] bg-[var(--rl-surface)] p-2">
                    <div className="truncate font-medium text-[var(--rl-ink)]">{p.name}</div>
                    <div className="mt-1 flex items-center justify-between font-mono-tech text-[11px]">
                      <span className={p.ok ? "text-emerald-600" : "text-red-500"}>
                        {p.ok ? `OK (${p.status_code ?? 200})` : "不可达"}
                      </span>
                      <span className="text-[var(--rl-muted)]">{p.latency_ms} ms</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {backupResult && (
            <div className="flex flex-wrap items-center justify-between gap-2 border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-[var(--rl-ink)]">
              <span>
                已备份 {backupResult.file_count} 个课件/笔记/日程文件（{(backupResult.size_bytes / 1024 / 1024).toFixed(2)} MB）：
                <span className="ml-1 font-mono-tech text-[11px]">{backupResult.path}</span>
              </span>
              <button
                onClick={() => window.yanheDesktop?.openPath(backupResult.path)}
                className="border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2.5 py-1 text-[11px] font-semibold hover:border-[var(--rl-accent)]"
              >
                打开备份文件
              </button>
            </div>
          )}
        </RhinePanelFrame>

        <RhinePanelFrame className="space-y-4 p-5 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-[var(--rl-ink-2)]">
              <RefreshCw className="h-4 w-4 text-[var(--rl-accent)]" />
              <span>应用版本与一键更新</span>
              <span className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-0.5 font-mono-tech text-[11px] font-semibold text-[var(--rl-ink)] tabular-nums">
                v{appUpdate.localVersion}
              </span>
              <span className="border border-[var(--rl-accent)]/40 bg-[var(--rl-accent-soft)] px-2 py-0.5 font-mono-tech text-[11px] text-[var(--rl-accent)]">
                {appUpdate.mode === "packaged" ? "正式安装包模式" : "源码直通车模式"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void onCheckAppUpdate(undefined, undefined, updateMirror)}
                disabled={appUpdate.status === "checking" || appUpdate.status === "updating"}
                className="flex h-8 items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 text-xs font-semibold text-[var(--rl-ink)] hover:border-[var(--rl-accent)] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-[var(--rl-accent)] ${appUpdate.status === "checking" ? "animate-spin" : ""}`} />
                {appUpdate.status === "checking" ? "正在检查..." : "检查更新"}
              </button>
              {appUpdate.hasUpdate && appUpdate.status !== "ready_restart" && (
                <button
                  type="button"
                  onClick={() => void onApplyAppUpdate(undefined, undefined, updateMirror)}
                  disabled={appUpdate.status === "updating"}
                  className="flex h-8 items-center gap-1.5 border border-[var(--rl-signal)] bg-[var(--rl-signal)] px-3 text-xs font-bold text-[var(--rl-signal-ink)] hover:opacity-90 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  {appUpdate.status === "updating" ? "正在更新..." : `立即更新到 v${appUpdate.remoteVersion}`}
                </button>
              )}
              {appUpdate.status === "ready_restart" && (
                <button
                  type="button"
                  onClick={() => void onRestartAppUpdate()}
                  className="flex h-8 items-center gap-1.5 border border-emerald-500 bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-500"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  立即重启生效
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[11px] font-semibold text-[var(--rl-muted)]">
              下载镜像源（支持轻量界面小包与完整安装包，国内龟速时可切换）
            </label>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {mirrorPresets.map((m) => {
                const active = updateMirror.trim() === m.prefix;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setUpdateMirror(m.prefix);
                      void handleSaveUpdateConfig(m.prefix);
                    }}
                    className={`border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? "border-[var(--rl-signal)] bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
                        : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={updateMirror}
                onChange={(e) => setUpdateMirror(e.target.value)}
                placeholder="自定义镜像前缀（留空为官方直连），例如：https://ghfast.top/"
                className="h-8 min-w-0 flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 font-mono-tech text-xs text-[var(--rl-ink)] outline-none focus:border-[var(--rl-accent)]"
              />
              <button
                type="button"
                onClick={() => void handleSaveUpdateConfig()}
                className="h-8 shrink-0 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-3 text-[11px] font-semibold text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
              >
                {updateConfigSaved ? "已保存" : "保存"}
              </button>
            </div>
          </div>

          <div
            className={`border px-3 py-2 text-xs ${
              appUpdate.status === "error"
                ? "border-red-500/60 bg-red-500/10 text-red-500"
                : appUpdate.status === "ready_restart"
                  ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-600"
                  : appUpdate.hasUpdate
                    ? "border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)] text-[var(--rl-ink)]"
                    : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)]"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span>{appUpdate.message}</span>
              {(appUpdate.status === "updating" || appUpdate.status === "ready_restart") && (
                <span className="font-mono-tech text-[11px] font-semibold tabular-nums">
                  {appUpdate.percent}%
                </span>
              )}
            </div>
            {(appUpdate.status === "updating" || appUpdate.status === "ready_restart") && (
              <div className="mt-2 h-1.5 w-full overflow-hidden bg-[var(--rl-line)]">
                <div
                  className="h-full bg-[var(--rl-accent)] transition-all duration-300"
                  style={{ width: `${Math.max(4, Math.min(100, appUpdate.percent))}%` }}
                />
              </div>
            )}
            {appUpdate.releaseNotes && appUpdate.hasUpdate && (
              <div className="mt-2 max-h-24 overflow-y-auto whitespace-pre-wrap border-t border-[var(--rl-line)] pt-2 font-mono-tech text-[11px] text-[var(--rl-muted)]">
                {appUpdate.releaseNotes}
              </div>
            )}
          </div>

          <div className="mt-3 border border-[var(--rl-line)] bg-[var(--rl-field)] p-3.5">
            <div className="mb-1.5 flex items-center gap-2 text-xs font-bold text-[var(--rl-ink-2)]">
              <Star className="h-3.5 w-3.5 text-[var(--rl-accent)]" />
              喜欢这个工具？帮它被更多人看见
            </div>
            <div className="mb-2.5 text-[11px] leading-relaxed text-[var(--rl-muted)]">
              这是个人开源项目，没有推广预算。一个 Star、一条 Issue、一次转发，都比投广告管用。
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openExternalLink(GITHUB_REPO_URL)}
                className="flex items-center gap-1 bg-[var(--rl-signal)] px-3 py-1 text-[11px] font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
              >
                <Star className="h-3 w-3" /> 去 GitHub 点 Star
              </button>
              <button
                type="button"
                onClick={() => openExternalLink(GITHUB_ISSUE_URL)}
                className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-3 py-1 text-[11px] font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
              >
                反馈问题 / 提建议
              </button>
              <button
                type="button"
                onClick={() => void handleCopyPromo()}
                className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-3 py-1 text-[11px] font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
              >
                <Copy className="h-3 w-3" /> 复制推荐文案
              </button>
              {promoCopied && (
                <span className="text-[11px] font-semibold text-emerald-500">
                  已复制，可直接粘到群聊 / 朋友圈
                </span>
              )}
            </div>
          </div>
        </RhinePanelFrame>
      </div>
    </div>
  );
};
