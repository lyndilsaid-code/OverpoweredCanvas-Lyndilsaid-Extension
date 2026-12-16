import { describe, expect, it } from "vitest";
import { appendBlock, parseBlocks, replaceLines, stillThere, toggleTask } from "./blocks";

const shape = (text: string) => parseBlocks(text).map((b) => `${b.kind}${b.level ?? ""}${b.depth !== undefined ? `/${b.depth}` : ""}[${b.from},${b.to}) ${b.body}`);

describe("parseBlocks", () => {
	it("reads headings, paragraphs and list items with their lines", () => {
		const note = "---\ntags: a\n---\n# Title\n\nSome text\non two lines\n\n- one\n  - two\n    more of two\n- three\n\n## Sub ##";
		expect(shape(note)).toEqual([
			"front[0,3) ---\ntags: a\n---",
			"heading1[3,4) Title",
			"para[5,7) Some text\non two lines",
			"item/0[8,9) one",
			"item/1[9,11) two\nmore of two",
			"item/0[11,12) three",
			"heading2[13,14) Sub",
		]);
	});

	it("keeps fenced code, math, tables, quotes and comments whole", () => {
		const note = "```js\nconst a = 1;\n\n# not a heading\n```\n$$\nx^2\n$$\n| a | b |\n| - | - |\n| 1 | 2 |\n> [!note]\n> inside\n%%\nhidden\n\nstill\n%%\n***";
		expect(parseBlocks(note).map((b) => `${b.kind}[${b.from},${b.to})`)).toEqual(["code[0,5)", "math[5,8)", "table[8,11)", "quote[11,13)", "comment[13,18)", "hr[18,19)"]);
	});

	it("reads tasks, numbered items and setext headings", () => {
		const note = "Title\n=====\n1. first\n2) second\n- [ ] todo\n- [x] done";
		const b = parseBlocks(note);
		expect(b.map((x) => `${x.kind}${x.level ?? ""} ${x.marker ?? ""} ${x.task ?? "-"} ${x.body}`)).toEqual(["heading1  - Title", "item 1. - first", "item 2) - second", "item -   todo", "item - x done"]);
	});

	it("keeps a loose item's paragraphs together and nests by indent", () => {
		const b = parseBlocks("- a\n\n  still a\n- b\n\t- c\n\n\nafter");
		expect(b.map((x) => `${x.kind}/${x.depth ?? ""} ${x.body.replace(/\n/g, "|")}`)).toEqual(["item/0 a||still a", "item/0 b", "item/1 c", "para/ after"]);
	});

	it("gives the same key to the same text", () => {
		const b = parseBlocks("- x\n- x\n- y");
		expect(b[0]!.key).toBe(b[1]!.key);
		expect(b[0]!.key).not.toBe(b[2]!.key);
	});
});

describe("edits", () => {
	it("change only the edited lines, line endings kept", () => {
		const note = "# A\r\n\r\ntext\r\n\r\n- item";
		const block = parseBlocks(note)[1]!;
		expect(replaceLines(note, block.from, block.to, "new\ntext")).toBe("# A\r\n\r\nnew\r\ntext\r\n\r\n- item");
		expect(stillThere(note, block)).toBe(true);
		expect(stillThere("# A\n\nother", block)).toBe(false);
	});

	it("remove a block emptied in the editor", () => {
		const note = "a\n\nb\n\nc";
		const block = parseBlocks(note)[1]!;
		expect(replaceLines(note, block.from, block.to, "")).toBe("a\n\n\nc");
	});

	it("append a block at the end", () => {
		expect(appendBlock("a\n", "b")).toBe("a\n\nb\n");
		expect(appendBlock("", "b")).toBe("b\n");
	});

	it("tick and clear a checkbox", () => {
		const note = "- [ ] a\n  - [x] b";
		const [a, b] = parseBlocks(note);
		expect(toggleTask(note, a!)).toBe("- [x] a\n  - [x] b");
		expect(toggleTask(note, b!)).toBe("- [ ] a\n  - [ ] b");
	});
});
