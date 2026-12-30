import { describe, expect, it } from "vitest";
import type { TocBlock } from "../../data/schema";
import { divideRows, type Box } from "./toc-divide";
import { cardsOf, isDouble, normalize } from "./toc-layout";

const block = (id: string): TocBlock => ({ id: `b-${id}`, tree: id });
/** A 3 x 3 grid of cells 100 x 50, with a group in the middle row. */
const rows: TocBlock[][] = [["A", "B", "C"].map(block), [{ id: "g", color: "1", tree: { dir: "col", items: ["D", "E"] } }, block("F")], ["G", "H", "I"].map(block)];
const at: Record<string, Box> = {};
["A", "B", "C"].forEach((c, i) => (at[c] = { l: i * 100, r: i * 100 + 100, t: 0, b: 50 }));
at.D = { l: 0, r: 100, t: 50, b: 75 };
at.E = { l: 0, r: 100, t: 75, b: 100 };
at.F = { l: 100, r: 300, t: 50, b: 100 };
["G", "H", "I"].forEach((c, i) => (at[c] = { l: i * 100, r: i * 100 + 100, t: 100, b: 150 }));
let n = 0;
const id = () => `n${n++}`;
const boxOf = (c: string) => at[c] ?? null;
const shape = (made: TocBlock[][]) => JSON.parse(JSON.stringify(made, (k, v) => (k === "id" && typeof v === "string" && v.startsWith("n") ? undefined : typeof v === "string" && isDouble(v) ? "=" : v)));
const kids = ["A", "B", "C", "D", "E", "F", "G", "H", "I"];

describe("double lines", () => {
	it("across: a row of its own between two rows, the nearest place", () => {
		const made = divideRows(rows, "row", { l: 20, r: 250, t: 96, b: 104 }, boxOf, id)!;
		expect(made.rows.map((r) => r.flatMap((b) => cardsOf(b.tree)).map((c) => (isDouble(c) ? "=" : c)).join(""))).toEqual(["ABC", "DEF", "=", "GHI"]);
		expect(made.line).toEqual({ l: 0, r: 300, t: 100, b: 100 });
		expect(made.rows[1]![0]).toEqual(rows[1]![0]);
	});

	it("down: the whole grid in two panels, groups whole with their look", () => {
		const made = divideRows(rows, "col", { l: 98, r: 102, t: 10, b: 140 }, boxOf, id)!;
		expect(shape(made.rows)).toEqual([[{ tree: { dir: "col", items: ["A", { dir: "col", items: ["D", "E"], group: { id: "g", color: "1" } }, "G"] }, stack: true }, { id: expect.any(String), tree: "=" }, { tree: { dir: "col", items: [{ dir: "row", items: ["B", "C"] }, "F", { dir: "row", items: ["H", "I"] }] }, stack: true }]]);
		expect(kids.every((k) => made.rows.flat().flatMap((b) => cardsOf(b.tree)).includes(k))).toBe(true);
	});

	it("inside a panel, only that panel; across several, all of them", () => {
		const two = divideRows(rows, "row", { l: 20, r: 250, t: 100, b: 100 }, boxOf, id)!.rows;
		const below = divideRows(two, "col", { l: 100, r: 100, t: 110, b: 145 }, boxOf, id)!;
		expect(below.line).toEqual({ l: 100, r: 100, t: 100, b: 150 });
		expect(below.rows.map((r) => r.length)).toEqual([3, 2, 1, 4]);
		const all = divideRows(two, "col", { l: 100, r: 100, t: 10, b: 140 }, boxOf, id)!;
		expect(all.rows.length).toBe(1);
		// The line across goes on at both sides.
		expect(all.rows[0]!.flatMap((b) => cardsOf(b.tree)).filter(isDouble).length).toBe(3);
	});

	it("nothing where one side would be empty; a line that divides nothing goes", () => {
		expect(divideRows([[block("A")]], "col", { l: 50, r: 50, t: 0, b: 50 }, boxOf, id)).toBeNull();
		const made = divideRows(rows, "row", { l: 0, r: 300, t: 100, b: 100 }, boxOf, id)!.rows;
		const left = normalize({ rows: made }, kids.slice(0, 6), 9);
		expect(left.rows.flat().flatMap((b) => cardsOf(b.tree)).some(isDouble)).toBe(false);
		expect(normalize({ rows: made }, kids, 9).rows.length).toBe(4);
	});
});
