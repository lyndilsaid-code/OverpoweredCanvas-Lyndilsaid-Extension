import { describe, expect, it } from "vitest";
import { arrange, around, buildGraph, plain, readCanvas, readMarkdown, renameLinks, type GraphNote } from "./logic";

const note = (title: string, text = ""): GraphNote => ({ path: `${title}.canvas`, title, ...readMarkdown(text) });
const resolve = (link: string) => `${link}.canvas`;
const pairs = (g: ReturnType<typeof buildGraph>) => g.edges.map((e) => `${g.notes[e.a]!.title}-${g.notes[e.b]!.title}:${e.kind}`).sort();

describe("the graph of notes", () => {
	it("reads the links and words of a canvas, not its own page links", () => {
		const data = {
			nodes: [
				{ id: "a", type: "text", text: "See [[Folder/Cell|the cell]] and [[#x]]" },
				{ id: "b", type: "text", text: "[[Old name#a|Page 1]]", "x-opc": { inkNote: { text: "about [[Atom]]" } } },
				{ id: "c", type: "file", file: "Notes/Blood.md" },
				{ id: "g", type: "group", label: "Chemistry" },
			],
			edges: [{ id: "e", label: "leads to" }],
		};
		const r = readCanvas(JSON.stringify(data));
		expect(r.links).toEqual(["Folder/Cell", "Atom", "Notes/Blood.md"]);
		expect(r.words).toEqual(["See the cell and ", "Page 1", "about Atom", "Chemistry", "leads to"]);
		expect(readCanvas("{broken")).toEqual({ links: [], words: [] });
		expect(readCanvas("null")).toEqual({ links: [], words: [] });
		expect(readMarkdown("[x](My%20note.md#top)").links).toEqual(["My note.md"]);
	});
	it("connects notes by links and by titles said in others", () => {
		const g = buildGraph([note("Cuore", "vedi [[Sangue]]"), note("Sangue", "la pressione, e CUORE."), note("Pressione arteriosa"), note("Polmone", "la Pressione  Arteriósa sale; i cuori no"), note("12", "12")], resolve);
		expect(pairs(g)).toEqual(["Cuore-Sangue:link", "Polmone-Pressione arteriosa:mention"]);
		expect(buildGraph([note("Aria"), note("Mare", "aria")], resolve, false).edges).toEqual([]);
	});
	it("compares words without case, accents or punctuation", () => {
		expect(plain("  Perché, l’ÀNCORA? ")).toBe("perche l ancora");
	});
	it("keeps what is around a note", () => {
		const g = buildGraph([note("A1", "[[B1]]"), note("B1", "[[C1]]"), note("C1", "[[D1]]"), note("D1")], resolve);
		expect(around(g, "A1.canvas", 2).notes.map((n) => n.title)).toEqual(["A1", "B1", "C1"]);
		expect(around(g, "gone", 2)).toBe(g);
	});
	it("places connected notes nearer, always the same way, none on another", () => {
		const edges = [{ a: 0, b: 1, kind: "link" as const }];
		for (const deep of [false, true]) {
			const s = arrange(6, edges, deep);
			const d = (i: number, j: number) => Math.hypot(s[i]!.x - s[j]!.x, s[i]!.y - s[j]!.y, s[i]!.z - s[j]!.z);
			expect(s.every((p) => Number.isFinite(p.x + p.y + p.z) && (deep || p.z === 0))).toBe(true);
			for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) expect(d(i, j)).toBeGreaterThan(40);
			expect(d(0, 1)).toBeLessThan(Math.max(d(0, 2), d(0, 3), d(0, 4), d(0, 5)));
			expect(arrange(6, edges, deep)).toEqual(s);
		}
		expect(arrange(0, [], false)).toEqual([]);
	});
	it("renames only the links to that note", () => {
		expect(renameLinks("[[A#x|t]] [[A]] [[AB]] A", "A", "C$&")).toBe("[[C$&#x|t]] [[C$&]] [[AB]] A");
	});
});
