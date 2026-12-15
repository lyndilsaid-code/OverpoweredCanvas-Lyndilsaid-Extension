/**
 * The user's examples (spec of 15 Dec, drawn on the iPad), rebuilt with their coordinates and read
 * as outlines. Each expected outline is the one the user wrote beside the drawing.
 */
import { describe, expect, it } from "vitest";
import { interpret } from "./interpret";
import type { Pt, SchemaCard, SchemaItem, SchemaShape } from "./model";

let n = 0;
const card = (text: string, x: number, y: number, w: number, h: number): SchemaCard => ({ id: `c-${text}`, text, x, y, w, h });
const rect = (id: string, x0: number, y0: number, x1: number, y1: number): SchemaShape => ({ id, kind: "box", form: "rect", pts: [p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)] });
const p = (x: number, y: number): Pt => ({ x, y });
const bar = (pts: Pt[], extra: Partial<{ arrows: Pt[]; tags: { level: number; at: Pt }[] }> = {}): SchemaShape => ({ id: `bar-${n++}`, kind: "bar", pts, ...extra });

/** The outline as nested [text, heading, children] for easy comparison. */
const shape = (items: SchemaItem[]): unknown[] => items.map((i) => (i.children.length ? [i.heading ? `${"#".repeat(i.heading)} ${i.text}` : i.text, shape(i.children)] : i.heading ? `${"#".repeat(i.heading)} ${i.text}` : i.text));

describe("schema mode: reading the drawing", () => {
	it("example 1: the L-shaped box with dots, a divider and consequence bars", () => {
		const cards = [
			card("A", 200, 180, 55, 60),
			card("B", 205, 270, 57, 75),
			card("C", 205, 408, 57, 57),
			card("D", 290, 410, 80, 55),
			card("E", 300, 175, 75, 70),
			card("F", 292, 265, 66, 43),
			card("G", 292, 330, 63, 42),
			card("H", 380, 325, 70, 47),
			card("I", 465, 322, 35, 50),
			card("L", 410, 400, 85, 65),
		];
		const shapes: SchemaShape[] = [
			{ id: "L", kind: "box", form: "poly", pts: [p(180, 155), p(390, 155), p(390, 280), p(515, 280), p(515, 485), p(180, 485)] },
			bar([p(278, 155), p(278, 382), p(382, 382), p(382, 485)]),
			{ id: "d1", kind: "dots", pts: [p(205, 258), p(250, 262)] },
			{ id: "d2", kind: "dots", pts: [p(278, 405), p(278, 465)] },
			{ id: "d3", kind: "dots", pts: [p(300, 255), p(350, 258)] },
			{ id: "d4", kind: "dots", pts: [p(295, 318), p(340, 322)] },
			{ id: "d5", kind: "dots", pts: [p(458, 330), p(458, 365)] },
			{ id: "k1", kind: "conseq", form: "bar", pts: [p(195, 370), p(255, 370)], toward: p(225, 395), preset: { kind: "text", text: "Consegue" } },
			{ id: "k2", kind: "conseq", form: "bar", pts: [p(366, 318), p(366, 372)], toward: p(385, 345), preset: { kind: "none" } },
			{ id: "k3", kind: "conseq", form: "bar", pts: [p(400, 392), p(490, 392)], toward: p(450, 410), preset: { kind: "none" } },
		];
		expect(shape(interpret({ cards, shapes }))).toEqual(["A", "B", ["Consegue", ["C", "D"]], "E", "F", ["G", ["H", ["I", ["L"]]]]]);
	});

	it("example 2: page bars are read left to right, top to bottom; arrows change only the order", () => {
		const page = { x: 243, y: 235, w: 690, h: 535 };
		const cards = [card("left", 340, 390, 60, 30), card("right", 590, 390, 60, 30), card("bottom", 400, 620, 60, 30)];
		const plain = [bar([p(243, 320), p(933, 320)]), bar([p(478, 320), p(478, 545)]), bar([p(243, 545), p(933, 545)])];
		expect(shape(interpret({ cards, shapes: plain, pages: [page] }))).toEqual(["left", "right", "bottom"]);
		const arrows = [bar([p(243, 320), p(933, 320)], { arrows: [p(603, 345)] }), bar([p(478, 320), p(478, 545)], { arrows: [p(418, 402)] }), bar([p(243, 545), p(933, 545)], { arrows: [p(400, 590)] })];
		expect(shape(interpret({ cards, shapes: arrows, pages: [page] }))).toEqual(["right", "left", "bottom"]);
	});

	it("titles on the bars, free boxes starting with the next heading, connectors and an H sign", () => {
		const page = { x: 268, y: 100, w: 690, h: 700 };
		const cards = [
			card("A", 365, 212, 58, 25),
			card("D", 548, 195, 40, 25),
			card("I", 340, 440, 30, 25),
			card("B", 300, 318, 30, 25),
			card("C", 398, 315, 50, 35),
			card("E", 553, 290, 30, 30),
			card("F", 658, 282, 50, 35),
			card("G", 738, 285, 45, 35),
			card("H", 744, 340, 40, 35),
			card("L", 318, 538, 30, 30),
			card("M", 455, 545, 30, 35),
			card("N", 522, 550, 40, 35),
			card("O", 580, 550, 50, 35),
		];
		const shapes: SchemaShape[] = [
			bar([p(268, 205), p(958, 205)]),
			bar([p(268, 428), p(958, 428)]),
			bar([p(268, 660), p(958, 660)]),
			bar([p(502, 205), p(502, 428)]),
			rect("hA", 352, 205, 432, 245),
			rect("hD", 537, 205, 657, 232),
			rect("hI", 312, 428, 418, 478),
			rect("bB", 290, 312, 340, 350),
			rect("bC", 385, 298, 482, 365),
			{ id: "l1", kind: "link", from: "bB", to: ["bC"], pts: [p(340, 335), p(385, 335)] },
			rect("bE", 545, 282, 592, 328),
			rect("bF", 648, 272, 725, 328),
			rect("bG", 725, 272, 800, 328),
			rect("bH", 735, 328, 798, 380),
			{ id: "l2", kind: "link", from: "bE", to: ["bF"], pts: [p(592, 305), p(648, 305)] },
			{ id: "h", kind: "head", at: p(790, 282) },
			rect("bL", 308, 530, 370, 578),
			rect("bM", 443, 528, 515, 595),
			rect("bNO", 515, 537, 648, 598),
			{ id: "d", kind: "dots", pts: [p(570, 555), p(570, 590)] },
			{ id: "l3", kind: "link", from: "bL", to: ["bM"], pts: [p(370, 555), p(443, 555)] },
			{ id: "l4", kind: "link", from: "bM", to: ["bNO"], pts: [p(515, 560), p(515, 560)] },
		];
		expect(shape(interpret({ cards, shapes, pages: [page] }))).toEqual([
			["# A", [["## B", ["C"]]]],
			["# D", [["## E", ["F", "H", "### G"]]]],
			["# I", [["## L", [["M", ["N", "O"]]]]]],
		]);
	});

	it("a titled box linked to two boxes: a consequence line, or headings when they have titles", () => {
		const cards = [card("A", 430, 228, 40, 30), card("B", 378, 292, 57, 62), card("C", 470, 295, 62, 65), card("D", 745, 180, 65, 55), card("E", 855, 180, 52, 60), card("F", 800, 380, 45, 85), card("G", 868, 385, 50, 80)];
		const base: SchemaShape[] = [
			rect("bA", 348, 212, 578, 395),
			rect("hA", 415, 212, 495, 272),
			{ id: "d", kind: "dots", pts: [p(452, 295), p(452, 355)] },
			rect("bDE", 730, 155, 935, 275),
			rect("bFG", 785, 345, 958, 490),
			{ id: "l", kind: "link", from: "bA", to: ["bDE", "bFG"], pts: [p(578, 300), p(650, 300), p(650, 200), p(730, 200)] },
		];
		expect(shape(interpret({ cards, shapes: base }))).toEqual([["# A", ["B", "C", ["Ne consegue che", ["D", "E", "F", "G"]]]]]);
		const titled = [...base, rect("hX", 760, 140, 800, 170), rect("hY", 840, 330, 880, 360)];
		const withTitles = [...cards, card("X", 765, 145, 30, 20), card("Y", 845, 335, 30, 20)];
		expect(shape(interpret({ cards: withTitles, shapes: titled }))).toEqual([["# A", ["B", "C", ["## X", ["D", "E"]], ["## Y", ["F", "G"]]]]]);
	});

	it("tags with + signs on the bars set the heading levels", () => {
		const page = { x: 105, y: 100, w: 810, h: 620 };
		const cards = [card("A", 342, 400, 50, 45), card("C", 665, 315, 30, 30), card("D", 660, 455, 30, 30), card("B", 342, 625, 45, 40)];
		const shapes: SchemaShape[] = [
			bar([p(105, 245), p(915, 245)], { tags: [{ level: 1, at: p(450, 285) }, { level: 2, at: p(675, 277) }] }),
			bar([p(590, 245), p(590, 535)]),
			bar([p(590, 375), p(915, 375)], { tags: [{ level: 2, at: p(672, 405) }] }),
			bar([p(105, 535), p(915, 535)], { tags: [{ level: 1, at: p(488, 565) }] }),
		];
		expect(shape(interpret({ cards, shapes, pages: [page] }))).toEqual(["# A", "## C", "## D", "# B"]);
	});

	it("the final example: + and ++ sections, a titled bar and a box under it", () => {
		const page = { x: 45, y: 200, w: 970, h: 500 };
		const cards = [card("A", 175, 290, 48, 58), card("B", 190, 540, 48, 40), card("C", 668, 515, 32, 38), card("D", 822, 440, 40, 50), card("E", 935, 430, 40, 50)];
		const shapes: SchemaShape[] = [
			bar([p(45, 272), p(1015, 272)], { tags: [{ level: 1, at: p(298, 300) }] }),
			bar([p(45, 432), p(378, 425), p(378, 272)], { tags: [{ level: 2, at: p(205, 475) }] }),
			bar([p(45, 600), p(1015, 600)]),
			bar([p(640, 272), p(640, 600)], { tags: [{ level: 2, at: p(676, 413) }] }),
			rect("hA", 130, 272, 258, 370),
			rect("hC", 640, 495, 738, 585),
			rect("bD", 808, 402, 892, 518),
			rect("bE", 918, 415, 985, 505),
			{ id: "l", kind: "link", from: "bD", to: ["bE"], pts: [p(892, 460), p(918, 460)] },
		];
		expect(shape(interpret({ cards, shapes, pages: [page] }))).toEqual(["# A", "## B", ["## C", [["### D", ["E"]]]]]);
	});
	it("puts what an arrow between two cards leads to straight under the first card", () => {
		const r = (id: string, x: number, y: number): SchemaCard => ({ id, text: id, x, y, w: 120, h: 50 });
		const cards = [r("A", -280, -150), r("B", -280, -60), r("C", 60, -150), r("D", 60, 60)];
		const shapes: SchemaShape[] = [
			{ id: "bx", kind: "box", form: "rect", pts: [p(-310, -180), p(210, -180), p(210, 140), p(-310, 140)] },
			{ id: "br", kind: "bar", pts: [p(-50, -180), p(-50, 140)] },
			{ id: "cq", kind: "conseq", form: "arrow", pts: [p(120, -70), p(122, 20)], toward: p(122, 38) },
		];
		expect(shape(interpret({ cards, shapes, consequence: "So" }))).toEqual(["A", "B", ["C", ["D"]]]);
	});
	it("reads arrows between cards, a bracket bar and a brace (15 Dec, second document)", () => {
		const c = (id: string, x: number, y: number, w: number, h: number): SchemaCard => ({ id, text: id, x, y, w, h });
		const cards = [
			c("A", 350, 425, 80, 105), c("B", 470, 445, 90, 100), c("C", 600, 455, 70, 95), c("F", 385, 595, 120, 95), c("E", 575, 615, 90, 80), c("D", 715, 610, 110, 95),
			c("A2", 745, 425, 75, 75), c("B2", 885, 435, 65, 75), c("C2", 1055, 440, 70, 95), c("E2", 930, 605, 80, 100), c("D2", 1055, 605, 85, 100),
		];
		const shapes: SchemaShape[] = [
			{ id: "box", kind: "box", form: "rect", pts: [p(305, 365), p(1190, 365), p(1190, 750), p(305, 750)] },
			{ id: "split", kind: "bar", pts: [p(705, 365), p(705, 528), p(905, 528), p(905, 750)] },
			{ id: "d1", kind: "dots", pts: [p(448, 455), p(448, 480), p(448, 510)] },
			{ id: "d2", kind: "dots", pts: [p(575, 465), p(575, 500), p(575, 535)] },
			{ id: "br", kind: "dots", bracket: true, pts: [p(328, 568), p(650, 572)] },
			{ id: "a1", kind: "conseq", form: "arrow", pts: [p(680, 548), p(730, 590)], toward: p(740, 600) },
			{ id: "a2", kind: "conseq", form: "arrow", pts: [p(712, 655), p(668, 655)], toward: p(660, 655) },
			{ id: "d3", kind: "dots", pts: [p(537, 615), p(537, 660), p(537, 705)] },
			{ id: "d4", kind: "dots", pts: [p(848, 440), p(848, 470), p(848, 505)] },
			{ id: "brace", kind: "conseq", form: "brace", pts: [p(990, 430), p(990, 560)], toward: p(1030, 495) },
			{ id: "d5", kind: "dots", pts: [p(1052, 568), p(1080, 568), p(1112, 568)] },
		];
		// E2 has no dots of its own: it stays after the brace's consequence.
		expect(shape(interpret({ cards, shapes, consequence: "So" }))).toEqual(["A", "B", ["C", [["D", ["E", "F"]]]], "A2", "B2", ["So", ["C2", "D2"]], "E2"]);
	});

	it("puts a box joined by a plain connector at the same level, right after the first", () => {
		const cards: SchemaCard[] = [{ id: "A", text: "A", x: 10, y: 10, w: 60, h: 30 }, { id: "B", text: "B", x: 410, y: 10, w: 60, h: 30 }, { id: "C", text: "C", x: 210, y: 210, w: 60, h: 30 }];
		const shapes: SchemaShape[] = [
			{ id: "b1", kind: "box", form: "rect", pts: [p(0, 0), p(100, 0), p(100, 60), p(0, 60)] },
			{ id: "b2", kind: "box", form: "rect", pts: [p(400, 0), p(500, 0), p(500, 60), p(400, 60)] },
			{ id: "b3", kind: "box", form: "rect", pts: [p(200, 200), p(300, 200), p(300, 260), p(200, 260)] },
			{ id: "l", kind: "link", from: "b1", to: ["b3"], same: true, pts: [p(100, 30), p(200, 230)] },
		];
		expect(shape(interpret({ cards, shapes }))).toEqual(["A", "C", "B"]);
	});
	it("a bar with an arrow: a consequence of all the cards before it; a plain arrow: children of one card (15 Dec 19:00)", () => {
		const c = (id: string, x: number, y: number): SchemaCard => ({ id, text: id, x, y, w: 210, h: 220 });
		const cards = [c("A", 655, 505), c("B", 1020, 510), c("C", 1385, 510), c("D", 1745, 540), c("G", 650, 885), c("F", 1055, 870), c("E", 1460, 870)];
		const shapes: SchemaShape[] = [
			{ id: "box", kind: "box", form: "rect", pts: [p(515, 435), p(2050, 435), p(2050, 1200), p(515, 1200)] },
			{ id: "d1", kind: "dots", pts: [p(950, 520), p(950, 620), p(958, 710)] },
			{ id: "d2", kind: "dots", pts: [p(1318, 535), p(1318, 625), p(1325, 690)] },
			{ id: "br", kind: "dots", bracket: true, pts: [p(648, 812), p(1510, 835)] },
			{ id: "cq", kind: "conseq", form: "bar", pts: [p(1625, 542), p(1625, 770)], toward: p(1715, 660) },
			{ id: "ar", kind: "conseq", form: "arrow", pts: [p(1838, 815), p(1838, 990), p(1710, 980)], toward: p(1690, 980) },
			{ id: "d3", kind: "dots", pts: [p(955, 880), p(968, 970), p(975, 1025)] },
			{ id: "d4", kind: "dots", pts: [p(1350, 910), p(1355, 980), p(1358, 1050)] },
		];
		expect(shape(interpret({ cards, shapes, consequence: "So" }))).toEqual(["A", "B", "C", ["So", [["D", ["E", "F", "G"]]]]]);
	});
	it("bracket bars with + tags make section headings (15 Dec 19:33)", () => {
		const c = (id: string, x: number, y: number): SchemaCard => ({ id, text: id, x, y, w: 130, h: 130 });
		const cards = [c("A", 1090, 700), c("B", 1320, 705), c("C", 1495, 720), c("D", 1115, 905), c("E", 1335, 915), c("F", 1105, 1200), c("G", 1295, 1190)];
		const shapes: SchemaShape[] = [
			{ id: "box", kind: "box", form: "rect", pts: [p(995, 650), p(1660, 680), p(1655, 1410), p(995, 1375)] },
			{ id: "plus", kind: "dots", bracket: true, level: 1, pts: [p(1295, 870), p(1575, 885)] },
			{ id: "plus2", kind: "dots", bracket: true, level: 2, pts: [p(1135, 1090), p(1515, 1090)] },
		];
		expect(shape(interpret({ cards, shapes, section: "S" }))).toEqual(["A", ["# S", ["B", "C"]], ["# S", [["## S", ["D", "E"]], ["## S", ["F", "G"]]]]]);
	});
});
