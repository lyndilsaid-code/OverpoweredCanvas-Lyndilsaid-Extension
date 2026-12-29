export const id = "grid-pages-groups";
export const bug = "Grid pages groups (29 Dec): a card dropped on a card goes below it; with the option on it shares the cell without a group and only the group sign makes one; a sub-group's outline stays inside its group's; lines go cell > group > sub-group > card; the looks (one color per grid, groups filled) are off at first";
const card = (id, text, x, y, width = 220, height = 90, color) => ({ id, text, x, y, width, height, color });
const spec = [card("R", "Heart", 0, 0, 260, 70, "#00bfbc"), card("A", "Valves", 300, 0, 220, 90, "#e93147"), card("B", "Rhythm", 300, 140), card("C", "Vessels", 300, 260), card("D", "Lone", 300, 380), card("E", "Fifth", 300, 480), card("F", "Sixth", 300, 580)];
const edges = ["A", "B", "C", "D", "E", "F"].map((t, i) => ({ id: `e${i}`, fromNode: "R", toNode: t }));
const plain = { R: { rows: [["A", "B", "C"].map((c) => ({ id: `b-${c}`, tree: c })), ["D", "E", "F"].map((c) => ({ id: `b-${c}`, tree: c }))] } };
const nested = { R: { rows: [[{ id: "g1", color: "#e93147", width: 12, tree: { dir: "col", items: ["A", { dir: "row", group: { id: "g2", color: "#086ddd", width: 12 }, items: ["B", "C"] }] } }, { id: "b-D", tree: "D" }], [{ id: "b-E", tree: "E" }, { id: "b-F", tree: "F" }]] } };
export async function run(page) {
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const wait = (ms = 400) => page.waitForTimeout(ms);
	const cell = (c) => `.opc-toc[data-grid="R"] .opc-toc-cell[data-id="${c}"]`;
	const box = (sel) =>
		page.evaluate((q) => {
			const r = document.querySelector(q)?.getBoundingClientRect();
			return r ? { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
		}, sel);
	const open = async (layouts, patch = {}) => {
		await page.evaluate(([s, e, l, p]) => (document.querySelectorAll(".opc-gp").forEach((x) => x.remove()), window.openGridPages(s, e, { tocLayouts: l }, null, p)), [spec, edges, layouts, patch]);
		await wait(700);
	};
	const shot = (n) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${n}.png` }) : null);
	const layout = () => page.evaluate(() => JSON.parse(JSON.stringify(window.rootData.tocLayouts.R.rows)));
	const find = (rows, c) => rows.flat().find((b) => JSON.stringify(b.tree).includes(`"${c}"`));
	/** Drags card `c` onto card `to`: its middle, or one of its signs. */
	const drop = async (c, to, sign) => {
		const a = await box(cell(c));
		await page.mouse.move(a.l + 40, a.t + 14);
		await page.mouse.down();
		await page.mouse.move(a.l + 52, a.t + 20, { steps: 3 });
		const b = await box(cell(to));
		await page.mouse.move(b.l + b.w * 0.42, b.y, { steps: 8 });
		if (sign) {
			await wait(100);
			const s = await box(`.opc-toc-drop-icon.is-${sign}`);
			if (!s?.w) return `no ${sign} sign over the card`;
			await page.mouse.move(s.x, s.y, { steps: 5 });
		}
		await wait(120);
		if (sign) await shot("gpg-sign");
		await page.mouse.up();
		await wait(600);
		return null;
	};
	// 1. The option is off: the right half of a card makes a group, the dropped card BELOW.
	await open(plain);
	{
		const a = await box(cell("E"));
		const b = await box(cell("A"));
		await page.mouse.move(a.l + 40, a.t + 14);
		await page.mouse.down();
		await page.mouse.move(a.l + 52, a.t + 20, { steps: 3 });
		await page.mouse.move(b.l + b.w * 0.66, b.y, { steps: 8 });
		await wait(120);
		await page.mouse.up();
		await wait(600);
	}
	let g = find(await layout(), "E");
	if (g.plain || JSON.stringify(g.tree) !== JSON.stringify({ dir: "col", items: ["A", "E"] })) return `a card dropped on a card should make a group with it below: ${JSON.stringify(g)}`;
	// 2. On, from the bar: the middle of a card shares its cell, no group, below.
	await open(plain);
	await page.click(".opc-gp-loose");
	await wait();
	let why = await drop("E", "A");
	if (why) return why;
	g = find(await layout(), "E");
	if (!g.plain || JSON.stringify(g.tree) !== JSON.stringify({ dir: "col", items: ["A", "E"] })) return `with the option on, the card should share the cell without a group: ${JSON.stringify(g)}`;
	const shared = await page.evaluate(() => {
		const e = document.querySelector('.opc-toc[data-grid="R"] .is-plain-group');
		return e && { name: !!e.querySelector(".opc-toc-group-name, .opc-toc-group-name-add"), before: getComputedStyle(e, "::before").display, line: parseFloat(getComputedStyle(e).borderTopWidth), inner: [...e.querySelectorAll(".opc-toc-cell")].map((c) => parseFloat(getComputedStyle(c).borderTopWidth)) };
	});
	if (!shared || shared.before !== "none" || shared.inner.some((x) => x > 0) || !(shared.line >= 1)) return `a shared cell should look like one cell: ${JSON.stringify(shared)}`;
	await shot("gpg-shared");
	// 3. The group sign makes a group, below too.
	why = await drop("F", "B", "group");
	if (why) return why;
	g = find(await layout(), "F");
	if (g.plain || JSON.stringify(g.tree) !== JSON.stringify({ dir: "col", items: ["B", "F"] })) return `the group sign should make a group: ${JSON.stringify(g)}`;
	// 4. A third card in the shared cell stays in it, still no group; the sign there makes a group of the two.
	why = await drop("C", "E");
	if (why) return why;
	g = find(await layout(), "C");
	if (!g.plain || JSON.stringify(g.tree) !== JSON.stringify({ dir: "col", items: ["A", "E", "C"] })) return `a third card should share the same cell: ${JSON.stringify(g)}`;
	why = await drop("D", "A", "group");
	if (why) return why;
	g = find(await layout(), "D");
	if (!g.plain || g.tree.items[0]?.group === undefined || g.tree.items[0].group.plain) return `the sign on a card of a shared cell should make a group of the two: ${JSON.stringify(g)}`;
	await shot("gpg-shared2");
	// 5. Outlines: the sub-group's inside the group's (whatever width was given), thinner; the group's thinner than the cells'.
	await open(nested, { border: 8 });
	const lines = () =>
		page.evaluate(() => {
			const q = (s) => document.querySelector(`.opc-toc[data-grid="R"] ${s}`);
			const [grp, sub] = [q(".opc-toc-block.is-group"), q(".is-subgroup")];
			const w = (e) => parseFloat(getComputedStyle(e, "::before").borderTopWidth);
			const scale = grp.getBoundingClientRect().width / grp.offsetWidth;
			const [a, b] = [grp.getBoundingClientRect(), sub.getBoundingClientRect()];
			return { cell: parseFloat(getComputedStyle(q(".opc-toc-sheet")).getPropertyValue("--opc-zg-line")), group: w(grp), sub: w(sub), gap: [b.left - a.left, a.right - b.right, a.bottom - b.bottom].map((x) => x / scale), fill: getComputedStyle(q(".opc-toc-block.is-group .opc-toc-cell")).backgroundColor, cells: ["A", "B", "C"].map((c) => getComputedStyle(q(`.opc-toc-cell[data-id="${c}"]`)).backgroundColor), other: ["D", "E", "F"].map((c) => getComputedStyle(q(`.opc-toc-cell[data-id="${c}"]`)).backgroundColor) };
		});
	let l = await lines();
	await shot("gpg-nested");
	if (!(l.cell > l.group && l.group > l.sub && l.sub > 0)) return `lines should go cell > group > sub-group: ${JSON.stringify(l)}`;
	if (l.gap.some((x) => x < l.group)) return `the sub-group covers the group's outline: ${JSON.stringify(l)}`;
	const base = l;
	// 6. The looks, from the panel.
	await page.click(".opc-gp-style");
	await wait(200);
	const choose = async (id) => {
		await page.click(`.opc-gp-panel [data-choice="${id}"]`);
		await wait();
	};
	await choose("groups-both");
	l = await lines();
	if (l.cells[0] === base.cells[1] || l.cells[0] === base.cells[0] || l.cells[1] === l.cells[0]) return `a group and its sub-group should each have their color behind their cards: ${JSON.stringify([base, l])}`;
	await shot("gpg-both");
	await choose("groups-line");
	await choose("cells-grid");
	l = await lines();
	if (new Set(l.other).size !== 1 || l.other[0] === base.other[0]) return `the cards of a grid should all have its faint color: ${JSON.stringify([base.other, l.other])}`;
	await shot("gpg-grid");
	await choose("cells-card");
	l = await lines();
	if (l.other.join() !== base.other.join()) return "back to each card's color, the cells are not as before";
	return errors.length ? `errors: ${errors.join("; ")}` : "";
}
