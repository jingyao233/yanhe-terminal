import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { X } from "lucide-react";
import { RhineSelect } from "../RhineDecorations";
import type { QBankItem } from "./QuestionBankPanel";

interface QuestionEditModalProps {
  open: boolean;
  initial?: QBankItem | null;
  busy: boolean;
  onClose: () => void;
  onSave: (payload: Record<string, unknown>, qid?: string) => Promise<void>;
}

const TYPE_OPTIONS = [
  { value: "single_choice", label: "单选题" },
  { value: "multi_choice", label: "多选题" },
  { value: "true_false", label: "判断题" },
  { value: "fill_blank", label: "填空题" },
  { value: "short_answer", label: "简答题" },
  { value: "calculation", label: "计算/证明" },
];

export const QuestionEditModal: React.FC<QuestionEditModalProps> = ({
  open,
  initial,
  busy,
  onClose,
  onSave,
}) => {
  const [source, setSource] = useState<QBankItem["source"]>("manual");
  const [type, setType] = useState<QBankItem["type"]>("short_answer");
  const [year, setYear] = useState("");
  const [tags, setTags] = useState("");
  const [stem, setStem] = useState("");
  const [optionsText, setOptionsText] = useState("");
  const [answer, setAnswer] = useState("");
  const [rubricText, setRubricText] = useState("");
  const [explanation, setExplanation] = useState("");

  useEffect(() => {
    if (!open) return;
    setSource(initial?.source || "manual");
    setType(initial?.type || "short_answer");
    setYear(initial?.year || "");
    setTags((initial?.knowledge_tags || []).join("，"));
    setStem(initial?.stem || "");
    setOptionsText((initial?.options || []).join("\n"));
    setAnswer(initial?.answer || "");
    setRubricText((initial?.rubric || []).join("\n"));
    setExplanation(initial?.explanation || "");
  }, [open, initial]);

  if (!open) return null;

  const handleSave = () => {
    if (!stem.trim()) return;
    const payload = {
      source,
      type,
      year: year.trim(),
      knowledge_tags: tags
        .split(/[,，;；\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      stem: stem.trim(),
      options: optionsText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
      answer: answer.trim(),
      rubric: rubricText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
      explanation: explanation.trim(),
    };
    void onSave(payload, initial?.id);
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
          <div className="font-mono-tech text-xs font-bold text-[var(--rl-ink)]">
            {initial ? "EDIT // 编辑题目与解析心得" : "ADD // 手动录题"}
          </div>
          <button
            onClick={onClose}
            title="关闭编辑窗口"
            className="text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2.5 text-xs">
          <div className="grid grid-cols-3 gap-2">
            <RhineSelect
              value={source}
              onChange={(v) => setSource(v as QBankItem["source"])}
              options={[
                { value: "manual", label: "手动录题" },
                { value: "past_paper", label: "往年真题" },
                { value: "compact_quiz", label: "精编自测" },
                { value: "ai_generated", label: "AI 出题" },
              ]}
            />
            <RhineSelect value={type} onChange={(v) => setType(v as QBankItem["type"])} options={TYPE_OPTIONS} />
            <input
              value={year}
              onChange={(e) => setYear(e.target.value)}
              placeholder="年份(如 2024)"
              className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 text-[var(--rl-ink)]"
            />
          </div>
          <input
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="考点标签（逗号分隔，如：特征值，相似对角化）"
            className="w-full border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1.5 text-[var(--rl-ink)]"
          />
          <textarea
            value={stem}
            onChange={(e) => setStem(e.target.value)}
            placeholder="题干（支持 $LaTeX$ 公式与 Markdown 表格）"
            className="h-24 w-full resize-none border border-[var(--rl-line)] bg-[var(--rl-field)] p-2.5 text-[var(--rl-ink)]"
          />
          {(type === "single_choice" || type === "multi_choice") && (
            <textarea
              value={optionsText}
              onChange={(e) => setOptionsText(e.target.value)}
              placeholder="选项（每行一个，如：A. ...）"
              className="h-20 w-full resize-none border border-[var(--rl-line)] bg-[var(--rl-field)] p-2.5 text-[var(--rl-ink)]"
            />
          )}
          <textarea
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder="参考答案"
            className="h-16 w-full resize-none border border-[var(--rl-line)] bg-[var(--rl-field)] p-2.5 text-[var(--rl-ink)]"
          />
          <textarea
            value={rubricText}
            onChange={(e) => setRubricText(e.target.value)}
            placeholder="踩分点（可选，每行一条）"
            className="h-14 w-full resize-none border border-[var(--rl-line)] bg-[var(--rl-field)] p-2.5 text-[var(--rl-ink)]"
          />
          <textarea
            value={explanation}
            onChange={(e) => setExplanation(e.target.value)}
            placeholder="解析 / 个人避坑心得（可选）"
            className="h-20 w-full resize-none border border-[var(--rl-line)] bg-[var(--rl-field)] p-2.5 text-[var(--rl-ink)]"
          />
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="border border-[var(--rl-line)] px-3 py-1.5 text-xs text-[var(--rl-muted)]">
            取消
          </button>
          <button
            type="button"
            disabled={busy || !stem.trim()}
            onClick={handleSave}
            title="保存题目修改并同步更新题库"
            className="bg-[var(--rl-signal)] px-4 py-1.5 text-xs font-semibold text-[var(--rl-signal-ink)] hover:bg-[var(--rl-accent)] disabled:opacity-50"
          >
            保存题目
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
