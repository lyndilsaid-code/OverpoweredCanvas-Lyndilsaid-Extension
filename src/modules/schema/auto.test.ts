import { describe, expect, it } from "vitest";
import { levelAt, besideAt, adaptBars, applyDrop, groupCards, subSection, boxRect, dropOptions, hoverAt, placeSymbol, placementProblems, routeBar, moveSegment, moveVertex, type AutoCard, type AutoState, type DropOption } from "./auto";
import { interpret } from "./interpret";
import { inside, rectPoly } from "./geometry";
import type { SchemaBox, SchemaItem, SchemaShape } from "./model";

const G = 20;
let n = 0;
const state = (cards: AutoCard[], shapes: SchemaShape[] = []): AutoState => ({ cards, shapes, gap: G, newId: () => `s${++n}` });
const card = (id: string, x: number, y: number, w = 100, h = 50): AutoCard => ({ id, x, y, w, h });
const box = (id: string, x: number, y: number, w: number, h: number): SchemaBox => ({ id, kind: "box", form: "rect", pts: rectPoly({ x, y, w, h }) });

/** The state after a drop, with the dropped and moved cards at their new places. */
function after(s: AutoState, moving: string[], opt: DropOption) {
	const r = applyDrop(s, moving, opt);
	if (!r) throw new Error("no result");
	const cards = s.cards.map((c) => ({ ...c, ...(r.moves.get(c.id) ?? {}) }));
	expect(placementProblems(r.moves, cards, 0.5)).toEqual([]);
	return { cards, shapes: r.shapes, r };
}
const outline = (cards: AutoCard[], shapes: SchemaShape[]) => {
	const show = (items: SchemaItem[]): unknown[] => items.map((i) => (i.children.length ? [i.text, show(i.children)] : i.text));
	return show(interpret({ cards: cards.map((c) => ({ ...c, text: c.id })), shapes }));
};

describe("schema automatic drops (15 Dec 21:00)", () => {
	const M = card("M", 600, 600);

	it("sibling right: beside the card, the next card makes room, read in that order", () => {
		const s = state([card("A", 0, 0), card("B", 140, 0), M]);
		const { cards, shapes } = after(s, ["M"], { kind: "sibling", side: "right", target: "A" });
		expect(cards.find((c) => c.id === "M")).toMatchObject({ x: 120, y: 0 });
		expect(cards.find((c) => c.id === "B")!.x).toBe(260);
		expect(outline(cards, shapes)).toEqual(["A", "M", "B"]);
	});

	it("a card far off on the same row stays put (only what is in the way moves)", () => {
		for (const opt of [{ kind: "sibling", side: "right", target: "A" }, { kind: "group", target: "A" }, { kind: "child", side: "right", target: "A" }] as DropOption[]) {
			const s = state([card("A", 0, 0), card("C", 450, 0), M]);
			const { cards } = after(s, ["M"], opt);
			expect(cards.find((c) => c.id === "C")!.x).toBe(450);
		}
	});

	it("sibling left and above take the target's place; the target moves on", () => {
		const s = state([card("A", 0, 0), M]);
		const l = after(s, ["M"], { kind: "sibling", side: "left", target: "A" });
		expect(l.cards.find((c) => c.id === "M")).toMatchObject({ x: 0, y: 0 });
		expect(outline(l.cards, l.shapes)).toEqual(["M", "A"]);
		const t = after(s, ["M"], { kind: "sibling", side: "top", target: "A" });
		expect(outline(t.cards, t.shapes)).toEqual(["M", "A"]);
	});

	it("child below: an arrow from the card, the dropped card under it", () => {
		const s = state([card("A", 0, 0), card("B", 0, 80), M]);
		const { cards, shapes } = after(s, ["M"], { kind: "child", side: "bottom", target: "A" });
		expect(shapes.some((x) => x.kind === "conseq" && x.form === "arrow")).toBe(true);
		const m = cards.find((c) => c.id === "M")!;
		expect(m.y).toBeGreaterThan(50);
		expect(cards.find((c) => c.id === "B")!.y).toBeGreaterThan(m.y + m.h);
		expect(outline(cards, shapes)).toEqual([["A", ["M"]], "B"]);
	});

	it("child right: arrow to the right, children of that card", () => {
		const s = state([card("A", 0, 0), M]);
		const { cards, shapes } = after(s, ["M"], { kind: "child", side: "right", target: "A" });
		expect(outline(cards, shapes)).toEqual([["A", ["M"]]]);
	});

	it("group with this: the first box, round both cards, nothing under it", () => {
		const s = state([card("A", 0, 0), card("B", 130, 0), M]);
		const { cards, shapes } = after(s, ["M"], { kind: "group", target: "A" });
		const at = (id: string) => cards.find((x) => x.id === id)!;
		expect(at("M").y).toBeGreaterThanOrEqual(at("A").y + at("A").h);
		const b = shapes.find((x): x is SchemaBox => x.kind === "box")!;
		expect(b).toBeTruthy();
		for (const id of ["A", "M"]) {
			const c = cards.find((x) => x.id === id)!;
			expect(inside(b.pts, { x: c.x + c.w / 2, y: c.y + c.h / 2 })).toBe(true);
		}
		const bb = cards.find((x) => x.id === "B")!;
		expect(inside(b.pts, { x: bb.x + 50, y: bb.y + 25 })).toBe(false);
		expect(bb.x).toBeGreaterThanOrEqual(boxRect(b).x + boxRect(b).w);
	});

	it("group inside a box: a sub-group between level-2 bars from the box's borders, order kept", () => {
		const s = state([card("A", 20, 20), card("B", 140, 20), card("C", 260, 20), card("D", 20, 100), M], [box("X", 0, 0, 380, 170)]);
		const { cards, shapes } = after(s, ["M"], { kind: "group", target: "B" });
		const X = boxRect(shapes.find((x): x is SchemaBox => x.kind === "box" && x.id === "X")!);
		const bars = shapes.filter((x) => x.kind === "bar");
		expect(bars.length).toBe(2);
		for (const b of bars) {
			expect(b.kind === "bar" && b.look).toBe("auto");
			expect(b.kind === "bar" && b.tags?.[0]?.level).toBe(2);
			const xs = b.pts.map((p) => p.x);
			expect(Math.min(...xs)).toBeCloseTo(X.x);
			expect(Math.max(...xs)).toBeCloseTo(X.x + X.w);
		}
		expect(shapes.filter((x) => x.kind === "box").length).toBe(1);
		for (const c of cards.filter((c) => c.id !== "M" || true)) {
			expect(c.x + c.w).toBeLessThanOrEqual(X.x + X.w);
			expect(c.y + c.h).toBeLessThanOrEqual(X.y + X.h);
		}
		const o = JSON.stringify(outline(cards, shapes));
		for (const [a, b] of [["A", "B"], ["B", "M"], ["M", "C"], ["C", "D"]]) expect(o.indexOf(`"${a}"`)).toBeLessThan(o.indexOf(`"${b}"`));
		console.log(o);
	});

	it("card from one box dropped on a card of another: joins it as a sub-group", () => {
		const s = state([card("A", 20, 20), card("B", 20, 100), card("M", 420, 20)], [box("X", 0, 0, 140, 170), box("Y", 400, 0, 140, 90)]);
		const { cards, shapes } = after(s, ["M"], { kind: "group", target: "B" });
		const X = shapes.find((x): x is SchemaBox => x.kind === "box" && x.id === "X")!;
		const m = cards.find((c) => c.id === "M")!;
		expect(inside(X.pts, { x: m.x + m.w / 2, y: m.y + m.h / 2 })).toBe(true);
		expect(shapes.filter((x) => x.kind === "bar").length).toBe(1);
		console.log(JSON.stringify(outline(cards, shapes)));
	});

	it("title of a box: in a tab on its top border (16 Dec), heading of what it holds", () => {
		const s = state([card("A", 20, 20), card("B", 140, 20), M], [box("X", 0, 0, 260, 90)]);
		const { cards, shapes } = after(s, ["M"], { kind: "title", box: "X" });
		const m = cards.find((c) => c.id === "M")!;
		expect(m.y + m.h).toBeLessThanOrEqual(0);
		expect(m.y + m.h).toBeGreaterThan(-G);
		expect(outline(cards, shapes)).toEqual([["M", ["A", "B"]]]);
	});

	for (const side of ["left", "right", "top", "bottom"] as const) {
		it(`new section on the ${side}: the box grows, a bar sets it apart, nothing inside moves`, () => {
			const s = state([card("A", 20, 20), card("B", 140, 20), M], [box("X", 0, 0, 260, 90)]);
			const { cards, shapes } = after(s, ["M"], { kind: "section", side, box: "X" });
			const X = shapes.find((x): x is SchemaBox => x.kind === "box" && x.id === "X")!;
			const m = cards.find((c) => c.id === "M")!;
			expect(inside(X.pts, { x: m.x + m.w / 2, y: m.y + m.h / 2 })).toBe(true);
			expect(cards.find((c) => c.id === "A")).toMatchObject({ x: 20, y: 20 });
			expect(shapes.filter((x) => x.kind === "bar").length).toBe(1);
			const o = outline(cards, shapes);
			expect(JSON.stringify(o)).toContain("M");
			expect(side === "left" || side === "top" ? o[0] : o[o.length - 1]).toBe("M");
		});
	}

	for (const side of ["left", "right", "top", "bottom"] as const) {
		it(`child box on the ${side}: a new box with the card and a link from the box`, () => {
			const s = state([card("A", 20, 20), M], [box("X", 0, 0, 140, 90)]);
			const { cards, shapes } = after(s, ["M"], { kind: "childBox", side, box: "X" });
			const nb = shapes.find((x): x is SchemaBox => x.kind === "box" && x.id !== "X")!;
			const m = cards.find((c) => c.id === "M")!;
			expect(inside(nb.pts, { x: m.x + m.w / 2, y: m.y + m.h / 2 })).toBe(true);
			expect(shapes.some((x) => x.kind === "link" && x.from === "X" && x.to.includes(nb.id))).toBe(true);
		});
	}

	it("a new box takes the nearest free spot like a mind map (15 Dec 21:00): what is there stays", () => {
		const s = state([card("A", 20, 20), card("C", 200, 20), M], [box("X", 0, 0, 140, 90), box("Y", 180, 0, 140, 90)]);
		const { cards, shapes } = after(s, ["M"], { kind: "siblingBox", side: "right", box: "X" });
		const Y = boxRect(shapes.find((x): x is SchemaBox => x.kind === "box" && x.id === "Y")!);
		expect(Y).toMatchObject({ x: 180, y: 0 });
		expect(cards.find((c) => c.id === "C")).toMatchObject({ x: 200, y: 20 });
		const nb = boxRect(shapes.filter((x): x is SchemaBox => x.kind === "box").find((x) => x.id !== "X" && x.id !== "Y")!);
		const m = cards.find((c) => c.id === "M")!;
		expect(inside(rectPoly(nb), { x: m.x + m.w / 2, y: m.y + m.h / 2 })).toBe(true);
		// Beside X's right, slid along it past Y.
		expect(nb.x).toBeGreaterThan(140);
		expect(nb.y >= 90 || nb.y + nb.h <= 0).toBe(true);
	});

	it("random drops never leave a card on another and keep cards in their box", () => {
		let seed = 7;
		const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
		for (let round = 0; round < 60; round++) {
			const cards: AutoCard[] = [];
			for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) cards.push(card(`c${r}${c}`, 20 + c * 120, 20 + r * 70));
			cards.push(card("M", 900, 900));
			const s = state(cards, [box("X", 0, 0, 380, 160)]);
			const targets = cards.filter((c) => c.id !== "M");
			const t = targets[Math.floor(rnd() * targets.length)]!;
			const opts = dropOptions(s, { card: t.id }).concat(dropOptions(s, { box: "X", side: (["left", "right", "top", "bottom"] as const)[Math.floor(rnd() * 4)]! }));
			const opt = opts[Math.floor(rnd() * opts.length)]!;
			const { cards: out, shapes } = after(s, ["M"], opt);
			const X = shapes.find((x): x is SchemaBox => x.kind === "box" && x.id === "X")!;
			for (const c of out) if (c.id !== "M") expect(inside(X.pts, { x: c.x + c.w / 2, y: c.y + c.h / 2 }), `${JSON.stringify(opt)} ${c.id}`).toBe(true);
		}
	});

	it("hover: a card under the point, else the nearest border of a box", () => {
		const s = state([card("A", 20, 20)], [box("X", 0, 0, 200, 100)]);
		expect(hoverAt(s, new Set(), { x: 50, y: 40 }, 10)).toEqual({ card: "A" });
		expect(hoverAt(s, new Set(), { x: 198, y: 60 }, 10)).toEqual({ box: "X", side: "right" });
		expect(hoverAt(s, new Set(), { x: 100, y: -5 }, 10)).toEqual({ box: "X", side: "top" });
	});
});

describe("schema symbols placed from the palette", () => {
	it("a full bar between two rows runs from border to border", () => {
		const s = state([card("A", 20, 20), card("B", 140, 20), card("C", 20, 120), card("D", 140, 120)], [box("X", 0, 0, 260, 190)]);
		const bar = placeSymbol(s, "bar", { x: 130, y: 95 }, [])!;
		expect(bar.kind).toBe("bar");
		if (bar.kind !== "bar") return;
		expect(bar.pts[0]!.x).toBeCloseTo(0);
		expect(bar.pts[bar.pts.length - 1]!.x).toBeCloseTo(260);
		const o = outline(s.cards as AutoCard[], [...s.shapes, bar]);
		expect(JSON.stringify(o)).toContain("A");
	});

	it("a bar steps round cards that are not lined up (zig-zag)", () => {
		// A row whose second card is lower than the first: the bar goes down where it must.
		const cards = [card("A", 0, 0), card("B", 120, 60), card("C", 0, 120), card("D", 120, 200)];
		const pts = routeBar(cards, { x: 50, y: 100 }, true, 20);
		expect(pts.length).toBeGreaterThan(2);
		for (let i = 1; i < pts.length; i++) expect(pts[i]!.x === pts[i - 1]!.x || pts[i]!.y === pts[i - 1]!.y).toBe(true);
		// Every card above stays above, every card below stays below.
		const yAt = (x: number) => {
			for (let i = 1; i < pts.length; i++) if (pts[i]!.y === pts[i - 1]!.y && Math.min(pts[i]!.x, pts[i - 1]!.x) <= x && Math.max(pts[i]!.x, pts[i - 1]!.x) >= x) return pts[i]!.y;
			return NaN;
		};
		expect(yAt(50)).toBeGreaterThan(50);
		expect(yAt(50)).toBeLessThan(120);
		expect(yAt(170)).toBeGreaterThan(110);
		expect(yAt(170)).toBeLessThan(200);
	});

	it("a bar with the + preset gives its section a heading level", () => {
		const s = state([card("A", 20, 20), card("C", 20, 120)], [box("X", 0, 0, 160, 190)]);
		const bar = placeSymbol(s, "bar", { x: 70, y: 95 }, [], { id: "p1", name: "+", color: "#8b5cf6", width: 4, level: 1 })!;
		expect(bar.kind === "bar" && bar.tags?.[0]?.level).toBe(1);
		expect(bar.kind === "bar" && bar.color).toBe("#8b5cf6");
	});

	it("dots, arrow, bar with arrow and brace fit the gap between cards", () => {
		const s = state([card("A", 0, 0), card("B", 0, 120)]);
		for (const k of ["dots", "arrow", "conseq", "brace", "bracket"] as const) expect(placeSymbol(s, k, { x: 50, y: 85 }, [])).toBeTruthy();
		const arrow = placeSymbol(s, "arrow", { x: 50, y: 85 }, [])!;
		const o = outline(s.cards as AutoCard[], [arrow]);
		expect(o).toEqual([["A", ["B"]]]);
	});

	it("dragging a run makes right-angled steps, ends stay put", () => {
		const bar: SchemaShape = { id: "b", kind: "bar", pts: [{ x: 0, y: 0 }, { x: 100, y: 0 }] };
		const bent = moveSegment(bar, 0, { x: 50, y: 30 });
		if (bent.kind !== "bar") throw new Error();
		expect(bent.pts[0]).toEqual({ x: 0, y: 0 });
		expect(bent.pts[bent.pts.length - 1]).toEqual({ x: 100, y: 0 });
		for (let i = 1; i < bent.pts.length; i++) expect(bent.pts[i]!.x === bent.pts[i - 1]!.x || bent.pts[i]!.y === bent.pts[i - 1]!.y).toBe(true);
		const moved = moveVertex(bent, 1, { x: 20, y: 30 });
		if (moved.kind !== "bar") throw new Error();
		for (let i = 1; i < moved.pts.length; i++) expect(moved.pts[i]!.x === moved.pts[i - 1]!.x || moved.pts[i]!.y === moved.pts[i - 1]!.y).toBe(true);
	});

	it("bars follow the cards: a card put on a bar gets a right-angle step round it, on the side its middle is", () => {
		const bar = { id: "b", kind: "bar", pts: [{ x: 0, y: 100 }, { x: 400, y: 100 }], tags: [{ level: 1, at: { x: 200, y: 114 } }] } as SchemaShape;
		const hits = (pts: { x: number; y: number }[], c: AutoCard) => pts.some((q, i) => i > 0 && Math.max(q.y, pts[i - 1]!.y) > c.y + 1 && Math.min(q.y, pts[i - 1]!.y) < c.y + c.h - 1 && Math.max(q.x, pts[i - 1]!.x) > c.x + 1 && Math.min(q.x, pts[i - 1]!.x) < c.x + c.w - 1);
		for (const [cy, below] of [[80, true], [60, false]] as const) {
			const cards = [card("A", 20, 20), card("B", 20, 130), card("C", 200, cy)];
			const next = adaptBars(cards, [bar], G)!;
			expect(next).toBeTruthy();
			const pts = next[0]!.kind === "bar" ? next[0]!.pts : [];
			expect(pts[0]!.x).toBe(0);
			expect(pts[pts.length - 1]!.x).toBe(400);
			for (const c of cards) expect(hits(pts, c)).toBe(false);
			for (let i = 1; i < pts.length; i++) expect(pts[i]!.x === pts[i - 1]!.x || pts[i]!.y === pts[i - 1]!.y).toBe(true);
			const run = pts.find((q, i) => i > 0 && q.y === pts[i - 1]!.y && Math.min(q.x, pts[i - 1]!.x) <= 250 && Math.max(q.x, pts[i - 1]!.x) >= 250)!;
			if (below) expect(run.y).toBeLessThanOrEqual(cy);
			else expect(run.y).toBeGreaterThanOrEqual(cy + 50);
		}
		expect(adaptBars([card("A", 20, 20)], [bar], G)).toBeNull();
	});

	it("Group on a selection: side by side in reading order, one box, same level", () => {
		const s = state([card("C", 300, 300), card("A", 0, 0), card("B", 500, 120), card("Z", 900, 600)]);
		const r = groupCards(s, ["C", "A", "B"])!;
		const cards = s.cards.map((c) => ({ ...c, ...(r.moves.get(c.id) ?? {}) }));
		expect(placementProblems(r.moves, cards, 0.5)).toEqual([]);
		const get = (id: string) => cards.find((c) => c.id === id)!;
		expect(get("A")).toMatchObject({ x: 0, y: 0 });
		expect(get("B").y).toBe(0);
		expect(get("C").y).toBe(0);
		expect(get("B").x).toBeGreaterThan(get("A").x + 100);
		expect(get("C").x).toBeGreaterThan(get("B").x + 100);
		expect(r.shapes.filter((x) => x.kind === "box").length).toBe(1);
		expect(outline(cards, r.shapes)).toEqual(["A", "B", "C", "Z"]);
	});
});

describe("schema titles, sections and standard indicators (16 Dec)", () => {
	const M = card("M", 900, 900);
	const bar = (id: string, y: number, x0: number, x1: number, level?: number): SchemaShape => ({ id, kind: "bar", pts: [{ x: x0, y }, { x: x1, y }], ...(level ? { tags: [{ level, at: { x: x0 + 20, y: y + 10 } }] } : {}) }) as SchemaShape;

	it("standard indicators: beside the card on four sides, no box and no arrow", () => {
		const s = state([card("A", 0, 0), M]);
		const opts = dropOptions(s, { card: "A" }, new Set(["M"]), "standard");
		expect(opts.map((o) => o.kind)).toEqual(["beside", "beside", "beside", "beside"]);
		const { cards, shapes } = after(s, ["M"], { kind: "beside", side: "right", target: "A" });
		expect(cards.find((c) => c.id === "M")).toMatchObject({ x: 120, y: 0 });
		expect(shapes.length).toBe(0);
	});

	it("title of a box: the card sits in a tab on the top border, at its left, and heads the box", () => {
		const s = state([card("A", 20, 20), card("B", 140, 20), M], [box("X", 0, 0, 260, 90)]);
		expect(dropOptions(s, { box: "X", sections: [{ x: 0, y: 0, w: 260, h: 90 }] }, new Set(["M"])).map((o) => o.kind)).toEqual(["into", "title"]);
		const { cards, shapes } = after(s, ["M"], { kind: "title", box: "X" });
		const m = cards.find((c) => c.id === "M")!;
		const b = boxRect(shapes.find((x): x is SchemaBox => x.kind === "box")!);
		expect(m.y + m.h).toBeLessThanOrEqual(b.y);
		expect(m.x).toBeGreaterThanOrEqual(b.x);
		expect(m.x).toBeLessThan(b.x + G);
		expect(shapes.some((x) => x.kind === "head" && x.frame === "tab" && x.card === "M")).toBe(true);
		expect(outline(cards, shapes)).toEqual([["M", ["A", "B"]]]);
	});

	it("near a line inside a box: into the section above or below it, or as its title", () => {
		const shapes = [box("X", 0, 0, 260, 200), bar("L", 100, 0, 260)];
		const s = state([card("A", 20, 20), card("B", 20, 120), M], shapes);
		const h = hoverAt(s, new Set(["M"]), { x: 200, y: 102 }, 10);
		expect(h && "sections" in h && h.sections.length).toBe(2);
		const opts = dropOptions(s, h!, new Set(["M"]));
		expect(opts.map((o) => o.kind)).toEqual(["into", "title", "into", "secTitle"]);
		// Below the line: after B, in its row.
		const below = after(s, ["M"], opts[2]!);
		expect(below.cards.find((c) => c.id === "M")).toMatchObject({ x: 140, y: 120 });
		expect(outline(below.cards, below.shapes)).toEqual(["A", "B", "M"]);
		// Title of the section below the line: framed in its corner, B under it.
		const t = after(s, ["M"], opts[3]!);
		const m = t.cards.find((c) => c.id === "M")!;
		expect(m.y).toBeGreaterThan(100);
		expect(t.cards.find((c) => c.id === "B")!.y).toBeGreaterThan(m.y + m.h);
		expect(t.shapes.some((x) => x.kind === "head" && x.frame === "corner" && x.card === "M")).toBe(true);
		expect(outline(t.cards, t.shapes)).toEqual(["A", ["M", ["B"]]]);
	});

	it("inside a box away from lines: into its section, after the last card", () => {
		const s = state([card("A", 20, 20), M], [box("X", 0, 0, 300, 90)]);
		const h = hoverAt(s, new Set(["M"]), { x: 250, y: 45 }, 10);
		expect(h && "sections" in h && h.sections.length).toBe(1);
		const { cards } = after(s, ["M"], dropOptions(s, h!, new Set(["M"]))[0]!);
		expect(cards.find((c) => c.id === "M")).toMatchObject({ x: 140, y: 20 });
	});
});

describe("levelAt (16 Dec: a section's level is that of the tagged line above it, not below)", () => {
	it("reads the tag of the line above the point", () => {
		const shapes = [box("X", 0, 0, 300, 300), { id: "L", kind: "bar", pts: [{ x: 0, y: 100 }, { x: 300, y: 100 }], tags: [{ level: 2, at: { x: 10, y: 110 } }] } as SchemaShape];
		expect(levelAt(shapes, { x: 50, y: 120 })).toBe(2);
		expect(levelAt(shapes, { x: 50, y: 50 })).toBe(1);
	});
});

describe("standard drops like the grid (16 Dec 15:49)", () => {
	it("reads the side of the card nearest to the point, on it or just next to it", () => {
		const s = state([card("A", 0, 0), card("M", 600, 600)]);
		const mv = new Set(["M"]);
		expect(besideAt(s, mv, { x: 50, y: 45 }, 40)).toEqual({ target: "A", side: "bottom" });
		expect(besideAt(s, mv, { x: 95, y: 25 }, 40)).toEqual({ target: "A", side: "right" });
		expect(besideAt(s, mv, { x: 50, y: 80 }, 40)).toEqual({ target: "A", side: "bottom" });
		expect(besideAt(s, mv, { x: -20, y: 25 }, 40)).toEqual({ target: "A", side: "left" });
		expect(besideAt(s, mv, { x: 50, y: 200 }, 40)).toBeNull();
	});
	it("a card let go under another goes right under it, at the usual distance, no hole", () => {
		const s = state([card("A", 0, 0), card("B", 0, 70), card("M", 600, 600)]);
		const { cards } = after(s, ["M"], { kind: "beside", side: "bottom", target: "A" });
		const m = cards.find((c) => c.id === "M")!;
		const b = cards.find((c) => c.id === "B")!;
		expect(m.x).toBe(0);
		expect(m.y).toBe(50 + G);
		expect(b.y).toBe(m.y + m.h + G);
	});
	it("only cards of the same box count as near", () => {
		const s = state([card("A", 20, 20), card("M", 600, 600)], [box("X", 0, 0, 200, 150)]);
		expect(besideAt(s, new Set(["M"]), { x: 70, y: 175 }, 40)).toBeNull();
		expect(besideAt(s, new Set(["M"]), { x: 70, y: 100 }, 40)).toEqual({ target: "A", side: "bottom" });
	});
	it("into a section next to a card: right under it, not after the last card of the row", () => {
		const s = state([card("A", 20, 20), card("B", 140, 20), card("M", 600, 600)], [box("X", 0, 0, 300, 200)]);
		const { cards } = after(s, ["M"], { kind: "into", box: "X", at: { x: 150, y: 100 }, near: { x: 60, y: 90 } });
		const m = cards.find((c) => c.id === "M")!;
		expect(m.x).toBe(20);
		expect(m.y).toBe(70 + G);
	});
});

describe("a child right beside its card (16 Dec 16:00-16:01)", () => {
	for (const side of ["right", "left", "bottom", "top"] as const)
		it(`${side}: as close as a sibling, a small thin arrow, read as its child, no box`, () => {
			const s = state([card("A", 0, 0), card("M", 600, 600)]);
			const { cards, shapes } = after(s, ["M"], { kind: "child", side, target: "A", tight: true });
			const a = cards.find((c) => c.id === "A")!;
			const m = cards.find((c) => c.id === "M")!;
			const gap = side === "right" ? m.x - a.x - a.w : side === "left" ? a.x - m.x - m.w : side === "bottom" ? m.y - a.y - a.h : a.y - m.y - m.h;
			expect(gap).toBe(G);
			const arrows = shapes.filter((x) => x.kind === "conseq");
			expect(arrows).toHaveLength(1);
			expect((arrows[0] as { thin?: boolean }).thin).toBe(true);
			expect(shapes.some((x) => x.kind === "box")).toBe(false);
			expect(outline(cards, shapes)).toEqual([["A", ["M"]]]);
		});
});

describe("a sub-section round selected cards, nothing moves (16 Dec 15:49)", () => {
	const cards = () => [card("A", 20, 20), card("B", 140, 20), card("C", 260, 20), card("D", 20, 100), card("E", 140, 100)];
	const X = () => box("X", 0, 0, 380, 170);
	it("whole rows: straight lines, the cards stay, the selection one level down", () => {
		const s = state(cards(), [X()]);
		const r = subSection(s, ["D", "E"])!;
		expect(r.moves.size).toBe(0);
		const bars = r.shapes.filter((x) => x.kind === "bar");
		expect(bars).toHaveLength(1);
		expect(levelAt(r.shapes, { x: 70, y: 125 })).toBe(2);
		expect(levelAt(r.shapes, { x: 70, y: 45 })).toBe(1);
		expect(outline([...s.cards], r.shapes)).toEqual(["A", "B", "C", ["D", ["E"]]]);
	});
	it("part of a row: the lines step round the cards at right angles", () => {
		const s = state(cards(), [X()]);
		const r = subSection(s, ["B", "C", "D"])!;
		expect(r.moves.size).toBe(0);
		const bars = r.shapes.filter((x): x is SchemaShape & { pts: { x: number; y: number }[] } => x.kind === "bar");
		expect(bars).toHaveLength(2);
		for (const b of bars) for (let i = 1; i < b.pts.length; i++) expect(b.pts[i]!.x === b.pts[i - 1]!.x || b.pts[i]!.y === b.pts[i - 1]!.y).toBe(true);
		const lv = (id: string) => {
			const c = s.cards.find((x) => x.id === id)!;
			return levelAt(r.shapes, { x: c.x + c.w / 2, y: c.y + c.h / 2 });
		};
		expect([lv("A"), lv("B"), lv("C"), lv("D"), lv("E")]).toEqual([1, 2, 2, 2, 1]);
		// No line crosses a card.
		for (const b of bars)
			for (const c of s.cards)
				for (let i = 1; i < b.pts.length; i++) {
					const a = b.pts[i - 1]!;
					const z = b.pts[i]!;
					const crosses = Math.min(a.x, z.x) < c.x + c.w && Math.max(a.x, z.x) > c.x && Math.min(a.y, z.y) < c.y + c.h && Math.max(a.y, z.y) > c.y;
					expect(crosses, `${b.id} crosses ${c.id}`).toBe(false);
				}
		expect(outline([...s.cards], r.shapes)).toEqual(["A", ["B", ["C", "D"]], "E"]);
	});
});

describe("standard drops are free like the grid (16 Dec 16:43)", () => {
	const noOverlap = (cards: AutoCard[]) => {
		for (const a of cards) for (const b of cards) if (a !== b) expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${a.id} on ${b.id}`).toBe(false);
	};
	it("three small cards stack beside a tall one, where each is let go, and nothing else moves", () => {
		let s = state([card("T", 0, 0, 100, 240), card("Z", 0, 300), card("a", 600, 600, 100, 60), card("b", 700, 700, 100, 60), card("c", 800, 800, 100, 60)]);
		for (const [id, y] of [["a", 30], ["b", 115], ["c", 188]] as const) {
			const { cards } = after(s, [id], { kind: "beside", side: "right", target: "T", at: { x: 150, y } });
			s = { ...s, cards };
		}
		const at = (id: string) => s.cards.find((c) => c.id === id)!;
		expect(at("T")).toMatchObject({ x: 0, y: 0 });
		expect(at("Z")).toMatchObject({ x: 0, y: 300 });
		for (const id of ["a", "b", "c"]) expect(at(id).x).toBe(120);
		expect(at("a").y).toBe(0);
		expect(at("b").y).toBe(80);
		expect(at("c").y).toBe(160);
		noOverlap([...s.cards]);
	});
	it("left of a card, higher or lower: it stays at the height it was let go", () => {
		const s = state([card("T", 200, 0, 100, 240), card("M", 600, 600)]);
		const { cards } = after(s, ["M"], { kind: "beside", side: "left", target: "T", at: { x: 150, y: 150 } });
		expect(cards.find((c) => c.id === "M")).toMatchObject({ x: 80, y: 125 });
		expect(cards.find((c) => c.id === "T")).toMatchObject({ x: 200, y: 0 });
	});
	it("only what is in the way moves, just enough: no whole rows of the box, no overlaps", () => {
		const s = state([card("L", 0, 0), card("T", 140, 0), card("Far", 0, 200), card("Far2", 400, 200), card("M", 600, 600)], [box("X", -20, -20, 600, 300)]);
		const { cards } = after(s, ["M"], { kind: "beside", side: "left", target: "T", at: { x: 100, y: 25 } });
		const at = (id: string) => cards.find((c) => c.id === id)!;
		expect(at("M")).toMatchObject({ x: 20, y: 0 });
		expect(at("L").x).toBe(-100);
		expect(at("T")).toMatchObject({ x: 140, y: 0 });
		expect(at("Far")).toMatchObject({ x: 0, y: 200 });
		expect(at("Far2")).toMatchObject({ x: 400, y: 200 });
		noOverlap(cards);
	});
	it("a child box of a free card: a new box beside it, linked from the card, read under it", () => {
		const s = state([card("A", 0, 0), card("M", 600, 600)]);
		const { cards, shapes } = after(s, ["M"], { kind: "cardBox", side: "right", target: "A" });
		expect(shapes.some((x) => x.kind === "box")).toBe(true);
		expect(shapes.some((x) => x.kind === "link" && x.from === "A")).toBe(true);
		expect(cards.find((c) => c.id === "A")).toMatchObject({ x: 0, y: 0 });
		expect(outline(cards, shapes)).toEqual([["A", ["M"]]]);
	});
});

describe("symbols of deleted cards go with them (16 Dec 17:08)", () => {
	it("an automatic box with no cards left goes, with its lines; boxes drawn by hand and full ones stay", async () => {
		const { pruneEmpty } = await import("./auto");
		const auto = { ...box("E", 0, 0, 300, 200), fit: true } as SchemaShape;
		const bar = { id: "L", kind: "bar", pts: [{ x: 0, y: 100 }, { x: 300, y: 100 }] } as SchemaShape;
		const full = { ...box("F", 400, 0, 300, 200), fit: true } as SchemaShape;
		const hand = box("H", 800, 0, 100, 100);
		const tab = { id: "T", kind: "head", frame: "tab", box: "E", card: "gone", at: { x: 0, y: -40 } } as SchemaShape;
		const out = pruneEmpty([card("A", 420, 20)], [auto, bar, full, hand, tab])!;
		expect(out.map((s) => s.id).sort()).toEqual(["F", "H"]);
		expect(pruneEmpty([card("A", 420, 20)], [full, hand])).toBeNull();
	});
});
