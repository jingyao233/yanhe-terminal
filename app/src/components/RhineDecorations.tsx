import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown } from "lucide-react";

/** Disciplined theme-aware orbital reticle (respects animated prop) */
export const RhineReticle: React.FC<{
  size?: number;
  className?: string;
  animated?: boolean;
}> = ({ size = 56, className = "", animated = true }) => (
  <div
    className={`relative inline-flex items-center justify-center ${className}`}
    style={{ width: size, height: size }}
  >
    <motion.svg
      viewBox="0 0 100 100"
      className="h-full w-full"
      animate={animated ? { rotate: 360 } : { rotate: 0 }}
      transition={
        animated
          ? { duration: 38, repeat: Infinity, ease: "linear" }
          : { duration: 0.2 }
      }
    >
      <circle
        cx="50"
        cy="50"
        r="44"
        fill="none"
        stroke="var(--rl-line-strong)"
        strokeWidth="1"
        strokeDasharray="6 4"
      />
      <line x1="50" y1="3" x2="50" y2="14" stroke="var(--rl-accent)" strokeWidth="1.6" />
      <line x1="50" y1="86" x2="50" y2="97" stroke="var(--rl-accent)" strokeWidth="1.6" />
      <line x1="3" y1="50" x2="14" y2="50" stroke="var(--rl-ink)" strokeWidth="1.2" />
      <line x1="86" y1="50" x2="97" y2="50" stroke="var(--rl-ink)" strokeWidth="1.2" />
    </motion.svg>
    <motion.svg
      viewBox="0 0 100 100"
      className="absolute inset-0 h-full w-full"
      animate={animated ? { rotate: -360 } : { rotate: 0 }}
      transition={
        animated
          ? { duration: 24, repeat: Infinity, ease: "linear" }
          : { duration: 0.2 }
      }
    >
      <circle
        cx="50"
        cy="50"
        r="30"
        fill="none"
        stroke="var(--rl-muted)"
        strokeWidth="1"
        strokeDasharray="14 6 3 6"
      />
      <circle cx="50" cy="20" r="1.8" fill="var(--rl-accent)" />
    </motion.svg>
    <div
      className={`absolute h-2 w-2 rotate-45 border border-[var(--rl-ink)] bg-[var(--rl-surface)] ${
        animated ? "rhine-breathe" : ""
      }`}
    />
  </div>
);

/** Clean theme-aware archival sheet with subtle corner registration marks (+) */
export const RhinePanelFrame: React.FC<{
  children: React.ReactNode;
  variant?: "paper" | "soft" | "dark";
  className?: string;
}> = ({ children, variant = "paper", className = "" }) => {
  const base =
    variant === "soft"
      ? "bg-[var(--rl-surface-soft)]/90 text-[var(--rl-ink)] border-[var(--rl-line)]"
      : "bg-[var(--rl-surface)] text-[var(--rl-ink)] border-[var(--rl-line)] shadow-[0_1px_3px_var(--rl-shadow)]";

  return (
    <div className={`rl-panel relative border transition-colors duration-150 ${base} ${className}`}>
      <span className="rl-panel-cross pointer-events-none absolute -left-1.5 -top-2 font-mono-tech text-[10px] leading-none text-[var(--rl-line-strong)] transition-colors duration-300">
        +
      </span>
      <span className="rl-panel-cross pointer-events-none absolute -right-1.5 -top-2 font-mono-tech text-[10px] leading-none text-[var(--rl-line-strong)] transition-colors duration-300">
        +
      </span>
      <span className="rl-panel-cross pointer-events-none absolute -bottom-2 -left-1.5 font-mono-tech text-[10px] leading-none text-[var(--rl-line-strong)] transition-colors duration-300">
        +
      </span>
      <span className="rl-panel-cross pointer-events-none absolute -bottom-2 -right-1.5 font-mono-tech text-[10px] leading-none text-[var(--rl-line-strong)] transition-colors duration-300">
        +
      </span>
      {children}
    </div>
  );
};

/** Interactive RhineLab tactile toggle switch (theme-aware) */
export const RhineToggle: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  label: React.ReactNode;
  sublabel?: string;
  accent?: "orange" | "lime";
}> = ({ checked, onChange, label, sublabel }) => {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between border border-[var(--rl-line)] bg-[var(--rl-field)] px-3.5 py-2.5 text-left transition-colors duration-200 hover:border-[var(--rl-accent)]"
    >
      <div className="pr-3">
        <div className="text-[13px] font-medium text-[var(--rl-ink)]">{label}</div>
        {sublabel && <div className="mt-0.5 text-[11px] text-[var(--rl-muted)]">{sublabel}</div>}
      </div>
      <div
        className={`shrink-0 px-2.5 py-1 font-mono-tech text-[11px] font-semibold tracking-wider transition-all duration-200 ${
          checked
            ? "bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
            : "border border-[var(--rl-line)] bg-[var(--rl-surface-soft)] text-[var(--rl-muted)]"
        }`}
      >
        {checked ? "ON" : "OFF"}
      </div>
    </button>
  );
};

/** RhineLab sharp architectural checkbox */
export const RhineCheckbox: React.FC<{
  checked: boolean;
  onChange?: () => void;
  label?: React.ReactNode;
  className?: string;
}> = ({ checked, onChange, label, className = "" }) => {
  const box = (
    <span
      className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center border transition-colors ${
        checked
          ? "border-[var(--rl-accent)] bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
          : "border-[var(--rl-line-strong)] bg-[var(--rl-field)] text-transparent hover:border-[var(--rl-accent)]"
      }`}
    >
      <Check className="h-2.5 w-2.5 stroke-[3]" />
    </span>
  );

  if (!onChange) {
    return (
      <span className={`inline-flex items-center gap-1.5 ${className}`}>
        {box}
        {label && <span>{label}</span>}
      </span>
    );
  }

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onChange}
      className={`inline-flex items-center gap-1.5 text-left transition-colors ${className}`}
    >
      {box}
      {label && <span>{label}</span>}
    </button>
  );
};

export interface RhineSelectOption {
  value: string;
  label: string;
}

/** Theme-aware RhineLab tactical dropdown replacing native OS <select> */
export const RhineSelect: React.FC<{
  value: string;
  onChange: (value: string) => void;
  options: RhineSelectOption[];
  placeholder?: string;
  className?: string;
  menuClassName?: string;
}> = ({
  value,
  onChange,
  options,
  placeholder = "请选择...",
  className = "",
  menuClassName = "",
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const current = options.find((o) => o.value === value);

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-2 border bg-[var(--rl-field)] px-2.5 py-1.5 text-left text-xs text-[var(--rl-ink)] transition-colors ${
          open ? "border-[var(--rl-accent)]" : "border-[var(--rl-line)] hover:border-[var(--rl-accent)]"
        }`}
      >
        <span className="min-w-0 flex-1 truncate">{current?.label ?? placeholder}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[var(--rl-muted)] transition-transform duration-200 ${
            open ? "rotate-180 text-[var(--rl-accent)]" : ""
          }`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className={`absolute left-0 top-full z-50 mt-1 max-h-60 min-w-full overflow-y-auto border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-1 shadow-[0_16px_40px_var(--rl-shadow)] backdrop-blur-md ${menuClassName}`}
          >
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors ${
                    active
                      ? "bg-[var(--rl-signal)] font-semibold text-[var(--rl-signal-ink)]"
                      : "text-[var(--rl-ink)] hover:bg-[var(--rl-surface-soft)]"
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {active && <Check className="h-3 w-3 shrink-0" />}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

/** Mechanical rolling digits inspired by RhineLabUI */
export const RhineRollingDigits: React.FC<{
  value: string | number;
  className?: string;
}> = ({ value, className = "" }) => {
  const str = String(value);
  const motionOff =
    typeof document !== "undefined" && document.documentElement.dataset.motionDecor === "false";

  if (motionOff) {
    return <span className={`font-mono-tech tabular-nums ${className}`}>{str}</span>;
  }

  return (
    <span className={`inline-flex items-baseline font-mono-tech tabular-nums ${className}`}>
      {str.split("").map((ch, idx) => (
        <span key={idx} className="relative inline-block overflow-hidden align-bottom">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={`${idx}-${ch}`}
              initial={{ y: "65%", opacity: 0.25 }}
              animate={{ y: "0%", opacity: 1 }}
              exit={{ y: "-65%", opacity: 0.15 }}
              transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
              className="inline-block"
            >
              {ch === " " ? "\u00A0" : ch}
            </motion.span>
          </AnimatePresence>
        </span>
      ))}
    </span>
  );
};

/** Compact header telemetry strip with pulsing status node & hairline sweep */
export const RhineHeaderTelemetry: React.FC<{
  label?: string;
  className?: string;
}> = ({ label = "SYNC // LIVE", className = "" }) => (
  <span className={`inline-flex items-center gap-2 ${className}`}>
    <span className="relative inline-flex h-1.5 w-1.5 items-center justify-center">
      <span className="rhine-ping absolute inset-0 rounded-full bg-[var(--rl-accent)]" />
      <span className="relative h-1.5 w-1.5 rounded-full bg-[var(--rl-accent)]" />
    </span>
    <span className="rhine-telemetry-sweep h-[2px] w-14 bg-[var(--rl-line)]" />
    <span className="font-mono-tech text-[9.5px] tracking-[0.18em] text-[var(--rl-muted)]">
      {label}
    </span>
  </span>
);
