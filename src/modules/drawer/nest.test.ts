import { describe, expect, it } from "vitest";
import { childCounts, drawerEntries, withNested, withoutOwn, withUnnested } from "./items";

const find = (lines: string[], text: string) => drawerEntries(lines).find((e) => e.text === text)!;

describe("drawer follows the reader's arrows", () => {
	const flat = ["- A", "- B", "- C", "", "- D"];
	it("puts a child under its mother (after her, before her, already deeper)", () => {
		expect(withNested(flat, find(flat, "C"), find(flat, "A"))).toEqual(["- A", "\t- C", "- B", "", "- D"]);
		expect(withNested(flat, find(flat, "A"), find(flat, "C"))).toEqual(["- B", "- C", "\t- A", "", "- D"]);
		const two = withNested(flat, find(flat, "B"), find(flat, "A"))!;
		const three = withNested(two, find(two, "C"), find(two, "B"))!;
		expect(three).toEqual(["- A", "\t- B", "\t\t- C", "", "- D"]);
		// C goes from under B to under A, as A's last child.
		expect(withNested(three, find(three, "C"), find(three, "A"))).toEqual(["- A", "\t- B", "\t- C", "", "- D"]);
	});
	it("moves a child with what is under it, and never under its own child", () => {
		const t = ["- A", "\t- A1", "- B"];
		expect(withNested(t, find(t, "A"), find(t, "B"))).toEqual(["- B", "\t- A", "\t\t- A1"]);
		expect(withNested(t, find(t, "A"), find(t, "A1"))).toBeNull();
		// Already her child: nothing changes.
		expect(withNested(t, find(t, "A1"), find(t, "A"))).toBeNull();
	});
	it("uses the note's own indent (spaces)", () => {
		const t = ["- A", "  - A1", "- B"];
		expect(withNested(t, find(t, "B"), find(t, "A"))).toEqual(["- A", "  - A1", "  - B"]);
	});
	it("does not leave two blank lines (a space) behind", () => {
		const t = ["- A", "", "- B", "", "- C"];
		expect(withNested(t, find(t, "B"), find(t, "A"))).toEqual(["- A", "\t- B", "", "- C"]);
	});
	it("brings a child back to the top level after its old top entry", () => {
		const t = ["- A", "\t- B", "\t\t- C", "\t- D", "- E"];
		expect(withUnnested(t, find(t, "C"))).toEqual(["- A", "\t- B", "\t- D", "- C", "- E"]);
		expect(withUnnested(t, find(t, "B"))).toEqual(["- A", "\t- D", "- B", "\t- C", "- E"]);
		expect(withUnnested(t, find(t, "A"))).toBeNull();
	});
	it("a quote taken back leaves the quotes under it, one level up", () => {
		const t = ["- A", "\t- B", "\t\t- C", "\t- D", "- E"];
		expect(withoutOwn(t, find(t, "B"))).toEqual(["- A", "\t- C", "\t- D", "- E"]);
		expect(withoutOwn(t, find(t, "A"))).toEqual(["- B", "\t- C", "- D", "- E"]);
		expect(withoutOwn(t, find(t, "E"))).toEqual(["- A", "\t- B", "\t\t- C", "\t- D"]);
	});
	it("counts the entries under each one", () => {
		const t = ["- A", "\t- B", "\t\t- C", "- D"];
		const e = drawerEntries(t);
		const c = childCounts(e);
		expect(c.get(0)).toBe(2);
		expect(c.get(1)).toBe(1);
		expect(c.has(3)).toBe(false);
	});
});

import { briefText } from "./items";
describe("short text in the drawer", () => {
	it("keeps the first words, without links or marks", () => {
		expect(briefText("([[Book.pdf#page=3&selection=1,2,3,4&color=255,212,59|📖]])The ==quick== brown fox jumps over the lazy dog")).toBe("The quick brown fox jumps over…");
		expect(briefText("Short [[Note|alias]] here")).toBe("Short alias here");
		expect(briefText("![[pic.png]] ([[B.pdf#page=1&rect=1,2,3,4|📖]])")).toBe("pic.png");
	});
});

import { isNestedQuote } from "./items";
describe("isNestedQuote (children shown short, 23 Dec)", () => {
	it("a book quote under another entry", () => {
		expect(isNestedQuote({ line: 1, depth: 1, kind: "item", text: "[[Book.pdf#page=3&selection=1,0,1,4|📖]] words" })).toBe(true);
		expect(isNestedQuote({ line: 0, depth: 0, kind: "item", text: "[[Book.pdf#page=3&selection=1,0,1,4|📖]] words" })).toBe(false);
		expect(isNestedQuote({ line: 1, depth: 1, kind: "item", text: "plain words" })).toBe(false);
	});
});
