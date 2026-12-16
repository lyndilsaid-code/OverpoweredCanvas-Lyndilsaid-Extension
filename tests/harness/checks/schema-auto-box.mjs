export const id = "schema-auto-box";
export const bug = "Schema automatic mode: the first box (card dropped on Box with this), title and new section on a box border, symbols from the top bar fitted between cards, a bar bent at right angles (15 Dec 21:00)";

const center = async (page, sel) => {
	const el = await page.$(sel);
	if (!el) return null;
	const b = await el.boundingBox();
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
async function dragTo(page, h, from, over, sel, shot, via) {
	await page.mouse.move(from.x + 600, from.y + 400);
	await page.mouse.down();
	// Round the other cards: through a point away from them first (as a hand would come to a border).
	if (via) await page.mouse.move(via.x + 600, via.y + 400, { steps: 12 });
	await page.mouse.move(over.x + 600, over.y + 400, { steps: 12 });
	await h.wait(80);
	const at = await center(page, sel);
	if (!at) {
		const shown = await page.evaluate(() => [...document.querySelectorAll(".opc-schema-zone")].map((e) => e.dataset.opt));
		await page.mouse.up();
		return `no indicator ${sel}; shown: ${JSON.stringify(shown)}`;
	}
	await page.mouse.move(at.x, at.y, { steps: 6 });
	await h.wait(60);
	if (shot && process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${shot}.png` });
	await page.mouse.up();
	await h.wait(250);
	return null;
}
const nodes = (page) => page.evaluate(() => Object.fromEntries([...window.nodes.values()].map((n) => [n.id, { x: n.x, y: n.y, w: n.width, h: n.height }])));
const inBox = (box, c) => {
	const xs = box.pts.map((p) => p.x);
	const ys = box.pts.map((p) => p.y);
	const cx = c.x + c.w / 2;
	const cy = c.y + c.h / 2;
	return cx > Math.min(...xs) && cx < Math.max(...xs) && cy > Math.min(...ys) && cy < Math.max(...ys);
};

export async function run(page, h) {
	await h.board([
		{ id: "A", text: "A", x: -300, y: -150, width: 120, height: 60 },
		{ id: "M", text: "M", x: 200, y: 100, width: 120, height: 60 },
		{ id: "T", text: "T", x: 200, y: 200, width: 120, height: 60 },
		{ id: "S", text: "S", x: 200, y: 290, width: 120, height: 60 },
	]);
	await h.button("Schema mode");
	// 1. The first box: M dropped on A's "Box with this".
	let err = await dragTo(page, h, { x: 260, y: 130 }, { x: -240, y: -120 }, '.opc-schema-zone[data-opt*="\\"group\\""]', "1-group");
	if (err) return `group: ${err}`;
	let shapes = await h.shapes();
	const box = shapes.find((s) => s.kind === "box");
	let n = await nodes(page);
	if (!box) return "group: no box made";
	if (!inBox(box, n.A) || !inBox(box, n.M)) return "group: A and M are not both in the box";
	// 2. T onto the box's top border: title.
	const top = Math.min(...box.pts.map((p) => p.y));
	const mid = (Math.min(...box.pts.map((p) => p.x)) + Math.max(...box.pts.map((p) => p.x))) / 2;
	err = await dragTo(page, h, { x: 260, y: 230 }, { x: mid, y: top }, '.opc-schema-zone[data-opt*="\\"title\\""]', "2-title", { x: 100, y: top - 90 });
	if (err) return `title: ${err}`;
	n = await nodes(page);
	// In a tab on the top border, at its left (16 Dec): just above it, framed.
	if (!(n.T.y + n.T.h <= top + 1 && n.T.y + n.T.h > top - 30)) return `title: T not in a tab on the top border (${JSON.stringify(n.T)}, top ${top})`;
	if (!(await h.shapes()).some((s) => s.kind === "head" && s.frame === "tab" && s.card === "T")) return "title: no tab frame for T";
	h.expect(await h.outline(), "#1 T\n  A\n  M\nS", "outline with the title");
	// 3. S onto the box's right border, inside: a new section.
	shapes = await h.shapes();
	const box2 = shapes.find((s) => s.kind === "box");
	const right = Math.max(...box2.pts.map((p) => p.x));
	const midY = (Math.min(...box2.pts.map((p) => p.y)) + Math.max(...box2.pts.map((p) => p.y))) / 2;
	err = await dragTo(page, h, { x: 260, y: 320 }, { x: right, y: midY }, '.opc-schema-zone[data-opt*="\\"section\\""]', "3-section", { x: right + 80, y: midY });
	if (err) return `section: ${err}`;
	shapes = await h.shapes();
	n = await nodes(page);
	const box3 = shapes.find((s) => s.kind === "box");
	if (!inBox(box3, n.S)) return "section: S is not in the box";
	if (!shapes.some((s) => s.kind === "bar")) return "section: no bar";
	if (!(n.S.x > n.M.x + n.M.w)) return "section: S is not right of the old content";
	// 4. A bar with the + preset dragged from the top bar between A and the row below... onto empty paper: fits nowhere is fine; between two cards it is made.
	// One icon per symbol (16 Dec): a tap opens its presets; the + one is dragged from there.
	const icon = await center(page, '.opc-schema-item[data-kind="bar"]');
	if (!icon) return "no bar icon on the schema bar";
	await page.mouse.click(icon.x, icon.y);
	await h.wait(80);
	const rows = await page.evaluate(() => [...document.querySelectorAll(".opc-schema-preset")].map((e) => e.dataset.preset));
	if (rows[0] !== "auto" || rows.length < 9) return `the bar's presets list is not Automatic + 8 presets: ${JSON.stringify(rows)}`;
	const item = await center(page, '.opc-schema-preset[data-preset="p1"]');
	if (!item) return "no + preset in the bar's list";
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/4-bar-before.png` });
	const before = (await h.shapes()).filter((s) => s.kind === "bar").length;
	await page.mouse.move(item.x, item.y);
	await page.mouse.down();
	// Between the old content and the new section: a vertical gap.
	const gx = (n.M.x + n.M.w + n.S.x) / 2;
	await page.mouse.move(gx + 600 - 3, n.S.y + 400 + 20, { steps: 12 });
	await h.wait(60);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/4-bar-ghost.png` });
	await page.mouse.up();
	await h.wait(200);
	shapes = await h.shapes();
	const bars = shapes.filter((s) => s.kind === "bar");
	if (bars.length !== before + 1) return `palette bar not made (${bars.length})`;
	const nb = bars[bars.length - 1];
	if (nb.color !== "#8b5cf6" || nb.tags?.[0]?.level !== 1) return `palette bar without its preset: ${JSON.stringify(nb)}`;
	// 5. Select it and drag the middle of its run: right-angled steps, ends kept.
	const a = nb.pts[0];
	const z = nb.pts[nb.pts.length - 1];
	const m = { x: (a.x + z.x) / 2, y: (a.y + z.y) / 2 };
	await page.mouse.click(m.x + 600, m.y + 400);
	await h.wait(80);
	const sel = await page.evaluate(() => window.paper.schema.sel);
	if (sel !== nb.id) return `click on the bar did not select it (${sel})`;
	const menu = await page.evaluate(() => (window.lastMenu?.items ?? []).map((i) => i.title));
	if (!menu.some((x) => /Automatic/.test(x))) return `a tap on the bar did not open its menu with the presets: ${JSON.stringify(menu)}`;
	if (!(await page.$(".opc-schema-sel"))) return "no menu button beside the selected symbol";
	const horiz = Math.abs(z.x - a.x) > Math.abs(z.y - a.y);
	await page.mouse.move(m.x + 600, m.y + 400);
	await page.mouse.down();
	await page.mouse.move(m.x + 600 + (horiz ? 0 : 25), m.y + 400 + (horiz ? 25 : 0), { steps: 6 });
	await page.mouse.up();
	await h.wait(150);
	const bent = (await h.shapes()).find((s) => s.id === nb.id);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/5-bent.png` });
	if (!bent || bent.pts.length < 4) return `bar not bent: ${JSON.stringify(bent?.pts)}`;
	for (let i = 1; i < bent.pts.length; i++) if (Math.abs(bent.pts[i].x - bent.pts[i - 1].x) > 0.01 && Math.abs(bent.pts[i].y - bent.pts[i - 1].y) > 0.01) return "bent bar has a slanted run";
	return null;
}
