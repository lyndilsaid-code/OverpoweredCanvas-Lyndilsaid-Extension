export const id = "grid-pages-lines";
export const bug = "Grid pages, double lines (29 Dec): drawn with a stroke across or down, they divide a grid into panels from border to border with no gaps, in its own line thickness and color (changed with it); inside a panel they divide only it; a tap deletes one";
const card = (id, text, x, y, width = 180, height = 70, color) => ({ id, text, x, y, width, height, color });
const kids = ["A", "B", "C", "D", "E", "F", "G", "H", "I"];
const spec = [card("R", "Heart", 0, 0, 260, 70, "#00bfbc"), ...kids.map((k, i) => card(k, `Card ${k}`, 300, i * 90, 150 + (i % 3) * 40))];
const edges = kids.map((t, i) => ({ id: `e${i}`, fromNode: "R", toNode: t }));
const layouts = { R: { rows: [["A", "B", "C"].map((c) => ({ id: `b-${c}`, tree: c })), [{ id: "g1", color: "#e93147", tree: { dir: "col", items: ["D", "E"] } }, { id: "b-F", tree: "F" }], ["G", "H", "I"].map((c) => ({ id: `b-${c}`, tree: c }))] } };
export async function run(page) {
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const wait = (ms = 400) => page.waitForTimeout(ms);
	const shot = (n) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${n}.png` }) : null);
	const box = (sel) =>
		page.evaluate((q) => {
			const r = document.querySelector(q)?.getBoundingClientRect();
			return r ? { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height } : null;
		}, sel);
	const cell = (c) => box(`.opc-toc[data-grid="R"] .opc-toc-cell[data-id="${c}"]`);
	const stroke = async (a, b, name) => {
		await page.mouse.move(a[0], a[1]);
		await page.mouse.down();
		await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 5 });
		await page.mouse.move(b[0], b[1], { steps: 5 });
		if (name) await shot(name);
		const guide = await box(".opc-toc-line-guide");
		await page.mouse.up();
		await wait();
		return guide;
	};
	/** Every double line: its box on the screen, its thickness and color, and the sheet's. */
	const lines = () =>
		page.evaluate(() => {
			const sheet = document.querySelector('.opc-toc[data-grid="R"] .opc-toc-sheet');
			const s = sheet.getBoundingClientRect();
			const k = s.width / sheet.offsetWidth;
			const head = document.querySelector('.opc-toc[data-grid="R"] .opc-toc-grid').getBoundingClientRect().top;
			const own = getComputedStyle(sheet, "::after");
			return {
				sheet: { l: s.left, r: s.right, t: head, b: s.bottom },
				k,
				width: parseFloat(own.borderTopWidth),
				color: own.borderTopColor,
				all: [...document.querySelectorAll('.opc-toc[data-grid="R"] .is-double')].map((e) => {
					const r = e.getBoundingClientRect();
					const c = getComputedStyle(e);
					const down = e.classList.contains("is-along-row");
					return { id: e.dataset.id, down, l: r.left, r: r.right, t: r.top, b: r.bottom, width: parseFloat(down ? c.borderLeftWidth : c.borderTopWidth), color: down ? c.borderLeftColor : c.borderTopColor };
				}),
			};
		});
	await page.evaluate(([s, e, l]) => window.openGridPages(s, e, { tocLayouts: l }, null, { border: 4 }), [spec, edges, layouts]);
	await wait(700);
	await page.click(".opc-gp-tools .opc-toc-double");
	await wait(200);
	// 1. Across, between the second and the third row.
	let g = await cell("G");
	let s = await lines();
	const guide = await stroke([s.sheet.l + 40, g.t + 6], [s.sheet.r - 60, g.t + 9], "gpl-guide");
	if (!guide || guide.w < (s.sheet.r - s.sheet.l) * 0.9) return `no preview of the line from border to border: ${JSON.stringify(guide)}`;
	s = await lines();
	const near = (a, b, d = 1.5) => Math.abs(a - b) <= d;
	let one = s.all[0];
	if (s.all.length !== 1 || one.down || !near(one.l, s.sheet.l, 5) || !near(one.r, s.sheet.r, 5) || one.l < s.sheet.l - 1.5 || one.r > s.sheet.r + 1.5) return `the line across should go from border to border: ${JSON.stringify(s)}`;
	if (one.width !== s.width || one.color !== s.color) return `the line should be the grid's own, thickness and color: ${JSON.stringify(s)}`;
	g = await cell("G");
	const f = await cell("F");
	if (g.t < f.b + one.width * s.k) return `the line should stand between the rows: ${JSON.stringify([f, g, one])}`;
	await shot("gpl-across");
	// 2. Down, in the lower panel only: from the double line to the bottom border.
	let h = await cell("H");
	await stroke([h.l + 3, g.t + 8], [h.l + 5, g.b - 6]);
	s = await lines();
	one = s.all.find((x) => !x.down);
	let down = s.all.find((x) => x.down);
	if (s.all.length !== 2 || !down || !near(down.t, one.b, s.width * s.k + 1.5) || !near(down.b, s.sheet.b, s.width * s.k + 1.5)) return `the line down should run through its panel only, attached at both ends: ${JSON.stringify(s)}`;
	await shot("gpl-panel");
	// 3. A tap on it, and Delete.
	await page.mouse.click((down.l + down.r) / 2, (down.t + down.b) / 2);
	await wait(200);
	await page.evaluate(() => window.lastMenu.click("Delete the double line"));
	await wait();
	s = await lines();
	if (s.all.length !== 1) return `the tapped line was not deleted: ${s.all.length}`;
	// 4. Down through both panels: the whole grid in two, the line across at both sides; groups whole.
	const b = await cell("B");
	g = await cell("G");
	await stroke([b.l + 2, b.t + 10], [b.l + 6, g.b - 6]);
	s = await lines();
	down = s.all.find((x) => x.down);
	if (s.all.length !== 3 || !down || !near(down.t, s.sheet.t, s.width + 1.5) || !near(down.b, s.sheet.b, s.width + 1.5)) return `a line down through all the panels should divide the whole grid: ${JSON.stringify(s)}`;
	const sides = s.all.filter((x) => !x.down).sort((x, y) => x.l - y.l);
	if (!near(sides[0].l, s.sheet.l, 5) || sides[0].r < down.l - 1.5 || sides[1].l > down.r + 1.5 || !near(sides[1].r, s.sheet.r, 5)) return `gaps where the lines meet: ${JSON.stringify(s)}`;
	const grp = await box('.opc-toc[data-grid="R"] [data-sub="g1"], .opc-toc[data-grid="R"] [data-block="g1"]');
	if (!grp) return "the group was lost";
	const edge = await page.evaluate(() => {
		const c = getComputedStyle(document.querySelector('.opc-toc[data-grid="R"] .is-cell-group'));
		return [parseFloat(c.borderLeftWidth), parseFloat(getComputedStyle(document.querySelector('.opc-toc[data-grid="R"] .is-cell-group'), "::before").borderLeftWidth)];
	});
	if (edge[0] !== s.width || !(edge[1] < edge[0] && edge[1] > 0)) return `a group in a panel should keep its cell and its outline: ${edge}`;
	const cells = await page.evaluate(() => [...document.querySelectorAll('.opc-toc[data-grid="R"] .opc-toc-cell:not(.is-sep)')].map((c) => c.dataset.id).sort().join(""));
	if (cells !== "ABCDEFGHI") return `cards lost: ${cells}`;
	await shot("gpl-both");
	// 5. The grid's lines change: so does the double line.
	await page.click(".opc-toc-double");
	await page.click(".opc-gp-style");
	await wait(200);
	await page.click('.opc-gp-panel [data-choice="cells-grid"]');
	await wait();
	s = await lines();
	if (s.all.some((x) => x.color !== s.color || x.width !== s.width)) return `the double lines did not follow the grid's look: ${JSON.stringify(s)}`;
	// 6. With the tool off, a drag over the grid draws nothing.
	const n = s.all.length;
	const c = await cell("C");
	await stroke([c.l + 60, c.b - 4], [c.r - 60, c.b - 4]);
	if ((await lines()).all.length > n) return "a line was drawn with the tool off";
	return errors.length ? `errors: ${errors.join("; ")}` : "";
}
