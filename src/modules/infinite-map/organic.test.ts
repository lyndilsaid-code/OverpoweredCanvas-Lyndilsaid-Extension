import { describe, expect, it } from "vitest";
import { layoutTree, shapeDirs, type MapDir, type MapItem, type MapShape, type Placed } from "./layout";
import type { Sectors } from "./organic";
import { wireMap, wireProblems } from "./wires";

/** A made-up map: card i hangs from a card before it; sizes vary, always the same way. */
function tree(n: number, per = 4): Map<string, MapItem> {
	const items = new Map<string, MapItem>();
	let seed = 7;
	const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
	for (let i = 0; i < n; i++) {
		items.set(`c${i}`, { id: `c${i}`, w: 160 + Math.round(rnd() * 340), h: 40 + Math.round(rnd() * 160), f: 1, dir: "right", kids: [] });
		if (i) items.get(`c${Math.floor(((i - 1) / per) * (0.6 + rnd() * 0.4))}`)!.kids.push(`c${i}`);
	}
	return items;
}

function lay(items: Map<string, MapItem>, sectors: Sectors = "off", shape: MapShape = "organic", own: Record<string, MapDir> = {}, kidsShape?: (id: string) => MapShape | undefined): Map<string, Placed> {
	shapeDirs(items, ["c0"], (id) => own[id], { shape, splitFrom: 0, splitPer: 3, kidsShape });
	return layoutTree(items, ["c0"], sectors);
}

function overlaps(placed: Map<string, Placed>): number {
	const all = [...wireMap(placed).cards.values()];
	let n = 0;
	for (let i = 0; i < all.length; i++)
		for (let j = 0; j < i; j++) {
			const [a, b] = [all[i]!, all[j]!];
			if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) n++;
		}
	return n;
}
const area = (p: Placed) => (p.sub.maxX - p.sub.minX) * (p.sub.maxY - p.sub.minY);

describe("organic layout", () => {
	for (const s of ["off", "light", "medium", "strong"] as const)
		it(`places every card, none over another, no connector crossed or under a card (sectors ${s})`, () => {
			for (const n of [2, 6, 30, 90]) {
				const placed = lay(tree(n), s);
				expect(placed.size).toBe(n);
				expect(overlaps(placed)).toBe(0);
				expect(wireProblems(wireMap(placed))).toEqual([]);
			}
		});

	it("lays out a huge map, with fewer tries, as cleanly", () => {
		const placed = lay(tree(420), "medium");
		expect(placed.size).toBe(420);
		expect(overlaps(placed)).toBe(0);
		expect(wireProblems(wireMap(placed))).toEqual([]);
	});

	it("sends branches every way and takes less room than radial", () => {
		const root = (shape: MapShape) => lay(tree(100), "off", shape).get("c0")!;
		const p = lay(tree(100));
		const m = p.get("c0")!;
		const ways = m.kids.map((k) => p.get(k)!).map((c) => `${c.x + (c.w * c.f) / 2 > m.w / 2}${c.y + (c.h * c.f) / 2 > m.h / 2}`);
		expect(new Set(ways).size).toBe(4);
		expect(area(lay(tree(100), "medium").get("c0")!)).toBeLessThan(area(root("compact")) / 3);
		expect(area(p.get("c0")!)).toBeLessThan(area(root("radial")));
	});

	it("shrinks whole branches together round their card, but not the first card's children nor a size set by hand", () => {
		const items = tree(100);
		const deep = [...items.values()].find((i) => i.id !== "c0" && i.kids.length > 2 && i.kids.some((k) => items.get(k)!.kids.length))!;
		const hand = deep.kids[0]!;
		items.get(hand)!.sized = true;
		const p = lay(items, "medium");
		for (const k of items.get("c0")!.kids) expect(p.get(k)!.f).toBe(1);
		expect(p.get(hand)!.f).toBe(1);
		const rest = deep.kids.slice(1).map((k) => p.get(k)!.f);
		expect(new Set(rest).size).toBe(1);
		expect(rest[0]).toBeLessThan(1);
		expect(area(p.get("c0")!)).toBeLessThan(area(lay(tree(100)).get("c0")!) / 2);
	});

	it("keeps a branch on the side it was moved to by hand", () => {
		for (const dir of ["left", "right", "up", "down"] as const) {
			const items = tree(60);
			const k = items.get("c0")!.kids[1]!;
			const p = lay(items, "medium", "organic", { [k]: dir });
			const [m, c] = [p.get("c0")!, p.get(k)!];
			const dx = c.x + (c.w * c.f) / 2 - m.w / 2;
			const dy = c.y + (c.h * c.f) / 2 - m.h / 2;
			expect(c.dir).toBe(dir);
			expect(dir === "left" ? -dx : dir === "right" ? dx : dir === "up" ? -dy : dy).toBeGreaterThan(0);
		}
	});

	it("is a layout for one card's children too, and holds branches with a layout of their own", () => {
		const items = tree(60);
		const k = items.get("c0")!.kids.find((c) => items.get(c)!.kids.length > 1)!;
		for (const [whole, one] of [["right", "organic"], ["organic", "outline"], ["organic", "fishbone"]] as [MapShape, MapShape][]) {
			const p = lay(tree(60), "medium", whole, {}, (id) => (id === k ? one : undefined));
			expect(p.size).toBe(60);
			expect(overlaps(p)).toBe(0);
		}
	});

	it("gives a card with very many children all of them, and the same result every time", () => {
		const items = tree(1);
		for (let i = 1; i <= 90; i++) {
			items.set(`k${i}`, { id: `k${i}`, w: 220, h: 50, f: 1, dir: "right", kids: [] });
			items.get("c0")!.kids.push(`k${i}`);
		}
		const p = lay(items);
		expect(overlaps(p)).toBe(0);
		expect(wireProblems(wireMap(p))).toEqual([]);
		expect([...lay(items)]).toEqual([...p]);
	});
});
