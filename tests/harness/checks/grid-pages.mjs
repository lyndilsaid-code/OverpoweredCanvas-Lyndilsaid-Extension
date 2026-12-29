export const id = "grid-pages";
export const bug = "Grid pages (23 Dec, session 14; redone 28 Dec on the grid's own engine): only the first grid at first; cells as big as their cards, filled with their colors; cards and groups move between grids; a tap or drag of the button places a child grid; the + adds children as a 3 x 3 grid; past the sheet's bottom = next sheet with page links; into the mother = inside her cell; the lasso picks several grids and sizes them together; grid lines thicker than its groups' and thicker higher up; endless page has no sheets";
const card = (id, text, x, y, width = 200, height = 60, color) => ({ id, text, x, y, width, height, color });
const spec = [card("R", "Heart", 0, 0, 260, 70, "#00bfbc"), card("A", "Valves", 300, 0, 300, 120, "#e93147"), card("B", "Rhythm", 300, 140, 160, 60), card("C", "Vessels", 300, 220, 220, 80), card("D", "Lone", 300, 320, 180, 60), card("A1", "Mitral", 700, 0), card("A2", "Aortic", 700, 80, 240, 90), card("A1a", "Stenosis", 1000, 0), card("B1", "Sinus", 700, 200)];
const edges = [["R", "A"], ["R", "B"], ["R", "C"], ["R", "D"], ["A", "A1"], ["A", "A2"], ["A1", "A1a"], ["B", "B1"]].map(([f, t], i) => ({ id: `e${i}`, fromNode: f, toNode: t }));
const tocLayouts = { R: { rows: [[{ id: "b-A", tree: "A" }, { id: "b-B", tree: "B" }], [{ id: "g1", tree: { dir: "col", items: ["C", "D"] } }]] } };
export async function run(page) {
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const wait = (ms = 500) => page.waitForTimeout(ms);
	const grid = (g) => `.opc-gp-layer > .opc-toc[data-grid="${g}"]`;
	const cell = (g, c) => `${grid(g)} .opc-toc-cell[data-id="${c}"]`;
	const box = (sel) =>
		page.evaluate((q) => {
			const e = document.querySelector(q);
			if (!e) return null;
			const r = e.getBoundingClientRect();
			return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, x: r.left + r.width / 2, y: r.top + r.height / 2 };
		}, sel);
	const drag = async (a, b) => {
		await page.mouse.move(a.x, a.y);
		await page.mouse.down();
		await page.mouse.move(a.x + 10, a.y + 4, { steps: 3 });
		await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 });
		await page.mouse.move(b.x, b.y, { steps: 8 });
		await wait(150);
		await page.mouse.up();
		await wait();
	};
	const st = () =>
		page.evaluate(() => ({
			grids: [...document.querySelectorAll(".opc-gp-layer > .opc-toc")].map((g) => g.dataset.grid),
			inside: [...document.querySelectorAll(".opc-gp-layer > .opc-toc.is-inside")].map((g) => g.dataset.grid),
			dots: [...document.querySelectorAll(".opc-gp-dot")].map((d) => d.dataset.id).sort(),
			plus: [...document.querySelectorAll(".opc-gp-plus")].map((d) => d.dataset.id).sort(),
			lines: [...document.querySelectorAll(".opc-gp-line")].map((l) => l.dataset.to),
			links: document.querySelectorAll(".opc-gp-link").length,
			sheets: document.querySelectorAll(".opc-gp-sheet").length,
			places: window.rootData.gridPages?.grids ?? {},
			layouts: window.rootData.tocLayouts,
			edges: [...window.gp.canvas.edges.values()].map((e) => `${e.from.node.id}>${e.to.node.id}`),
			scale: new DOMMatrix(getComputedStyle(document.querySelector('.opc-toc[data-grid="R"] .opc-toc-zoom')).transform).a,
		}));
	await page.evaluate(([spec, edges, tl]) => window.openGridPages(spec, edges, { tocLayouts: tl }), [spec, edges, tocLayouts]);
	await wait(700);
	let s = await st();
	if (s.grids.join() !== "R") return `at first only the first grid should show: ${s.grids}`;
	if (s.dots.join() !== "A,B" || s.plus.join() !== "C,D") return `buttons: children on A,B and a + on C,D expected: ${s.dots} / ${s.plus}`;
	// 1. A cell holds its card at the card's size, in the card's color to the lines.
	for (const [c, w, h] of [["A", 300, 120], ["C", 220, 80]]) {
		const b = await box(cell("R", c));
		if (b.w < w * s.scale - 1 || b.h < h * s.scale - 1) return `the cell of ${c} is smaller than its card: ${b.w} x ${b.h}`;
	}
	const a = await box(cell("R", "A"));
	const b0 = await box(cell("R", "B"));
	if (!(a.w > b0.w * 1.3)) return `cells do not follow the cards' sizes: ${a.w} and ${b0.w}`;
	const colors = await page.evaluate((q) => q.map((x) => getComputedStyle(document.querySelector(x)).backgroundColor), [cell("R", "A"), cell("R", "B"), `${grid("R")} .opc-toc-head`]);
	if (colors[0] === colors[1] || colors[2] === colors[1]) return `cards' colors are not shown in cells or title: ${colors}`;
	// 2. The button of A: its grid beside its mother, joined to its cell; then every other grid.
	let p = await box('.opc-gp-dot[data-id="A"]');
	await page.mouse.click(p.x, p.y);
	await wait();
	s = await st();
	if (!s.grids.includes("A") || !s.lines.includes("A")) return `a tap on the button did not place the child grid with a connector: ${JSON.stringify(s)}`;
	if (!(await page.$('.opc-gp-dot.is-placed[data-id="A"]'))) return "the button of a placed grid does not lead to it";
	await page.evaluate(() => window.gp.placeAll());
	await wait(700);
	// 3. Lines: the first grid's thicker than its child's, and than those of its groups.
	const line = await page.evaluate((q) => q.map((x) => parseFloat(getComputedStyle(document.querySelector(x)).getPropertyValue("--opc-zg-line"))), [`${grid("R")} .opc-toc-sheet`, `${grid("A")} .opc-toc-sheet`]);
	if (!(line[0] > line[1])) return `the higher grid's lines should be thicker: ${line}`;
	const group = await page.evaluate((q) => parseFloat(getComputedStyle(document.querySelector(q), "::before").borderTopWidth), `${grid("R")} .opc-toc-block.is-group`);
	if (!(group < line[0])) return `the group's line (${group}) should be thinner than its grid's (${line[0]})`;
	// 4. A card dragged from A's grid into R's group: a child of R, inside the group.
	let from = await box(cell("A", "A2"));
	let to = await box(cell("R", "C"));
	await drag({ x: from.l + 30, y: from.t + 14 }, { x: to.x, y: to.b - 3 });
	s = await st();
	if (!s.edges.includes("R>A2") || s.edges.includes("A>A2")) return `a card dragged to another grid did not change mother: ${s.edges}`;
	const g1 = JSON.stringify(s.layouts.R.rows.flat().find((x) => x.id === "g1") ?? null);
	if (!g1.includes('"A2"')) return `a card dropped between two cards of a group did not join it: ${JSON.stringify(s.layouts.R)}`;
	// 5. The whole group, by its handle, into A's grid.
	from = await box(`${grid("R")} .opc-toc-grip`);
	to = await box(cell("A", "A1"));
	await drag({ x: from.x, y: from.y }, { x: to.r - 3, y: to.y });
	s = await st();
	if (!["A>C", "A>D", "A>A2"].every((e) => s.edges.includes(e))) return `a group dragged to another grid did not take its cards along: ${s.edges}`;
	// 6. The + of a card with no children: 3 x 3 new cards as its grid.
	await page.evaluate(() => document.querySelector('.opc-gp-plus[data-id="B1"]').click());
	await wait(200);
	await page.evaluate(() => document.querySelector(".opc-gp-picker-add").click());
	await wait(700);
	s = await st();
	const made = s.layouts.B1?.rows ?? [];
	if (made.length !== 3 || made.some((r) => r.length !== 3) || !s.grids.includes("B1") || s.edges.filter((e) => e.startsWith("B1>")).length !== 9) return `the + did not add a 3 x 3 grid: ${JSON.stringify(made)}`;
	// 7. A grid dragged past the sheet's bottom: the next sheet, with page links instead of a connector.
	await page.evaluate(() => {
		const g = window.rootData.gridPages;
		g.grids.B = { ...g.grids.B, y: 1000 };
		window.gp.render();
		document.querySelector('.opc-toc[data-grid="B"] .opc-toc-head').scrollIntoView({ block: "center" });
	});
	await wait();
	from = await box(`${grid("B")} .opc-toc-head`);
	await drag({ x: from.l + 14, y: from.y }, { x: from.l + 20, y: from.y + 120 });
	s = await st();
	if (!(s.places.B.y > 1123) || s.lines.includes("B") || s.links < 2) return `past the sheet's bottom the grid should be on the next sheet with page links: ${JSON.stringify(s.places.B)} ${s.lines} ${s.links}`;
	// 8. The lasso around two grids: both bigger together, and one undo-able place change each.
	await page.evaluate(() => {
		const g = window.rootData.gridPages;
		g.mode = "endless";
		g.grids.A = { x: 40, y: 700 };
		g.grids.B = { x: 1000, y: 700 };
		for (const k of ["A1", "B1"]) delete g.grids[k];
		window.gp.render();
		for (let i = 0; i < 3; i++) document.querySelector(".opc-gp-zoom-out").click();
	});
	await wait(700);
	await page.evaluate(() => (document.querySelector(".opc-gp-scroll").scrollTop = 200));
	await page.click(".opc-gp-tools .opc-toc-select");
	await wait(300);
	const ga = await box(grid("A"));
	const gb = await box(grid("B"));
	const [l, t, r, b] = [Math.min(ga.l, gb.l) - 8, Math.min(ga.t, gb.t) - 8, Math.max(ga.r, gb.r) + 8, Math.max(ga.b, gb.b) + 8];
	await page.mouse.move(l, t);
	await page.mouse.down();
	for (const [x, y] of [[r, t], [r, b], [l, b], [l, t + 4]]) await page.mouse.move(x, y, { steps: 6 });
	await page.mouse.up();
	await wait(300);
	if ((await page.$$(".opc-toc.is-picked-grid")).length !== 2) return "the lasso around two grids did not pick both";
	await page.click(".opc-gp-pickbar .opc-gp-bigger");
	await wait();
	const after = [await box(grid("A")), await box(grid("B"))];
	if (!(after[0].w > ga.w * 1.08 && after[1].w > gb.w * 1.08)) return `the two picked grids did not grow together: ${ga.w}>${after[0].w} ${gb.w}>${after[1].w}`;
	await page.click(".opc-gp-tools .opc-toc-select");
	await wait(300);
	// 9. Into the mother's cell and out again; no sheets on the endless page.
	await page.evaluate(() => document.querySelector('.opc-toc[data-grid="A"] .opc-gp-into').click());
	await wait(700);
	s = await st();
	const inner = await box(grid("A"));
	const hole = await box(cell("R", "A"));
	if (!s.inside.includes("A") || inner.l < hole.l - 1 || inner.r > hole.r + 1 || inner.t < hole.t - 1 || inner.b > hole.b + 1) return `the grid taken into its mother is not inside its cell: ${JSON.stringify([inner, hole])}`;
	await page.evaluate(() => document.querySelector('.opc-toc[data-grid="A"] .opc-gp-out').click());
	await wait(700);
	s = await st();
	if (s.inside.includes("A") || s.sheets !== 0) return `out of the mother, on the endless page: ${s.inside} (${s.sheets} sheets)`;
	if (errors.length) return errors.join(" | ");
}
