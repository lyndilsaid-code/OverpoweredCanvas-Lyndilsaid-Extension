import { describe, expect, it } from "vitest";
import type { CanvasFileData } from "../../data/json-canvas";
import { exportClean } from "../canvas-markdown/note";
import { buildStructure } from "../canvas-markdown/structure";
import { looksPacked, parseBlocks } from "./blocks";
import { levels } from "./hierarchy";
import { changeLevel, moveBlocks } from "./outline-edit";
import { joinUp, splitAt } from "./flow-edit";

/** The branch Alessio reported on 26 Dec, as it is on the board (his words, without the links). */
const TREE: [string, string | null, string][] = [
	["r", null, "Litiasi urinaria"],
	["d", "r", "DIAGNOSI"],
	["es", "d", "Esami strumentali"],
	["eco", "es", "Ecografia"],
	["rx", "es", "Radiografia"],
	["rx1", "rx", "permette di osservare calcoli di almeno 5 mm"],
	["rx2", "rx", "non si vedono i calcoli da acido urico"],
	["tac", "es", "TAC senza mezzo di contrasto"],
	["tac1", "tac", "ci permette di identificare il calcolo"],
	["cmd", "tac", "TAC con mezzo di contrasto"],
	["cmd1", "cmd", "solo per pianificare il trattamento"],
	["cmd2", "cmd1", "mezzo di contrasto è nefrotossico"],
	["rm", "es", "Risonanza magnetica"],
	["rm1", "rm", "calcoli appaiono neri"],
	["lab", "d", "Esami lab"],
	["ur", "lab", "Esami delle urine"],
];
const depth = (id: string): number => {
	const p = TREE.find((t) => t[0] === id)![1];
	return p ? depth(p) + 1 : 0;
};
const board: CanvasFileData = {
	nodes: TREE.map(([id, , text], i) => ({ id, type: "text", text, x: depth(id) * 500, y: i * 100, width: 300, height: 60 })),
	edges: TREE.filter((t) => t[1]).map(([id, p]) => ({ id: `e-${id}`, fromNode: p!, toNode: id })),
};
const RULES = { off: null, "children 1": { rule: "children", n: 1 }, "children 2": { rule: "children", n: 2 }, "children 3": { rule: "children", n: 3 }, "depth 2": { rule: "depth", n: 2 }, "depth 3": { rule: "depth", n: 3 }, "depth 4": { rule: "depth", n: 4 }, "depth 6": { rule: "depth", n: 6 } } as const;

describe("a note made from a map shows the map's own hierarchy", () => {
	for (const [name, autoHeaders] of Object.entries(RULES))
		for (const plain of [false, true])
			it(`headers ${name}, first level ${plain ? "plain" : "bullets"}`, () => {
				const { md } = exportClean(board, { notePath: "n.md", canvasPath: "n.canvas", rtl: false, freeLabel: "Free", indent: "\t", plain, autoHeaders });
				const blocks = parseBlocks(md, { packed: plain });
				const at = levels(blocks);
				expect(blocks.map((b, i) => `${at[i]!.depth} ${b.body}`)).toEqual(TREE.map(([id, , text]) => `${depth(id)} ${text}`));
			});

	it("knows such a note by itself when its canvas data is gone, and leaves other notes alone", () => {
		const note = (plain: boolean) => exportClean(board, { notePath: "n.md", canvasPath: "n.canvas", rtl: false, freeLabel: "Free", indent: "\t", plain, autoHeaders: { rule: "depth", n: 3 } }).md;
		expect(looksPacked(note(true))).toBe(true);
		expect(looksPacked(note(false))).toBe(false);
		expect(looksPacked("- a long line that\ngoes on here\n- another one that\ngoes on too")).toBe(false);
		expect(buildStructure(board, { rtl: false, freeLabel: "" }).roots).toEqual(["r"]);
	});
});

describe("editing a packed note keeps it packed", () => {
	const note = "# T\nA\n- a1\n\t- a11\nB\n- b1\nC";
	const parse = (t: string) => parseBlocks(t, { packed: true });
	const at = (t: string, body: string) => parse(t).findIndex((b) => b.body === body);
	const show = (t: string) => {
		const b = parse(t);
		return b.map((x) => `${x.kind === "heading" ? "#" : x.depth} ${x.body}`);
	};
	it("a line goes under the one above and comes back", () => {
		const inside = changeLevel(note, parse(note), [at(note, "B")], 1)!;
		expect(inside).toBe("# T\nA\n- a1\n\t- a11\n- B\n\t- b1\nC");
		expect(changeLevel(inside, parse(inside), [at(inside, "B")], -1)).toBe(note);
		expect(changeLevel(note, parse(note), [at(note, "a1")], -1)).toBe("# T\nA\na1\n- a11\nB\n- b1\nC");
	});
	it("moves a branch between levels", () => {
		expect(show(moveBlocks(note, parse(note), [at(note, "a1")], at(note, "C"), "after")!)).toEqual(["# T", "0 A", "0 B", "1 b1", "0 C", "0 a1", "1 a11"]);
		expect(show(moveBlocks(note, parse(note), [at(note, "B")], at(note, "a1"), "child")!)).toEqual(["# T", "0 A", "1 a1", "2 a11", "2 B", "3 b1", "0 C"]);
	});
	it("Enter and Backspace work on the line itself", () => {
		const b = parse(note)[at(note, "B")]!;
		expect(show(splitAt(note, b, "BX", 1).text)).toEqual(["# T", "0 A", "1 a1", "2 a11", "0 B", "0 X", "1 b1", "0 C"]);
		expect(show(joinUp(note, parse(note), at(note, "C"), "C")!.text)).toEqual(["# T", "0 A", "1 a1", "2 a11", "0 B", "1 b1C"]);
	});
});
