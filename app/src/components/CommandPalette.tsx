import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Command, FolderOpen, Search, ShieldCheck, Sparkles, Terminal } from "lucide-react";
import { RhinePanelFrame } from "./RhineDecorations";

export interface CommandAction {
  id: string;
  label: string;
  group: string;
  hint?: string;
  onSelect: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  actions: CommandAction[];
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ open, onClose, actions }) => {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q) ||
        (a.hint ?? "").toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === "Enter" && filtered[activeIdx]) {
      e.preventDefault();
      filtered[activeIdx].onSelect();
      onClose();
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-[9990] flex items-start justify-center bg-black/50 pt-[12vh] backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-xl"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={handleKeyDown}
          >
            <RhinePanelFrame className="overflow-hidden border-[var(--rl-line-strong)] bg-[var(--rl-surface)] shadow-[0_24px_64px_var(--rl-shadow)]">
          <div className="flex items-center justify-between border-b border-[var(--rl-line)] bg-[var(--rl-surface-soft)] px-4 py-1.5 font-mono-tech text-[10px] tracking-[0.14em] text-[var(--rl-accent)]">
            <span>CMD // RHINE_COMMAND_PALETTE</span>
            <span>{filtered.length} TARGETS</span>
          </div>
          <div className="flex items-center gap-3 border-b border-[var(--rl-line)] px-4 py-3">
            <Search size={15} className="text-[var(--rl-accent)]" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="输入命令、课程名或操作（例如：诊断、备份、图谱、设置）..."
              className="w-full bg-transparent text-xs text-[var(--rl-ink)] outline-none placeholder:text-[var(--rl-muted)]"
            />
            <span className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-1.5 py-0.5 font-mono-tech text-[10px] text-[var(--rl-muted)]">
              ESC
            </span>
          </div>
          <div className="max-h-[52vh] overflow-y-auto p-1.5">
            {filtered.length === 0 ? (
              <div className="py-8 text-center font-mono-tech text-xs text-[var(--rl-muted)]">
                NO MATCHING COMMANDS
              </div>
            ) : (
              filtered.map((item, idx) => (
                <button
                  key={item.id}
                  onClick={() => {
                    item.onSelect();
                    onClose();
                  }}
                  onMouseEnter={() => setActiveIdx(idx)}
                  className={`flex w-full items-center justify-between border-l-2 px-3 py-2 text-left text-xs transition-colors ${
                    idx === activeIdx
                      ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-ink)]"
                      : "border-transparent text-[var(--rl-ink-2)] hover:bg-[var(--rl-surface-soft)]"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    {item.group === "课程课次" ? (
                      <FolderOpen size={13} className="text-[var(--rl-accent)]" />
                    ) : item.group === "系统工具" ? (
                      <ShieldCheck size={13} className="text-[var(--rl-accent)]" />
                    ) : item.group === "页面跳转" ? (
                      <Terminal size={13} className="text-[var(--rl-muted)]" />
                    ) : (
                      <Sparkles size={13} className="text-[var(--rl-accent)]" />
                    )}
                    <span className="font-medium text-[var(--rl-ink)]">{item.label}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {item.hint && (
                      <span className="font-mono-tech text-[10px] text-[var(--rl-muted)]">{item.hint}</span>
                    )}
                    <span className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-1.5 py-0.5 font-mono-tech text-[10px] text-[var(--rl-ink-2)]">
                      {item.group}
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>
          <div className="flex items-center justify-between border-t border-[var(--rl-line)] bg-[var(--rl-surface-soft)] px-4 py-2 font-mono-tech text-[10px] text-[var(--rl-muted)]">
            <span className="flex items-center gap-1.5">
              <Command size={11} className="text-[var(--rl-accent)]" /> CTRL+K GLOBAL DISPATCH
            </span>
            <span>↑↓ SELECT · ENTER EXEC</span>
          </div>
        </RhinePanelFrame>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
