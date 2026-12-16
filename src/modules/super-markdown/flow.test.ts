import { describe, expect, it } from "vitest";
import { flowBlocks, sheetTops } from "./flow";

const page = { width: 800, height: 1000, margin: 100, em: 10 };

describe("flowBlocks", () => {
	it("stacks blocks with room between them and starts a new sheet when one is full", () => {
		const r = flowBlocks(
			[
				{ kind: "para", height: 300, indent: 0 },
				{ kind: "para", height: 300, indent: 0 },
				{ kind: "item", height: 300, indent: 20 },
			],
			page,
		);
		expect(r.placed.map((p) => p && [p.sheet, p.x, p.y, p.w])).toEqual([
			[0, 100, 100, 600],
			[0, 100, 407.5, 600],
			[1, 120, 100, 580],
		]);
		expect(r.sheets).toEqual([1000, 1000]);
	});

	it("never leaves a heading alone at the foot of a sheet", () => {
		const r = flowBlocks(
			[
				{ kind: "para", height: 700, indent: 0 },
				{ kind: "heading", height: 40, indent: 0 },
				{ kind: "para", height: 200, indent: 0 },
			],
			page,
		);
		expect(r.placed.map((p) => p?.sheet)).toEqual([0, 1, 1]);
	});

	it("gives a block taller than a sheet a taller sheet of its own, and skips hidden blocks", () => {
		const r = flowBlocks(
			[
				{ kind: "front", height: 0, indent: 0, hidden: true },
				{ kind: "para", height: 100, indent: 0 },
				{ kind: "code", height: 1500, indent: 0 },
			],
			page,
		);
		expect(r.placed[0]).toBeNull();
		expect(r.placed.map((p) => p?.sheet ?? null)).toEqual([null, 0, 1]);
		expect(r.sheets).toEqual([1000, 1700]);
		expect(sheetTops(r.sheets, 40)).toEqual([0, 1040]);
	});
});
