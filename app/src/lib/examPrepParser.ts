export interface ParsedQuizCard {
  question: string;
  hint: string;
  answer: string;
}

export interface NoteSectionCard {
  id: string;
  title: string;
  markdown: string;
}

/**
 * Split structured review Markdown into independent visual cards + interactive two-step quiz cards.
 * Keeps multiple-choice options (A/B/C/D) inside the question stem instead of leaking them into the answer.
 */
export function parseStructuredReview(md: string): {
  docTitle: string;
  sections: NoteSectionCard[];
  quizCards: ParsedQuizCard[];
} {
  const lines = (md || "").split(/\r?\n/);
  let docTitle = "";
  const sections: NoteSectionCard[] = [];
  let quizRaw = "";

  let curTitle = "";
  let curLines: string[] = [];
  let inCodeFence = false;
  let inQuiz = false;

  const flushSection = () => {
    if (!curTitle && curLines.length === 0) return;
    let body = curLines.join("\n").replace(/^(?:\s*---\s*\n)+|(?:\n\s*---\s*)+$/g, "").trim();
    if (!body && !curTitle) return;
    // Collapse repeated > [!IMPORTANT] callout headers inside a single exam-trap card into one clean list
    if (/陷阱|易错/.test(curTitle)) {
      body = body
        .replace(/(?:^|\n)>\s*\[!(?:IMPORTANT|WARNING|TIP|NOTE)\][ \t]*(?:\n|$)/gi, "\n")
        .replace(/\n{2,}(?=>\s)/g, "\n")
        .trim();
    }
    const idx = sections.length + 1;
    sections.push({
      id: `sec_${idx}`,
      title: curTitle || "概览",
      markdown: body,
    });
    curTitle = "";
    curLines = [];
  };

  for (const ln of lines) {
    const trimmed = ln.trim();
    if (trimmed.startsWith("```")) {
      inCodeFence = !inCodeFence;
    }
    if (!inCodeFence && !docTitle && /^#\s+(.+)$/.test(trimmed)) {
      docTitle = trimmed.replace(/^#\s+/, "").trim();
      continue;
    }
    if (!inCodeFence && /^##\s+(.+)$/.test(trimmed)) {
      const heading = trimmed.replace(/^##\s+/, "").trim();
      if (/闭卷(?:实战)?自测/.test(heading)) {
        flushSection();
        inQuiz = true;
        continue;
      }
      inQuiz = false;
      flushSection();
      curTitle = heading;
      continue;
    }
    if (inQuiz) {
      quizRaw += `${ln}\n`;
    } else {
      curLines.push(ln);
    }
  }
  if (!inQuiz) {
    flushSection();
  }

  // Parse quiz cards with three states: stem (question + A/B/C/D options), hint, and answer
  const quizCards: ParsedQuizCard[] = [];
  if (quizRaw.trim()) {
    let curQ: string[] = [];
    let curHint: string[] = [];
    let curAns: string[] = [];
    let mode: "stem" | "hint" | "ans" = "stem";

    const flushQuiz = () => {
      const qText = curQ.join("\n").trim();
      if (qText) {
        quizCards.push({
          question: qText,
          hint: curHint.join("\n").trim(),
          answer: curAns.join("\n").trim() || "请结合上方精编讲义核心结论作答。",
        });
      }
      curQ = [];
      curHint = [];
      curAns = [];
      mode = "stem";
    };

    for (const ln of quizRaw.split(/\r?\n/)) {
      const t = ln.trim();
      if (!t || t === "---") continue;
      const qMatch = t.match(/^(?:\d+[.、]|[-*])\s*(?:\*\*)?(?:Q\d+[：:]?)?(?:\*\*)?\s*(.+)$/i);
      if (qMatch && !t.startsWith(">")) {
        flushQuiz();
        curQ.push(qMatch[1].trim());
        mode = "stem";
        continue;
      }
      if (t.startsWith(">")) {
        const body = t.replace(/^>\s*/, "");
        if (
          (mode === "ans" || mode === "hint") &&
          /^(?:\*\*)?(?:自测|使用|复习|备考|答题)?(?:使用)?(?:建议|提示|说明|备注)[：:]?/.test(body)
        ) {
          break;
        }
        if (/^(?:\*\*)?解题思路(?:与踩分点)?[：:]?(?:\*\*)?/i.test(body)) {
          mode = "hint";
          const clean = body.replace(/^(?:\*\*)?解题思路(?:与踩分点)?[：:]?(?:\*\*)?\s*/i, "");
          if (clean) curHint.push(clean);
        } else if (/^(?:\*\*)?参考答案[：:]?(?:\*\*)?/i.test(body)) {
          mode = "ans";
          const clean = body.replace(/^(?:\*\*)?参考答案[：:]?(?:\*\*)?\s*/i, "");
          if (clean) curAns.push(clean);
        } else if (mode === "hint") {
          curHint.push(body);
        } else if (mode === "ans") {
          curAns.push(body);
        } else {
          curQ.push(body);
        }
      } else if (curQ.length > 0) {
        if (
          (mode === "ans" || mode === "hint") &&
          /^(?:\*\*)?(?:自测|使用|复习|备考|答题)?(?:使用)?(?:建议|提示|说明|备注)[：:]?|^#{2,4}\s+/.test(t)
        ) {
          break;
        }
        if (mode === "stem") {
          curQ.push(t);
        } else if (mode === "hint") {
          curHint.push(t);
        } else {
          curAns.push(t);
        }
      }
    }
    flushQuiz();
  }

  return { docTitle, sections, quizCards };
}
