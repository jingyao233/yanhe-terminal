/**
 * Shared types, constants, and pure answer-evaluation utilities for QuestionBankPanel.
 */

export interface QBankProgress {
  attempts?: number;
  wrong_count?: number;
  streak?: number;
  mastery?: "new" | "weak" | "fuzzy" | "mastered";
  root_cause?: string;
  flagged?: boolean;
  starred?: boolean;
  last_answer?: string;
  last_outcome?: string;
}

export interface QBankItem {
  id: string;
  source: "past_paper" | "compact_quiz" | "ai_generated" | "manual";
  source_ref: string;
  year: string;
  paper_name: string;
  order_in_paper: number;
  type: "single_choice" | "multi_choice" | "true_false" | "fill_blank" | "short_answer" | "calculation";
  difficulty: number;
  knowledge_tags: string[];
  session_folder: string;
  slide_num: number | null;
  has_figure_ref: boolean;
  source_images?: string[];
  option_images?: Record<string, string>;
  explanation_images?: string[];
  parent_qid?: string;
  parent_ref?: string;
  stem: string;
  options: string[];
  answer: string;
  rubric: string[];
  explanation: string;
  progress: QBankProgress;
}

export interface QBankOverview {
  course_dir: string;
  course_name: string;
  stats: {
    total: number;
    past_paper: number;
    new: number;
    weak: number;
    fuzzy: number;
    mastered: number;
    starred?: number;
    days_until_exam: number | null;
  };
  blueprint: {
    has_past_papers: boolean;
    past_paper_count: number;
    total_questions: number;
    years: string[];
    papers: string[];
    type_counts: Record<string, number>;
    avg_difficulty: number;
    top_tags: Array<{ tag: string; count: number }>;
  };
  weak_tags: Array<{ tag: string; count: number }>;
  last_cursors?: Record<string, string>;
  questions: QBankItem[];
}

export interface CustomPreset {
  id: string;
  name: string;
  mode: "all" | "past_only" | "weak_only";
  sourceFilter: string;
  yearFilter: string;
  typeFilter: string;
  masteryFilter: string;
  starOnly: boolean;
  sortBy: "paper" | "shuffle" | "weak_first";
}

export const TYPE_LABEL: Record<string, string> = {
  single_choice: "单选",
  multi_choice: "多选",
  true_false: "判断",
  fill_blank: "填空",
  short_answer: "简答",
  calculation: "计算/证明",
};

export const SOURCE_LABEL: Record<string, string> = {
  past_paper: "真题",
  compact_quiz: "精编自测",
  ai_generated: "AI 出题",
  manual: "手动录题",
};

export const ROOT_CAUSES = ["概念不清", "审题失误", "计算粗心", "公式记错"] as const;
export const PRESET_KEY = "yanhe.qbankCustomPresets.v1";

export const normalizeTrueFalse = (raw: string): "T" | "F" | null => {
  const s = (raw || "").trim().toLowerCase();
  if (!s) return null;
  if (/^(对|正确|是|t|true|√|y|yes)$/.test(s)) return "T";
  if (/^(错|错误|否|f|false|×|x|n|no)$/.test(s)) return "F";
  if (/^正确/.test(s)) return "T";
  if (/^错误/.test(s)) return "F";
  return null;
};

export const extractOptionLetters = (raw: string): string => {
  const letters = Array.from(new Set((raw || "").toUpperCase().replace(/[^A-F]/g, "").split("")));
  return letters.sort().join("");
};

export const formatDisplayAnswer = (q: QBankItem): string => {
  if (q.type === "true_false") {
    const tf = normalizeTrueFalse(q.answer);
    if (tf === "T") return "正确";
    if (tf === "F") return "错误";
  }
  return q.answer || "原卷未附答案，请结合讲义自评或点击「复核答案」。";
};

export const toggleMultiLetter = (current: string, letter: string): string => {
  const set = new Set(extractOptionLetters(current).split("").filter(Boolean));
  if (set.has(letter)) set.delete(letter);
  else set.add(letter);
  return Array.from(set).sort().join("");
};

/** Returns true/false for objective questions with a determinable answer, or null for subjective. */
export const evaluateObjectiveAnswer = (q: QBankItem, userAns: string): boolean | null => {
  const trimmed = (userAns || "").trim();
  if (!trimmed) return null;
  if (q.type === "true_false") {
    const expected = normalizeTrueFalse(q.answer);
    const actual = normalizeTrueFalse(trimmed);
    if (!expected || !actual) return null;
    return actual === expected;
  }
  if (q.type === "multi_choice" && q.options.length > 0) {
    const expected = extractOptionLetters(q.answer);
    const actual = extractOptionLetters(trimmed);
    if (!expected || !actual) return null;
    return actual === expected;
  }
  if (q.options.length > 0) {
    const expected = (q.answer || "").trim().charAt(0).toUpperCase();
    const actual = trimmed.charAt(0).toUpperCase();
    if (!expected || !/^[A-F]$/.test(expected)) return null;
    return actual === expected;
  }
  if (q.type === "fill_blank") {
    const norm = (s: string) => s.replace(/\s+/g, "").replace(/[。，；、]/g, "").toLowerCase();
    const expected = norm(q.answer || "");
    if (!expected || expected.length > 40) return null;
    return norm(trimmed) === expected;
  }
  return null;
};
