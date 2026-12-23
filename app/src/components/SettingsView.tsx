import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Settings } from "lucide-react";
import { RhineHeaderTelemetry } from "./RhineDecorations";
import type { ThemeMode } from "../App";
import type { AppUpdateState } from "../store/useStudioStore";
import { SettingsCredentialsTab } from "./settings/SettingsCredentialsTab";
import { SettingsHardwareTab } from "./settings/SettingsHardwareTab";
import { SettingsAppearanceTab } from "./settings/SettingsAppearanceTab";
import { SettingsUpdateTab } from "./settings/SettingsUpdateTab";

type SettingsTabId = "credentials" | "hardware" | "appearance" | "update";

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
  onCheckAppUpdate: (repo?: string, branch?: string, mirror?: string) => Promise<boolean | void>;
  onApplyAppUpdate: (repo?: string, branch?: string, mirror?: string) => Promise<void>;
  onRestartAppUpdate: () => Promise<void>;
  onReplayOnboarding?: () => void;
  initialTab?: SettingsTabId;
  tabJumpSeq?: number;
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
  initialTab,
  tabJumpSeq,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab || "credentials");
  const [updateMirror, setUpdateMirror] = useState<string>("");
  const [updateConfigSaved, setUpdateConfigSaved] = useState(false);

  useEffect(() => {
    if (initialTab && tabJumpSeq) {
      setActiveTab(initialTab);
    }
  }, [initialTab, tabJumpSeq]);

  useEffect(() => {
    const cfgMirror = config?.update?.mirror_prefix;
    if (typeof cfgMirror === "string" && cfgMirror.trim()) {
      setUpdateMirror(cfgMirror);
      localStorage.setItem("yanhe_update_mirror", cfgMirror);
    } else {
      const saved = localStorage.getItem("yanhe_update_mirror");
      setUpdateMirror(saved && saved.trim() ? saved : "auto");
    }
  }, [config?.update?.mirror_prefix]);

  const handleSaveUpdateConfig = async (mirrorVal = updateMirror) => {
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
    } catch {
      // ignore fallback
    }
    setUpdateConfigSaved(true);
    setTimeout(() => setUpdateConfigSaved(false), 1800);
  };

  const tabs: Array<{ id: SettingsTabId; code: string; label: string; alert?: boolean }> = [
    { id: "credentials", code: "01", label: "凭证与模型", alert: Boolean(tokenStatus?.expired) },
    { id: "hardware", code: "02", label: "识别与硬件" },
    { id: "appearance", code: "03", label: "视觉与存储" },
    { id: "update", code: "04", label: "更新与关于", alert: Boolean(appUpdate.hasUpdate) },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--rl-line)] pb-3.5">
        <div>
          <div className="flex items-center gap-3 font-mono-tech text-[11px] font-medium text-[var(--rl-accent)]">
            <span>07 // CONFIG</span>
            <RhineHeaderTelemetry label="CONFIG // SYNCED" />
          </div>
          <h2 className="mt-0.5 text-xl font-bold text-[var(--rl-ink)]">系统设置与统一模型中心</h2>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex flex-wrap items-center border border-[var(--rl-line)] bg-[var(--rl-field)] p-0.5">
            {tabs.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`relative z-10 flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? "text-[var(--rl-signal-ink)]"
                      : "text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="settings-tab-pill"
                      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                      className="absolute inset-0 -z-10 bg-[var(--rl-signal)]"
                    />
                  )}
                  <span className="font-mono-tech text-[10px] opacity-75">{t.code}</span>
                  <span>{t.label}</span>
                  {t.alert && (
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        active ? "bg-[var(--rl-signal-ink)]" : "bg-[var(--rl-accent)]"
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
          <Settings className="hidden h-5 w-5 text-[var(--rl-muted)] sm:block" />
        </div>
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={motionDecor ? { opacity: 0, y: 5 } : false}
          animate={{ opacity: 1, y: 0 }}
          exit={motionDecor ? { opacity: 0, y: -3 } : undefined}
          transition={{ duration: motionDecor ? 0.16 : 0, ease: [0.22, 1, 0.36, 1] }}
        >
          {activeTab === "credentials" && (
            <SettingsCredentialsTab
              engineUrl={engineUrl}
              config={config}
              saveConfigPatch={saveConfigPatch}
              yanheToken={yanheToken}
              setYanheToken={setYanheToken}
              hasSavedToken={hasSavedToken}
              onSaveToken={onSaveToken}
              llmApiKey={llmApiKey}
              setLlmApiKey={setLlmApiKey}
              modelKeyMasked={modelKeyMasked}
              onSaveModelKey={onSaveModelKey}
              asrApiKey={asrApiKey}
              setAsrApiKey={setAsrApiKey}
              asrKeyMasked={asrKeyMasked}
              onSaveAsrKey={onSaveAsrKey}
            />
          )}

          {activeTab === "hardware" && (
            <SettingsHardwareTab
              engineUrl={engineUrl}
              config={config}
              saveConfigPatch={saveConfigPatch}
              updateMirror={updateMirror}
            />
          )}

          {activeTab === "appearance" && (
            <SettingsAppearanceTab
              engineUrl={engineUrl}
              tokenStatus={tokenStatus}
              downloadRoot={downloadRoot}
              onChangeDownloadRoot={onChangeDownloadRoot}
              theme={theme}
              setTheme={setTheme}
              motionDecor={motionDecor}
              setMotionDecor={setMotionDecor}
              desktopNotify={desktopNotify}
              setDesktopNotify={setDesktopNotify}
              onReplayOnboarding={onReplayOnboarding}
            />
          )}

          {activeTab === "update" && (
            <SettingsUpdateTab
              appUpdate={appUpdate}
              updateMirror={updateMirror}
              setUpdateMirror={setUpdateMirror}
              updateConfigSaved={updateConfigSaved}
              onSaveUpdateConfig={handleSaveUpdateConfig}
              onCheckAppUpdate={onCheckAppUpdate}
              onApplyAppUpdate={onApplyAppUpdate}
              onRestartAppUpdate={onRestartAppUpdate}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
};
