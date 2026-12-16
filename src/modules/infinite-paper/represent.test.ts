import { describe, expect, it } from "vitest";
import type { CanvasFileData } from "../../data/json-canvas";
import { arrange, cardText, cellText, repTree, sidesBetween, tableEdits, tableOf, withChildren } from "./represent";

const card = (id: string, text: string, x: number, y: number) => ({ id, type: "text" as const, text, x, y, width: 120, height: 40 });
const edge = (a: string, b: string) => ({ id: `${a}-${b}`, fromNode: a, toNode: b, fromSide: "right" as const, toSide: "left" as const });

// Heart → (Atria → Right, Left), (Ventricles → Thick)
const data: CanvasFileData = {
	nodes: [card("h", "Heart", 0, 0), card("a", "Atria", 300, -100), card("r", "Right", 600, -140), card("l", "Left", 600, -60), card("v", "Ventricles", 300, 100), card("t", "Thick | wall", 600, 100), card("x", "Elsewhere", 2000, 2000)],
	edges: [edge("h", "a"), edge("a", "r"), edge("a", "l"), edge("h", "v"), edge("v", "t")],
};
const texts = new Map((data.nodes ?? []).map((n) => [n.id, (n as { text: string }).text]));
const text = (id: string) => texts.get(id) ?? "";

describe("represent (phase 8)", () => {
	it("reads the chosen cards as a tree; children added later come in by their connectors", () => {
		const scope = withChildren(data, ["h"]);
		expect([...scope].sort()).toEqual(["a", "h", "l", "r", "t", "v"]);
		const rt = repTree(data, scope);
		expect(rt.ids[rt.tree.i]).toBe("h");
		expect(rt.tree.children.map((c) => rt.ids[c.i])).toEqual(["a", "v"]);
		expect(rt.tree.children[0]!.children.map((c) => rt.ids[c.i])).toEqual(["r", "l"]);
	});

	it("arranges the cards as a mind map: the first card keeps its place, children to one side, connectors mother → child", () => {
		const rt = repTree(data, withChildren(data, ["h"]));
		const out = arrange("tree", rt, () => ({ w: 120, h: 40 }), { x: 0, y: 0 });
		expect(out.at.get("h")).toEqual({ x: 0, y: 0 });
		expect(out.at.size).toBe(6);
		for (const id of ["a", "v"]) expect(out.at.get(id)!.x).toBeGreaterThan(120);
		expect(out.links).toContainEqual(["h", "a"]);
		expect(out.links).toContainEqual(["a", "l"]);
		expect(out.links).toHaveLength(5);
		// No two cards on each other.
		const boxes = [...out.at.values()];
		for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(Math.abs(boxes[i]!.x - boxes[j]!.x) >= 120 || Math.abs(boxes[i]!.y - boxes[j]!.y) >= 40).toBe(true);
		for (const kind of ["map", "radial", "fishbone", "diagram"] as const) {
			const h = arrange(kind, rt, () => ({ w: 120, h: 40 }), { x: 5, y: 7 }).at.get("h")!;
			expect(h.x).toBeCloseTo(5, 6);
			expect(h.y).toBeCloseTo(7, 6);
		}
	});

	it("arranges a pseudo-grid: the root on top, one framed column per branch", () => {
		const rt = repTree(data, withChildren(data, ["h"]));
		const out = arrange("grid", rt, () => ({ w: 120, h: 40 }), { x: 0, y: 0 });
		expect(out.frames.map((f) => f.ids)).toEqual([
			["a", "r", "l"],
			["v", "t"],
		]);
		expect(out.frames[1]!.box.x).toBeGreaterThan(out.frames[0]!.box.x + out.frames[0]!.box.w - 1);
		expect(out.at.get("r")!.x).toBeGreaterThan(out.at.get("a")!.x);
		expect(out.links).toEqual([]);
	});

	it("writes a table by levels with the root as its title; a cell typed in goes back to its card", () => {
		const rt = repTree(data, withChildren(data, ["h"]));
		const tb = tableOf("table", rt, text, (n) => `Level ${n}`);
		expect(tb.cap).toBe("h");
		expect(tb.md.split("\n")).toEqual(["**Heart**", "", "| Level 2 | Level 3 |", "| --- | --- |", "| Atria | Right |", "|  | Left |", "| Ventricles | Thick \\| wall |"]);
		const rep = { kind: "table" as const, ids: ["h"], cells: tb.cells, cap: tb.cap, last: tb.md };
		const typed = tb.md.replace("| Left |", "| Left side<br>and more |").replace("Thick \\| wall", "Thicker \\| wall").replace("**Heart**", "**The heart**");
		const edits = tableEdits(typed, rep);
		expect(Object.fromEntries(edits)).toEqual({ l: "Left side\nand more", t: "Thicker | wall", h: "The heart" });
		// The header of levels and empty cells are not read.
		expect(tableEdits(tb.md.replace("Level 2", "Zzz").replace("|  | Left |", "| new | Left |"), rep).size).toBe(0);
	});

	it("writes a table with one column per branch, levels stepped", () => {
		const rt = repTree(data, withChildren(data, ["h"]));
		const tb = tableOf("columns", rt, text, (n) => `Level ${n}`);
		expect(tb.md.split("\n").slice(2)).toEqual(["| Atria | Ventricles |", "| --- | --- |", "| Right | Thick \\| wall |", "| Left |  |"]);
		expect(tb.cells[0]).toEqual(["a", "v"]);
		const edits = tableEdits(tb.md.replace("| Left |", "| Left atrium |"), { kind: "columns", ids: ["h"], cells: tb.cells, cap: tb.cap, last: tb.md });
		expect(Object.fromEntries(edits)).toEqual({ l: "Left atrium" });
	});

	it("loose cards without connectors are siblings; cells keep text whole", () => {
		const rt = repTree(data, new Set(["x", "h"]));
		expect(rt.tree.i).toBe(-1);
		expect(rt.ids.sort()).toEqual(["h", "x"]);
		expect(cardText(cellText("a | b\nc"))).toBe("a | b\nc");
		expect(cardText("&nbsp;&nbsp;deep")).toBe("deep");
		expect(sidesBetween({ x: 0, y: 0, w: 10, h: 10 }, { x: 100, y: 0, w: 10, h: 10 })).toEqual({ from: "right", to: "left" });
		expect(sidesBetween({ x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: -100, w: 10, h: 10 })).toEqual({ from: "top", to: "bottom" });
	});
});
