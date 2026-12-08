import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

type CursorMode = "default" | "pointer" | "text" | "drag" | "precision" | "busy";

const SERENE_EASE = [0.22, 1, 0.36, 1] as const;

function resolveCursorMode(target: HTMLElement | null): CursorMode {
  if (!target) return "default";

  // 1) Busy / disabled waiting controls
  if (target.closest('button:disabled, [aria-busy="true"], .cursor-wait')) {
    return "busy";
  }

  // 2) Interactive controls take priority over draggable wrappers
  const interactive = target.closest(
    'button, a, select, [role="button"], label, [data-rhine-term="true"], input[type="checkbox"], input[type="radio"], input[type="range"]'
  );
  if (interactive) return "pointer";

  // 3) Text input / editor areas
  const textEl = target.closest('textarea, [contenteditable="true"], input');
  if (textEl) {
    const tag = textEl.tagName;
    if (tag === "INPUT") {
      const t = (textEl as HTMLInputElement).type?.toLowerCase() || "text";
      if (t !== "checkbox" && t !== "radio" && t !== "range" && t !== "button" && t !== "submit") {
        return "text";
      }
    } else {
      return "text";
    }
  }

  // 4) Precision canvas / zoomable slide images
  if (target.closest('canvas, .cursor-crosshair, .cursor-zoom-in, [data-cursor="precision"]')) {
    return "precision";
  }

  // 5) Draggable cards / 3D cabinet / grab handles
  if (target.closest('[draggable="true"], .cursor-grab, .cursor-grabbing, [data-cursor="drag"]')) {
    return "drag";
  }

  return "default";
}

function isMotionDecorEnabled(): boolean {
  return typeof document === "undefined" || document.documentElement.dataset.motionDecor !== "false";
}

/**
 * Dual-layer, zero-rerender RhineLab precision cursor:
 * - Inner reticle tracks pointer at 0-lag via direct DOM transform
 * - Outer optical tracking ring follows with gentle rAF damping (auto-sleeps when settled)
 * - Smooth AnimatePresence morph transitions across 6 modes + diamond click pulse
 */
export const RhineCursor: React.FC = () => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const modeRef = useRef<CursorMode>("default");
  const [mode, setMode] = useState<CursorMode>("default");
  const [pressed, setPressed] = useState(false);
  const [pulse, setPulse] = useState<{ id: number; x: number; y: number } | null>(null);

  useEffect(() => {
    const targetPos = { x: -100, y: -100 };
    const ringPos = { x: -100, y: -100 };
    let rafId = 0;
    let pulseTimer = 0;

    const tickRing = () => {
      rafId = 0;
      if (!ringRef.current) return;
      if (!isMotionDecorEnabled()) {
        ringPos.x = targetPos.x;
        ringPos.y = targetPos.y;
        ringRef.current.style.transform = `translate3d(${ringPos.x - 22}px, ${ringPos.y - 22}px, 0)`;
        return;
      }
      const dx = targetPos.x - ringPos.x;
      const dy = targetPos.y - ringPos.y;
      ringPos.x += dx * 0.24;
      ringPos.y += dy * 0.24;
      ringRef.current.style.transform = `translate3d(${ringPos.x - 22}px, ${ringPos.y - 22}px, 0)`;
      if (Math.abs(dx) > 0.25 || Math.abs(dy) > 0.25) {
        rafId = requestAnimationFrame(tickRing);
      } else {
        ringPos.x = targetPos.x;
        ringPos.y = targetPos.y;
        ringRef.current.style.transform = `translate3d(${ringPos.x - 22}px, ${ringPos.y - 22}px, 0)`;
      }
    };

    const onMove = (e: MouseEvent) => {
      targetPos.x = e.clientX;
      targetPos.y = e.clientY;
      if (boxRef.current) {
        boxRef.current.style.transform = `translate3d(${e.clientX - 22}px, ${e.clientY - 22}px, 0)`;
      }
      if (!rafId) {
        rafId = requestAnimationFrame(tickRing);
      }
      const nextMode = resolveCursorMode(e.target as HTMLElement | null);
      if (nextMode !== modeRef.current) {
        modeRef.current = nextMode;
        setMode(nextMode);
      }
    };

    const onDown = (e: MouseEvent) => {
      setPressed(true);
      if (isMotionDecorEnabled()) {
        window.clearTimeout(pulseTimer);
        setPulse({ id: Date.now(), x: e.clientX, y: e.clientY });
        pulseTimer = window.setTimeout(() => setPulse(null), 300);
      }
    };

    const onUp = () => setPressed(false);

    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("mousedown", onDown);
    window.addEventListener("mouseup", onUp);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.clearTimeout(pulseTimer);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const scale = pressed
    ? mode === "drag"
      ? 0.8
      : 0.88
    : mode === "pointer"
      ? 1.2
      : mode === "drag"
        ? 1.08
        : 1.0;
  const rotate = mode === "pointer" ? 45 : 0;

  return (
    <>
      {/* Outer damped optical tracking ring */}
      <div
        ref={ringRef}
        className="pointer-events-none fixed left-0 top-0 z-[9999]"
        style={{
          width: 44,
          height: 44,
          transform: "translate3d(-100px, -100px, 0)",
        }}
      >
        <svg viewBox="0 0 44 44" className="h-full w-full">
          <circle
            cx="22"
            cy="22"
            r={mode === "pointer" ? 18 : mode === "drag" ? 17 : 15}
            fill="none"
            stroke={mode === "pointer" || mode === "busy" ? "var(--rl-accent)" : "var(--rl-line-strong)"}
            strokeWidth="0.85"
            strokeDasharray="3 5"
            className="transition-all duration-200 ease-out"
            style={{ opacity: mode === "text" ? 0.25 : 0.72 }}
          />
        </svg>
      </div>

      {/* Click optical diamond pulse */}
      <AnimatePresence>
        {pulse && (
          <motion.div
            key={pulse.id}
            initial={{ opacity: 0.75, scale: 0.45, rotate: 45 }}
            animate={{ opacity: 0, scale: 1.65, rotate: 45 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.28, ease: SERENE_EASE }}
            className="pointer-events-none fixed left-0 top-0 z-[9999] h-7 w-7 border border-[var(--rl-accent)]"
            style={{
              left: pulse.x - 14,
              top: pulse.y - 14,
            }}
          />
        )}
      </AnimatePresence>

      {/* Inner 0-lag precision reticle */}
      <div
        ref={boxRef}
        className="pointer-events-none fixed left-0 top-0 z-[10000]"
        style={{
          width: 44,
          height: 44,
          transform: "translate3d(-100px, -100px, 0)",
        }}
      >
        <svg
          viewBox="0 0 44 44"
          className="h-full w-full transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ transform: `scale(${scale}) rotate(${rotate}deg)` }}
        >
          <AnimatePresence mode="wait" initial={false}>
            {mode === "busy" ? (
              <motion.g
                key="busy"
                initial={{ opacity: 0, scale: 0.75 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                transition={{ duration: 0.14, ease: SERENE_EASE }}
              >
                <motion.circle
                  cx="22"
                  cy="22"
                  r="11"
                  fill="none"
                  stroke="var(--rl-accent)"
                  strokeWidth="1.5"
                  strokeDasharray="24 12"
                  animate={{ rotate: 360 }}
                  transition={{ duration: 1.1, repeat: Infinity, ease: "linear" }}
                  style={{ transformOrigin: "22px 22px" }}
                />
                <circle cx="22" cy="22" r="2" fill="var(--rl-ink)" />
              </motion.g>
            ) : mode === "text" ? (
              <motion.g
                key="text"
                initial={{ opacity: 0, scaleY: 0.6 }}
                animate={{ opacity: 1, scaleY: 1 }}
                exit={{ opacity: 0, scaleY: 0.6 }}
                transition={{ duration: 0.14, ease: SERENE_EASE }}
                style={{ transformOrigin: "22px 22px" }}
              >
                <line x1="22" y1="9" x2="22" y2="35" stroke="var(--rl-ink)" strokeWidth="1.5" />
                <motion.path
                  d="M16 9 H28"
                  fill="none"
                  stroke="var(--rl-ink)"
                  strokeWidth="1.5"
                  initial={{ scaleX: 0.35 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.18, ease: SERENE_EASE }}
                  style={{ transformOrigin: "22px 9px" }}
                />
                <motion.path
                  d="M16 35 H28"
                  fill="none"
                  stroke="var(--rl-ink)"
                  strokeWidth="1.5"
                  initial={{ scaleX: 0.35 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.18, ease: SERENE_EASE }}
                  style={{ transformOrigin: "22px 35px" }}
                />
                <line x1="18.5" y1="22" x2="25.5" y2="22" stroke="var(--rl-accent)" strokeWidth="1.4" />
              </motion.g>
            ) : mode === "precision" ? (
              <motion.g
                key="precision"
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                transition={{ duration: 0.14, ease: SERENE_EASE }}
                style={{ transformOrigin: "22px 22px" }}
              >
                <circle
                  cx="22"
                  cy="22"
                  r="9"
                  fill="none"
                  stroke="var(--rl-ink)"
                  strokeWidth="1.2"
                  strokeDasharray="3 2"
                />
                <line x1="22" y1="5" x2="22" y2="16" stroke="var(--rl-ink)" strokeWidth="1.4" />
                <line x1="22" y1="28" x2="22" y2="39" stroke="var(--rl-ink)" strokeWidth="1.4" />
                <line x1="5" y1="22" x2="16" y2="22" stroke="var(--rl-ink)" strokeWidth="1.4" />
                <line x1="28" y1="22" x2="39" y2="22" stroke="var(--rl-ink)" strokeWidth="1.4" />
                <circle cx="22" cy="22" r="1.8" fill="var(--rl-accent)" />
              </motion.g>
            ) : mode === "drag" ? (
              <motion.g
                key="drag"
                initial={{ opacity: 0, scale: 0.78 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.78 }}
                transition={{ duration: 0.14, ease: SERENE_EASE }}
                style={{ transformOrigin: "22px 22px" }}
              >
                <polygon
                  points="22,13 31,22 22,31 13,22"
                  fill="none"
                  stroke="var(--rl-accent)"
                  strokeWidth="1.3"
                />
                <path
                  d="M22 6 L19.5 10 H24.5 Z"
                  fill={pressed ? "var(--rl-accent)" : "var(--rl-ink)"}
                />
                <path
                  d="M22 38 L19.5 34 H24.5 Z"
                  fill={pressed ? "var(--rl-accent)" : "var(--rl-ink)"}
                />
                <path
                  d="M6 22 L10 19.5 V24.5 Z"
                  fill={pressed ? "var(--rl-accent)" : "var(--rl-ink)"}
                />
                <path
                  d="M38 22 L34 19.5 V24.5 Z"
                  fill={pressed ? "var(--rl-accent)" : "var(--rl-ink)"}
                />
                <circle cx="22" cy="22" r="2" fill={pressed ? "var(--rl-accent)" : "var(--rl-ink)"} />
              </motion.g>
            ) : (
              <motion.g
                key="reticle"
                initial={{ opacity: 0, scale: 0.84 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.84 }}
                transition={{ duration: 0.14, ease: SERENE_EASE }}
                style={{ transformOrigin: "22px 22px" }}
              >
                <rect
                  x="8.5"
                  y="8.5"
                  width="27"
                  height="27"
                  fill="none"
                  stroke="var(--rl-cursor-flow)"
                  strokeWidth="1.15"
                  strokeDasharray="8 6"
                  className={`transition-opacity duration-200 ${
                    mode === "pointer" ? "rhine-cursor-flow opacity-100" : "opacity-0"
                  }`}
                />
                <path d="M11 16 V11 H16" fill="none" stroke="var(--rl-ink)" strokeWidth="1.5" />
                <path d="M28 11 H33 V16" fill="none" stroke="var(--rl-ink)" strokeWidth="1.5" />
                <path d="M11 28 V33 H16" fill="none" stroke="var(--rl-ink)" strokeWidth="1.5" />
                <path d="M28 33 H33 V28" fill="none" stroke="var(--rl-ink)" strokeWidth="1.5" />
                <circle
                  cx="22"
                  cy="22"
                  r="1.7"
                  fill={mode === "pointer" ? "var(--rl-accent)" : "var(--rl-ink)"}
                />
              </motion.g>
            )}
          </AnimatePresence>
        </svg>
      </div>
    </>
  );
};
