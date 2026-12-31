import { describe, expect, test } from "bun:test";
import { diffText, lineEndingChange } from "../lib/diff";

const numbered = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}\n`).join("");
const show = (before: string, after: string) =>
  diffText(before, after)?.lines.map((l) => `${l.type}:${l.text}`);

describe("diffText", () => {
  test("shows a changed line with context and what was skipped", () => {
    const before = numbered(20);
    expect(show(before, before.replace("line 10\n", "ten\n"))).toEqual([
      "skip:6 unchanged lines",
      "same:line 7",
      "same:line 8",
      "same:line 9",
      "remove:line 10",
      "add:ten",
      "same:line 11",
      "same:line 12",
      "same:line 13",
      "skip:7 unchanged lines",
    ]);
  });

  test("a new file is all additions, an emptied one all removals", () => {
    expect(show("", "a\nb\n")).toEqual(["add:a", "add:b"]);
    expect(show("a\nb\n", "")).toEqual(["remove:a", "remove:b"]);
  });

  test("identical text is no change", () => {
    expect(diffText("a", "a")).toBeNull();
  });

  test("a change in only the last line break is visible", () => {
    expect(show("a\n", "a")).toContain("note:No line break at the end of the file");
  });

  test("a complete rewrite still shows every line", () => {
    const after = numbered(3000).replaceAll("line", "row");
    const diff = diffText(numbered(3000), after);
    expect(diff).toMatchObject({ rewritten: true, added: 3000, removed: 3000 });
    expect(diff?.lines).toHaveLength(6000);
  });
});

test("line ending changes are explained", () => {
  expect(lineEndingChange("a\r\nb\r\n", "a\nb\n")).toContain("Windows to Unix");
  expect(lineEndingChange("a\nb", "a\nc")).toBeNull();
  expect(lineEndingChange("", "a\r\n")).toBeNull();
});
