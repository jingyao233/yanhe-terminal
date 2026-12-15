import type { MindElixirData, NodeObj } from "mind-elixir";

export interface RawMindmapNode {
  name?: string;
  badge?: string;
  time_sec?: number;
  slide_num?: number;
  session_dir?: string;
  children?: RawMindmapNode[];
  arrows?: Array<{ from_name: string; to_name: string; label?: string }>;
}

export interface MindmapNodeMeta {
  id: string;
  name: string;
  time_sec?: number;
  slide_num?: number;
  session_dir?: string;
  isLeaf: boolean;
}

export interface ConvertedMindmap {
  data: MindElixirData;
  metaById: Record<string, MindmapNodeMeta>;
  rootId: string;
}

function formatTimeTag(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `@${mm}:${ss}`;
}

export function convertTreeToMindElixir(raw: RawMindmapNode | null | undefined): ConvertedMindmap {
  const metaById: Record<string, MindmapNodeMeta> = {};

  const idByName: Record<string, string> = {};

  const walk = (node: RawMindmapNode, path: string, depth: number): NodeObj => {
    const id = `me_${path}`;
    const name = String(node?.name || "未命名节点").trim() || "未命名节点";
    if (!idByName[name]) idByName[name] = id;
    const rawChildren = Array.isArray(node?.children) ? node.children : [];
    const tags: string[] = [];
    if (typeof node?.badge === "string" && node.badge.trim()) {
      tags.push(node.badge.trim());
    }
    if (typeof node?.time_sec === "number" && Number.isFinite(node.time_sec)) {
      tags.push(formatTimeTag(node.time_sec));
    }
    if (typeof node?.slide_num === "number" && Number.isFinite(node.slide_num)) {
      tags.push(`#P${node.slide_num}`);
    }

    const children = rawChildren.map((ch, idx) => walk(ch, `${path}_${idx}`, depth + 1));
    metaById[id] = {
      id,
      name,
      time_sec: typeof node?.time_sec === "number" ? node.time_sec : undefined,
      slide_num: typeof node?.slide_num === "number" ? node.slide_num : undefined,
      session_dir: typeof node?.session_dir === "string" ? node.session_dir : undefined,
      isLeaf: children.length === 0,
    };

    return {
      id,
      topic: name,
      expanded: depth <= 1,
      ...(tags.length > 0 ? { tags } : {}),
      ...(children.length > 0 ? { children } : {}),
    };
  };

  const rootObj = walk(raw || { name: "课程知识导图", children: [] }, "0", 0);
  const arrows = (Array.isArray(raw?.arrows) ? raw.arrows : [])
    .map((arr, idx) => {
      const fromId = idByName[String(arr?.from_name || "").trim()];
      const toId = idByName[String(arr?.to_name || "").trim()];
      if (!fromId || !toId || fromId === toId) return null;
      return {
        id: `arr_${idx}`,
        from: fromId,
        to: toId,
        label: String(arr?.label || "").trim() || "关联",
        delta1: { x: 0, y: -24 },
        delta2: { x: 0, y: 24 },
      };
    })
    .filter((a): a is NonNullable<typeof a> => a !== null);

  return {
    data: { nodeData: rootObj, ...(arrows.length > 0 ? { arrows } : {}) },
    metaById,
    rootId: rootObj.id,
  };
}

export function treeToMarkdownOutline(raw: RawMindmapNode | null | undefined, depth = 1): string {
  if (!raw) return "";
  const name = String(raw.name || "未命名节点").trim();
  const prefix = depth <= 3 ? `${"#".repeat(depth)} ` : `${"  ".repeat(depth - 4)}- `;
  const anchors: string[] = [];
  if (typeof raw.time_sec === "number") anchors.push(formatTimeTag(raw.time_sec));
  if (typeof raw.slide_num === "number") anchors.push(`#P${raw.slide_num}`);
  const line = `${prefix}${name}${anchors.length ? ` (${anchors.join(" ")})` : ""}`;
  const kids = (raw.children || []).map((c) => treeToMarkdownOutline(c, depth + 1)).filter(Boolean);
  return [line, ...kids].join("\n");
}
