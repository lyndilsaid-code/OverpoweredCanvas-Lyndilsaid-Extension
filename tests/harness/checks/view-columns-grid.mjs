export const id = "view-columns-grid";
export const bug = "Column view, both ways (30 Dec 17:36): the children of the card in hand are not faded, on a child her sisters fade and the mother stays clear; a sign shows the children as a grid (the Grid mode's arrangement, or three a column) and back, borders grid > cell > group > sub-group, all in view, no card lost or over another";

const kids = ["a", "b", "c", "d", "e", "f", "g"];
const spec = [{ id: "R", type: "text", text: "Root", x: 0, y: 0, width: 260, height: 80 }, ...["m", "n", ...kids, "x", "y"].map((id, i) => ({ id, type: "text", text: id === "m" ? "# Mother card" : `Card ${id}\n\nwith some text in it`, x: 300, y: i * 100, width: 260, height: 80 }))];
const pairs = [["R", "m"], ["R", "n"], ...kids.map((k) => ["m", k]), ["b", "x"], ["b", "y"]];
const edges = pairs.map(([fromNode, toNode]) => ({ id: `e${toNode}`, fromNode, toNode, fromSide: "right", toSide: "left" }));

export async function run(page, h) {
	const shot = async (n) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
	const look = () => page.evaluate(() => {
		const el = document.querySelector(".opc-columns");
		const cards = [...el.querySelectorAll(".opc-columns-card")].map((c) => { const r = c.getBoundingClientRect(); return { id: c.dataset.id, o: Number(getComputedStyle(c).opacity), x: r.left, y: r.top, r: r.right, b: r.bottom, grid: !!c.closest(".opc-columns-grids") }; });
		const g = el.querySelector(".opc-columns-grids .opc-toc-sheet");
		const r = g?.getBoundingClientRect();
		const px = (e, pseudo) => (e ? parseFloat(getComputedStyle(e, pseudo).borderTopWidth) : null);
		return { cards, sign: !!el.querySelector(".opc-columns-sign"), grid: r ? { x: r.left, y: r.top, r: r.right, b: r.bottom, name: g.querySelector(".opc-toc-title")?.textContent } : null, lines: g ? { grid: px(g, "::after"), group: px(g.querySelector(".opc-toc-block.is-group"), "::before"), groups: g.querySelectorAll(".opc-toc-block.is-group, .opc-toc-split.is-subgroup").length } : null };
	});
	const press = async (sel) => { await page.click(sel); await h.wait(450); };
	const card = async (id) => {
		const r = await page.evaluate((id) => { const c = document.querySelector(`.opc-columns-grids .opc-columns-card[data-id="${id}"]`); if (!c) return void document.querySelector(`.opc-columns-card[data-id="${id}"]`).click(); const r = c.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; }, id);
		if (r) await page.mouse.click(r.x, r.y);
		await h.wait(r ? 800 : 450);
	};
	// The spacing Obsidian's own styles give (the bars stand in their corners).
	await page.addStyleTag({ content: ":root{--size-2-1:2px;--size-2-2:4px;--size-2-3:6px;--size-4-2:8px;--size-4-3:12px;--size-4-4:16px;--radius-m:8px;--radius-l:12px}" });
	for (const vertical of [false, true]) for (const stored of [false, true]) {
		const at = `${vertical ? "rows" : "columns"}, ${stored ? "arranged by hand" : "never arranged"}`;
		await h.board([]);
		await page.evaluate(([s, e, stored, vertical]) => {
			document.querySelectorAll(".opc-columns, .opc-paper").forEach((x) => x.remove());
			window.kept = undefined;
			window.rootData = stored ? { tocLayouts: { m: { rows: [
				[{ id: "g1", color: "#e03030", tree: { dir: "row", items: ["a", { dir: "col", items: ["b", "c"], group: { id: "s1", color: "#3060e0" } }] } }, { id: "k1", tree: "d" }],
				[{ id: "k2", tree: "e" }, { id: "k3", tree: "f" }],
			] } } } : {};
			window.canvasRef.importData({ nodes: s, edges: e });
			window.enableModes();
			window.moduleSettings.presentation.settings.columnVertical = vertical;
		}, [spec, edges, stored, vertical]);
		const opened = await page.evaluate(() => window.openModes([{ id: "columns", state: { card: "m", zoom: 0.6 } }]));
		await h.wait(600);
		let l = await look();
		const of = (id) => l.cards.find((c) => c.id === id);
		if (kids.some((k) => of(k)?.o !== 1)) return `${at}: children faded (${JSON.stringify(opened)}): ${JSON.stringify(l.cards.map((c) => [c.id, c.o]))}`;
		if (!(of("n").o < 0.6)) return `${at}: the sister of the card in hand is not faded`;
		if (l.sign) return `${at}: the sign is there before it is asked for`;
		await press('.opc-columns-tool[data-tool="gridSign"]');
		if (!(await look()).sign) return `${at}: no sign`;
		await press(".opc-columns-sign");
		l = await look();
		await shot(`cg-${vertical ? "down" : "across"}-${stored ? "own" : "plain"}`);
		if (!l.grid) return `${at}: the sign shows no grid`;
		if (l.grid.name !== "Mother card") return `${at}: the grid's name is "${l.grid.name}"`;
		if (kids.some((k) => l.cards.filter((c) => c.id === k && c.grid).length !== 1)) return `${at}: cards lost or twice in the grid`;
		if (l.grid.x < 0 || l.grid.y < 0 || l.grid.r > 1200 || l.grid.b > 800) return `${at}: the grid is not whole in view: ${JSON.stringify(l.grid)}`;
		const cs = l.cards;
		for (const a of cs) for (const b of cs) if (a.id < b.id && a.x < b.r - 1 && b.x < a.r - 1 && a.y < b.b - 1 && b.y < a.b - 1) return `${at}: ${a.id} and ${b.id} are one over the other`;
		const w = l.lines;
		if (stored && !(w.grid > w.group && w.group > 0 && w.groups === 2)) return `${at}: borders out of order: ${JSON.stringify(w)}`;
		if (!stored && !(Math.abs(of("a").x - of("c").x) < 2 && of("d").x > of("a").r)) return `${at}: not three a column`;
		await card("b");
		l = await look();
		await shot(`cg-${vertical ? "down" : "across"}-${stored ? "own" : "plain"}-child`);
		if (!l.grid) return `${at}: the grid goes when a child is tapped`;
		if (of("b").o !== 1 || of("m").o !== 1 || kids.some((k) => k !== "b" && of(k).o > 0.6)) return `${at}: on a child: ${JSON.stringify(l.cards.map((c) => [c.id, c.o]))}`;
		if (of("x")?.o !== 1) return `${at}: the child's children are not shown in full`;
		const signs = await page.evaluate(() => [...document.querySelectorAll(".opc-columns-sign")].map((b) => `${b.dataset.id} ${b.getAttribute("aria-pressed")}`).join());
		if (signs !== "m true,b false") return `${at}: on a child in the grid the signs are ${signs}`;
		await card("m");
		l = await look();
		if (!l.grid || kids.some((k) => of(k).o !== 1)) return `${at}: back on the mother her children are not all clear`;
		await press(".opc-columns-sign");
		l = await look();
		if (l.grid || kids.some((k) => l.cards.filter((c) => c.id === k).length !== 1)) return `${at}: the sign does not bring the usual order back`;
		await press('.opc-columns-tool[data-tool="bright"]');
		if (!((await look()).cards.find((c) => c.id === "a").o < 1)) return `${at}: full color cannot be turned off`;
	}
	return "";
}
