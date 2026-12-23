import React, { useCallback, useEffect, useState } from "react";
import { Check, Download, FolderOpen, RefreshCw, Trash2, Zap } from "lucide-react";
import { RhinePanelFrame, RhineSelect, RhineToggle } from "../RhineDecorations";
import { TechTooltip } from "../TechTooltip";

interface SettingsHardwareTabProps {
  engineUrl: string;
  config: any;
  saveConfigPatch: (updater: (prev: any) => any) => Promise<void>;
  updateMirror: string;
}

export const SettingsHardwareTab: React.FC<SettingsHardwareTabProps> = ({
  engineUrl,
  config,
  saveConfigPatch,
  updateMirror,
}) => {
  const [gpuStatus, setGpuStatus] = useState<any>(null);
  const [gpuBusy, setGpuBusy] = useState(false);
  const [gpuPercent, setGpuPercent] = useState(0);
  const [gpuMessage, setGpuMessage] = useState("");
  const [gpuError, setGpuError] = useState<string | null>(null);

  const refreshGpuStatus = useCallback(async () => {
    try {
      const res = await fetch(`${engineUrl}/api/gpu/status`);
      if (res.ok) setGpuStatus(await res.json());
    } catch {
      // ignore until engine ready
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

  if (!config) return null;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <RhinePanelFrame className="space-y-3 p-5">
        <div className="border-b border-[var(--rl-line)] pb-2 text-sm font-bold text-[var(--rl-ink)]">
          显卡加速与本地语音包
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
                <span className="inline-flex items-center gap-1 border border-[var(--rl-ok-line)] bg-[var(--rl-ok-soft)] px-2 py-1 text-[11px] font-semibold text-[var(--rl-ok)]">
                  <Check className="h-3 w-3 shrink-0" /> 显卡加速已就绪
                </span>
                <button
                  type="button"
                  onClick={() => void handleUninstallGpuPack()}
                  disabled={gpuBusy}
                  className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-danger)] hover:text-[var(--rl-danger)] disabled:opacity-50"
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
            <div className="mt-1.5 text-[11px] font-semibold text-[var(--rl-danger)]">{gpuError}</div>
          )}
        </div>
      </RhinePanelFrame>

      <RhinePanelFrame className="space-y-3 p-5">
        <div className="border-b border-[var(--rl-line)] pb-2 text-sm font-bold text-[var(--rl-ink)]">
          识别过滤策略与媒体保留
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
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[var(--rl-ink-2)]">
            <TechTooltip termKey="retention_switch">事后媒体保留 &amp; 笔记风格</TechTooltip>
            <div className="flex items-center gap-1.5">
              <RhineSelect
                value={config.llm.note_source_focus || "balanced"}
                onChange={(val) =>
                  saveConfigPatch((c) => ({ ...c, llm: { ...c.llm, note_source_focus: val } }))
                }
                options={[
                  { value: "balanced", label: "素材均衡" },
                  { value: "speech", label: "口述为主" },
                  { value: "slides", label: "课件为主" },
                ]}
                className="w-28"
                menuClassName="right-0 left-auto"
              />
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
                  className={`inline-flex items-center gap-1 border px-3 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? "border-[var(--rl-signal)] bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
                      : "border-[var(--rl-line)] bg-[var(--rl-surface)] text-[var(--rl-muted)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                  }`}
                >
                  {active && <Check className="h-3 w-3 shrink-0" />}
                  {name}
                </button>
              );
            })}
            <span className="ml-auto text-[11px] text-[var(--rl-muted)]">
              PPT / 转写 / 笔记请在总览页勾选
            </span>
          </div>
        </div>
      </RhinePanelFrame>
    </div>
  );
};
