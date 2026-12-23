import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

export const BOOT_INTRO_MODE_KEY = "yanhe_boot_intro_mode";
const BOOT_INTRO_LAST_DATE_KEY = "yanhe_boot_intro_last_date";
const BOOT_INTRO_LAST_VER_KEY = "yanhe_boot_intro_last_ver";

export type BootIntroMode = "daily" | "always" | "off";

function shouldShowBootIntro(appVersion?: string): boolean {
  try {
    const mode = (localStorage.getItem(BOOT_INTRO_MODE_KEY) as BootIntroMode | null) ?? "daily";
    if (mode === "off") return false;
    if (appVersion) {
      const prevVer = localStorage.getItem(BOOT_INTRO_LAST_VER_KEY);
      if (prevVer !== appVersion) {
        localStorage.setItem(BOOT_INTRO_LAST_VER_KEY, appVersion);
        return true;
      }
    }
    if (mode === "always") return true;
    const today = new Date().toISOString().slice(0, 10);
    const last = localStorage.getItem(BOOT_INTRO_LAST_DATE_KEY);
    if (last === today) return false;
    localStorage.setItem(BOOT_INTRO_LAST_DATE_KEY, today);
    return true;
  } catch {
    return true;
  }
}

interface RhineBootIntroProps {
  engineReady?: boolean;
  appVersion?: string;
  onComplete?: () => void;
}

export const RhineBootIntro: React.FC<RhineBootIntroProps> = ({
  engineReady = true,
  appVersion,
  onComplete,
}) => {
  const [visible, setVisible] = useState<boolean>(() => shouldShowBootIntro(appVersion));
  const [stageIdx, setStageIdx] = useState(0);
  const [minAnimDone, setMinAnimDone] = useState(false);

  const stages = [
    "01 // ID CONFIRMED : YANHE TERMINAL",
    "02 // REQUEST RECEIVED · START PROCESSING...",
    engineReady ? "03 // ACCESS GRANTED · INTERNAL DATABASE" : "03 // SYNCING · 正在唤醒本地分析引擎...",
  ];

  useEffect(() => {
    if (!visible) {
      onComplete?.();
      return;
    }
    const t1 = window.setTimeout(() => setStageIdx(1), 850);
    const t2 = window.setTimeout(() => setStageIdx(2), 1700);
    const tMin = window.setTimeout(() => setMinAnimDone(true), 2400);
    const tMax = window.setTimeout(() => {
      setVisible(false);
      onComplete?.();
    }, 12000);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(tMin);
      window.clearTimeout(tMax);
    };
  }, [visible]);

  useEffect(() => {
    if (visible && minAnimDone && engineReady) {
      setVisible(false);
      onComplete?.();
    }
  }, [visible, minAnimDone, engineReady]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, filter: "blur(4px)" }}
          transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
          onClick={() => {
            setVisible(false);
            onComplete?.();
          }}
          className="fixed inset-0 z-[9998] flex cursor-pointer flex-col items-center justify-center bg-[var(--rl-bg)] text-[var(--rl-ink)] select-none"
        >
          {/* Corner Registration Marks */}
          <div className="pointer-events-none absolute inset-6 border border-[var(--rl-line)]">
            <span className="absolute -top-1 -left-1 h-2.5 w-2.5 border-t-2 border-l-2 border-[var(--rl-accent)]" />
            <span className="absolute -top-1 -right-1 h-2.5 w-2.5 border-t-2 border-r-2 border-[var(--rl-accent)]" />
            <span className="absolute -bottom-1 -left-1 h-2.5 w-2.5 border-b-2 border-l-2 border-[var(--rl-accent)]" />
            <span className="absolute -bottom-1 -right-1 h-2.5 w-2.5 border-b-2 border-r-2 border-[var(--rl-accent)]" />
            <div className="absolute top-3 left-4 font-mono-tech text-[10px] tracking-[0.22em] text-[var(--rl-muted)]">
              RHINE LAB // ANALYSIS OS
            </div>
            <div className="absolute top-3 right-4 font-mono-tech text-[10px] tracking-[0.2em] text-[var(--rl-accent)]">
              {stageIdx === 0 ? "AUTH // SCAN" : stageIdx === 1 ? "VERIFYING..." : "ONLINE"}
            </div>
          </div>

          {/* Concentric Optical Reticle & Arc Drawing */}
          <div className="relative flex h-52 w-52 items-center justify-center">
            <svg viewBox="0 0 120 120" className="absolute inset-0 h-full w-full -rotate-90">
              <circle
                cx="60"
                cy="60"
                r="54"
                fill="none"
                stroke="var(--rl-line)"
                strokeWidth="0.8"
              />
              <motion.circle
                cx="60"
                cy="60"
                r="54"
                fill="none"
                stroke="var(--rl-ink)"
                strokeWidth="1.4"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 1.2, ease: [0.22, 1, 0.36, 1] }}
              />
              <motion.circle
                cx="60"
                cy="60"
                r="43"
                fill="none"
                stroke="var(--rl-accent)"
                strokeWidth="1.2"
                strokeDasharray="18 10"
                initial={{ pathLength: 0, rotate: 0 }}
                animate={{ pathLength: 1, rotate: stageIdx >= 1 ? 150 : 0 }}
                transition={{ duration: 1.45, ease: [0.22, 1, 0.36, 1] }}
                style={{ transformOrigin: "60px 60px" }}
              />
            </svg>

            <motion.div
              animate={{
                scale: stageIdx === 1 ? [1.14, 0.96, 1] : 1,
                opacity: stageIdx >= 1 ? 1 : 0.35,
              }}
              transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-10 rounded-full border border-dashed border-[var(--rl-line-strong)]"
            />

            <motion.div
              initial={{ scale: 0.88, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
              className="relative z-10 flex flex-col items-center text-center"
            >
              <motion.span
                animate={{ scale: stageIdx === 1 ? [1, 1.4, 1] : 1 }}
                transition={{ duration: 0.36 }}
                className="mb-2 h-2 w-2 rotate-45 bg-[var(--rl-accent)]"
              />
              <span className="font-mono-tech text-[10px] font-semibold tracking-[0.28em] text-[var(--rl-accent)]">
                RHINE LAB
              </span>
              <span className="mt-1 text-lg font-light tracking-[0.2em] text-[var(--rl-ink)]">
                延河终端
              </span>
            </motion.div>
          </div>

          {/* High-contrast Welcome Sweep Bar + Telemetry Progress */}
          <div className="mt-7 w-80 space-y-2.5">
            <div className="relative h-6 overflow-hidden border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 flex items-center justify-between font-mono-tech text-[10px] tracking-[0.18em]">
              <motion.div
                initial={{ x: "-100%" }}
                animate={{ x: stageIdx >= 2 ? "0%" : "-100%" }}
                transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 bg-[var(--rl-signal)]"
              />
              <span
                className={`relative z-10 font-semibold transition-colors duration-200 ${
                  stageIdx >= 2 ? "text-[var(--rl-signal-ink)]" : "text-[var(--rl-muted)]"
                }`}
              >
                INTERNAL DATABASE
              </span>
              <span
                className={`relative z-10 transition-colors duration-200 ${
                  stageIdx >= 2 ? "text-[var(--rl-signal-ink)]" : "text-[var(--rl-accent)]"
                }`}
              >
                {stageIdx >= 2 ? "ACCESS GRANTED" : "STANDBY"}
              </span>
            </div>

            <div className="h-[2px] w-full overflow-hidden bg-[var(--rl-line)]">
              <motion.div
                initial={{ width: "0%" }}
                animate={{ width: "100%" }}
                transition={{ duration: 1.52, ease: [0.22, 1, 0.36, 1] }}
                className="h-full bg-[var(--rl-accent)]"
              />
            </div>

            <div className="flex items-center justify-between font-mono-tech text-[10px] tracking-[0.14em] text-[var(--rl-muted)]">
              <span className="truncate">{stages[stageIdx]}</span>
              <span className="shrink-0 pl-2">CLICK TO SKIP</span>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
