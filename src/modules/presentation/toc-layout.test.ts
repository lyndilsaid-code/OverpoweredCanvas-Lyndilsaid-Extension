import { describe, expect, it } from "vitest";
import { sharesCell, cardsOf, findSub, groupsAround, isGroup, levelCells, moveIn, namedGroups, parentsIn, placeNamed, setGroupName, normalize, recolor, restyle, simpleArrangement, styleOfGroup, subGroupsOf, ungroup, withoutCells, isSep, insertCells, framedRows, frameOfDrop, withFrame, readingOrder, frameLine, groupCells, type TocArrangement } from "./toc-layout";

const kids = ["B", "C", "D", "E", "F"];
const shape = (arr: TocArrangement) => arr.rows.map((row) => row.map((b) => b.tree));

describe("table of contents arrangement", () => {
	it("cards sharing a cell are no group, until one is made of them", () => {
		const own: TocArrangement = { rows: [["A", "B", "C", "D"].map((c) => ({ id: `b${c}`, tree: c }))] };
		const kids = ["A", "B", "C", "D"];
		let arr = moveIn(own, { kind: "card", card: "B" }, { kind: "cell", card: "A", side: "bottom", plain: true }, kids, "n1");
		let b = arr.rows[0]![0]!;
		expect(b).toMatchObject({ plain: true, tree: { dir: "col", items: ["A", "B"] } });
		expect(b.color).toBeUndefined();
		expect(groupsAround(arr, "A")).toEqual([]);
		expect(sharesCell(b, "A")).toBe(true);
		arr = moveIn(arr, { kind: "card", card: "C" }, { kind: "sub", card: "A", side: "bottom" }, kids, "n2");
		b = arr.rows[0]![0]!;
		expect(groupsAround(arr, "A")).toEqual(["n2"]);
		expect(sharesCell(b, "A")).toBe(false);
		expect(sharesCell(b, "B")).toBe(true);
	});

	it("lays the simple grid out in rows of N", () => {
		expect(shape(simpleArrangement(["a", "b", "c", "d", "e", "f", "g"], 3))).toEqual([["a", "b", "c"], ["d", "e", "f"], ["g"]]);
		expect(shape(simpleArrangement([], 3))).toEqual([]);
	});

	it("fits a stored arrangement to the children: gone cards out, new ones at the end", () => {
		const stored: TocArrangement = { rows: [[{ id: "g", tree: { dir: "row", items: ["B", "X"] }, color: "1" }, { id: "d", tree: "D" }]] };
		const out = normalize(stored, ["B", "D", "N1", "N2"], 3);
		// The group lost X: a lone cell is not a group (no color).
		expect(out.rows[0]!.map((b) => b.tree)).toEqual(["B", "D", "N1"]);
		expect(out.rows[0]![0]!.color).toBeUndefined();
		expect(shape(out)[1]).toEqual(["N2"]);
	});

	it("forms a group by dropping a cell beside or below another, as the drawings show", () => {
		let arr = simpleArrangement(kids, 2);
		// C to the right of B, D below B, E right of D.
		arr = moveIn(arr, { kind: "card", card: "C" }, { kind: "cell", card: "B", side: "right" }, kids, "n1");
		arr = moveIn(arr, { kind: "card", card: "D" }, { kind: "cell", card: "B", side: "bottom" }, kids, "n2");
		arr = moveIn(arr, { kind: "card", card: "E" }, { kind: "cell", card: "D", side: "right" }, kids, "n3");
		const group = arr.rows[0]![0]!;
		expect(group.tree).toEqual({ dir: "row", items: [{ dir: "col", items: ["B", { dir: "row", items: ["D", "E"] }] }, "C"] });
		expect(group.color).toBeTruthy();
		// F is still a cell of its own.
		expect(arr.rows.flat().filter((b) => b.tree === "F")).toHaveLength(1);
		expect(new Set(arr.rows.flat().flatMap((b) => cardsOf(b.tree)))).toEqual(new Set(kids));
	});

	it("moves a cell into a new cell of the grid, out of its group", () => {
		let arr = simpleArrangement(kids, 5);
		arr = moveIn(arr, { kind: "card", card: "C" }, { kind: "cell", card: "B", side: "right" }, kids, "n1");
		// Out of the group into a new row at the end.
		arr = moveIn(arr, { kind: "card", card: "C" }, { kind: "slot", row: 1, index: 0, newRow: true }, kids, "n2");
		expect(shape(arr)).toEqual([["B", "D", "E", "F"], ["C"]]);
		// Next to the first cell of the first row.
		arr = moveIn(arr, { kind: "card", card: "F" }, { kind: "slot", row: 0, index: 1, newRow: false }, kids, "n3");
		expect(shape(arr)[0]).toEqual(["B", "F", "D", "E"]);
	});

	it("moves a whole group, keeping its color", () => {
		let arr = simpleArrangement(kids, 5);
		arr = moveIn(arr, { kind: "card", card: "C" }, { kind: "cell", card: "B", side: "bottom" }, kids, "n1");
		const group = arr.rows[0]![0]!;
		arr = recolor(arr, group.id, "#ff0000");
		arr = moveIn(arr, { kind: "block", block: group.id }, { kind: "slot", row: 0, index: 4, newRow: false }, kids, "n2");
		expect(shape(arr)[0]).toEqual(["D", "E", "F", { dir: "col", items: ["B", "C"] }]);
		expect(arr.rows[0]![3]!.color).toBe("#ff0000");
	});

	it("drops a group into another group whole: its layout and outline stay, as a sub-group", () => {
		let arr = simpleArrangement(kids, 5);
		arr = moveIn(arr, { kind: "card", card: "C" }, { kind: "cell", card: "B", side: "right" }, kids, "n1");
		arr = moveIn(arr, { kind: "card", card: "E" }, { kind: "cell", card: "D", side: "bottom" }, kids, "n2");
		const g = arr.rows[0]![0]!;
		arr = restyle(arr, g.id, { color: "#ff0000", width: 3 });
		arr = moveIn(arr, { kind: "block", block: g.id }, { kind: "cell", card: "E", side: "bottom" }, kids, "n3");
		const target = arr.rows.flat().find((b) => cardsOf(b.tree).includes("D"))!;
		expect(target.tree).toEqual({ dir: "col", items: ["D", "E", { dir: "row", items: ["B", "C"], group: { id: g.id, color: "#ff0000", width: 3 } }] });
		expect(target.color).toBeTruthy();
		expect(styleOfGroup(arr, g.id)).toEqual({ color: "#ff0000", width: 3 });
	});

	it("stacks a cell beside or below a cell of its own without making a group", () => {
		let arr = simpleArrangement(kids, 5);
		arr = moveIn(arr, { kind: "card", card: "C" }, { kind: "cell", card: "B", side: "bottom", stack: true }, kids, "n1");
		const stack = arr.rows[0]![0]!;
		expect(stack).toEqual({ id: stack.id, tree: { dir: "col", items: ["B", "C"] }, stack: true });
		expect(isGroup(stack)).toBe(false);
		// More cells stack the same way, and the stack survives a reload.
		arr = moveIn(arr, { kind: "card", card: "D" }, { kind: "cell", card: "C", side: "bottom", stack: true }, kids, "n2");
		arr = normalize(JSON.parse(JSON.stringify(arr)) as TocArrangement, kids, 5);
		expect(arr.rows[0]![0]).toMatchObject({ tree: { dir: "col", items: ["B", "C", "D"] }, stack: true });
		// A cell dropped on the middle of a cell of its own still makes a group.
		const grouped = moveIn(simpleArrangement(kids, 5), { kind: "card", card: "C" }, { kind: "cell", card: "B", side: "right" }, kids, "g");
		expect(isGroup(grouped.rows[0]![0]!)).toBe(true);
		// Taking a cell out of a stack of two leaves a plain cell.
		const back = moveIn(moveIn(simpleArrangement(kids, 5), { kind: "card", card: "C" }, { kind: "cell", card: "B", side: "bottom", stack: true }, kids, "s"), { kind: "card", card: "C" }, { kind: "slot", row: 1, index: 0, newRow: true }, kids, "x");
		expect(back.rows[0]![0]).toEqual({ id: expect.any(String), tree: "B" });
	});

	it("places a cell beside a sub-group, inside the group around it", () => {
		let arr = simpleArrangement(kids, 5);
		arr = moveIn(arr, { kind: "card", card: "C" }, { kind: "cell", card: "B", side: "right" }, kids, "n1");
		arr = moveIn(arr, { kind: "card", card: "D" }, { kind: "cell", card: "C", side: "right" }, kids, "n2");
		arr = moveIn(arr, { kind: "card", card: "D" }, { kind: "sub", card: "C", side: "bottom" }, kids, "s1");
		arr = moveIn(arr, { kind: "card", card: "E" }, { kind: "beside", sub: "s1", side: "bottom" }, kids, "x");
		expect(arr.rows[0]![0]!.tree).toEqual({ dir: "row", items: ["B", { dir: "col", items: [{ dir: "col", items: ["C", "D"], group: { id: "s1", color: expect.any(String) } }, "E"] }] });
		expect(groupsAround(arr, "E")).toEqual([arr.rows[0]![0]!.id]);
		// Not into itself.
		expect(moveIn(arr, { kind: "card", card: "C" }, { kind: "beside", sub: "s1", side: "left" }, kids, "y")).toBe(arr);
	});

	it("ignores drops into themselves", () => {
		let arr = simpleArrangement(kids, 5);
		const same = moveIn(arr, { kind: "card", card: "B" }, { kind: "cell", card: "B", side: "right" }, kids, "n");
		expect(same).toBe(arr);
		arr = moveIn(arr, { kind: "card", card: "C" }, { kind: "cell", card: "B", side: "right" }, kids, "n1");
		const g = arr.rows[0]![0]!.id;
		expect(moveIn(arr, { kind: "block", block: g }, { kind: "cell", card: "C", side: "top" }, kids, "n2")).toBe(arr);
	});

	it("breaks a group up in its place", () => {
		let arr = simpleArrangement(kids, 5);
		arr = moveIn(arr, { kind: "card", card: "C" }, { kind: "cell", card: "B", side: "right" }, kids, "n1");
		arr = ungroup(arr, arr.rows[0]![0]!.id);
		expect(shape(normalize(arr, kids, 5))).toEqual([["B", "C", "D", "E", "F"]]);
	});

	describe("sub-groups", () => {
		it("never dissolves a sub-group when one sub-group is dropped into another, or a cell moves inside its own sub-group", () => {
			const kids4 = ["H", "D1", "C", "D2"];
			const nested: TocArrangement = { rows: [[{ id: "G", color: "1", tree: { dir: "col", items: [{ dir: "row", items: ["H", "D1"], group: { id: "S1", color: "2" } }, { dir: "row", items: ["C", "D2"], group: { id: "S2", color: "3" } }] } }]] };
			// S2 into S1 (beside H): S1 holds S2, both outlines stay, inside G.
			const into = moveIn(nested, { kind: "sub", sub: "S2" }, { kind: "cell", card: "H", side: "right" }, kids4, "n");
			expect(groupsAround(into, "C")).toEqual(["G", "S1", "S2"]);
			expect(groupsAround(into, "H")).toEqual(["G", "S1"]);
			// The first cell of a two-cell sub-group dropped below its last: still that sub-group.
			const below = moveIn(nested, { kind: "card", card: "C" }, { kind: "cell", card: "D2", side: "bottom" }, kids4, "n");
			expect(findSub(below, "S2")!.split).toEqual({ dir: "col", items: ["D2", "C"], group: { id: "S2", color: "3" } });
			// The same three levels deep.
			const deep: TocArrangement = { rows: [[{ id: "G", color: "1", tree: { dir: "col", items: ["H", { dir: "col", items: ["D1", { dir: "row", items: ["C", "D2"], group: { id: "S3", color: "4" } }], group: { id: "S2", color: "3" } }] } }]] };
			const deeper = moveIn(deep, { kind: "card", card: "C" }, { kind: "cell", card: "D2", side: "bottom" }, kids4, "n");
			expect(groupsAround(deeper, "C")).toEqual(["G", "S2", "S3"]);
		});
		/** B, C, D in one group (a row). */
		const grouped = () => {
			let arr = simpleArrangement(kids, 5);
			arr = moveIn(arr, { kind: "card", card: "C" }, { kind: "cell", card: "B", side: "right" }, kids, "n1");
			return moveIn(arr, { kind: "card", card: "D" }, { kind: "cell", card: "C", side: "right" }, kids, "n2");
		};

		it("makes a sub-group from a cell dropped on the middle of a cell of the same group", () => {
			const arr = moveIn(grouped(), { kind: "card", card: "D" }, { kind: "sub", card: "C", side: "bottom" }, kids, "s1");
			const block = arr.rows[0]![0]!;
			expect(block.tree).toEqual({ dir: "row", items: ["B", { dir: "col", items: ["C", "D"], group: { id: "s1", color: expect.any(String) } }] });
			// Its own outline color, not the group's.
			expect(findSub(arr, "s1")!.split.group!.color).not.toBe(block.color);
			expect(groupsAround(arr, "D")).toEqual([block.id, "s1"]);
			expect(groupsAround(arr, "B")).toEqual([block.id]);
		});

		it("nests sub-groups in sub-groups", () => {
			let arr = moveIn(grouped(), { kind: "card", card: "D" }, { kind: "sub", card: "C", side: "bottom" }, kids, "s1");
			arr = moveIn(arr, { kind: "card", card: "B" }, { kind: "sub", card: "D", side: "right" }, kids, "s2");
			// B left the group's top level: s1 holds the whole group now and stays a level of its own
			// (groups nest as deep as they go; nothing dissolves by itself).
			expect(subGroupsOf(arr.rows[0]![0]!.tree).map((s) => s.group!.id)).toEqual(["s1", "s2"]);
			expect(groupsAround(arr, "B")).toEqual([arr.rows[0]![0]!.id, "s1", "s2"]);
			// With a cell left beside them, both levels stay.
			let deep = moveIn(grouped(), { kind: "card", card: "D" }, { kind: "sub", card: "C", side: "bottom" }, kids, "s1");
			deep = moveIn(deep, { kind: "card", card: "E" }, { kind: "cell", card: "B", side: "left" }, kids, "x");
			deep = moveIn(deep, { kind: "card", card: "B" }, { kind: "sub", card: "D", side: "right" }, kids, "s2");
			expect(subGroupsOf(deep.rows[0]![0]!.tree).map((s) => s.group!.id)).toEqual(["s1", "s2"]);
			expect(groupsAround(deep, "B")).toEqual([deep.rows[0]![0]!.id, "s1", "s2"]);
			const colors = [deep.rows[0]![0]!.color, findSub(deep, "s1")!.split.group!.color, findSub(deep, "s2")!.split.group!.color];
			expect(new Set(colors).size).toBe(3);
		});

		it("moves a sub-group as a unit, inside its group or out to a group of its own", () => {
			let arr = moveIn(grouped(), { kind: "card", card: "D" }, { kind: "sub", card: "C", side: "bottom" }, kids, "s1");
			arr = recolor(arr, "s1", "#123456");
			const inside = moveIn(arr, { kind: "sub", sub: "s1" }, { kind: "cell", card: "B", side: "left" }, kids, "x");
			expect(inside.rows[0]![0]!.tree).toEqual({ dir: "row", items: [{ dir: "col", items: ["C", "D"], group: { id: "s1", color: "#123456" } }, "B"] });
			const out = moveIn(arr, { kind: "sub", sub: "s1" }, { kind: "slot", row: 1, index: 0, newRow: true }, kids, "g2");
			expect(shape(out)).toEqual([["B", "E", "F"], [{ dir: "col", items: ["C", "D"] }]]);
			expect(out.rows[1]![0]!.color).toBe("#123456");
		});

		it("dissolves a sub-group in its place, and one left with one cell", () => {
			const arr = moveIn(grouped(), { kind: "card", card: "D" }, { kind: "sub", card: "C", side: "right" }, kids, "s1");
			expect(ungroup(arr, "s1").rows[0]![0]!.tree).toEqual({ dir: "row", items: ["B", "C", "D"] });
			// D leaves the grid's children: the sub-group of C alone is no group.
			const left = normalize(arr, ["B", "C", "E", "F"], 5);
			expect(left.rows[0]![0]!.tree).toEqual({ dir: "row", items: ["B", "C"] });
		});
	});

	it("keeps a group's own outline through moves, sub-groups and reloads; undefined goes back to the default", () => {
		let arr = simpleArrangement(kids, 5);
		arr = moveIn(arr, { kind: "card", card: "C" }, { kind: "cell", card: "B", side: "right" }, kids, "n1");
		arr = moveIn(arr, { kind: "card", card: "D" }, { kind: "cell", card: "C", side: "right" }, kids, "n2");
		const g = arr.rows[0]![0]!.id;
		arr = restyle(arr, g, { color: "12", width: 4, line: "dashed", radius: 0 });
		arr = moveIn(arr, { kind: "card", card: "D" }, { kind: "sub", card: "C", side: "right" }, kids, "s1");
		arr = restyle(arr, "s1", { color: "#abcdef", width: 1, line: "dotted", radius: 24 });
		arr = moveIn(arr, { kind: "block", block: g }, { kind: "slot", row: 0, index: 3, newRow: false }, kids, "x");
		arr = normalize(JSON.parse(JSON.stringify(arr)) as TocArrangement, kids, 5);
		expect(styleOfGroup(arr, g)).toEqual({ color: "12", width: 4, line: "dashed", radius: 0 });
		expect(styleOfGroup(arr, "s1")).toEqual({ color: "#abcdef", width: 1, line: "dotted", radius: 24 });
		// Out to a group of its own: its outline goes along.
		const out = moveIn(arr, { kind: "sub", sub: "s1" }, { kind: "slot", row: 1, index: 0, newRow: true }, kids, "g2");
		expect(styleOfGroup(out, "g2")).toEqual({ color: "#abcdef", width: 1, line: "dotted", radius: 24 });
		expect(styleOfGroup(restyle(arr, g, { width: undefined, line: undefined }), g)).toEqual({ color: "12", radius: 0 });
	});
});

describe("named groups", () => {
	const kidsOf = (map: Record<string, string[]>) => (id: string) => map[id] ?? [];

	it("show a name card's children as the cells of its group, at any depth", () => {
		const named = new Map([
			["N", "g"],
			["M", "s"],
		]);
		expect(levelCells(["A", "N", "B"], named, kidsOf({ N: ["C", "M"], M: ["D", "E"] }))).toEqual(["A", "C", "D", "E", "B"]);
	});

	it("keep a named group with one cell, and its name through moves and reloads", () => {
		const cells = ["A", "B", "C"];
		let arr: TocArrangement = { rows: [[{ id: "g", tree: { dir: "row", items: ["A", "B"] }, card: "N" }, { id: "c", tree: "C" }]] };
		arr = moveIn(arr, { kind: "card", card: "B" }, { kind: "slot", row: 1, index: 0, newRow: true }, cells, "x");
		const g = arr.rows.flat().find((b) => b.id === "g")!;
		expect(g).toMatchObject({ tree: "A", card: "N" });
		expect(isGroup(g)).toBe(true);
		arr = normalize(JSON.parse(JSON.stringify(arr)) as TocArrangement, cells, 3);
		expect(namedGroups(arr)).toEqual(new Map([["N", "g"]]));
	});

	it("say where each cell belongs: under the innermost name, else the level's parent", () => {
		const arr: TocArrangement = {
			rows: [[{ id: "g", card: "N", tree: { dir: "row", items: ["A", { dir: "col", items: ["B", "C"], group: { id: "s", card: "M" } }] } }, { id: "d", tree: { dir: "row", items: ["D", { dir: "col", items: ["E", "F"], group: { id: "t" } }] } }]],
		};
		expect(Object.fromEntries(parentsIn(arr, "P"))).toEqual({ N: "P", A: "N", M: "N", B: "M", C: "M", D: "P", E: "P", F: "P" });
	});

	it("move a name card's new children into its group", () => {
		const arr: TocArrangement = { rows: [[{ id: "g", card: "N", tree: { dir: "row", items: ["A", "B"] } }, { id: "c", tree: "C" }]] };
		const out = placeNamed(arr, new Map([["N", "g"]]), kidsOf({ N: ["A", "B", "C"] }));
		expect(out.rows[0]).toEqual([{ id: "g", card: "N", tree: { dir: "row", items: ["A", "B", "C"] } }]);
	});

	it("name and unname groups and sub-groups", () => {
		let arr: TocArrangement = { rows: [[{ id: "g", tree: { dir: "row", items: ["A", { dir: "col", items: ["B", "C"], group: { id: "s" } }] } }]] };
		arr = setGroupName(setGroupName(arr, "g", "N"), "s", "M");
		expect(namedGroups(arr)).toEqual(new Map([["N", "g"], ["M", "s"]]));
		arr = setGroupName(arr, "s", undefined);
		expect(namedGroups(arr)).toEqual(new Map([["N", "g"]]));
	});

	it("a card linked elsewhere leaves its named group, which keeps its other cells and its name", () => {
		const arr: TocArrangement = { rows: [[{ id: "g", card: "N", tree: { dir: "row", items: ["a", "b"] } }, { id: "x", tree: "c" }]] };
		const out = withoutCells(arr, new Set(["a"]));
		expect(cardsOf(out.rows[0]![0]!.tree)).toEqual(["b"]);
		expect(namedGroups(out)).toEqual(new Map([["N", "g"]]));
		expect(namedGroups(withoutCells(out, new Set(["b"])))).toEqual(new Map());
	});

	it("keeps separators where they were put, never makes a group of them, and drops them on request", () => {
		const stored: TocArrangement = { rows: [[{ id: "a", tree: "a" }, { id: "s", tree: "sep:1" }, { id: "b", tree: "b" }], [{ id: "h", tree: "sep:2" }]] };
		const arr = normalize(stored, ["a", "b", "c"], 3);
		expect(arr.rows.map((r) => r.map((b) => b.tree))).toEqual([["a", "sep:1", "b"], ["sep:2", "c"]]);
		expect(isSep("sep:1")).toBe(true);
		expect(isSep("a")).toBe(false);
		const moved = moveIn(arr, { kind: "card", card: "sep:2" }, { kind: "cell", card: "a", side: "bottom", stack: true }, ["a", "b", "c"], "n");
		expect(cardsOf(moved.rows[0]![0]!.tree)).toEqual(["a", "sep:2"]);
		expect(moved.rows[0]![0]!.stack).toBe(true);
		const gone = withoutCells(moved, new Set(["sep:1"]));
		expect(gone.rows.flat().flatMap((b) => cardsOf(b.tree))).not.toContain("sep:1");
	});

	it("puts a cell below a whole group in the same grid cell, keeping the group", () => {
		const arr: TocArrangement = { rows: [[{ id: "g", color: "5", tree: { dir: "col", items: ["a", "b"] } }, { id: "c", tree: "c" }]] };
		const out = moveIn(arr, { kind: "card", card: "c" }, { kind: "block", block: "g", side: "bottom" }, ["a", "b", "c"], "n");
		expect(out.rows).toHaveLength(1);
		expect(out.rows[0]).toHaveLength(1);
		const block = out.rows[0]![0]!;
		expect(block.stack).toBe(true);
		expect(cardsOf(block.tree)).toEqual(["a", "b", "c"]);
		expect(subGroupsOf(block.tree).map((s) => s.group!.id)).toEqual(["g"]);
	});

	it("pastes new cells right below a card inside its group", () => {
		const arr: TocArrangement = { rows: [[{ id: "g", tree: { dir: "row", items: ["a", { dir: "col", items: ["b", "c"], group: { id: "s" } }] } }]] };
		const out = insertCells(arr, ["x", "y"], "b");
		const sub = subGroupsOf(out.rows[0]![0]!.tree)[0]!;
		expect(cardsOf(sub)).toEqual(["b", "x", "y", "c"]);
	});
});

describe("frames", () => {
	const arr = (rows: string[][]): TocArrangement => ({ rows: rows.map((r) => r.map((c) => ({ id: `b-${c}`, tree: c }))) });
	it("shows rows in the frame of their first cell, frame 0 always", () => {
		const a = arr([["A", "B"], ["C"], ["D"]]);
		expect(framedRows(a, { C: 1 })).toEqual([
			{ frame: 0, rows: [0, 2] },
			{ frame: 1, rows: [1] },
		]);
		expect(framedRows(a, {})).toEqual([{ frame: 0, rows: [0, 1, 2] }]);
	});
	it("finds the frame a drop lands in", () => {
		const a = arr([["A", "B"], ["C"]]);
		expect(frameOfDrop(a, { C: 2 }, { kind: "cell", card: "C", side: "right" })).toBe(2);
		expect(frameOfDrop(a, { C: 2 }, { kind: "slot", row: 2, index: 0, newRow: true, frame: 3 })).toBe(3);
		expect(frameOfDrop(a, { C: 2 }, { kind: "slot", row: 1, index: 0, newRow: false })).toBe(2);
	});
	it("moves cells into a frame and keeps rows whole", () => {
		const a = arr([["A", "B"], ["C"]]);
		expect(withFrame(a, {}, ["C"], 1)).toEqual({ C: 1 });
		// B joined the row of A (frame 0): it follows its row.
		expect(withFrame(a, { A: 0, B: 1 }, [], 0)).toEqual({});
	});
});

describe("frames in lines", () => {
	const a: TocArrangement = { rows: [[{ id: "b1", tree: "A" }], [{ id: "b2", tree: "B" }], [{ id: "b3", tree: "C" }], [{ id: "b4", tree: "D" }]] };
	it("reads frame by frame, left to right and line by line", () => {
		// D in frame 1 (line 0), B in frame 100 (line 1): A C | D || B
		expect(readingOrder(a, { D: 1, B: 100 })).toEqual(["A", "C", "D", "B"]);
		expect(readingOrder(a, {})).toEqual(["A", "B", "C", "D"]);
	});
	it("knows a frame's line", () => {
		expect(frameLine(0)).toBe(0);
		expect(frameLine(3)).toBe(0);
		expect(frameLine(205)).toBe(2);
	});
});

describe("a card dropped at the edge of its own sub-group", () => {
	it("goes to that end inside the sub-group", () => {
		const arr = {
			rows: [[{ id: "b1", tree: { dir: "col", items: ["e", { dir: "row", items: [{ dir: "col", items: ["f", "h"], group: { id: "red", color: "3" } }], group: { id: "blue", color: "1" } }] }, color: "4" }]],
		} as unknown as TocArrangement;
		const out = moveIn(arr, { kind: "card", card: "h" }, { kind: "beside", sub: "red", side: "top" }, ["f", "h", "e"], "n");
		expect(JSON.stringify(out.rows[0]![0]!.tree)).toContain('"items":["h","f"],"group":{"id":"red"');
	});
});

describe("groupCells", () => {
	it("makes a new group of loose cells where the first one is", () => {
		const arr: TocArrangement = { rows: [[{ id: "a", tree: "A" }, { id: "b", tree: "B" }, { id: "c", tree: "C" }]] };
		const out = groupCells(arr, ["C", "A"], ["A", "B", "C"], "g");
		const g = out.rows.flat().find((b) => b.id === "g")!;
		expect(cardsOf(g.tree)).toEqual(["A", "C"]);
		expect(isGroup(g)).toBe(true);
		expect(out.rows.flat().map((b) => b.id)).toEqual(["g", "b"]);
	});
	it("makes a sub-group inside the group the cells are in", () => {
		const arr: TocArrangement = { rows: [[{ id: "g1", tree: { dir: "row", items: ["A", "B", "C"] } }]] };
		const out = groupCells(arr, ["B", "C"], ["A", "B", "C"], "s");
		const block = out.rows[0]![0]!;
		expect(cardsOf(block.tree)).toEqual(["A", "B", "C"]);
		expect(findSub(out, "s")).not.toBeNull();
	});
	it("keeps the groups and sub-groups chosen inside the new group", () => {
		const kids = ["A", "B", "C", "D", "E", "F"];
		const arr: TocArrangement = {
			rows: [
				[{ id: "g1", color: "3", tree: { dir: "row", items: ["A", "B"] } }, { id: "g2", tree: { dir: "col", items: ["C", { dir: "row", items: ["D", "E"], group: { id: "s1", color: "5" } }] } }],
				[{ id: "f", tree: "F" }],
			],
		};
		const out = groupCells(arr, kids, kids, "g");
		expect(out.rows.flat().length).toBe(1);
		const g = out.rows[0]![0]!;
		expect(g.id).toBe("g");
		expect(cardsOf(g.tree)).toEqual(kids);
		expect(findSub(out, "g1")?.split.group?.color).toBe("3");
		expect(findSub(out, "g2")).not.toBeNull();
		expect(findSub(out, "s1")?.split.group?.color).toBe("5");
		expect(cardsOf(findSub(out, "s1")!.split)).toEqual(["D", "E"]);
	});
	it("leaves a single cell alone", () => {
		const arr: TocArrangement = { rows: [[{ id: "a", tree: "A" }]] };
		expect(groupCells(arr, ["A"], ["A"], "g")).toBe(arr);
	});
});
