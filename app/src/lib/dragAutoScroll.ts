import type React from "react";

function findScrollableAncestor(el: HTMLElement | null): HTMLElement | null {
  let cur = el;
  while (cur) {
    const style = window.getComputedStyle(cur);
    const overflowY = style.overflowY;
    if ((overflowY === "auto" || overflowY === "scroll") && cur.scrollHeight > cur.clientHeight + 4) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

/**
 * Scroll the given container (or nearest scrollable ancestor) smoothly when dragging near top/bottom edges.
 */
export function handleDragEdgeAutoScroll(
  e: React.DragEvent,
  container: HTMLElement | null,
  options?: { edgePx?: number; maxStepPx?: number }
): void {
  const target = container ?? findScrollableAncestor(e.currentTarget as HTMLElement | null);
  if (!target) return;
  const edgePx = options?.edgePx ?? 56;
  const maxStepPx = options?.maxStepPx ?? 18;
  const rect = target.getBoundingClientRect();
  if (rect.height <= edgePx * 2) return;

  const y = e.clientY;
  if (y >= rect.top && y < rect.top + edgePx) {
    const ratio = (rect.top + edgePx - y) / edgePx;
    target.scrollTop -= Math.max(4, Math.round(ratio * maxStepPx));
  } else if (y <= rect.bottom && y > rect.bottom - edgePx) {
    const ratio = (y - (rect.bottom - edgePx)) / edgePx;
    target.scrollTop += Math.max(4, Math.round(ratio * maxStepPx));
  }
}
