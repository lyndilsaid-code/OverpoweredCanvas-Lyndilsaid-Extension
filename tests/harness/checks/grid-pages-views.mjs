export const id = "grid-pages-views";
export const bug = "Grid pages, saved views (30 Dec): what is shown is saved under a name with places, sheets and page ink of its own; changes to one do not touch the others; cards and grids added to the map later show in all of them, on a free place, none over another or past its sheet; renamed, deleted with a second tap, and there again when opened anew";
const card = (id, text) => ({ id, text, x: 0, y: 0, width: 180, height: 70 });
const spec = [card("R", "Heart")];
const edges = [];
const child = (m, k) => {
	spec.push(card(k, `Card ${k}`));
	edges.push({ id: `e-${k}`, fromNode: m, toNode: k });
};
for (const a of ["a", "b", "c"]) {
	child("R", a);
	for (const b of ["1", "2", "3"]) {
		child(a, a + b);
		if (b !== "3") for (const c of ["x", "y", "z"]) child(a + b, a + b + c);
	}
}
const GRIDS = 1 + 3 + 6;
export async function run(page) {
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const wait = (ms = 500) => page.waitForTimeout(ms);
	const shot = (n) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${n}.png` }) : null);
	const kept = () => page.evaluate(() => JSON.parse(JSON.stringify(window.rootData.gridPages ?? null)));
	const tap = async (sel) => {
		await page.click(sel, { timeout: 4000 });
		await wait(700);
	};
	const state = () =>
		page.evaluate(() => {
			const gp = window.gp;
			const at = [...gp.placed].filter(([, p]) => !p.inside).map(([id, p]) => ({ id, x: p.x, y: p.y, r: p.x + p.w, b: p.y + p.h, sheet: p.sheet }));
			const paper = gp.paper;
			const sheets = document.querySelectorAll(".opc-gp-sheet").length > 0;
			let wrong = "";
			at.forEach((a, i) => {
				for (const b of at.slice(i + 1)) if (Math.min(a.r, b.r) - Math.max(a.x, b.x) > 1 && Math.min(a.b, b.b) - Math.max(a.y, b.y) > 1) wrong ||= `${a.id} over ${b.id}`;
				const top = a.sheet * (paper.h + 48);
				if (sheets && (a.x < 0 || a.r > paper.w || a.y < top || a.b > top + paper.h)) wrong ||= `${a.id} is past its sheet`;
			});
			return { n: at.length, wrong, sheets, ink: document.querySelectorAll(".opc-gp-ink g[data-id]").length, title: document.querySelector(".opc-gp-title").textContent, at: Object.fromEntries(at.map((a) => [a.id, [Math.round(a.x), Math.round(a.y)]])) };
		});
	await page.addStyleTag({ content: ":root { --size-4-4: 16px; }" });
	await page.evaluate(([s, e]) => window.openGridPages(s, e, {}, null, {}, true), [spec, edges]);
	await wait(1200);
	// 1. The whole map, laid out down, saved.
	await page.evaluate(() => window.gp.setFlow("down"));
	await page.evaluate(() => window.gp.saveView("Overview"));
	await wait();
	let s = await state();
	if (s.title !== "Overview") return `the saved view's name should show: ${s.title}`;
	// 2. The working pages: split by itself, with ink on the page, saved too.
	await tap(".opc-gp-bar .opc-gp-views");
	await shot("views-panel");
	await tap('[data-choice="view-work"]');
	await tap(".opc-gp-bar .opc-gp-split-auto");
	await wait(900);
	await tap(".opc-gp-split-done");
	await page.evaluate(() => {
		const c = window.gp.canvas;
		c.importData({ nodes: [{ id: "ink1", type: "text", text: "x", x: 100, y: 40, width: 60, height: 30, "x-opc": { kind: "ink", page: "~grid-pages", strokes: [{ id: "s", tool: "pen", color: "#ff0000", size: 3, pts: [5, 5, 50, 40, 20, 50] }] } }], edges: [] }, false);
	});
	await wait(300);
	await page.evaluate(() => window.gp.render());
	const inkWorks = (await state()).ink === 1;
	await page.evaluate(() => window.gp.saveView("On sheets"));
	await wait();
	s = await state();
	if (!s.sheets || s.n !== GRIDS || s.wrong) return `the saved sheets: ${JSON.stringify([s.sheets, s.n, s.wrong])}`;
	if (inkWorks && s.ink !== 1) return `the page's handwriting should be in the saved view too: ${s.ink}`;
	let g = await kept();
	if (g.saved?.length !== 2 || g.saved[0].name !== "Overview" || !g.saved[0].whole || g.saved[1].whole || g.saved.some((v) => v.saved)) return `not saved: ${JSON.stringify(g.saved).slice(0, 300)}`;
	// 3. A change to the view is its own.
	const work = JSON.stringify(g.grids);
	await page.evaluate(() => window.gp.sendTo("a1", 3));
	await wait();
	g = await kept();
	if (JSON.stringify(g.grids) !== work) return "a change to a saved view changed the working pages";
	if (JSON.stringify(g.saved[1].grids) === work) return "a change to a saved view is not kept in it";
	const own = (await state()).at.a1;
	// 4. Cards added elsewhere: a grid for a3 made on the working pages is in every view.
	await page.evaluate(() => window.gp.openView(null));
	await wait();
	await page.evaluate(() => window.gp.addGrid("a3", 3, 2));
	await wait(900);
	const views = g.saved.map((v) => v.id);
	for (const [i, id] of [null, ...views].entries()) {
		await page.evaluate((id) => window.gp.openView(id), id);
		await wait(900);
		s = await state();
		await shot(`views-${i}`);
		if (s.n !== GRIDS + 1 || !s.at.a3) return `the new grid is not in view ${i}: ${s.n}`;
		if (s.wrong) return `view ${i} after the new grid: ${s.wrong}`;
		if (id && s.sheets !== (id === views[1])) return `view ${i} opened as something else`;
	}
	if (JSON.stringify(s.at.a1) !== JSON.stringify(own)) return "the other grids of the view moved";
	// 5. The state brings the view back; rename, delete with a second tap.
	const back = await page.evaluate((id) => {
		const p = window.gp.place();
		window.gp.openView(null);
		window.gp.showPlace(p);
		return window.gp.place().view === id;
	}, views[1]);
	if (!back) return "opened again it should show the same view";
	await page.evaluate((id) => window.gp.renameView(id, "Sheets"), views[1]);
	if (!(await page.$(".opc-gp-views-panel"))) await tap(".opc-gp-bar .opc-gp-views");
	await shot("views-list");
	const bin = `.opc-gp-view-row[data-view="${views[1]}"] .opc-gp-view-delete`;
	await tap(bin);
	if ((await kept()).saved.length !== 2) return "one tap on the bin should only ask";
	await tap(bin);
	g = await kept();
	if (g.saved.length !== 1 || g.saved[0].name !== "Overview") return `the view was not deleted: ${JSON.stringify(g.saved.map((v) => v.name))}`;
	s = await state();
	if (s.title === "Sheets") return "the deleted view is still open";
	return errors.length ? `errors: ${errors.join("; ")}` : "";
}
