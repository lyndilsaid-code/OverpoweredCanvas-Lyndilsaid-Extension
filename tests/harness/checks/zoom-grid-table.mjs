export const id = "zoom-grid-table";
export const bug = "Zoom grid (28 Dec): a box had a frame and, inside it, the cells' own lines, thinner than the group outline drawn outside them. Now one line of one thickness, thicker on higher levels, the group inside its cells and thinner; a tap on a card goes into its box, a tap on the box's title goes back up; both can be turned off";
const spec = [];
const edges = [];
const add = (id, parent, w = 200) => {
	spec.push({ id, text: `card ${id}`, x: 0, y: spec.length * 120, width: w, height: 80 });
	if (parent) edges.push({ id: `e${id}`, fromNode: parent, toNode: id });
};
for (const a of ["A", "B", "C", "D"]) {
	add(a, "", a === "B" ? 300 : 220);
	for (let b = 0; b < 4; b++) add(a + b, a);
}
for (let c = 0; c < 3; c++) add(`A0${c}`, "A0");
const grouped = (ids) => ({
	rows: [
		[
			{ id: "g", color: "#e03131", tree: { dir: "col", items: [ids[0], { dir: "row", items: [ids[1], ids[2]], group: { id: "s", color: "#2f9e44" } }] } },
			{ id: "b", tree: ids[3] },
		],
	],
});
export async function run(page, h) {
	const open = async (zg) => {
		await page.evaluate(([spec, edges, lay, zg]) => {
			window.grid?.destroy();
			window.openGrid("zoom", spec, edges, lay, { zoomGrid: zg });
		}, [spec, edges, { "page:": grouped(["A", "B", "C", "D"]) }, zg]);
		await h.wait(300);
	};
	const press = async (sel, ms = 1100) => {
		const p = await page.evaluate((s) => {
			const r = [...document.querySelectorAll(s)].find((e) => !e.closest(".opc-zg-context, .opc-zg-sub"))?.getBoundingClientRect();
			return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 };
		}, sel);
		if (!p) throw new Error(`nothing to press: ${sel}`);
		await page.mouse.click(p.x, p.y);
		await h.wait(ms);
	};
	const card = (id) => `.opc-toc-card[data-id="${id}"]`;
	const level = () => page.evaluate(() => window.grid.level.parent);
	await open({});
	if (process.env.SHOT) await page.screenshot({ path: "/tmp/zg-table.png" });
	const first = await page.evaluate(() => {
		const px = (el, pseudo) => Number.parseFloat(getComputedStyle(el, pseudo).borderLeftWidth);
		const q = (s) => document.querySelector(s);
		const group = q(".opc-toc-block.is-group");
		const cell = q('.opc-toc-cell[data-id="D"]');
		const sheet = q(".opc-toc-sheet").getBoundingClientRect();
		const last = cell.getBoundingClientRect();
		const z = window.grid.view.zoom;
		return { edge: px(q(".opc-toc-sheet"), "::after"), cell: px(cell), groupCell: px(group), group: px(group, "::before"), inner: px(q('.opc-toc-cell[data-id="A"]')), sub: px(q('.opc-toc-cell[data-id="B"]')), over: [(sheet.right - last.right) / z, (sheet.bottom - last.bottom) / z], color: getComputedStyle(group, "::before").borderLeftColor };
	});
	if (first.edge !== first.cell || first.groupCell !== first.cell) return `lines of one box differ: ${JSON.stringify(first)}`;
	if (!(first.group < first.cell) || first.inner !== first.group || !(first.sub < first.group && first.sub > 0)) return `the group's outline and divisions should be alike and thinner than the cells' lines, a sub-group's thinner still: ${JSON.stringify(first)}`;
	if (first.color !== "rgb(224, 49, 49)") return `the group lost its color: ${first.color}`;
	if (first.over.some((d) => Math.abs(d) > 0.6)) return `the last cell's line and the box's are two lines: ${first.over.join()}`;
	await press(card("A"));
	if ((await level()) !== "A") return `a tap on card A did not go into its box (level "${await level()}")`;
	const share = await page.evaluate(() => {
		const r = document.querySelector(".opc-toc-frames:not(.opc-zg-context *, .opc-zg-sub *) .opc-toc-sheet").getBoundingClientRect();
		const v = window.grid.el.getBoundingClientRect();
		return { size: Math.max(r.width / v.width, r.height / v.height), in: r.left >= v.left - 1 && r.right <= v.right + 1 && r.top >= v.top - 1 && r.bottom <= v.bottom + 1 };
	});
	if (share.size < 0.5 || !share.in) return `the box tapped does not fill the view: ${JSON.stringify(share)}`;
	const lines = await page.evaluate(() => ["A0", "D"].map((id) => Number.parseFloat(getComputedStyle(document.querySelector(`.opc-toc-cell[data-id="${id}"]`)).borderLeftWidth)));
	if (!(lines[1] > lines[0])) return `the higher level's lines are not thicker: ${lines.join()}`;
	await press(card("A0"));
	if ((await level()) !== "A0") return "a tap on a card two levels down did not go into its box";
	await press(".opc-toc-title");
	if ((await level()) !== "A") return `a tap on the title should go up one level, not to "${await level()}"`;
	await press(".opc-toc-title");
	if ((await level()) !== "") return "a second tap on the title did not go up to the first level";
	// Two taps still edit the card.
	const p = await page.evaluate((s) => {
		const r = document.querySelector(s).getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
	}, card("D"));
	await page.mouse.dblclick(p.x, p.y);
	await h.wait(900);
	if (await level()) return "two taps on a card went into it instead of editing it";
	await open({ tapIn: false, table: false });
	await press(card("A"), 900);
	if (await level()) return "turned off, a tap still goes into the card";
	return "";
}
