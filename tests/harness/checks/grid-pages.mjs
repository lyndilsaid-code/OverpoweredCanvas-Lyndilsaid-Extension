export const id = "grid-pages";
export const bug = "Grid pages (23 Dec, session 14): only the first grid at first; cells with children have an indicator; a tap places the child grid beside its mother with a connector, a drag places it where let go; a grid pushed past the sheet's bottom starts the next sheet with page links at both ends; the cells follow the grid view's stored arrangement; a child grid taken into its mother shows inside its cell and brings indicators for its own cells; a grid takes its mother grid's text size; endless page has no sheets";
const card = (id, text, x, y) => ({ id, text, x, y, width: 200, height: 60 });
const spec = [card("R", "Heart", 0, 0), card("A", "Valves", 300, 0), card("B", "Rhythm", 300, 100), card("C", "Vessels", 300, 200), card("A1", "Mitral", 600, 0), card("A2", "Aortic", 600, 80), card("A1a", "Stenosis", 900, 0), card("B1", "Sinus", 600, 200)];
const edges = [["R", "A"], ["R", "B"], ["R", "C"], ["A", "A1"], ["A", "A2"], ["A1", "A1a"], ["B", "B1"]].map(([f, t], i) => ({ id: `e${i}`, fromNode: f, toNode: t }));
export async function run(page) {
	const wait = (ms = 350) => page.waitForTimeout(ms);
	// The grid view's arrangement of R: C first, then A, B (must be what the page shows).
	const tocLayouts = { R: { rows: [[{ id: "b-C", tree: "C" }, { id: "b-A", tree: "A" }, { id: "b-B", tree: "B" }]] } };
	await page.evaluate(([spec, edges, tl]) => window.openGridPages(spec, edges, { tocLayouts: tl }), [spec, edges, tocLayouts]);
	await wait(500);
	const st = () =>
		page.evaluate(() => ({
			grids: [...document.querySelectorAll(".opc-gp-layer > .opc-gp-grid")].map((g) => g.dataset.id),
			nested: [...document.querySelectorAll(".opc-gp-grid.is-nested")].map((g) => g.dataset.id),
			dots: [...document.querySelectorAll(".opc-gp-dot")].map((d) => d.dataset.id),
			lines: [...document.querySelectorAll(".opc-gp-line")].map((l) => l.dataset.to),
			links: [...document.querySelectorAll(".opc-gp-link")].map((l) => l.textContent),
			sheets: document.querySelectorAll(".opc-gp-sheet").length,
			places: window.rootData.gridPages?.grids ?? {},
			cells: [...document.querySelectorAll('.opc-gp-layer > .opc-gp-grid[data-id="R"] > .opc-gp-body .opc-gp-cell')].map((c) => c.dataset.id),
		}));
	let s = await st();
	if (s.grids.join() !== "R") return `at first only the first grid should show: ${s.grids}`;
	if (s.cells.join() !== "C,A,B") return `the cells do not follow the grid's arrangement: ${s.cells}`;
	if (s.dots.sort().join() !== "A,B") return `indicators should be on Valves and Rhythm only: ${s.dots}`;
	// 1. A tap on A's indicator: its grid beside R, joined by a connector.
	const dot = async (id) => {
		const r = await page.evaluate((id) => {
			const b = document.querySelector(`.opc-gp-dot[data-id="${id}"]`).getBoundingClientRect();
			return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
		}, id);
		return r;
	};
	let p = await dot("A");
	await page.mouse.click(p.x, p.y);
	await wait(500);
	s = await st();
	if (!s.grids.includes("A") || !s.lines.includes("A")) return `a tap on the indicator did not place the child grid with a connector: ${JSON.stringify(s)}`;
	const ra = await page.evaluate(() => {
		const r = document.querySelector('.opc-gp-layer > .opc-gp-grid[data-id="R"]').getBoundingClientRect();
		const a = document.querySelector('.opc-gp-layer > .opc-gp-grid[data-id="A"]').getBoundingClientRect();
		return { right: a.left > r.right || a.top > r.bottom - 1 };
	});
	if (!ra.right) return "the child grid was not placed beside or under its mother";
	// 2. A drag of B's indicator: B's grid where it is let go (low on the sheet).
	p = await dot("B");
	await page.mouse.move(p.x, p.y);
	await page.mouse.down();
	await page.mouse.move(p.x + 20, p.y + 200, { steps: 6 });
	await page.mouse.move(p.x + 40, p.y + 400, { steps: 6 });
	await page.mouse.up();
	await wait(500);
	s = await st();
	if (!s.places.B || !s.grids.includes("B")) return `dragging the indicator did not place B's grid: ${JSON.stringify(s.places)}`;
	// 3. A's grid pushed past the sheet's bottom: next sheet, page links at both ends, no connector.
	await page.evaluate(() => {
		const g = window.rootData.gridPages;
		g.grids.A = { ...g.grids.A, y: 1100 };
		window.gp.render();
	});
	await wait(500);
	const head = await page.evaluate(() => {
		const el = document.querySelector('.opc-gp-layer > .opc-gp-grid[data-id="A"] .opc-gp-head');
		el.scrollIntoView({ block: "center" });
		const h = el.getBoundingClientRect();
		return { x: h.left + 20, y: h.top + 10 };
	});
	await page.mouse.move(head.x, head.y);
	await page.mouse.down();
	await page.mouse.move(head.x + 5, head.y + 30, { steps: 5 });
	await page.mouse.up();
	await wait(500);
	s = await st();
	if (!(s.places.A.y > 1123) || s.sheets < 3) return `a grid past the sheet's bottom did not start the next sheet: ${JSON.stringify(s.places.A)} (${s.sheets} sheets)`;
	if (s.lines.includes("A") || s.links.length < 2) return `across sheets there should be page links, not a connector: ${JSON.stringify(s)}`;
	// 4. Into the mother's grid: A shows inside R's cell; its own cells get indicators (Mitral has a child).
	await page.click('.opc-gp-layer > .opc-gp-grid[data-id="A"] .opc-gp-into');
	await wait(500);
	s = await st();
	if (!s.nested.includes("A") || s.grids.includes("A")) return `taking A into its mother did not nest it: ${JSON.stringify(s)}`;
	if (!s.dots.includes("A1")) return `a nested grid's cells have no indicators: ${s.dots}`;
	// 5. A grid takes its mother grid's text size.
	await page.evaluate(() => {
		window.rootData.gridPages.grids.R = { ...(window.rootData.gridPages.grids.R ?? { x: 36, y: 36 }), font: 22 };
		window.gp.render();
	});
	await wait(500);
	const fonts = await page.evaluate(() => [...document.querySelectorAll(".opc-gp-grid")].map((g) => `${g.dataset.id}:${getComputedStyle(g).fontSize}`));
	if (!fonts.every((f) => f.endsWith("22px"))) return `the grids do not take their mother grid's text size: ${fonts}`;
	// 6. One endless page: no sheets.
	await page.click(".opc-gp-mode");
	await wait(500);
	s = await st();
	if (s.sheets !== 0) return `the endless page still shows sheets: ${s.sheets}`;
}
