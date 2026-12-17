import { describe, expect, it } from "vitest";
import { parseBlocks } from "./blocks";
import { levels, readColors, symbolShape, symbolWidth, zoomBlocks, zoomLevels } from "./hierarchy";
import { subtreeEnd } from "./outline-edit";

describe("levels", () => {
	const note = "## Start\n\n- a\n  - b\n\n# One\n\ntext\n\n- c\n\n## Two\n\n### Deep\n\n## Three\n\n- d\n  - e\n- f\n\n# Second";
	const blocks = parseBlocks(note);
	const shown = (scope: "items" | "all" = "items") => levels(blocks, scope).map((l, i) => `${blocks[i]!.body}:${l.index}:${l.color}`);

	it("numbers headings by level and items under the heading above them", () => {
		expect(shown()).toEqual(["Start:1:-1", "a:1.1:0", "b:1.1.1:1", "One:2:-1", "text::-1", "c:2.1:0", "Two:2.1:-1", "Deep:2.1.1:-1", "Three:2.2:-1", "d:2.2.1:0", "e:2.2.1.1:1", "f:2.2.2:0", "Second:3:-1"]);
	});

	it("colors headings too when asked, items going on from their heading", () => {
		const all = levels(blocks, "all");
		expect(all.map((l) => l.color)).toEqual([0, 1, 2, 0, -1, 1, 1, 2, 1, 2, 3, 2, 0]);
	});

	it("keeps colors and symbols sensible", () => {
		expect(readColors(["#ff0000", "bad", 3], ["#000000"])).toEqual(["#ff0000"]);
		expect(readColors([], ["#000000"])).toEqual(["#000000"]);
		expect(symbolWidth(3)).toBeGreaterThan(symbolWidth(1));
		expect(symbolShape(0)).not.toBe(symbolShape(1));
	});
});

describe("zoom as if alone", () => {
	const note = "# One\n\n- a\n  - b\n    - c\n      - d\n    - e\n  - f\n\n## Two\n\n- g\n\n# Next";
	const blocks = parseBlocks(note);
	const at = (body: string) => blocks.findIndex((b) => b.body === body);

	it("counts a deep item and its sub-outline again from the top", () => {
		const from = at("b");
		const lv = zoomLevels(blocks, from, subtreeEnd(blocks, from));
		const shown = blocks.map((b, i) => `${b.body}:${lv[i]!.index}`).filter((s) => !s.endsWith(":"));
		expect(shown).toEqual(["b:1", "c:1.1", "d:1.1.1", "e:1.2"]);
		expect(zoomBlocks(blocks, from, subtreeEnd(blocks, from)).blocks.map((b) => b.depth)).toEqual([0, 1, 2, 1]);
	});

	it("makes a sub-heading the top heading", () => {
		const from = at("Two");
		const z = zoomBlocks(blocks, from, subtreeEnd(blocks, from));
		expect(z.blocks.map((b) => `${b.body}:${b.level ?? b.depth}`)).toEqual(["Two:1", "g:0"]);
		expect(zoomLevels(blocks, from, subtreeEnd(blocks, from)).slice(from).map((l) => l.index)).toEqual(["1", "1.1", ""]);
	});
});
