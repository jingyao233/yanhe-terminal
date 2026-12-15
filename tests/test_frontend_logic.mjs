import assert from "node:assert/strict";
import test from "node:test";

import { parseSlideAnchor } from "../app/src/lib/noteAnchors.ts";
import { convertTreeToMindElixir, treeToMarkdownOutline } from "../app/src/lib/mindmapAdapter.ts";
import { toFriendlyError } from "../app/src/store/storeHelpers.ts";

test("noteAnchors 解析单页与范围锚点", () => {
  const single = parseSlideAnchor("[PPT_73]");
  assert.equal(single.head, 73);
  assert.equal(single.isRange, false);

  const range = parseSlideAnchor("[PPT_96–99]");
  assert.equal(range.head, 96);
  assert.equal(range.tail, 99);
  assert.equal(range.isRange, true);
});

test("mindmapAdapter 转换 badge 与跨分支 arrows", () => {
  const converted = convertTreeToMindElixir({
    name: "凸轮机构",
    children: [
      { name: "从动件选型", badge: "考点", time_sec: 730, slide_num: 5, children: [] },
      { name: "高副锁合", badge: "易错", children: [] },
    ],
    arrows: [{ from_name: "从动件选型", to_name: "高副锁合", label: "决定" }],
  });

  assert.equal(converted.data.nodeData.children?.[0]?.tags?.[0], "考点");
  assert.equal(converted.data.nodeData.children?.[0]?.tags?.[1], "@12:10");
  assert.equal(converted.data.nodeData.children?.[0]?.tags?.[2], "#P5");
  assert.equal(converted.data.arrows?.length, 1);
  assert.equal(converted.data.arrows?.[0]?.label, "决定");

  const md = treeToMarkdownOutline({
    name: "凸轮机构",
    children: [{ name: "滚子从动件", time_sec: 730, slide_num: 5 }],
  });
  assert.match(md, /@12:10 #P5/);
});

test("toFriendlyError 自动过滤底层英文堆栈为中文提示", () => {
  assert.equal(toFriendlyError(new Error("Failed to fetch")), "无法连接后台引擎，请确认后台服务正在运行");
  assert.equal(
    toFriendlyError("Traceback (most recent call last):\n  File \"C:\\a.py\"\n中文错误原因"),
    "中文错误原因"
  );
  assert.equal(toFriendlyError("RuntimeError: some_raw_code", "默认兜底"), "默认兜底");
});
