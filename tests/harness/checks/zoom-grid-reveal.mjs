export const id = "zoom-grid-reveal";
export const bug = "Zoom grid (23 Dec, session 11): zooming in on a card with children shows its sub-grid in its place (its card grows downward to hold it, its width kept); zooming on, the view goes into that sub-grid, which can be edited, with the level above still drawn around it; zooming out goes back up with the sub-grid shown in its card; nothing redraws while idle";
const spec = [
	{ id: "A", text: "Alpha", x: 0, y: 0, width: 160, height: 60 },
	{ id: "B", text: "Beta", x: 0, y: 100, width: 160, height: 60 },
	{ id: "C", text: "Gamma", x: 0, y: 200, width: 160, height: 60 },
	{ id: "A1", text: "One", x: 300, y: 0, width: 160, height: 60 },
	{ id: "A2", text: "Two", x: 300, y: 100, width: 160, height: 60 },
	{ id: "A3", text: "Three", x: 300, y: 200, width: 160, height: 60 },
	{ id: "A4", text: "Four", x: 300, y: 300, width: 160, height: 60 },
	{ id: "B1", text: "Bee one", x: 300, y: 400, width: 160, height: 60 },
];
const edges = [
	{ id: "e1", fromNode: "A", toNode: "A1" },
	{ id: "e2", fromNode: "A", toNode: "A2" },
	{ id: "e3", fromNode: "A", toNode: "A3" },
	{ id: "e4", fromNode: "A", toNode: "A4" },
	{ id: "e5", fromNode: "B", toNode: "B1" },
];
export async function run(page) {
	await page.evaluate(([spec, edges]) => {
		window.grid?.destroy();
		window.openGrid("zoom", spec, edges, {});
	}, [spec, edges]);
	await page.waitForTimeout(300);
	const state = () =>
		page.evaluate(() => {
			const g = window.grid;
			const card = (sel, id) => document.querySelector(`${sel} .opc-toc-card[data-id="${id}"]`);
			const a = card(".opc-toc > .opc-toc-clip .opc-toc-zoom > .opc-toc-frames", "A");
			const r = a?.getBoundingClientRect();
			return {
				level: g.level.parent,
				shown: [...g.zgShown],
				subs: [...document.querySelectorAll(".opc-zg-sub")].map((b) => b.dataset.id),
				subCells: [...document.querySelectorAll(".opc-zg-sub .opc-toc-cell")].map((c) => c.dataset.id),
				ctxCells: [...document.querySelectorAll(".opc-zg-context .opc-toc-cell")].map((c) => c.dataset.id),
				sheetCells: [...g.sheet.querySelectorAll(":scope > .opc-toc-frame-line .opc-toc-cell")].map((c) => c.dataset.id),
				aRect: r ? { w: r.width, h: r.height } : null,
				aWidth: a?.offsetWidth ?? 0,
				aHeight: a?.offsetHeight ?? 0,
				free: g.el.classList.contains("is-free"),
				zoom: g.view.zoom,
			};
		});
	const zoomOn = (id, factor) =>
		page.evaluate(([id, factor]) => {
			const g = window.grid;
			const c = g.sheet.querySelector(`.opc-toc-card[data-id="${id}"]`) ?? document.querySelector(`.opc-zg-sub[data-id="${id}"]`);
			const r = c.getBoundingClientRect();
			g.zoomBy(factor, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
		}, [id, factor]);
	const s0 = await state();
	if (s0.level !== "" || s0.subs.length) return `the zoom grid should open on the top level with no sub-grid: ${JSON.stringify(s0)}`;
	const w0 = s0.aWidth;
	const h0 = s0.aHeight;
	// 1. Zoom in on Alpha until its sub-grid shows in its place.
	let s = s0;
	for (let i = 0; i < 30 && !s.subs.includes("A"); i++) {
		await zoomOn("A", 1.15);
		await page.waitForTimeout(120);
		s = await state();
	}
	if (!s.subs.includes("A")) return `zooming in on a card never showed its sub-grid: ${JSON.stringify(s)}`;
	if (["A1", "A2", "A3", "A4"].some((id) => !s.subCells.includes(id))) return `the sub-grid lacks the card's children: ${s.subCells.join(",")}`;
	if (s.level !== "") return "the view went into the sub-grid too early";
	if (s.aWidth !== w0) return `the card holding its sub-grid changed width (${w0} -> ${s.aWidth}): its text would move`;
	if (s.aHeight < h0) return `the card holding its sub-grid got shorter (${h0} -> ${s.aHeight})`;
	if (s.subs.includes("C")) return "a card with no children showed a sub-grid";
	// Idle: nothing is drawn again.
	const idle = await page.evaluate(async () => {
		const g = window.grid;
		let n = 0;
		const orig = g.zgLayers.bind(g);
		g.zgLayers = () => {
			n++;
			orig();
		};
		await new Promise((r) => setTimeout(r, 800));
		g.zgLayers = orig;
		return n;
	});
	if (idle) return `the zoom grid redrew its sub-grids ${idle} times while idle`;
	// 2. Zoom on: the view goes into the sub-grid, editable, the level above around it.
	for (let i = 0; i < 40 && s.level !== "A"; i++) {
		await zoomOn(s.level === "" && s.subs.includes("A") ? "A" : "A", 1.15);
		await page.waitForTimeout(120);
		s = await state();
	}
	if (s.level !== "A") return `zooming into a sub-grid never went into it: ${JSON.stringify(s)}`;
	if (["A1", "A2", "A3", "A4"].some((id) => !s.sheetCells.includes(id))) return `the grid worked on is not Alpha's: ${s.sheetCells.join(",")}`;
	if (!s.free) return "the sub-grid gone into cannot be edited";
	if (!["A", "B", "C"].every((id) => s.ctxCells.includes(id))) return `the level above is not drawn around the sub-grid: ${s.ctxCells.join(",")}`;
	// Where it went in: the sub-grid's place on screen kept (no jump).
	const jump = await page.evaluate(() => {
		const r = window.grid.sheet.getBoundingClientRect();
		const v = window.grid.el.getBoundingClientRect();
		return { inView: r.left < v.right && r.right > v.left && r.top < v.bottom && r.bottom > v.top, share: Math.max(r.width / v.width, r.height / v.height) };
	});
	if (!jump.inView || jump.share < 0.6) return `going into the sub-grid moved it away: ${JSON.stringify(jump)}`;
	// 3. Zoom out: back up, the sub-grid shown in Alpha's card.
	for (let i = 0; i < 40 && s.level !== ""; i++) {
		await page.evaluate(() => {
			const v = window.grid.el.getBoundingClientRect();
			window.grid.zoomBy(1 / 1.15, { x: v.left + v.width / 2, y: v.top + v.height / 2 });
		});
		await page.waitForTimeout(120);
		s = await state();
	}
	if (s.level !== "") return `zooming out never went back up: ${JSON.stringify(s)}`;
	if (!["A", "B", "C"].every((id) => s.sheetCells.includes(id))) return `back up, the top level is not the grid worked on: ${s.sheetCells.join(",")}`;
	if (s.ctxCells.length) return "at the top there is no level above to draw";
}
