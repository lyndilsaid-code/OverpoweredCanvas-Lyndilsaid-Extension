import { describe, expect, it } from "vitest";
import { cssColor, drawerEntries, entryBlock, entryColor, entryKey, isPdfCopy, withGapAfter, withoutBlock, withEntryAfter, withoutGap, withoutHighlights } from "./items";

const note = ["---", "a: 1", "---", "# Kidney", "", "- Tumor", "  - Stage 1", "    more text", "  - Stage 2", "- Other", "", "A paragraph", "on two lines", "", "## Notes", "- [[file.pdf#page=3&selection=1,2,3&color=yellow|file, p.3]] quote"];

describe("drawer entries", () => {
	it("lists headings, bullets with their depth and paragraphs", () => {
		const e = drawerEntries(note);
		expect(e.map((x) => [x.kind, x.depth, x.text])).toEqual([
			["heading", 0, "Kidney"],
			["item", 0, "Tumor"],
			["item", 1, "Stage 1"],
			["item", 1, "Stage 2"],
			["item", 0, "Other"],
			["para", 0, "A paragraph\non two lines"],
			["heading", 1, "Notes"],
			["item", 0, "[[file.pdf#page=3&selection=1,2,3&color=yellow|file, p.3]] quote"],
		]);
	});
	it("drags a bullet with what is under it", () => {
		const e = drawerEntries(note);
		expect(entryBlock(note, e[1]!)?.text).toBe("- Tumor\n  - Stage 1\n    more text\n  - Stage 2");
		expect(entryBlock(note, e[2]!)?.text).toBe("Stage 1\nmore text");
	});
	it("removes highlight marks but keeps links", () => {
		expect(withoutHighlights("==a [[x|y]] b== and <mark style=\"x\">c</mark>")).toBe("a [[x|y]] b and c");
		expect(withoutHighlights("a == b")).toBe("a == b");
	});
	it("reads the PDF++ color", () => {
		expect(entryColor(note[15]!)).toBe("yellow");
		expect(entryColor("plain")).toBeNull();
	});
	it("keys texts", () => {
		expect(entryKey("abc")).toBe(entryKey("abc"));
		expect(entryKey("abc")).not.toBe(entryKey("abd"));
	});
	it("removes a block without leaving a double gap", () => {
		expect(withoutBlock(["a", "", "b", "", "c"], 2, 2)).toEqual(["a", "", "c"]);
	});
	it("shows two blank lines as a space, and adds or removes one", () => {
		const lines = ["- a", "", "", "- b", "", "- c"];
		expect(drawerEntries(lines).map((x) => x.kind)).toEqual(["item", "gap", "item", "item"]);
		expect(drawerEntries(lines)[1]!.line).toBe(1);
		expect(withGapAfter(["- a", "- b"], 0)).toEqual(["- a", "", "", "- b"]);
		expect(withoutGap(lines, 1)).toEqual(["- a", "", "- b", "", "- c"]);
		expect(entryBlock(lines, drawerEntries(lines)[1]!)).toBeNull();
	});
	it("maps PDF++ colors and recognizes its copies", () => {
		expect(cssColor("yellow", { Yellow: "#ffd000" })).toBe("#ffd000");
		expect(cssColor("red", undefined)).toBe("red");
		expect(isPdfCopy("> ([[book.pdf#page=3&selection=1,2,3&color=yellow|book, p.3]])\n> text")).toBe(true);
		expect(isPdfCopy("just text")).toBe(false);
	});
});

describe("entry after another", () => {
	const lines = ["- one", "  - one.a", "- two", "", "para"];
	it("goes after the whole block, at its indent", () => {
		const out = withEntryAfter(lines, 0, 1, "new quote");
		expect(out.lines).toEqual(["- one", "  - one.a", "- new quote", "- two", "", "para"]);
		expect(out.line).toBe(2);
	});
	it("keeps a nested entry's indent", () => {
		expect(withEntryAfter(lines, 1, 1, "x\nmore").lines.slice(0, 4)).toEqual(["- one", "  - one.a", "  - x", "    more"]);
	});
	it("takes a bullet as it is", () => {
		expect(withEntryAfter(lines, 2, 2, "- already").lines[3]).toBe("- already");
	});
	it("parses back as an entry", () => {
		const out = withEntryAfter(lines, 0, 1, "new quote");
		expect(drawerEntries(out.lines).map((e) => e.text)).toContain("new quote");
	});
});
