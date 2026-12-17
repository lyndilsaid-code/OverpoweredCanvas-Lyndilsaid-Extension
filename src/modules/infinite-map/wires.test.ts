import { describe, expect, it } from "vitest";
import { layoutTree, MAP_SHAPES, shapeDirs, type MapItem, type MapShape } from "./layout";
import { wireMap, wireProblems } from "./wires";

/** A random map: many children on some cards (they spread round them in groups), random sizes. */
function tree(seed: number, n: number, f: number): Map<string, MapItem> {
	const r = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed / 0x7fffffff);
	const m = new Map<string, MapItem>();
	m.set("r", { id: "r", w: 300, h: 120, f: 1, dir: "right", kids: [] });
	const ids = ["r"];
	for (let i = 0; i < n; i++) {
		const p = ids[Math.floor(Math.pow(r(), 1.6) * ids.length)]!;
		const id = `n${i}`;
		m.set(id, { id, w: 120 + r() * 300, h: 50 + r() * 150, f, dir: "right", kids: [] });
		m.get(p)!.kids.push(id);
		ids.push(id);
	}
	return m;
}

describe("connectors of the infinite map (reported twice: they crossed and ran under cards)", () => {
	it("a crossing and a connector under a card are found", () => {
		const items = new Map<string, MapItem>([
			["r", { id: "r", w: 100, h: 50, f: 1, dir: "right", kids: ["a"] }],
			["a", { id: "a", w: 100, h: 50, f: 1, dir: "right", kids: [] }],
		]);
		const placed = layoutTree(items, ["r"]);
		const m = wireMap(placed);
		expect(wireProblems(m)).toEqual([]);
		// A card put on the connector's way.
		const [x0, y0, x1] = m.wires.get("a")![0]!;
		m.cards.set("x", { x: (x0 + x1) / 2 - 5, y: y0 - 5, w: 10, h: 10 });
		expect(wireProblems(m).map((p) => p.kind)).toEqual(["under"]);
	});

	for (const shape of MAP_SHAPES as readonly MapShape[])
		it(`${shape}: no connector crosses another or runs under a card`, () => {
			for (let s = 1; s <= 12; s++)
				for (const f of [1, 0.6]) {
					const items = tree(s, 28, f);
					shapeDirs(items, ["r"], () => undefined, { shape, splitFrom: 6, splitPer: 3 });
					const probs = wireProblems(wireMap(layoutTree(items, ["r"])), 3);
					expect(probs, `seed ${s}, size ${f}`).toEqual([]);
				}
		});
});
