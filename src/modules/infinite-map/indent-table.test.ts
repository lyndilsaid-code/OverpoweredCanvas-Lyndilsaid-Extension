import { describe, expect, it } from "vitest";
import { layoutTable, readTableOptions, TABLE_DEFAULTS, titleRoom, withBorders, type TableLayout, type TableOptions } from "./indent-table";
import type { MapItem } from "./layout";
import { strengthOf } from "./table-draw";

const tree = (t: Record<string, string[]>, size: Record<string, [number, number]> = {}) => {
	const ids = new Set([...Object.keys(t), ...Object.values(t).flat()]);
	return new Map([...ids].map((id): [string, MapItem] => [id, { id, w: size[id]?.[0] ?? 200, h: size[id]?.[1] ?? 60, f: 1, dir: "right", kids: t[id] ?? [] }]));
};
const o = (p: Partial<TableOptions>): TableOptions => ({ ...TABLE_DEFAULTS, gap: 0, names: false, ...p });
/** Every cell in the root's units. */
const all = (l: TableLayout) => {
	const out = new Map<string, { x: number; y: number; w: number; h: number; s: number }>();
	const abs = (id: string): { s: number; x: number; y: number } => {
		const p = l.placed.get(id)!;
		if (!p.parent) return { s: 1, x: p.x, y: p.y };
		const m = abs(p.parent);
		return { s: m.s * p.f, x: m.x + m.s * p.x, y: m.y + m.s * p.y };
	};
	for (const [id, c] of l.cells) {
		const a = abs(id);
		out.set(id, { x: a.x + a.s * c.x, y: a.y + a.s * c.y, w: a.s * c.w, h: a.s * c.h, s: a.s });
	}
	return out;
};
const T = { r: ["a", "b", "c"], a: ["a1", "a2"], b: ["b1", "b2", "b3", "b4"], b2: ["x", "y"] };

describe("indented table", () => {
	it("leaves empty room between two mothers' children, in rows and in grids", () => {
		for (const kids of ["rows", "grid"] as const)
			for (const size of ["fit", "real"] as const) {
				const l = layoutTable(tree(T), ["r"], o({ kids, size, gap: 20 }));
				const [a, b] = ["a", "b"].map((id) => {
					const f = l.frames.get(id)!;
					const at = l.placed.get(id)!;
					return { from: at.y + at.f * f.y, to: at.y + at.f * (f.y + f.h) };
				});
				expect(b!.from - a!.to).toBeGreaterThan(2);
			}
	});
	it("cell lines are thicker than the cards' borders, a family's outline than both", () => {
		const w = withBorders(TABLE_DEFAULTS, 8);
		expect(w.line).toBeGreaterThan(8);
		expect(w.family).toBeGreaterThan(w.line);
		expect(withBorders({ ...TABLE_DEFAULTS, over: false }, 8).line).toBe(TABLE_DEFAULTS.line);
		expect(withBorders({ ...TABLE_DEFAULTS, look: "cell" }, 8).line).toBe(TABLE_DEFAULTS.line);
	});
	it("children's cells add up to their mother's height, at every level", () => {
		for (const align of [false, true])
			for (const size of ["fit", "real"] as const) {
				const c = all(layoutTable(tree(T, { a2: [300, 200] }), ["r"], o({ align, size })));
				for (const [m, kids] of Object.entries(T)) {
					expect(kids.reduce((s, k) => s + c.get(k)!.h, 0)).toBeCloseTo(c.get(m)!.h, 6);
					expect(c.get(kids[0]!)!.y).toBeCloseTo(c.get(m)!.y, 6);
					for (const k of kids) expect(c.get(k)!.x).toBeCloseTo(c.get(m)!.x + c.get(m)!.w, 6);
				}
			}
	});
	it("rows with the mother's name: room for it above her children, who still end with her cell", () => {
		for (const size of ["fit", "real"] as const) {
			const l = layoutTable(tree(T), ["r"], o({ names: true, size }));
			const c = all(l);
			for (const [m, kids] of Object.entries(T)) {
				const f = l.frames.get(m)!;
				expect(f.title).toBeCloseTo(titleRoom(o({})) * f.f, 6);
				const s = c.get(m)!.s;
				expect(c.get(kids[0]!)!.y - c.get(m)!.y).toBeCloseTo(f.title * s, 6);
				const last = c.get(kids.at(-1)!)!;
				expect(last.y + last.h).toBeCloseTo(c.get(m)!.y + c.get(m)!.h, 6);
			}
		}
	});
	it("fitted cards get smaller, real ones keep their size and the mother's cell grows", () => {
		const fit = all(layoutTable(tree(T), ["r"], o({})));
		expect(fit.get("r")!.h).toBe(60 + 36);
		expect(fit.get("a")!.s).toBeCloseTo(1 / 3);
		expect(fit.get("b1")!.s).toBeCloseTo(1 / 12);
		const real = all(layoutTable(tree(T), ["r"], o({ size: "real" })));
		expect([...real.values()].every((c) => c.s === 1)).toBe(true);
		expect(real.get("r")!.h).toBe(8 * 96);
	});
	it("a card never gets bigger than its mother, and its cell takes the room left", () => {
		const c = all(layoutTable(tree({ r: ["a"] }, { r: [200, 400] }), ["r"], o({})));
		expect(c.get("a")!.s).toBe(1);
		expect(c.get("a")!.h).toBe(436);
	});
	it("compact cells are no taller than their cards need, and stand in the middle of their mother's height", () => {
		for (const kids of ["rows", "grid"] as const) {
			const t = tree({ r: ["a", "b"] }, { r: [200, 900] });
			const wide = all(layoutTable(t, ["r"], o({ kids })));
			const l = layoutTable(t, ["r"], o({ kids, compact: true }));
			const c = all(l);
			expect(c.get("a")!.h).toBeLessThan(wide.get("a")!.h / 2);
			expect(c.get("a")!.h).toBeGreaterThanOrEqual(60);
			expect(c.get("a")!.w).toBeLessThan(wide.get("a")!.w);
			const f = l.frames.get("r")!;
			if (kids === "rows") expect((f.y + f.h / 2 - f.span.from) / (f.span.to - f.span.from)).toBeCloseTo(0.5, 6);
		}
	});
	it("options kept before the new limits: the old room between families becomes the new one, one set by hand stays", () => {
		expect(readTableOptions({ gap: 14 }).gap).toBe(TABLE_DEFAULTS.gap);
		expect(readTableOptions({ gap: 14, tint: true }).gap).toBe(14);
		expect(readTableOptions({ gap: 20 }).gap).toBe(20);
	});
	it("lined up columns start at the same place, however small their cells", () => {
		const c = all(layoutTable(tree({ ...T, a1: ["p"], b1: ["q"] }, { b1: [900, 60] }), ["r"], o({ align: true })));
		expect(c.get("p")!.x).toBeCloseTo(c.get("q")!.x, 6);
	});
	it("mothers of one column are numbered in turn", () => {
		const l = layoutTable(tree(T), ["r"], o({}));
		expect(l.cells.get("a1")!.mother).toBe(0);
		expect(l.cells.get("b1")!.mother).toBe(1);
	});
	it("as grids: titled, as tall as the grid before, no cell over another", () => {
		for (const size of ["fit", "real"] as const) {
			const l = layoutTable(tree(T), ["r"], o({ kids: "grid", size }), (_id, kids) => ({ dir: "row", items: [kids[0]!, { dir: "col", items: kids.slice(1), group: { id: "g", color: null } }] }));
			expect([...l.placed.keys()].sort()).toEqual([...tree(T).keys()].sort());
			expect([...l.frames.values()].every((f) => f.title > 0)).toBe(true);
			const c = [...all(l).values()];
			for (const a of c) for (const b of c) if (a !== b) expect(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1e-6).toBe(false);
			// The grids of a and b (in their units) together are as tall as the grid they come from.
			const h = (id: string) => l.frames.get(id)!.h * l.placed.get(id)!.f;
			expect(h("a") + h("b")).toBeCloseTo(l.frames.get("r")!.h, 6);
		}
	});
	it("rows: a group's cards stand together, its outline round them and its sub-group's inside it", () => {
		const l = layoutTable(tree({ r: ["a", "b", "c", "d"] }), ["r"], o({ size: "real" }), () => ({ dir: "col", items: ["b", { dir: "col", group: { id: "g", color: null }, items: ["a", { dir: "col", group: { id: "s", color: null }, items: ["c", "d"] }] }] }));
		expect(l.placed.get("r")!.kids).toEqual(["b", "a", "c", "d"]);
		const [g, s] = l.frames.get("r")!.groups;
		expect([g!.of.id, g!.depth, s!.of.id, s!.depth]).toEqual(["g", 0, "s", 1]);
		const a = all(l).get("a")!;
		const top = a.y - l.placed.get("r")!.y;
		expect(g!.y > top && s!.y > top + a.h && s!.y + s!.h < g!.y + g!.h && s!.x > g!.x).toBe(true);
	});
	it("hundreds of levels, a loop and several trees are laid out", () => {
		const deep: Record<string, string[]> = {};
		for (let i = 0; i < 300; i++) deep[`n${i}`] = [`n${i + 1}`, `m${i}`];
		const l = layoutTable(tree({ ...deep, z: ["w"], w: ["z"] }), ["n0", "z"], o({}));
		expect(l.placed.size).toBe(603);
		expect([...l.placed.values()].every((p) => [p.x, p.y, p.f, p.sub.maxX].every(Number.isFinite) && p.f > 0)).toBe(true);
	});
	it("kept options are read back whole", () => {
		expect(readTableOptions(null)).toEqual(TABLE_DEFAULTS);
		expect(readTableOptions({ size: "real", line: 99, palette: "no" })).toEqual({ ...TABLE_DEFAULTS, size: "real", line: 10 });
	});
	it("grid and list: the cards with children once more in their mother's cell, each as tall as her children's cell beside it", () => {
		const D = { ...T, a: ["a1", "a2", "a3", "a4"], a1: ["p", "q"], a3: ["s", "t", "u"], c: ["c1"] };
		for (const size of ["fit", "real"] as const)
			for (const compact of [false, true]) {
				const l = layoutTable(tree(D, { a: [300, 200] }), ["r"], o({ kids: "both", size, compact, gap: 20, names: true }));
				for (const [m, kids] of Object.entries(D)) {
					const f = l.frames.get(m)!;
					const deep = kids.filter((k) => k in D);
					expect((f.strip?.slots ?? []).map((s) => s.id)).toEqual(deep);
					if (!f.strip) continue;
					const { bar, slots } = f.strip;
					// One cell: bar and list inside its frame, below the title, past every cell of the grid.
					expect(bar.y).toBeCloseTo(f.y + f.title, 6);
					for (const k of kids) {
						const p = l.placed.get(k)!;
						const c = l.cells.get(k)!;
						expect(p.x + p.f * (c.x + c.w)).toBeLessThanOrEqual(bar.x + 1e-6);
					}
					let y = bar.y;
					for (const s of slots) {
						expect(s.y).toBeCloseTo(y, 6);
						y += s.h;
						expect(s.x + s.w).toBeCloseTo(f.x + f.w, 6);
						const p = l.placed.get(s.id)!;
						// The card shown again fits in its place, and is never bigger than in the grid.
						expect(s.at.f).toBeLessThanOrEqual(p.f + 1e-9);
						expect(s.at.x).toBeGreaterThanOrEqual(s.x - 1e-6);
						expect(s.at.y).toBeGreaterThanOrEqual(s.y - 1e-6);
						expect(s.at.x + s.at.f * p.w).toBeLessThanOrEqual(s.x + s.w + 1e-6);
						expect(s.at.y + s.at.f * p.h).toBeLessThanOrEqual(s.y + s.h + 1e-6);
						// Her children's cell starts where hers ends, and stays in her height.
						const kf = l.frames.get(s.id)!;
						expect(p.x + p.f * kf.x).toBeCloseTo(f.x + f.w, 6);
						expect(p.y + p.f * kf.y).toBeGreaterThanOrEqual(s.y - 1e-6);
						expect(p.y + p.f * (kf.y + kf.h)).toBeLessThanOrEqual(s.y + s.h + 1e-6);
						// No card of hers is bigger than she is in the grid.
						expect(l.placed.get(D[s.id as keyof typeof D]![0]!)!.f).toBeLessThanOrEqual(1 + 1e-9);
						if (size === "real") expect(s.at.f).toBeCloseTo(p.f, 9);
					}
					expect(y).toBeLessThanOrEqual(f.y + f.h + 1e-6);
				}
			}
	});
	describe("going down", () => {
		const down = (p: Partial<TableOptions>) => o({ flow: "down", gap: 20, names: true, ...p });
		it("children under their mother, side by side, as wide together as she is; their title over them", () => {
			for (const align of [false, true])
				for (const size of ["fit", "real"] as const) {
					const l = layoutTable(tree(T, { a2: [300, 200] }), ["r"], down({ align, size, gap: 0 }));
					const c = all(l);
					for (const [m, kids] of Object.entries(T)) {
						const [me, first] = [c.get(m)!, c.get(kids[0]!)!];
						const f = l.frames.get(m)!;
						expect(kids.reduce((s, k) => s + c.get(k)!.w, 0)).toBeCloseTo(me.w, 6);
						expect(first.x).toBeCloseTo(me.x, 6);
						expect(f.title).toBeCloseTo(titleRoom(o({})) * f.f, 6);
						const title = l.placed.get(m)!.y + f.y + f.title;
						expect(first.y).toBeGreaterThanOrEqual(me.y + me.h + f.title * me.s - 1e-6);
						if (m === "r") expect(first.y).toBeCloseTo(title, 6);
						for (const k of kids) expect(c.get(k)!.y).toBeCloseTo(first.y, 6);
					}
					// Lined up: every level starts at one height.
					if (align) expect(c.get("a1")!.y).toBeCloseTo(c.get("b1")!.y, 6);
				}
		});
		it("in all three ways no cell is over another, a title or the list, and every card is in its cell", () => {
			for (const kids of ["rows", "grid", "both"] as const)
				for (const size of ["fit", "real"] as const)
					for (const compact of [false, true]) {
						const l = layoutTable(tree(T, { a: [300, 200] }), ["r"], down({ kids, size, compact }));
						const c = all(l);
						const root = (id: string, r: { x: number; y: number; w: number; h: number }) => {
							const cell = c.get(id)!;
							const own = l.cells.get(id)!;
							return { x: cell.x + cell.s * (r.x - own.x), y: cell.y + cell.s * (r.y - own.y), w: cell.s * r.w, h: cell.s * r.h };
						};
						const boxes = [...c.values()].map((r) => ({ ...r }));
						for (const [id, f] of l.frames) {
							boxes.push({ ...root(id, { ...f, h: f.title }), s: 1 });
							for (const slot of f.strip?.slots ?? []) {
								boxes.push({ ...root(id, slot), s: 1 });
								// Her children's cell right under her place in the list, and no wider.
								const [mine, kf] = [root(id, slot), root(slot.id, l.frames.get(slot.id)!)];
								expect(kf.y).toBeCloseTo(mine.y + mine.h, 6);
								expect(kf.x).toBeGreaterThanOrEqual(mine.x - 1e-6);
								expect(kf.x + kf.w).toBeLessThanOrEqual(mine.x + mine.w + 1e-6);
							}
						}
						for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) expect(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1e-6).toBe(false);
						for (const [id, cell] of l.cells) {
							const p = l.placed.get(id)!;
							expect(cell.x <= 0 && cell.y <= 0 && cell.x + cell.w >= p.w - 1e-6 && cell.y + cell.h >= p.h - 1e-6).toBe(true);
						}
					}
		});
		it("a grid keeps its rows as rows", () => {
			const l = layoutTable(tree(T), ["r"], down({ kids: "grid" }));
			const c = all(l);
			expect(c.get("b1")!.y).toBeCloseTo(c.get("b3")!.y, 6);
			expect(c.get("b2")!.x).toBeGreaterThan(c.get("b1")!.x);
			expect(c.get("b4")!.y).toBeGreaterThan(c.get("b1")!.y);
		});
	});
});

describe("one family as a grid, in a table of rows", () => {
	it("what is under a card of the grid keeps its size and its place across", () => {
		for (const flow of ["right", "down"] as const)
			for (const size of ["fit", "real"] as const) {
				const [rows, one] = [new Set<string>(), new Set(["b"])].map((s) => all(layoutTable(tree(T), ["r"], o({ flow, size }), () => null, s)));
				const [at, len] = flow === "down" ? (["x", "w"] as const) : (["y", "h"] as const);
				for (const id of ["r", "a", "b"]) expect(one!.get(id)).toEqual(rows!.get(id));
				for (const kid of T.b)
					for (const k of (T as Record<string, string[]>)[kid] ?? []) {
						expect(one!.get(k)![at]).toBeCloseTo(rows!.get(k)![at], 6);
						expect(one!.get(k)![len]).toBeCloseTo(rows!.get(k)![len], 6);
					}
			}
	});
	it("the strength of a color goes from nothing to full, always up, and starts as it was", () => {
		expect(strengthOf(0.22, 0.3)).toBeCloseTo(0.3, 9);
		expect([strengthOf(0, 0.3), strengthOf(1, 0.3)]).toEqual([0, 1]);
		for (let v = 0; v < 1; v += 0.05) expect(strengthOf(v + 0.05, 0.45)).toBeGreaterThan(strengthOf(v, 0.45));
	});
});
