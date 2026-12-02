import { describe, expect, it } from "vitest";
import { planBoard, GROUP_PAD, type Box } from "./named-board";
import { groupEdges } from "./walk";

const card = (id: string, x: number, y: number, w = 200, h = 60): Box => ({ id, x, y, width: w, height: h, group: false });
const group = (id: string, x: number, y: number, w: number, h: number): Box => ({ id, x, y, width: w, height: h, group: true });

/** Applies a plan to the boxes. */
function apply(all: Box[], plan: Map<string, { x: number; y: number; width: number; height: number }>): Box[] {
	return all.map((b) => ({ ...b, ...(plan.get(b.id) ?? {}) }));
}

const holds = (g: Box, c: Box) => c.x >= g.x && c.y >= g.y && c.x + c.width <= g.x + g.width && c.y + c.height <= g.y + g.height;

describe("planBoard", () => {
	// Parent P, children A, B, C one below the other.
	const P = card("P", 0, 100);
	const A = card("A", 400, 0);
	const B = card("B", 400, 100);
	const C = card("C", 400, 200);
	const edges = [
		{ from: "P", to: "A" },
		{ from: "P", to: "B" },
		{ from: "P", to: "C" },
	];

	it("fits a new name box around its cells and the hierarchy reads P → group → cells", () => {
		const G = group("G", 384, -16, 232, 192);
		const all = [P, A, B, C, G];
		const plan = planBoard(all, new Map([["G", ""], ["A", "G"], ["B", "G"], ["C", ""]]), new Set(["G"]));
		const after = apply(all, plan);
		const g = after.find((b) => b.id === "G")!;
		expect(g).toMatchObject({ x: 400 - GROUP_PAD, y: -GROUP_PAD, width: 200 + 2 * GROUP_PAD, height: 160 + 2 * GROUP_PAD });
		// No card moved.
		expect(plan.has("A") || plan.has("B") || plan.has("C")).toBe(false);
		// C stays under P.
		const tree = groupEdges(
			after.map((b) => ({ ...b })),
			edges,
		);
		expect(tree).toContainEqual({ from: "P", to: "G" });
		expect(tree).toContainEqual({ from: "G", to: "A", inside: true });
		expect(tree).toContainEqual({ from: "G", to: "B", inside: true });
	});

	it("never covers a card that is not in the group: it moves out of the way", () => {
		const G = group("G", 384, -16, 232, 292); // made around A and C, so B is inside too
		const all = [P, A, B, C, G];
		// A and C named together, B between them.
		const plan = planBoard(all, new Map([["G", ""], ["A", "G"], ["C", "G"], ["B", ""]]), new Set(["G"]));
		const after = apply(all, plan);
		const g = after.find((b) => b.id === "G")!;
		const b = after.find((x) => x.id === "B")!;
		expect(holds(g, after.find((x) => x.id === "A")!)).toBe(true);
		expect(holds(g, after.find((x) => x.id === "C")!)).toBe(true);
		const overlaps = g.x < b.x + b.width && b.x < g.x + g.width && g.y < b.y + b.height && b.y < g.y + g.height;
		expect(overlaps).toBe(false);
	});

	it("moves a cell out of the box and another one in", () => {
		const G = group("G", 384, -16, 232, 192); // holds A and B
		const all = [P, A, B, C, G];
		const plan = planBoard(all, new Map([["G", ""], ["A", "G"], ["C", "G"], ["B", ""]]), new Set(["G"]));
		const after = apply(all, plan);
		const g = after.find((x) => x.id === "G")!;
		expect(holds(g, after.find((x) => x.id === "B")!)).toBe(false);
		expect(holds(g, after.find((x) => x.id === "A")!)).toBe(true);
		expect(holds(g, after.find((x) => x.id === "C")!)).toBe(true);
	});

	it("keeps a named sub-group inside its group", () => {
		const G = group("G", 360, -40, 280, 340);
		const S = group("S", 380, 80, 240, 200);
		const all = [P, A, B, C, G, S];
		const want = new Map([["G", ""], ["A", "G"], ["S", "G"], ["B", "S"], ["C", "S"]]);
		const after = apply(all, planBoard(all, want, new Set(["G", "S"])));
		const g = after.find((x) => x.id === "G")!;
		const s = after.find((x) => x.id === "S")!;
		expect(holds(s, after.find((x) => x.id === "B")!)).toBe(true);
		expect(holds(s, after.find((x) => x.id === "C")!)).toBe(true);
		expect(holds(g, s)).toBe(true);
		expect(holds(g, after.find((x) => x.id === "A")!)).toBe(true);
	});

	it("changes nothing when the board already matches", () => {
		const G = group("G", 400 - GROUP_PAD, -GROUP_PAD, 200 + 2 * GROUP_PAD, 160 + 2 * GROUP_PAD);
		const all = [P, A, B, card("C", 400, 300), G];
		expect(planBoard(all, new Map([["G", ""], ["A", "G"], ["B", "G"], ["C", ""]]), new Set(["G"])).size).toBe(0);
	});
});

describe("gridRects", () => {
	it("lays out a named group as the grid shows it, with room for the name of a box inside a box", async () => {
		const { gridRects, GAP, LABEL_ROOM } = await import("./named-board");
		const sizes = new Map(["a", "b", "c"].map((id) => [id, { width: 100, height: 50 }]));
		const r = gridRects({ dir: "row", box: "G", items: ["a", { dir: "col", box: "S", items: ["b", "c"] }] }, sizes, { x: 0, y: 0 });
		expect(r.get("a")).toEqual({ x: GROUP_PAD, y: GROUP_PAD, width: 100, height: 50 });
		const s = r.get("S")!;
		expect(s.x).toBe(GROUP_PAD + 100 + GAP);
		expect(r.get("b")).toEqual({ x: s.x + GROUP_PAD, y: s.y + GROUP_PAD + LABEL_ROOM, width: 100, height: 50 });
		expect(r.get("c")!.y).toBe(r.get("b")!.y + 50 + GAP);
		const g = r.get("G")!;
		expect(g.width).toBe(s.x + s.width + GROUP_PAD);
		// Planning again from the laid-out board changes nothing.
		const all = [...r].map(([id, x]) => ({ id, ...x, group: id === "G" || id === "S" }));
		expect(planBoard(all, new Map([["G", ""], ["a", "G"], ["S", "G"], ["b", "S"], ["c", "S"]]), new Set(["G", "S"])).size).toBe(0);
	});
});
