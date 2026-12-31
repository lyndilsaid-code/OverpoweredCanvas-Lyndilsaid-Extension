import { describe, expect, it } from "vitest";
import { parseBlocks } from "./blocks";
import { canDrop, changeLevel, indentUnit, insertItems, itemsOfLines, moveBlocks, roots, subtreeEnd } from "./outline-edit";

const at = (blocks: ReturnType<typeof parseBlocks>, body: string) => blocks.findIndex((b) => b.body === body);

describe("outline edits", () => {
	const note = "# H\n\n- a\n  - a1\n  - a2\n- b\n- c\n\nText.\n\n## Sub\n\n- d";
	const blocks = parseBlocks(note);

	it("finds the note's indent and each block's subtree", () => {
		expect(indentUnit(note.split("\n"), blocks)).toBe("  ");
		expect(indentUnit(["- a", "\t- b"], parseBlocks("- a\n\t- b"))).toBe("\t");
		expect(subtreeEnd(blocks, at(blocks, "a"))).toBe(at(blocks, "b"));
		expect(subtreeEnd(blocks, 0)).toBe(blocks.length);
		expect(roots(blocks, [at(blocks, "a1"), at(blocks, "a"), at(blocks, "c")])).toEqual([at(blocks, "a"), at(blocks, "c")]);
	});

	it("gives lines as cards, each once with those under it", () => {
		const items = itemsOfLines(note, blocks, [at(blocks, "a"), at(blocks, "a1"), at(blocks, "Text.")]);
		expect(items).toEqual([{ text: "a", children: [{ text: "a1", children: [] }, { text: "a2", children: [] }] }, { text: "Text.", children: [] }]);
	});

	it("writes cards as lines: before, after with its branch, inside", () => {
		const items = [{ text: "x", children: [{ text: "y", children: [] }] }];
		expect(insertItems(note, blocks, at(blocks, "a"), "before", items)).toContain("\n- x\n  - y\n- a\n");
		expect(insertItems(note, blocks, at(blocks, "a"), "after", items)).toContain("  - a2\n- x\n  - y\n- b");
		expect(insertItems(note, blocks, at(blocks, "a"), "child", items)).toContain("  - a2\n  - x\n    - y\n- b");
		expect(insertItems(note, blocks, at(blocks, "a"), "after", [])).toBeNull();
	});

	it("indents an item with its children under the item above, and back", () => {
		const deeper = changeLevel(note, blocks, [at(blocks, "b")], 1)!;
		expect(deeper).toBe("# H\n\n- a\n  - a1\n  - a2\n  - b\n- c\n\nText.\n\n## Sub\n\n- d");
		expect(changeLevel(note, blocks, [at(blocks, "a")], 1)).toBeNull();
		const up = changeLevel(note, blocks, [at(blocks, "a1")], -1)!;
		expect(up).toBe("# H\n\n- a\n- a1\n  - a2\n- b\n- c\n\nText.\n\n## Sub\n\n- d");
		const two = changeLevel(deeper, parseBlocks(deeper), [at(parseBlocks(deeper), "b")], -1);
		expect(two).toBe(note);
	});

	it("changes a heading's level by itself", () => {
		expect(changeLevel(note, blocks, [at(blocks, "Sub")], 1)).toBe(note.replace("## Sub", "### Sub"));
		expect(changeLevel(note, blocks, [0], -1)).toBeNull();
	});

	it("moves an item with its children as a child of another item", () => {
		const next = moveBlocks(note, blocks, [at(blocks, "a")], at(blocks, "c"), "child")!;
		expect(next).toBe("# H\n\n- b\n- c\n  - a\n    - a1\n    - a2\n\nText.\n\n## Sub\n\n- d");
	});

	it("moves items before and after others, at the target's depth", () => {
		expect(moveBlocks(note, blocks, [at(blocks, "c")], at(blocks, "a1"), "before")).toBe("# H\n\n- a\n  - c\n  - a1\n  - a2\n- b\n\nText.\n\n## Sub\n\n- d");
		expect(moveBlocks(note, blocks, [at(blocks, "d")], at(blocks, "a"), "after")).toBe("# H\n\n- a\n  - a1\n  - a2\n- d\n- b\n- c\n\nText.\n\n## Sub");
	});

	it("keeps a blank line between a paragraph and a list", () => {
		expect(moveBlocks(note, blocks, [at(blocks, "b")], at(blocks, "Text."), "after")).toBe("# H\n\n- a\n  - a1\n  - a2\n- c\n\nText.\n\n- b\n\n## Sub\n\n- d");
	});

	it("moves a heading with its section, taking the level it gets there", () => {
		const n2 = "# A\n\none\n\n# B\n\n## B1\n\ntwo";
		const b2 = parseBlocks(n2);
		expect(moveBlocks(n2, b2, [at(b2, "B1")], at(b2, "A"), "child")).toBe("# A\n\none\n\n## B1\n\ntwo\n\n# B");
		expect(moveBlocks(n2, b2, [at(b2, "B")], at(b2, "A"), "before")).toBe("# B\n\n## B1\n\ntwo\n\n# A\n\none");
	});

	it("refuses drops that make no sense", () => {
		expect(canDrop(blocks, [at(blocks, "a")], at(blocks, "a1"), "child")).toBe(false);
		expect(canDrop(blocks, [at(blocks, "Text.")], at(blocks, "a"), "child")).toBe(false);
		expect(canDrop(blocks, [at(blocks, "Sub")], at(blocks, "a"), "after")).toBe(false);
		expect(moveBlocks(note, blocks, [at(blocks, "a")], at(blocks, "a2"), "after")).toBeNull();
	});
});

import { appendToLine, siblingOf } from "./outline-edit";
describe("siblings and pictures", () => {
	const note = "# H\n\n- a\n  - a1\n- b\n\n## S\n\npara\n\n# H2";
	const blocks = parseBlocks(note);
	it("finds the sibling above and below at the same level", () => {
		const i = (b: string) => blocks.findIndex((x) => x.body === b);
		expect(siblingOf(blocks, i("b"), -1)).toBe(i("a"));
		expect(siblingOf(blocks, i("a"), 1)).toBe(i("b"));
		expect(siblingOf(blocks, i("a1"), 1)).toBe(-1);
		expect(siblingOf(blocks, i("H"), 1)).toBe(i("H2"));
	});
	it("adds a picture at the end of a block's first line", () => {
		expect(appendToLine(note, blocks[1]!, "![[p.png]]")).toBe(note.replace("- a\n", "- a ![[p.png]]\n"));
	});
});
