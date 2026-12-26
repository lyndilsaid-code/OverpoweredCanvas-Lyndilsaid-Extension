import { describe, expect, it } from "vitest";
import { parseBlocks } from "./blocks";
import { blockAnchor } from "./ink";
import { allNodes, canvasToLines, cellKey, motherTree, convCanvas, convRanges, convTree, familyColors, pruneTree, layoutConv, mermaidOf, rangeFor, roomRanges, readConvs, readStyle, readStyles, shrinkAt, styleOf, tableRows, boxMarkdown, CONV_KINDS, DEFAULT_STYLES, type ConvBox } from "./convert";

const note = ["# Heart", "", "Intro text.", "", "## Chambers", "", "- Atria", "\t- Right", "\t- Left", "- [ ] Ventricles", "", "## Valves", "", "- Mitral", "", "# Next", "", "Other."].join("\n");
const blocks = parseBlocks(note);
const at = (body: string) => blocks.findIndex((b) => b.body === body);

describe("convert: ranges and tree", () => {
	it("a heading takes its whole section", () => {
		expect(rangeFor(blocks, [at("Heart")])).toEqual([at("Heart"), at("Next")]);
		expect(rangeFor(blocks, [at("Atria")])).toEqual([at("Atria"), at("Left") + 1]);
	});
	it("builds the hierarchy from headings, items and paragraphs", () => {
		const t = convTree(blocks, at("Heart"), at("Next"));
		expect(t.i).toBe(at("Heart"));
		expect(t.children.map((c) => blocks[c.i]!.body)).toEqual(["Intro text.", "Chambers", "Valves"]);
		const ch = t.children[1]!;
		expect(ch.children.map((c) => blocks[c.i]!.body)).toEqual(["Atria", "Ventricles"]);
		expect(ch.children[0]!.children.map((c) => c.depth)).toEqual([3, 3]);
	});
	it("several tops hang from a root of their own", () => {
		const t = convTree(blocks, at("Atria"), at("Ventricles") + 1);
		expect(t.i).toBe(-1);
		expect(t.children.length).toBe(2);
	});
	it("parts are found again by their anchors and never overlap", () => {
		const a = { id: "1", a: blockAnchor(blocks, at("Chambers")), z: blockAnchor(blocks, at("Ventricles")), kind: "map" as const };
		const b = { id: "2", a: blockAnchor(blocks, at("Atria")), z: blockAnchor(blocks, at("Left")), kind: "tree" as const };
		const r = convRanges(blocks, readConvs([a, b, { junk: 1 }]));
		expect(r.length).toBe(1);
		expect([r[0]!.from, r[0]!.to]).toEqual([at("Chambers"), at("Ventricles") + 1]);
	});
	it("styles fill in from the defaults", () => {
		const s = readStyles({ map: { boxWidth: 99, shape: "bad" } });
		expect(s.map.boxWidth).toBe(60);
		expect(s.map.shape).toBe("rounded");
	});
});

describe("convert: layouts", () => {
	const t = convTree(blocks, at("Heart"), at("Next"));
	const size = (i: number) => ({ w: 40 + (blocks[i]?.body.length ?? 3) * 6, h: 24 });
	const overlap = (a: ConvBox, b: ConvBox) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
	for (const kind of ["map", "radial", "fishbone", "tree", "diagram"] as const) {
		it(`${kind}: every block one box, none overlapping, a line to each child`, () => {
			const d = layoutConv(kind, t, size, { gapX: 30, gapY: 10, line: "curve" });
			const shown = d.boxes.filter((b) => !b.hidden);
			expect(shown.map((b) => b.i).sort((a, b) => a - b)).toEqual(allNodes(t).map((n) => n.i).sort((a, b) => a - b));
			for (const a of shown) for (const b of shown) if (a !== b) expect(overlap(a, b), `${blocks[a.i]?.body} / ${blocks[b.i]?.body}`).toBe(false);
			expect(Math.min(...shown.map((b) => b.x))).toBe(0);
			expect(d.width).toBeGreaterThan(0);
			expect(d.links.length).toBeGreaterThanOrEqual(allNodes(t).length - 1);
		});
	}
	it("a forest as a tree and a diagram", () => {
		const f = convTree(blocks, at("Atria"), at("Ventricles") + 1);
		for (const kind of ["tree", "diagram"] as const) {
			const d = layoutConv(kind, f, size, { gapX: 30, gapY: 10, line: "elbow" });
			expect(d.boxes.filter((b) => !b.hidden).length).toBe(4);
			expect(d.links.length).toBe(2);
		}
	});
	it("table rows: one per leaf, each cell spanning its leaves", () => {
		const rows = tableRows(t);
		expect(rows.length).toBe(5);
		expect(rows[0]![0]!.span).toBe(5);
		expect(rows[0]!.map((c) => c.col)).toEqual([0, 1]);
	});
	it("Mermaid: one line per box and per link, links shown as text", () => {
		const m = mermaidOf(t, (i) => boxMarkdown(blocks[i]!), "diagram");
		expect(m.split("\n")[0]).toBe("flowchart TD");
		expect(m).toContain('["Heart"]');
		expect((m.match(/-->/g) ?? []).length).toBe(allNodes(t).length - 1);
		expect(CONV_KINDS.length).toBe(10);
	});
});

describe("convert: back from the Infinite paper", () => {
	it("a canvas comes back as the same Markdown", () => {
		const from = at("Chambers");
		const to = at("Ventricles") + 1;
		const t = convTree(blocks, from, to);
		const size = () => ({ w: 80, h: 24 });
		const d = layoutConv("tree", t, size, { gapX: 30, gapY: 10, line: "elbow" });
		const { canvas, cards } = convCanvas(blocks, d, t, 8);
		expect(canvas.nodes!.length).toBe(5);
		expect(canvasToLines(canvas, cards, "\t")).toBe(["## Chambers", "", "- Atria", "\t- Right", "\t- Left", "- [ ] Ventricles"].join("\n"));
		// A card moved under another and a new card: the move and the new item show in the lines.
		canvas.edges = canvas.edges!.map((e) => (e.toNode === `smd${at("Ventricles")}` ? { ...e, fromNode: `smd${at("Atria")}` } : e));
		canvas.nodes!.push({ id: "new1", type: "text", text: "Septum", x: 400, y: 500, width: 80, height: 30 });
		canvas.edges!.push({ id: "en", fromNode: `smd${at("Chambers")}`, toNode: "new1" });
		const back = canvasToLines(canvas, cards, "\t");
		expect(back).toContain("\t- [ ] Ventricles");
		expect(back).toContain("- Septum");
	});
});

describe("convert: the look of tables (23 Dec)", () => {
	it("colors by family: sisters of one mother share a color, another mother's children another", () => {
		const t = convTree(blocks, at("Heart"), at("Next"));
		const c = familyColors(t);
		expect(c.get(at("Right"))).toBe(c.get(at("Left")));
		expect(c.get(at("Atria"))).toBe(c.get(at("Ventricles")));
		expect(c.get(at("Right"))).not.toBe(c.get(at("Atria")));
		expect(c.get(at("Mitral"))).not.toBe(c.get(at("Right")));
	});
	it("deeper levels a little smaller, never below a floor", () => {
		expect(shrinkAt(0)).toBe(1);
		expect(shrinkAt(1)).toBeLessThan(1);
		expect(shrinkAt(2)).toBeLessThan(shrinkAt(1));
		expect(shrinkAt(30)).toBeGreaterThanOrEqual(0.62);
	});
	it("defaults: text at the note's size, shrink on, start at the indent, colors as backgrounds by family", () => {
		const st = DEFAULT_STYLES.table;
		expect(st.size).toBe(100);
		expect([st.shrink, st.start, st.paint, st.by, st.zoomCell]).toEqual([true, "indent", "fill", "family", false]);
		expect(DEFAULT_STYLES.columns.by).toBe("column");
	});
	it("a part's options win over the note's, the note's over the settings", () => {
		const conv = { id: "1", a: blockAnchor(blocks, 0), z: blockAnchor(blocks, 1), kind: "table" as const, opts: { paint: "fill" as const } };
		const st = styleOf(conv, readStyles(null), { paint: "text", border: 3 });
		expect(st.paint).toBe("fill");
		expect(st.border).toBe(3);
	});
	it("reads the new options and drops wrong values", () => {
		expect(readStyle({ zoomCell: true, shrink: false, start: "margin", paint: "text", by: "column", border: 2.5 })).toEqual({ zoomCell: true, shrink: false, start: "margin", paint: "text", by: "column", border: 2.5 });
		expect(readStyle({ start: "x", paint: 3, by: "?" })).toEqual({});
		expect(readStyle({ border: 99 }).border).toBe(8);
	});
});

describe("convert: depth and boxes on their own (23 Dec, session 6)", () => {
	const t = convTree(blocks, at("Heart"), at("Next"));
	it("past the depth, branches go out of the part, each with the box it hangs from", () => {
		const p = pruneTree(t, 3);
		expect(allNodes(p.tree).map((n) => n.i)).not.toContain(at("Right"));
		expect(p.cuts).toEqual([at("Atria")]);
		expect(p.rest.get(at("Right"))).toBe(at("Atria"));
		expect(p.rest.get(at("Left"))).toBe(at("Atria"));
		expect(pruneTree(t, 0).cuts).toEqual([]);
	});
	it("a box's branch on its own leaves the rest whole", () => {
		const p = pruneTree(t, 0, (i) => i === at("Atria"));
		expect(p.cuts).toEqual([at("Atria")]);
		expect(allNodes(p.tree).map((n) => n.i)).toContain(at("Mitral"));
		expect(p.rest.has(at("Mitral"))).toBe(false);
	});
	it("a paragraph at the edge after a list belongs to the heading, not to the last item", () => {
		const b2 = parseBlocks("# H\n\n- a\n\t- b\n\nAfter.\n");
		const t2 = convTree(b2, 0, b2.length);
		expect(t2.children.map((c) => b2[c.i]!.body)).toEqual(["a", "After."]);
	});
	it("boxes' own choices are kept and read back", () => {
		const key = cellKey(blocks, at("Atria"));
		const raw = [{ id: "1", a: blockAnchor(blocks, at("Chambers")), z: blockAnchor(blocks, at("Left")), kind: "table", cells: { [key]: { cut: true, color: "#123456" }, bad: { x: 1 } }, opts: { depth: 2, rest: "section", perColumn: 4 } }];
		const [c] = readConvs(JSON.parse(JSON.stringify(raw)));
		expect(c!.cells).toEqual({ [key]: { cut: true, color: "#123456" } });
		expect(c!.opts).toEqual({ depth: 2, rest: "section", perColumn: 4 });
	});
});

describe("convert: a line's children (23 Dec, session 7)", () => {
	it("the part starts below the mother line, which stays a line of her own", () => {
		const c = { id: "1", a: blockAnchor(blocks, at("Atria")), z: blockAnchor(blocks, at("Left")), kind: "table" as const, target: "children" as const };
		const [r] = convRanges(blocks, [c]);
		expect(r).toEqual({ conv: c, from: at("Right"), to: at("Left") + 1, mother: at("Atria") });
		expect(convRanges(blocks, [{ ...c, a: blockAnchor(blocks, at("Mitral")), z: blockAnchor(blocks, at("Mitral")) }])).toEqual([]);
	});
	it("the children's tree hangs from a box of the mother", () => {
		const t = motherTree(convTree(blocks, at("Right"), at("Left") + 1), at("Atria"));
		expect(t.i).toBe(at("Atria"));
		expect(t.children.map((n) => [n.i, n.depth])).toEqual([[at("Right"), 1], [at("Left"), 1]]);
	});
	it("reads look kinds and the target back", () => {
		const [c] = readConvs([{ id: "x", a: blockAnchor(blocks, 0), z: blockAnchor(blocks, 1), kind: "section", target: "children" }]);
		expect([c!.kind, c!.target]).toEqual(["section", "children"]);
	});
});

describe("convert: hidden pages (26 Dec)", () => {
	const blocks = parseBlocks("- a\n\t- a1\n\t\t- a2\n- b\n\t- b1\n");
	const at = (body: string) => blocks.findIndex((b) => b.body === body);
	const room = (id: string, body: string) => readConvs([{ id, kind: "page", target: "children", a: blockAnchor(blocks, at(body)), z: blockAnchor(blocks, at(body)) }])[0]!;
	it("are never converted parts, and may lie inside one another", () => {
		const convs = [room("r1", "a"), room("r2", "a1")];
		expect(convRanges(blocks, convs)).toEqual([]);
		const r = roomRanges(blocks, convs, [], () => true);
		expect(r.map((x) => [x.conv.id, x.from, x.to])).toEqual([["r1", at("a1"), at("b")], ["r2", at("a2"), at("b")]]);
	});
	it("leave out a line that holds nothing", () => {
		expect(roomRanges(blocks, [room("r3", "b1")], [], () => true)).toEqual([]);
	});
});
