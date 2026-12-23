import React, { useState } from "react";
import { Archive, FolderOpen, Palette, Trash2, Wifi } from "lucide-react";
import { RhinePanelFrame, RhineToggle } from "../RhineDecorations";
import { BOOT_INTRO_MODE_KEY, type BootIntroMode } from "../RhineBootIntro";
import { TechTooltip } from "../TechTooltip";
import type { ThemeMode } from "../../App";
import { THEME_REGISTRY } from "../../themeRegistry";

interface SettingsAppearanceTabProps {
  engineUrl: string;
  tokenStatus?: { has_token?: boolean; valid?: boolean; expired?: boolean; message?: string } | null;
  downloadRoot: string;
  onChangeDownloadRoot: () => Promise<void>;
  theme: ThemeMode;
  setTheme: (t: ThemeMode) => void;
  motionDecor: boolean;
  setMotionDecor: (v: boolean) => void;
  desktopNotify: boolean;
  setDesktopNotify: (v: boolean) => void;
  onReplayOnboarding?: () => void;
}

export const SettingsAppearanceTab: React.FC<SettingsAppearanceTabProps> = ({
  engineUrl,
  tokenStatus,
  downloadRoot,
  onChangeDownloadRoot,
  theme,
  setTheme,
  motionDecor,
  setMotionDecor,
  desktopNotify,
  setDesktopNotify,
  onReplayOnboarding,
}) => {
  const [diagResult, setDiagResult] = useState<any>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [backupResult, setBackupResult] = useState<{ path: string; size_bytes: number; file_count: number } | null>(null);
  const [junkLoading, setJunkLoading] = useState(false);
  const [junkMessage, setJunkMessage] = useState<string | null>(null);
  const [backupLoading, setBackupLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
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

  return (
    <div className="space-y-4">
      <RhinePanelFrame className="p-5">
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
              {THEME_REGISTRY.map((t) => {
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
                          <span key={i} className="h-2 w-2 border border-black/20" style={{ backgroundColor: hex }} />
                        ))}
                      </span>
                    </div>
                    <div className={`mt-1 text-[10px] ${active ? "opacity-85" : "text-[var(--rl-muted)]"}`}>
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

      <RhinePanelFrame className="space-y-4 p-5">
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

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-[var(--rl-ink-2)]">
            <Wifi className="h-4 w-4 text-[var(--rl-accent)]" /> 校园网 / VPN 一键诊断 &amp; 整库打包备份
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {tokenStatus && (
              <span
                className={`border px-2 py-0.5 font-mono-tech text-[11px] ${
                  tokenStatus.expired
                    ? "border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] text-[var(--rl-danger)]"
                    : tokenStatus.valid
                      ? "border-[var(--rl-ok-line)] bg-[var(--rl-ok-soft)] text-[var(--rl-ok)]"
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
          <div className="border border-[var(--rl-ok-line)] bg-[var(--rl-ok-soft)] px-3 py-2 text-xs text-[var(--rl-ink)]">
            {junkMessage}
          </div>
        )}
        {actionError && (
          <div className="border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] px-3 py-2 text-xs text-[var(--rl-danger)]">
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
                    <span className={p.ok ? "text-[var(--rl-ok)]" : "text-[var(--rl-danger)]"}>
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
          <div className="flex flex-wrap items-center justify-between gap-2 border border-[var(--rl-ok-line)] bg-[var(--rl-ok-soft)] px-3 py-2 text-xs text-[var(--rl-ink)]">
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
    </div>
  );
};
