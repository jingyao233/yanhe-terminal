import React, { useEffect, useState } from "react";
import { BookMarked, Calculator, Clock, FileCheck2, Flame, Plus, Sparkles, Trash2 } from "lucide-react";
import { TechTooltip } from "./TechTooltip";

interface StudyToolboxPanelProps {
  courseName: string;
  mistakes: any[];
  pomoStats: { total_minutes: number; sessions_count: number };
  packResult: any;
  costInfo: any;
  onGenerateStudyPack: () => Promise<void>;
  onRefineNotes: () => Promise<void>;
  onExportEcosystem: (target: "obsidian" | "notion" | "yuque") => Promise<void>;
  onLogPomodoro: (minutes: number, courseName: string) => Promise<void>;
  onAddMistake: (courseName: string, question: string, analysis: string) => Promise<boolean>;
  onDeleteMistake: (id: string) => Promise<void>;
}

export const StudyToolboxPanel: React.FC<StudyToolboxPanelProps> = ({
  courseName,
  mistakes,
  pomoStats,
  packResult,
  costInfo,
  onGenerateStudyPack,
  onRefineNotes,
  onExportEcosystem,
  onLogPomodoro,
  onAddMistake,
  onDeleteMistake,
}) => {
  const [tab, setTab] = useState<"pack" | "pomodoro" | "mistakes">("pack");
  const [packLoading, setPackLoading] = useState(false);
  const [showAnswers, setShowAnswers] = useState<Record<string, boolean>>({});

  // Pomodoro timer tick state (UI-only countdown)
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [pomoRunning, setPomoRunning] = useState(false);

  // ErrorBook input draft
  const [newQ, setNewQ] = useState("");
  const [newA, setNewA] = useState("");

  useEffect(() => {
    if (!pomoRunning) return;
    const t = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          setPomoRunning(false);
          void onLogPomodoro(25, courseName);
          return 25 * 60;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [pomoRunning, courseName, onLogPomodoro]);

  const handleGeneratePackClick = async () => {
    setPackLoading(true);
    try {
      await onGenerateStudyPack();
    } finally {
      setPackLoading(false);
    }
  };

  const handleAddMistakeClick = async () => {
    const ok = await onAddMistake(courseName, newQ, newA);
    if (ok) {
      setNewQ("");
      setNewA("");
    }
  };

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pr-1">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rl-line)] pb-2.5">
        <div className="flex items-center gap-1.5">
          {(
            [
              ["pack", "Quiz / Anki / 速查表", "study_pack"],
              ["pomodoro", "番茄钟专注", "pomodoro_timer"],
              ["mistakes", `错题本 (${mistakes.length})`, "error_book"],
            ] as const
          ).map(([id, label, tipKey]) => (
            <TechTooltip key={id} termKey={tipKey}>
              <button
                onClick={() => setTab(id)}
                className={`border px-2.5 py-1 text-xs font-semibold transition-colors ${
                  tab === id
                    ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                    : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                }`}
              >
                {label}
              </button>
            </TechTooltip>
          ))}
        </div>

        <div className="flex items-center gap-2 text-[11px]">
          <TechTooltip termKey="formula_cue">
            <button
              onClick={() => void onRefineNotes()}
              className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1 font-medium text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)]"
            >
              <Sparkles className="h-3 w-3 text-[var(--rl-accent)]" /> 公式/考点标注
            </button>
          </TechTooltip>
          {costInfo && (
            <span className="flex items-center gap-1 font-mono-tech text-[10px] text-[var(--rl-muted)]">
              <Calculator className="h-3 w-3" /> 预计 ~{costInfo.input_tokens} 字元 · ¥{costInfo.estimated_cost_rmb}
            </span>
          )}
        </div>
      </div>

      {tab === "pack" && (
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void handleGeneratePackClick()}
              disabled={packLoading}
              className="flex items-center gap-1.5 bg-[var(--rl-signal)] px-3 py-1.5 font-semibold text-[var(--rl-signal-ink)] hover:bg-[var(--rl-accent)] disabled:opacity-50"
            >
              <FileCheck2 className="h-3.5 w-3.5" />
              {packLoading ? "正在生成复习档案包..." : "生成复习档案包 (Quiz / Anki / 速查)"}
            </button>
            {packResult?.anki_csv_path && (
              <button
                onClick={() => window.yanheDesktop?.openPath(packResult.anki_csv_path)}
                className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
              >
                打开 Anki CSV ({packResult.card_count} 张)
              </button>
            )}
            {packResult?.cheat_sheet_path && (
              <button
                onClick={() => window.yanheDesktop?.openPath(packResult.cheat_sheet_path)}
                className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
              >
                打开考前速查单
              </button>
            )}
            {(["obsidian", "notion", "yuque"] as const).map((fmt) => (
              <button
                key={fmt}
                onClick={() => void onExportEcosystem(fmt)}
                className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1.5 text-[11px] text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)]"
              >
                导出 {fmt === "obsidian" ? "Obsidian" : fmt === "notion" ? "Notion" : "语雀"}
              </button>
            ))}
          </div>

          {packResult?.quiz?.length > 0 && (
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {packResult.quiz.map((q: any) => (
                <div key={q.id} className="border border-[var(--rl-line)] bg-[var(--rl-field)] p-3">
                  <div className="flex items-start justify-between gap-2 font-medium text-[var(--rl-ink)]">
                    <span>
                      {q.key_point && <Flame className="mr-1 inline h-3.5 w-3.5 text-[var(--rl-accent)]" />}
                      {q.question}
                    </span>
                    <button
                      onClick={() => setShowAnswers((p) => ({ ...p, [q.id]: !p[q.id] }))}
                      className="shrink-0 text-[10px] text-[var(--rl-accent)] underline"
                    >
                      {showAnswers[q.id] ? "隐藏" : "看答案"}
                    </button>
                  </div>
                  {showAnswers[q.id] && (
                    <div className="mt-2 border-t border-[var(--rl-line)] pt-1.5 text-[11px] text-[var(--rl-ink-2)]">
                      {q.answer}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "pomodoro" && (
        <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-3">
            <Clock className="h-5 w-5 text-[var(--rl-accent)]" />
            {pomoRunning && (
              <TechTooltip compact label="专注计时运行中">
                <span className="rhine-breathe h-2 w-2 bg-[var(--rl-accent)]" />
              </TechTooltip>
            )}
            <span className="font-mono-tech text-2xl font-bold text-[var(--rl-ink)]">
              {mm}:{ss}
            </span>
            <button
              onClick={() => setPomoRunning((v) => !v)}
              className="bg-[var(--rl-signal)] px-3 py-1.5 font-semibold text-[var(--rl-signal-ink)]"
            >
              {pomoRunning ? "暂停" : "开始专注"}
            </button>
            <button
              onClick={() => {
                setPomoRunning(false);
                setSecondsLeft(25 * 60);
              }}
              className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-[var(--rl-muted)]"
            >
              重置
            </button>
          </div>
          <div className="font-mono-tech text-[11px] text-[var(--rl-ink-2)]">
            累计专注：{pomoStats.total_minutes} 分钟（{pomoStats.sessions_count} 个番茄钟）
          </div>
        </div>
      )}

      {tab === "mistakes" && (
        <div className="space-y-2.5 text-xs">
          <div className="flex flex-wrap gap-2">
            <input
              value={newQ}
              onChange={(e) => setNewQ(e.target.value)}
              placeholder="输入错题 / 易错知识点..."
              className="flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
            />
            <input
              value={newA}
              onChange={(e) => setNewA(e.target.value)}
              placeholder="错因解析与订正思路（可选）"
              className="flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
            />
            <button
              onClick={() => void handleAddMistakeClick()}
              className="flex items-center gap-1 bg-[var(--rl-signal)] px-3 py-1.5 font-semibold text-[var(--rl-signal-ink)]"
            >
              <Plus className="h-3.5 w-3.5" /> 归档至错题本
            </button>
          </div>
          <div className="max-h-40 space-y-1.5 overflow-y-auto">
            {mistakes.length === 0 ? (
              <div className="py-3 text-center text-[var(--rl-muted)]">暂无错题记录</div>
            ) : (
              mistakes.map((m) => (
                <div
                  key={m.id}
                  className="flex items-start justify-between gap-2 border border-[var(--rl-line)] bg-[var(--rl-field)] p-2.5"
                >
                  <div>
                    <div className="font-medium text-[var(--rl-ink)]">
                      <BookMarked className="mr-1 inline h-3 w-3 text-[var(--rl-accent)]" />
                      [{m.course_name}] {m.question}
                    </div>
                    {m.analysis && <div className="mt-1 text-[11px] text-[var(--rl-ink-2)]">{m.analysis}</div>}
                  </div>
                  <TechTooltip compact label="删除错题记录">
                    <button
                      onClick={() => void onDeleteMistake(m.id)}
                      className="text-[var(--rl-muted)] hover:text-[var(--rl-danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </TechTooltip>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
