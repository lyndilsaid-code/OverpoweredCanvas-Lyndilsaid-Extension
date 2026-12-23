import { describe, expect, it } from "vitest";
import { parseBlocks } from "./blocks";
import { blockAnchor, blockAt, inkPath, readInk, resolveAnchor } from "./ink";

describe("ink anchors", () => {
	const note = "# A\n\nfirst\n\nsecond\n\n- x\n- x";
	const blocks = parseBlocks(note);

	it("find a block again by its text after lines above it changed", () => {
		const a = blockAnchor(blocks, 2);
		const after = parseBlocks("# A\n\nnew line\n\nfirst changed\n\nsecond\n\n- x\n- x");
		expect(after[resolveAnchor(after, a)]!.body).toBe("second");
	});

	it("find an edited block by its place", () => {
		const a = blockAnchor(blocks, 1);
		const after = parseBlocks("# A\n\nfirst, edited\n\nsecond\n\n- x\n- x");
		expect(after[resolveAnchor(after, a)]!.body).toBe("first, edited");
	});

	it("tell blocks with the same text apart", () => {
		const a = blockAnchor(blocks, 4);
		expect(resolveAnchor(blocks, a)).toBe(4);
		expect(resolveAnchor(blocks, blockAnchor(blocks, 3))).toBe(3);
	});

	it("pick the block under a point, else the nearest on that sheet", () => {
		const places = [null, { sheet: 0, y: 100, h: 50 }, { sheet: 0, y: 200, h: 50 }, { sheet: 1, y: 100, h: 50 }];
		expect(blockAt(places, 0, 120)).toBe(1);
		expect(blockAt(places, 0, 190)).toBe(2);
		expect(blockAt(places, 1, 900)).toBe(3);
		expect(blockAt(places, 2, 100)).toBe(-1);
	});

	it("read saved ink, leaving out what is broken", () => {
		const ink = readInk({ strokes: [{ id: "a", tool: "pen", color: "#000000", size: 2, pts: [0, 0, 0.5], k: 2, a: { b: "k", n: 0, line: 3 } }, { id: "b" }, { id: "c", tool: "pen", color: "#000000", size: 2, pts: [], a: { s: 1 } }] });
		expect(ink.strokes.map((s) => [s.id, s.k, s.a])).toEqual([
			["a", 2, { b: "k", n: 0, line: 3 }],
			["c", 1, { s: 1 }],
		]);
		expect(inkPath("Data/Ink/", "Notes/A.md")).toBe("Data/Ink/Notes/A.md.json");
	});
});

describe("ink: the note's look of tables (23 Dec)", () => {
	it("is kept with the note's layout and read back", () => {
		const ink = readInk({ strokes: [], layout: { columns: 2, conv: { border: 3, paint: "text", bogus: 1 } } });
		expect(ink.layout?.conv).toEqual({ border: 3, paint: "text" });
		expect(readInk(JSON.parse(JSON.stringify(ink))).layout?.conv).toEqual({ border: 3, paint: "text" });
	});
});
