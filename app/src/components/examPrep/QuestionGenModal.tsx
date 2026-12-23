import React, { useState } from "react";
import { motion } from "framer-motion";
import { Check, ChevronDown, ChevronRight, Sparkles, X } from "lucide-react";
import { RhineSelect } from "../RhineDecorations";

interface QuestionGenModalProps {
  open: boolean;
  courseName: string;
  sessions: Array<{ session_dir: string; folder_name: string; label: string }>;
  busyText: string | null;
  onClose: () => void;
  onSubmit: (payload: {
    gen_mode: "high_freq" | "gap_fill";
    total_count: number;
    difficulty: number;
    material_mode: "hybrid" | "notes_full" | "compact";
    include_teacher_cues: boolean;
    custom_focus: string;
    session_folders: string[];
    type_quota?: Record<string, number>;
  }) => Promise<void>;
}

const FOCUS_CHIPS = [
  "多出计算与证明题",
  "多出易错概念辨析选择题",
  "避开纯背诵定义题",
  "重点考边界条件与前提",
];

export const QuestionGenModal: React.FC<QuestionGenModalProps> = ({
  open,
  courseName,
  sessions,
  busyText,
  onClose,
  onSubmit,
}) => {
  const [totalCount, setTotalCount] = useState(20);
  const [customFocus, setCustomFocus] = useState("");
  const [advOpen, setAdvOpen] = useState(false);
  const [genMode, setGenMode] = useState<"high_freq" | "gap_fill">("high_freq");
  const [materialMode, setMaterialMode] = useState<"hybrid" | "notes_full" | "compact">("hybrid");
  const [includeCues, setIncludeCues] = useState(true);
  const [difficulty, setDifficulty] = useState(3);
  const [selectedFolders, setSelectedFolders] = useState<string[]>([]);
  const [quotaSingle, setQuotaSingle] = useState(0);
  const [quotaShort, setQuotaShort] = useState(0);
  const [quotaCalc, setQuotaCalc] = useState(0);

  if (!open) return null;

  const batches = Math.ceil(totalCount / 5);
  const estSec = batches * 10;
  const estCost = (batches * 0.012).toFixed(2);

  const toggleFolder = (folder: string) => {
    setSelectedFolders((prev) =>
      prev.includes(folder) ? prev.filter((x) => x !== folder) : [...prev, folder]
    );
  };

  const handleGo = () => {
    const quota: Record<string, number> = {};
    if (quotaSingle > 0) quota.single_choice = quotaSingle;
    if (quotaShort > 0) quota.short_answer = quotaShort;
    if (quotaCalc > 0) quota.calculation = quotaCalc;
    void onSubmit({
      gen_mode: genMode,
      total_count: totalCount,
      difficulty,
      material_mode: materialMode,
      include_teacher_cues: includeCues,
      custom_focus: customFocus.trim(),
      session_folders: selectedFolders,
      type_quota: Object.keys(quota).length > 0 ? quota : undefined,
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--rl-overlay)] p-4 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-5 rl-modal-shadow"
      >
        <div className="mb-3 flex items-center justify-between border-b border-[var(--rl-line)] pb-2">
          <div className="flex items-center gap-1.5 font-mono-tech text-xs font-bold text-[var(--rl-ink)]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--rl-accent)]" />
            GENERATE // AI 自定义批量出题 · {courseName}
          </div>
          <button
            onClick={onClose}
            title="关闭出题窗口"
            className="text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Simple core inputs first */}
        <div className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-medium text-[var(--rl-ink)]">
              关键方向 / 自定义要求（可选）
            </label>
            <textarea
              value={customFocus}
              onChange={(e) => setCustomFocus(e.target.value)}
              placeholder="例如：重点考第 3~5 章的推导与边界条件，避开纯概念背诵，模仿 2024 年期末风格..."
              className="h-20 w-full resize-none border border-[var(--rl-line)] bg-[var(--rl-field)] p-2.5 text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
            />
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {FOCUS_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setCustomFocus((p) => (p.includes(chip) ? p : p ? `${p}；${chip}` : chip))}
                  title={`点击追加「${chip}」到出题要求`}
                  className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-0.5 text-[10px] text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
                >
                  + {chip}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block font-medium text-[var(--rl-ink)]">
              目标题量（后台按每批 5 题微批次接力生成，防重复、边出边存）
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {[10, 20, 30, 50].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setTotalCount(n)}
                  title={`目标生成 ${n} 道题目（每 5 题一批自动接力）`}
                  className={`border px-3 py-1 font-mono-tech text-xs font-semibold transition-colors ${
                    totalCount === n
                      ? "border-[var(--rl-accent)] bg-[var(--rl-accent)] text-[var(--rl-signal-ink)]"
                      : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
                  }`}
                >
                  {n} 题
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={60}
                value={totalCount}
                onChange={(e) => setTotalCount(Math.max(1, Math.min(60, Number(e.target.value) || 10)))}
                className="h-7 w-16 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 font-mono-tech text-xs text-[var(--rl-ink)]"
              />
              <span className="text-[10px] text-[var(--rl-muted)]">上限 60</span>
            </div>
          </div>

          {/* Collapsible Advanced Options */}
          <div className="border-t border-[var(--rl-line)] pt-2.5">
            <button
              type="button"
              onClick={() => setAdvOpen((v) => !v)}
              title="展开或收起素材策略、章节范围、题型配比与难度设置"
              className="flex items-center gap-1 font-mono-tech text-[11px] font-semibold text-[var(--rl-accent)]"
            >
              {advOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              高级选项（素材策略 / 章节多选 / 题型配比 / 难度）
            </button>

            {advOpen && (
              <div className="mt-3 space-y-3 border border-[var(--rl-line)] bg-[var(--rl-field)]/50 p-3">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-[10px] text-[var(--rl-muted)]">命题模式</label>
                    <RhineSelect
                      value={genMode}
                      onChange={(v) => setGenMode(v as "high_freq" | "gap_fill")}
                      options={[
                        { value: "high_freq", label: "高频模拟" },
                        { value: "gap_fill", label: "盲区补漏" },
                      ]}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-[var(--rl-muted)]">出题素材</label>
                    <RhineSelect
                      value={materialMode}
                      onChange={(v) => setMaterialMode(v as "hybrid" | "notes_full" | "compact")}
                      options={[
                        { value: "hybrid", label: "综合推荐" },
                        { value: "notes_full", label: "原版完整笔记" },
                        { value: "compact", label: "精简版笔记" },
                      ]}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-[var(--rl-muted)]">目标难度</label>
                    <RhineSelect
                      value={String(difficulty)}
                      onChange={(v) => setDifficulty(Number(v))}
                      options={[
                        { value: "2", label: "基础 (2/5)" },
                        { value: "3", label: "期末标准 (3/5)" },
                        { value: "4", label: "拔高冲刺 (4/5)" },
                      ]}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIncludeCues((v) => !v)}
                  title="自动从录音逐字稿提取老师强调的必考、重点、易错与扣分原话作为出题参考"
                  className="flex items-center gap-2 text-[11px] text-[var(--rl-ink-2)] hover:text-[var(--rl-ink)]"
                >
                  <span
                    className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center border transition-colors ${
                      includeCues
                        ? "border-[var(--rl-accent)] bg-[var(--rl-accent)] text-[var(--rl-signal-ink)]"
                        : "border-[var(--rl-line-strong)] bg-[var(--rl-field)]"
                    }`}
                  >
                    {includeCues && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                  </span>
                  <span>叠加逐字稿中老师考情强调（必考 / 重点 / 易错 / 扣分）</span>
                </button>

                <div>
                  <div className="mb-1 text-[10px] text-[var(--rl-muted)]">可选精确题型配比（留 0 则自动搭配）：</div>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="flex items-center gap-1.5 text-[11px]">
                      单选
                      <input type="number" min={0} max={60} value={quotaSingle} onChange={(e) => setQuotaSingle(Math.max(0, Number(e.target.value) || 0))} className="h-6 w-14 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-1.5" />
                    </label>
                    <label className="flex items-center gap-1.5 text-[11px]">
                      简答
                      <input type="number" min={0} max={60} value={quotaShort} onChange={(e) => setQuotaShort(Math.max(0, Number(e.target.value) || 0))} className="h-6 w-14 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-1.5" />
                    </label>
                    <label className="flex items-center gap-1.5 text-[11px]">
                      计算
                      <input type="number" min={0} max={60} value={quotaCalc} onChange={(e) => setQuotaCalc(Math.max(0, Number(e.target.value) || 0))} className="h-6 w-14 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-1.5" />
                    </label>
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[10px] text-[var(--rl-muted)]">
                    <span>章节范围（不勾 = 全课轮询覆盖，不截断）：</span>
                    {selectedFolders.length > 0 && (
                      <button type="button" onClick={() => setSelectedFolders([])} className="text-[var(--rl-accent)]">
                        清空选择
                      </button>
                    )}
                  </div>
                  <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                    {sessions.map((s) => {
                      const active = selectedFolders.includes(s.folder_name);
                      return (
                        <button
                          key={s.folder_name}
                          type="button"
                          onClick={() => toggleFolder(s.folder_name)}
                          className={`border px-2 py-0.5 text-[10px] transition-colors ${
                            active
                              ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                              : "border-[var(--rl-line)] bg-[var(--rl-surface)] text-[var(--rl-ink-2)]"
                          }`}
                        >
                          {s.label.slice(0, 16)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--rl-line)] pt-3">
          <span className="font-mono-tech text-[10px] text-[var(--rl-muted)]">
            共 {batches} 批（5题/批） · 约 {estSec}s · 预估约 ¥{estCost}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="border border-[var(--rl-line)] px-3 py-1.5 text-xs text-[var(--rl-muted)]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={Boolean(busyText)}
              onClick={handleGo}
              className="bg-[var(--rl-signal)] px-4 py-1.5 text-xs font-semibold text-[var(--rl-signal-ink)] hover:bg-[var(--rl-accent)] disabled:opacity-50"
            >
              {busyText ? "生成中..." : `开始生成 ${totalCount} 题`}
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
