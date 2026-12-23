import React, { useEffect, useRef, useState } from "react";
import { Send, Trash2, X } from "lucide-react";
import { RhinePanelFrame } from "../RhineDecorations";
import { RichNotePreview } from "../RichNotePreview";
import { TechTooltip } from "../TechTooltip";

interface AiTurn {
  id: string;
  question: string;
  badge?: string;
  answer?: string;
  citations?: any[];
  pending?: boolean;
}

interface AiAskTarget {
  slideId?: string;
  slideLabel?: string;
  imageDataUrl?: string;
  timeSec?: number;
}

interface AskAiPanelProps {
  sessionKey: string;
  aiAnswer: { answer: string; citations: any[] } | null;
  askingAi: boolean;
  hasVideo: boolean;
  aiTarget?: AiAskTarget | null;
  onClearAiTarget?: () => void;
  seekTo: (sec: number) => void;
  onAskAi: (question: string, selectedText: string, target?: AiAskTarget) => Promise<void>;
  renderHeader: (extra?: React.ReactNode) => React.ReactNode;
}

const QUICK_PROMPTS = ["提炼核心脉络", "梳理公式推导", "考向与命题分析"];

export const AskAiPanel: React.FC<AskAiPanelProps> = ({
  sessionKey,
  aiAnswer,
  askingAi,
  hasVideo,
  aiTarget,
  onClearAiTarget,
  seekTo,
  onAskAi,
  renderHeader,
}) => {
  const [aiQuestion, setAiQuestion] = useState("");
  const [history, setHistory] = useState<AiTurn[]>([]);
  const pendingIdRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setHistory([]);
    pendingIdRef.current = null;
  }, [sessionKey]);

  useEffect(() => {
    if (askingAi || !pendingIdRef.current) return;
    const targetId = pendingIdRef.current;
    pendingIdRef.current = null;
    setHistory((prev) =>
      prev.map((turn) =>
        turn.id === targetId
          ? {
              ...turn,
              answer: aiAnswer?.answer || "未获取到回答，请检查模型配置或稍后重试。",
              citations: aiAnswer?.citations ?? [],
              pending: false,
            }
          : turn
      )
    );
  }, [askingAi, aiAnswer]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [history]);

  const askWithText = async (rawQuestion: string, clearInput = false) => {
    const q = rawQuestion.trim();
    if (!q || askingAi) return;
    const selectedText = window.getSelection()?.toString() ?? "";
    const activeTarget = aiTarget ?? undefined;
    const badge = activeTarget?.slideLabel
      ? `PPT ${activeTarget.slideLabel}`
      : activeTarget?.timeSec !== undefined
        ? `视频截图 ${Math.floor(activeTarget.timeSec / 60)}:${String(Math.floor(activeTarget.timeSec % 60)).padStart(2, "0")}`
        : selectedText
          ? "已附带划选文本"
          : undefined;
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    pendingIdRef.current = id;
    if (clearInput) setAiQuestion("");
    setHistory((prev) => [...prev, { id, question: q, badge, pending: true }]);
    await onAskAi(q, selectedText, activeTarget);
  };

  return (
    <RhinePanelFrame className="flex h-full min-h-0 flex-col p-4">
      {renderHeader(
        <div className="flex items-center gap-1.5">
          <TechTooltip termKey="ai_context_ask" indicator>
            <span className="font-mono-tech text-[10px] text-[var(--rl-muted)]">上下文溯源</span>
          </TechTooltip>
          {history.length > 0 && (
            <TechTooltip compact label="清空本节课问答记录">
              <button
                type="button"
                onClick={() => {
                  setHistory([]);
                  pendingIdRef.current = null;
                }}
                className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-0.5 text-[11px] text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
              >
                <Trash2 className="h-3 w-3" /> 清空
              </button>
            </TechTooltip>
          )}
        </div>
      )}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto border border-[var(--rl-line)] bg-[var(--rl-field)] p-3.5 text-[13.5px] leading-relaxed text-[var(--rl-ink-2)]"
      >
        {history.length > 0 ? (
          history.map((turn) => (
            <div key={turn.id} className="space-y-2 border-b border-[var(--rl-line)]/70 pb-3 last:border-b-0 last:pb-0">
              <div className="flex justify-end">
                <div className="max-w-[88%] border border-[var(--rl-accent)]/40 bg-[var(--rl-accent-soft)] px-3 py-1.5 font-medium text-[var(--rl-ink)]">
                  {turn.badge && (
                    <div className="mb-0.5 font-mono-tech text-[11px] text-[var(--rl-accent)]">
                      [{turn.badge}]
                    </div>
                  )}
                  {turn.question}
                </div>
              </div>
              {turn.pending ? (
                <div className="flex items-center gap-2 font-mono-tech text-[11px] text-[var(--rl-muted)]">
                  <span className="inline-flex h-3 items-end gap-0.5">
                    <span className="rhine-eq-bar h-3 w-0.5 bg-[var(--rl-accent)]" />
                    <span className="rhine-eq-bar h-3 w-0.5 bg-[var(--rl-accent)]" style={{ animationDelay: "0.18s" }} />
                    <span className="rhine-eq-bar h-3 w-0.5 bg-[var(--rl-accent)]" style={{ animationDelay: "0.36s" }} />
                  </span>
                  <span>正在结合课件与逐字稿检索推演...</span>
                </div>
              ) : (
                <div className="space-y-2">
                  <RichNotePreview markdown={turn.answer || ""} onSeekTimestamp={seekTo} />
                  {turn.citations && turn.citations.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {turn.citations.map((c, idx) => (
                        <TechTooltip
                          key={idx}
                          compact
                          label={hasVideo ? "跳转视频、PPT 与逐字稿" : "联动定位 PPT 与逐字稿"}
                        >
                          <button
                            onClick={() => seekTo(Number(c.time_sec))}
                            className="border border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)] px-2 py-0.5 font-mono-tech text-[11px] font-medium text-[var(--rl-accent)] transition-colors hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
                          >
                            跳转 {c.label || `${Math.round(c.time_sec)}s`}
                          </button>
                        </TechTooltip>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))
        ) : (
          <div className="py-12 text-center text-[var(--rl-muted)]">
            针对本节课或选中笔记片段提问，支持多轮记录与时间溯源跳转。
          </div>
        )}
      </div>

      {aiTarget && (
        <div className="mt-2 flex items-center justify-between gap-2 border border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)] px-2.5 py-1.5 text-[11px]">
          <div className="flex min-w-0 items-center gap-2">
            {aiTarget.imageDataUrl && (
              <img src={aiTarget.imageDataUrl} alt="frame" className="h-7 w-12 shrink-0 border border-[var(--rl-line)] object-cover" />
            )}
            <span className="truncate font-mono-tech text-[var(--rl-ink)]">
              {aiTarget.slideLabel
                ? `已定向关联：PPT ${aiTarget.slideLabel}`
                : `已截取视频画面 [${Math.floor((aiTarget.timeSec ?? 0) / 60)}:${String(Math.floor((aiTarget.timeSec ?? 0) % 60)).padStart(2, "0")}]`}
            </span>
          </div>
          {onClearAiTarget && (
            <TechTooltip compact label="取消关联">
              <button
                type="button"
                onClick={onClearAiTarget}
                className="shrink-0 text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </TechTooltip>
          )}
        </div>
      )}

      <div className="mt-2 flex flex-wrap gap-1.5">
        {QUICK_PROMPTS.map((qp) => (
          <button
            key={qp}
            type="button"
            disabled={askingAi}
            onClick={() => void askWithText(qp, false)}
            className="border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2.5 py-0.5 text-[11px] text-[var(--rl-ink-2)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)] disabled:opacity-45"
          >
            {qp}
          </button>
        ))}
      </div>

      <div className="mt-2 flex gap-2">
        <input
          value={aiQuestion}
          onChange={(e) => setAiQuestion(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void askWithText(aiQuestion, true)}
          placeholder="输入问题（Enter 发送）..."
          className="flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 text-[13px] text-[var(--rl-ink)] transition-colors focus:border-[var(--rl-accent)] focus:outline-none"
        />
        <button
          onClick={() => void askWithText(aiQuestion, true)}
          disabled={askingAi || !aiQuestion.trim()}
          className="flex items-center gap-1 bg-[var(--rl-signal)] px-3.5 py-2 text-xs font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)] disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </div>
    </RhinePanelFrame>
  );
};
