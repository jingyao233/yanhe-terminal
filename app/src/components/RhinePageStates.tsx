import React from "react";
import { Layers } from "lucide-react";
import { RhinePanelFrame } from "./RhineDecorations";

/** Theme-aware module loading skeleton replacing plain English fallback text */
export const RhineModuleSkeleton: React.FC<{ label?: string }> = ({
  label = "SYS // 正在载入模块",
}) => (
  <div className="space-y-4 py-1" aria-busy="true">
    <div className="flex items-center justify-between border-b border-[var(--rl-line)] pb-3.5">
      <div className="space-y-2">
        <div className="rl-skeleton-bar h-3 w-36" />
        <div className="rl-skeleton-bar h-6 w-52" />
      </div>
      <div className="flex items-center gap-2 font-mono-tech text-[10px] tracking-[0.16em] text-[var(--rl-muted)]">
        <span className="h-1.5 w-1.5 bg-[var(--rl-accent)] rhine-breathe" />
        <span>{label}</span>
      </div>
    </div>

    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      <div className="rl-skeleton-bar h-24" />
      <div className="rl-skeleton-bar h-24" />
      <div className="rl-skeleton-bar h-24" />
    </div>

    <div className="rl-skeleton-bar h-64 w-full" />
  </div>
);

interface RhineEmptyStateProps {
  code?: string;
  title: string;
  description?: string;
  icon?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}

/** Unified, theme-aware empty state card for archive, planner, and tool views */
export const RhineEmptyState: React.FC<RhineEmptyStateProps> = ({
  code = "EMPTY // 暂无数据",
  title,
  description,
  icon,
  actionLabel,
  onAction,
  className = "",
}) => (
  <RhinePanelFrame
    className={`flex flex-col items-center justify-center gap-3 px-6 py-12 text-center ${className}`}
  >
    <div className="flex h-10 w-10 items-center justify-center border border-[var(--rl-line)] bg-[var(--rl-surface-soft)] text-[var(--rl-accent)]">
      {icon ?? <Layers className="h-4.5 w-4.5" />}
    </div>
    <div className="space-y-1">
      <div className="font-mono-tech text-[10px] tracking-[0.16em] text-[var(--rl-muted)]">
        {code}
      </div>
      <div className="text-sm font-semibold text-[var(--rl-ink)]">{title}</div>
      {description && (
        <div className="mx-auto max-w-md text-xs leading-relaxed text-[var(--rl-muted)]">
          {description}
        </div>
      )}
    </div>
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="rl-btn-primary mt-1 px-4 py-1.5 text-xs font-semibold"
      >
        {actionLabel}
      </button>
    )}
  </RhinePanelFrame>
);
