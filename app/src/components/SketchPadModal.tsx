import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Eraser, Moon, Pen, Sun, Trash2, X } from "lucide-react";
import { RhinePanelFrame } from "./RhineDecorations";
import { TechTooltip } from "./TechTooltip";

interface SketchPadModalProps {
  open: boolean;
  onClose: () => void;
  onInsertImage: (dataUrl: string) => void;
}

const detectDarkTheme = (): boolean => {
  if (typeof document === "undefined") return false;
  const theme = document.documentElement.getAttribute("data-theme") || "";
  return ["dark-orange", "dark-blue", "amber-crt", "darkroom"].includes(theme);
};

export const SketchPadModal: React.FC<SketchPadModalProps> = ({ open, onClose, onInsertImage }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [eraser, setEraser] = useState(false);
  const [darkBoard, setDarkBoard] = useState<boolean>(() => detectDarkTheme());

  const boardBg = darkBoard ? "#14181f" : "#ffffff";
  const inkColor = darkBoard ? "#e6edf3" : "#141613";

  useEffect(() => {
    if (!open) return;
    setDarkBoard(detectDarkTheme());
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (c && ctx) {
      ctx.fillStyle = boardBg;
      ctx.fillRect(0, 0, c.width, c.height);
    }
  }, [open, boardBg]);

  const getPos = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const startDraw = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const { x, y } = getPos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.strokeStyle = eraser ? boardBg : inkColor;
    ctx.lineWidth = eraser ? 16 : 2.5;
    ctx.lineCap = "round";
    setDrawing(true);
  };

  const moveDraw = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!drawing) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const { x, y } = getPos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const clearCanvas = () => {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.fillStyle = boardBg;
    ctx.fillRect(0, 0, c.width, c.height);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-[9992] flex items-center justify-center bg-[var(--rl-overlay)] backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <RhinePanelFrame className="border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-4 shadow-[0_24px_64px_var(--rl-shadow)]">
              <div className="mb-3 flex items-center justify-between border-b border-[var(--rl-line)] pb-2">
                <TechTooltip compact label="手绘推导草图后一键插入笔记">
                  <span className="font-mono-tech text-xs font-bold text-[var(--rl-accent)]">
                    SKETCH // 手绘草图板
                  </span>
                </TechTooltip>
                <div className="flex items-center gap-1.5">
                  <TechTooltip compact label={darkBoard ? "切换浅纸白板（将清空画布）" : "切换深墨黑板（将清空画布）"}>
                    <button
                      type="button"
                      onClick={() => setDarkBoard((v) => !v)}
                      className="flex h-6 items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 text-[11px] text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)]"
                    >
                      {darkBoard ? <Sun className="h-3 w-3" /> : <Moon className="h-3 w-3" />}
                      {darkBoard ? "浅纸" : "深墨"}
                    </button>
                  </TechTooltip>
                  <button
                    onClick={() => setEraser(false)}
                    className={`flex h-6 items-center gap-1 border px-2 text-[11px] ${
                      !eraser ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]" : "border-[var(--rl-line)] bg-[var(--rl-field)]"
                    }`}
                  >
                    <Pen className="h-3 w-3" /> 画笔
                  </button>
                  <button
                    onClick={() => setEraser(true)}
                    className={`flex h-6 items-center gap-1 border px-2 text-[11px] ${
                      eraser ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]" : "border-[var(--rl-line)] bg-[var(--rl-field)]"
                    }`}
                  >
                    <Eraser className="h-3 w-3" /> 橡皮
                  </button>
                  <button
                    onClick={clearCanvas}
                    className="flex h-6 items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 text-[11px] text-[var(--rl-muted)]"
                  >
                    <Trash2 className="h-3 w-3" /> 清空
                  </button>
                  <button onClick={onClose} className="p-1 text-[var(--rl-muted)] hover:text-[var(--rl-ink)]">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <canvas
                ref={canvasRef}
                width={640}
                height={360}
                onMouseDown={startDraw}
                onMouseMove={moveDraw}
                onMouseUp={() => setDrawing(false)}
                onMouseLeave={() => setDrawing(false)}
                className="w-full cursor-crosshair border border-[var(--rl-line)]"
                style={{ backgroundColor: boardBg }}
              />
              <div className="mt-3 flex justify-end gap-2">
                <button
                  onClick={() => {
                    if (canvasRef.current) {
                      onInsertImage(canvasRef.current.toDataURL("image/png"));
                      onClose();
                    }
                  }}
                  className="bg-[var(--rl-signal)] px-4 py-1.5 text-xs font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
                >
                  插入笔记
                </button>
              </div>
            </RhinePanelFrame>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
