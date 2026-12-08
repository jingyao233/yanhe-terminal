import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { TECH_TOOLTIPS } from "../data/tooltips";

interface TechTooltipProps {
  termKey?: keyof typeof TECH_TOOLTIPS;
  label?: string;
  shortcut?: string;
  compact?: boolean;
  indicator?: boolean;
  children: React.ReactNode;
  delayMs?: number;
  className?: string;
}

/**
 * Portal-rendered, theme-aware tooltip with strict viewport clamping.
 * Supports rich 3-part term cards (`termKey`) and compact action hints (`compact` + `label`).
 */
export const TechTooltip: React.FC<TechTooltipProps> = ({
  termKey,
  label,
  shortcut,
  compact = false,
  indicator = false,
  children,
  delayMs,
  className = "",
}) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; above: boolean }>({
    top: 0,
    left: 0,
    above: false,
  });
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const spec = termKey ? TECH_TOOLTIPS[termKey] : undefined;
  const isCompactMode = compact || (!spec && Boolean(label));
  const effectiveDelay = delayMs ?? (isCompactMode ? 220 : 260);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => () => clearTimer(), []);

  if (!spec && !label) return <>{children}</>;

  const computePosition = () => {
    const el = anchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cardW = isCompactMode ? 220 : 310;
    const cardH = isCompactMode ? 52 : 200;
    const margin = 14;

    const placeAbove = rect.bottom + cardH + margin > window.innerHeight;
    const rawTop = placeAbove ? rect.top - 10 : rect.bottom + 10;
    const clampedTop = placeAbove
      ? Math.max(cardH + margin, Math.min(window.innerHeight - margin, rawTop))
      : Math.min(window.innerHeight - cardH - margin, Math.max(margin, rawTop));
    const left = Math.max(margin, Math.min(rect.left, window.innerWidth - cardW - margin));
    setPos({ top: clampedTop, left, above: placeAbove });
  };

  const handleOpen = () => {
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      computePosition();
      setOpen(true);
    }, effectiveDelay);
  };

  const handleClose = () => {
    clearTimer();
    setOpen(false);
  };

  return (
    <>
      <span
        ref={anchorRef}
        data-rhine-term="true"
        onMouseEnter={handleOpen}
        onMouseLeave={handleClose}
        onFocus={handleOpen}
        onBlur={handleClose}
        className={`inline-flex items-center transition-colors hover:text-[var(--rl-accent)] ${
          indicator && spec
            ? "border-b border-dashed border-[var(--rl-accent)]/55 pb-[1px]"
            : ""
        } ${className}`}
      >
        {children}
      </span>

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {open && (
              <div
                style={{
                  position: "fixed",
                  top: pos.top,
                  left: pos.left,
                  transform: pos.above ? "translateY(-100%)" : "none",
                  zIndex: 9999,
                  width: isCompactMode ? "auto" : 310,
                  maxWidth: isCompactMode ? 260 : 310,
                  pointerEvents: "none",
                }}
              >
                {isCompactMode ? (
                  <motion.div
                    initial={{ opacity: 0, y: pos.above ? 4 : -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: pos.above ? 3 : -3 }}
                    transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                    className="flex items-center gap-2 border border-[var(--rl-line-strong)] bg-[var(--rl-surface)]/95 px-2.5 py-1.5 text-[11px] font-medium text-[var(--rl-ink)] shadow-[0_12px_28px_var(--rl-shadow)] backdrop-blur-md"
                  >
                    <span className="h-1.5 w-1.5 shrink-0 bg-[var(--rl-accent)]" />
                    <span className="leading-snug">{label || spec?.title}</span>
                    {shortcut && (
                      <span className="shrink-0 border border-[var(--rl-line)] bg-[var(--rl-field)] px-1 py-0.5 font-mono-tech text-[9px] text-[var(--rl-accent)]">
                        {shortcut}
                      </span>
                    )}
                  </motion.div>
                ) : (
                  spec && (
                    <motion.div
                      initial={{ opacity: 0, y: pos.above ? 6 : -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: pos.above ? 4 : -4 }}
                      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                      className="border border-[var(--rl-line-strong)] bg-[var(--rl-surface)]/95 p-3.5 shadow-[0_18px_42px_var(--rl-shadow)] backdrop-blur-md"
                    >
                      <div className="mb-1.5 flex items-center justify-between border-b border-[var(--rl-line)] pb-1.5">
                        <span className="font-mono-tech text-[10px] font-semibold tracking-[0.18em] text-[var(--rl-accent)]">
                          {spec.tag}
                        </span>
                        <span className="h-1 w-4 bg-[var(--rl-ink)]" />
                      </div>
                      <div className="text-sm font-semibold text-[var(--rl-ink)]">{spec.title}</div>
                      <div className="mt-1 text-xs leading-relaxed text-[var(--rl-ink-2)]">
                        {spec.summary}
                      </div>
                      <div className="mt-2 border-t border-[var(--rl-line)] pt-2 text-[11px] leading-relaxed text-[var(--rl-muted)]">
                        {spec.detail}
                      </div>
                    </motion.div>
                  )
                )}
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  );
};
