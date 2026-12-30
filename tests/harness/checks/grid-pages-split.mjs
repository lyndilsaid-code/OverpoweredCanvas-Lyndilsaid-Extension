export const id = "grid-pages-split";
export const bug = "Grid pages, split into sheets (29 Dec): by itself every grid of the map gets a place, none over another, none past its sheet; fewer sheets make them smaller; along drawn lines each area becomes a sheet, a tapped line goes, a dragged one moves; Cancel and Esc change nothing, Make the sheets keeps it";
const card = (id, text) => ({ id, text, x: 0, y: 0, width: 180, height: 70 });
const spec = [card("R", "Heart")];
const edges = [];
const child = (m, k) => {
	spec.push(card(k, `Card ${k}`));
	edges.push({ id: `e-${k}`, fromNode: m, toNode: k });
};
for (const a of ["a", "b", "c", "d"]) {
	child("R", a);
	for (const b of ["1", "2", "3"]) {
		child(a, a + b);
		for (const c of ["x", "y", "z", "w"]) child(a + b, a + b + c);
	}
}
const GRIDS = 1 + 4 + 12;
export async function run(page) {
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const wait = (ms = 500) => page.waitForTimeout(ms);
	const shot = (n) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${n}.png` }) : null);
	const kept = () => page.evaluate(() => JSON.stringify(window.rootData.gridPages ?? null));
	const state = () =>
		page.evaluate(() => {
			const r = (e) => {
				const b = e.getBoundingClientRect();
				return { l: b.left, t: b.top, r: b.right, b: b.bottom };
			};
			return {
				grids: [...window.gp.placed].map(([id, p]) => {
					const o = window.gp.stage.getBoundingClientRect();
					const { zoom: z, cam } = window.gp;
					const l = o.left + (p.x - cam.x) * z;
					const t = o.top + (p.y - cam.y) * z;
					// How far it is past the sheet it is on (px of the page).
					const paper = window.gp.paper;
					const top = p.y - p.sheet * (paper.h + 48);
					return { id, l, t, r: l + p.w * z, b: t + p.h * z, past: Math.max(-p.x, p.x + p.w - paper.w, -top, top + p.h - paper.h) };
				}),
				areas: document.querySelectorAll(".opc-gp-area").length,
				lines: [...document.querySelectorAll(".opc-gp-cut")].map(r),
				says: document.querySelector(".opc-gp-split-result")?.textContent ?? "",
			};
		});
	const wrong = (s) => {
		if (new Set(s.grids.map((g) => g.id)).size !== GRIDS) return `${s.grids.length} grids of ${GRIDS} on the sheets`;
		for (const [i, a] of s.grids.entries()) {
			for (const b of s.grids.slice(i + 1)) if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1) return `${a.id} over ${b.id}`;
			if (a.past > 0) return `${a.id} is past its sheet`;
		}
		return "";
	};
	const n = (s) => Number(/\d+/.exec(s.says)?.[0]);
	const slide = async (k, v) => {
		await page.evaluate(([k, v]) => {
			const e = document.querySelector(`.opc-gp-split-panel input[data-choice="${k}"]`);
			e.value = String(v);
			for (const t of ["input", "change"]) e.dispatchEvent(new Event(t, { bubbles: true }));
		}, [k, v]);
		await wait();
	};
	// The panel at the right, where Obsidian's sizes put it.
	await page.addStyleTag({ content: ":root { --size-4-4: 16px; }" });
	await page.evaluate(([s, e]) => window.openGridPages(s, e), [spec, edges]);
	await wait(800);
	const before = await kept();
	// 1. By itself.
	await page.evaluate(() => window.gp.split());
	await wait(1800);
	let s = await state();
	await shot("split-auto");
	if (wrong(s)) return `by itself: ${wrong(s)}`;
	const many = n(s);
	if (!(many >= 2)) return `too few sheets for this map: ${s.says}`;
	await slide("split-count", many - 1);
	s = await state();
	await shot("split-fewer");
	if (wrong(s)) return `on fewer sheets: ${wrong(s)}`;
	if (n(s) > many - 1 || !s.says.includes("%")) return `asked for ${many - 1} sheets: ${s.says}`;
	if ((await kept()) !== before) return "the map was changed before Make the sheets";
	// 2. Cancel, and Esc.
	await page.click(".opc-gp-split-cancel");
	await wait();
	if ((await kept()) !== before || (await page.$(".opc-gp-split-panel"))) return "Cancel should leave everything as it was";
	await page.evaluate(() => window.gp.split());
	await wait(1800);
	await page.keyboard.press("Escape");
	await wait();
	if (await page.$(".opc-gp-split-panel")) return "Esc should leave the splitting";
	if ((await kept()) !== before) return "Esc changed the map";
	// 3. Along lines.
	await page.evaluate(() => window.gp.split());
	await wait(1800);
	await page.click('.opc-gp-split-panel [data-choice="split-hand"]', { timeout: 4000 });
	await wait();
	s = await state();
	if (s.areas !== 1 || s.lines.length) return `one area before any line: ${JSON.stringify([s.areas, s.lines])}`;
	const all = s.grids.reduce((o, g) => ({ l: Math.min(o.l, g.l), r: Math.max(o.r, g.r), t: Math.min(o.t, g.t), b: Math.max(o.b, g.b) }), { l: 1e9, r: -1e9, t: 1e9, b: -1e9 });
	const draw = async (a, b, name) => {
		await page.mouse.move(a[0], a[1]);
		await page.mouse.down();
		await page.mouse.move(b[0], b[1], { steps: 8 });
		if (name) await shot(name);
		await page.mouse.up();
		await wait();
	};
	const mid = (all.t + all.b) / 2;
	await draw([all.l + 5, mid], [all.r - 5, mid + 4], "split-drawing");
	s = await state();
	if (s.areas !== 2 || s.lines.length !== 1) return `a line across should make two areas: ${JSON.stringify([s.areas, s.lines])}`;
	const y = s.lines[0].t;
	if (s.grids.some((g) => g.t < y - 2 && g.b > y + 2 && Math.min(y - g.t, g.b - y) > 3) && process.env.SHOTS) await shot("split-through");
	await shot("split-hand");
	// Dragged, it moves; tapped, it goes.
	const at = [s.lines[0].l + 40, y];
	await draw(at, [at[0], all.b - 60]);
	s = await state();
	if (s.lines.length !== 1 || Math.abs(s.lines[0].t - y) < 20) return `the dragged line did not move: ${JSON.stringify(s.lines)}`;
	await page.mouse.click(s.lines[0].l + 40, s.lines[0].t);
	await wait();
	s = await state();
	if (s.lines.length || s.areas !== 1) return "the tapped line is still there";
	await draw([all.l + 5, mid], [all.r - 5, mid]);
	// One sheet each, smaller; or their own size on more sheets.
	const small = n(await state());
	if (small !== 2) return `two areas should make two sheets: ${small}`;
	await page.click('[data-choice="split-real"]', { timeout: 4000 });
	await wait();
	s = await state();
	if (n(s) < 2 || s.says.includes("%")) return `with their own size nothing gets smaller: ${s.says}`;
	await page.click('[data-choice="split-shrink"]', { timeout: 4000 });
	await wait();
	await page.click(".opc-gp-split-done");
	await wait(900);
	s = await state();
	await shot("split-done");
	if (wrong(s)) return `along the line: ${wrong(s)}`;
	const g = JSON.parse(await kept());
	if (g?.mode !== "sheets" || Object.keys(g.grids).length !== GRIDS) return `not kept: ${JSON.stringify(g).slice(0, 300)}`;
	if (await page.$(".opc-gp-split-panel, .opc-gp-area")) return "the splitting is still open";
	return errors.length ? `errors: ${errors.join("; ")}` : "";
}
