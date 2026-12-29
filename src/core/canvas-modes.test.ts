import { describe, expect, it, vi } from "vitest";
import type { CanvasLike } from "../internals/types";
import { CanvasModes, readModes } from "./canvas-modes";
import { ViewMemory } from "./view-memory";

const canvas = {} as CanvasLike;

describe("the views of a canvas", () => {
	it("are read with the ones underneath first, and opened again in that order", () => {
		const m = new CanvasModes();
		const opened: string[] = [];
		const open = new Set(["grid", "paper"]);
		for (const [id, rank] of [["grid", 1], ["map", 1], ["paper", 0]] as const) m.register({ id, rank, state: () => (open.has(id) ? { at: id } : null), open: (_, s) => void opened.push(`${id}:${String(s.at)}`) });
		const kept = m.read(canvas);
		expect(kept.map((k) => k.id)).toEqual(["paper", "grid"]);
		m.open(canvas, kept);
		expect(opened).toEqual([]);
		open.clear();
		m.open(canvas, kept);
		expect(opened).toEqual(["paper:paper", "grid:grid"]);
	});
	it("one that fails does not stop the others", () => {
		const m = new CanvasModes();
		const run = vi.fn();
		vi.spyOn(console, "error").mockImplementation(() => {});
		m.register({ id: "a", rank: 0, state: () => null, open: () => { throw new Error("gone"); } });
		m.register({ id: "b", rank: 1, state: () => null, open: run });
		m.open(canvas, [{ id: "a", state: {} }, { id: "b", state: {} }]);
		expect(run).toHaveBeenCalledOnce();
	});
	it("only take the right shape from storage", () => {
		expect(readModes([{ id: "grid", state: { x: 1 } }, { id: 3, state: {} }, { id: "x" }, null, { id: "y", state: [] }])).toEqual([{ id: "grid", state: { x: 1 } }]);
		expect(readModes("no")).toEqual([]);
	});
});

describe("remembering them", () => {
	const app = () => {
		const store = new Map<string, unknown>();
		return { loadLocalStorage: (k: string) => store.get(k) ?? null, saveLocalStorage: (k: string, v: unknown) => void (v === null ? store.delete(k) : store.set(k, JSON.parse(JSON.stringify(v)))) };
	};
	const memory = (a: ReturnType<typeof app>) => {
		vi.stubGlobal("window", globalThis);
		const m = new ViewMemory();
		m.attach(a as never);
		m.canvases = m.modes = true;
		return m;
	};
	const spot = { page: "", x: 1, y: 2, zoom: 0 };
	const grid = [{ id: "grid", state: { parent: "a" } }];

	it("a view stays with its canvas while the place on the board changes, until it is closed", () => {
		const a = app();
		const m = memory(a);
		m.setCanvas("c", spot);
		m.setModes("c", grid);
		m.setCanvas("c", { ...spot, x: 50 });
		m.flush();
		const next = memory(a);
		expect(next.modesOf("c")).toEqual(grid);
		next.setModes("c", []);
		next.flush();
		expect(memory(a).modesOf("c")).toEqual([]);
	});
	it("a view that ended Obsidian while opening is not opened again", () => {
		const a = app();
		const m = memory(a);
		m.setCanvas("c", spot);
		m.setModes("c", grid);
		m.flush();
		m.opening("c");
		const next = memory(a);
		expect(next.modesOf("c")).toEqual([]);
		next.flush();
		expect(memory(a).modesOf("c")).toEqual([]);
	});
});
