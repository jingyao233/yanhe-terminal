import React from "react";

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={key++} className="font-semibold text-[var(--rl-ink)]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={key++}
          className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-1 py-0.5 font-mono-tech text-[10.5px] text-[var(--rl-ink)]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

export function stripReleaseNotesMarkdown(raw: string): string {
  return (raw || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) =>
      line
        .replace(/^#{1,6}\s+/, "")
        .replace(/^[-*•]\s+/, "• ")
        .replace(/^>\s?/, "")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/`([^`]+)`/g, "$1")
        .trim()
    )
    .filter((line) => line && !/^[-─_]{3,}$/.test(line))
    .join("\n");
}

export const ReleaseNotesMarkdown: React.FC<{ content: string }> = ({ content }) => {
  const lines = (content || "").replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let listItems: { ordered: boolean; text: string }[] = [];
  let blockKey = 0;

  const flushList = () => {
    if (listItems.length === 0) return;
    const isOrdered = listItems[0].ordered;
    const items = listItems;
    listItems = [];
    const Tag = isOrdered ? "ol" : "ul";
    blocks.push(
      <Tag
        key={blockKey++}
        className={`my-1 space-y-1 pl-4 text-[11px] leading-relaxed text-[var(--rl-ink-2)] ${
          isOrdered ? "list-decimal" : "list-disc"
        }`}
      >
        {items.map((item, idx) => (
          <li key={idx} className="marker:text-[var(--rl-accent)]">
            {renderInlineMarkdown(item.text)}
          </li>
        ))}
      </Tag>
    );
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }
    if (/^[-─_*]{3,}$/.test(line)) {
      flushList();
      blocks.push(<hr key={blockKey++} className="my-2 border-t border-[var(--rl-line)]" />);
      continue;
    }
    const headingMatch = line.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      flushList();
      const level = headingMatch[1].length;
      const text = headingMatch[2].trim();
      const cls =
        level === 1
          ? "mt-1.5 mb-1 text-[12px] font-bold text-[var(--rl-ink)]"
          : level === 2
            ? "mt-2 mb-1 border-l-2 border-[var(--rl-accent)] pl-2 text-[11.5px] font-bold text-[var(--rl-ink)]"
            : "mt-1.5 mb-0.5 text-[11px] font-semibold text-[var(--rl-accent)]";
      blocks.push(
        <div key={blockKey++} className={cls}>
          {renderInlineMarkdown(text)}
        </div>
      );
      continue;
    }
    const unorderedMatch = line.match(/^[-*•]\s+(.*)$/);
    if (unorderedMatch) {
      if (listItems.length > 0 && listItems[0].ordered) flushList();
      listItems.push({ ordered: false, text: unorderedMatch[1] });
      continue;
    }
    const orderedMatch = line.match(/^\d+\.\s+(.*)$/);
    if (orderedMatch) {
      if (listItems.length > 0 && !listItems[0].ordered) flushList();
      listItems.push({ ordered: true, text: orderedMatch[1] });
      continue;
    }
    flushList();
    blocks.push(
      <p key={blockKey++} className="my-1 text-[11px] leading-relaxed text-[var(--rl-ink-2)]">
        {renderInlineMarkdown(line)}
      </p>
    );
  }
  flushList();

  return <div className="space-y-0.5">{blocks}</div>;
};
