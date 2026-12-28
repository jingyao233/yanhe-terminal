import React, { useState } from "react";
import { ChevronDown, ChevronRight, Copy, Download, RefreshCw, RotateCw, Star } from "lucide-react";
import { RhinePanelFrame } from "../RhineDecorations";
import { ReleaseNotesMarkdown } from "./ReleaseNotesMarkdown";
import type { AppUpdateState } from "../../store/useStudioStore";

const GITHUB_REPO_URL = "https://github.com/jingyao233/yanhe-terminal";
const GITHUB_ISSUE_URL = "https://github.com/jingyao233/yanhe-terminal/issues/new/choose";
const PROMO_TEXT =
  "推荐一个延河课堂录播整理工具「延河终端」：单节/批量拉课，自动抽 PPT 去重，显卡加速语音转写，AI 生成带公式和流程图的笔记，还能全库检索。全程本地保存，开源免费。\n" +
  "https://github.com/jingyao233/yanhe-terminal";

const MIRROR_PRESETS = [
  { id: "auto", label: "自动并发选最快线路（推荐）", prefix: "auto" },
  { id: "direct", label: "GitHub 官方直连", prefix: "" },
  { id: "ghfast", label: "ghfast.top 镜像加速（常用稳定）", prefix: "https://ghfast.top/" },
  { id: "gh_proxy_com", label: "gh-proxy.com 镜像加速", prefix: "https://gh-proxy.com/" },
  { id: "github_akams", label: "github.akams.cn 镜像加速", prefix: "https://github.akams.cn/" },
  { id: "githubproxy_cc", label: "githubproxy.cc 镜像加速", prefix: "https://githubproxy.cc/" },
];

interface SettingsUpdateTabProps {
  appUpdate: AppUpdateState;
  updateMirror: string;
  setUpdateMirror: (v: string) => void;
  updateConfigSaved: boolean;
  onSaveUpdateConfig: (mirrorVal?: string) => Promise<void>;
  onCheckAppUpdate: (repo?: string, branch?: string, mirror?: string) => Promise<boolean | void>;
  onApplyAppUpdate: (repo?: string, branch?: string, mirror?: string) => Promise<void>;
  onRestartAppUpdate: () => Promise<void>;
}

export const SettingsUpdateTab: React.FC<SettingsUpdateTabProps> = ({
  appUpdate,
  updateMirror,
  setUpdateMirror,
  updateConfigSaved,
  onSaveUpdateConfig,
  onCheckAppUpdate,
  onApplyAppUpdate,
  onRestartAppUpdate,
}) => {
  const [promoCopied, setPromoCopied] = useState(false);
  const [currentNotesOpen, setCurrentNotesOpen] = useState(false);

  const currentNotesText =
    appUpdate.currentReleaseNotes || (!appUpdate.hasUpdate ? appUpdate.releaseNotes : "");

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

  return (
    <RhinePanelFrame className="space-y-4 p-5">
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
              className="flex h-8 items-center gap-1.5 border border-[var(--rl-ok)] bg-[var(--rl-ok)] px-3 text-xs font-bold text-[var(--rl-ok-ink)] hover:bg-[var(--rl-ok)]"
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
          {MIRROR_PRESETS.map((m) => {
            const active = updateMirror.trim() === m.prefix;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setUpdateMirror(m.prefix);
                  void onSaveUpdateConfig(m.prefix);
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
            onClick={() => void onSaveUpdateConfig()}
            className="h-8 shrink-0 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-3 text-[11px] font-semibold text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
          >
            {updateConfigSaved ? "已保存" : "保存"}
          </button>
        </div>
      </div>

      <div
        className={`border px-3 py-2 text-xs ${
          appUpdate.status === "error"
            ? "border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] text-[var(--rl-danger)]"
            : appUpdate.status === "ready_restart"
              ? "border-[var(--rl-ok-line)] bg-[var(--rl-ok-soft)] text-[var(--rl-ok)]"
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
        {appUpdate.hasUpdate && appUpdate.releaseNotes && (
          <div className="mt-2.5 border-t border-[var(--rl-line)] pt-2.5">
            <div className="mb-1.5 font-mono-tech text-[10px] font-bold tracking-wider text-[var(--rl-accent)]">
              NOTES // 新版本 v{appUpdate.remoteVersion} 更新说明
            </div>
            <div className="max-h-64 overflow-y-auto border border-[var(--rl-line)] bg-[var(--rl-surface)]/70 p-2.5">
              <ReleaseNotesMarkdown content={appUpdate.releaseNotes} />
            </div>
          </div>
        )}
        {currentNotesText && (
          <div className="mt-2.5 border-t border-[var(--rl-line)] pt-2.5">
            <button
              type="button"
              onClick={() => setCurrentNotesOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 text-left font-mono-tech text-[10px] font-bold tracking-wider text-[var(--rl-muted)] transition-colors hover:text-[var(--rl-accent)]"
            >
              <span className="flex items-center gap-1">
                {currentNotesOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                NOTES // 当前版本 v{appUpdate.localVersion} 更新说明
              </span>
              <span className="font-normal opacity-80">
                {currentNotesOpen ? "点击收起" : "默认折叠 · 点击展开"}
              </span>
            </button>
            {currentNotesOpen && (
              <div className="mt-1.5 max-h-64 overflow-y-auto border border-[var(--rl-line)] bg-[var(--rl-surface)]/70 p-2.5">
                <ReleaseNotesMarkdown content={currentNotesText} />
              </div>
            )}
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
            <span className="text-[11px] font-semibold text-[var(--rl-ok)]">
              已复制，可直接粘到群聊 / 朋友圈
            </span>
          )}
        </div>
      </div>
    </RhinePanelFrame>
  );
};
