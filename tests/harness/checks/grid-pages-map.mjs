export const id = "grid-pages-map";
export const bug = "Grid pages, the whole map (30 Dec): every grid is there at once on one endless page, laid out any of six ways with no grid over another and no connectors crossing; splitting along lines or by itself keeps the sheets and how they were made (opened again, the lines are there and can be changed), one tap goes back to the whole map and to the sheets; a grid moved by hand stays, a new one finds its place";
const card = (id, text) => ({ id, text, x: 0, y: 0, width: 180, height: 70 });
const spec = [card("R", "Heart")];
const edges = [];
const child = (m, k) => {
	spec.push(card(k, `Card ${k}`));
	edges.push({ id: `e-${k}`, fromNode: m, toNode: k });
};
for (const a of ["a", "b", "c", "d"]) {
	child("R", a);
	for (const b of ["1", "2", "3"].slice(0, a === "b" ? 1 : 3)) {
		child(a, a + b);
		for (const c of ["x", "y", "z", "w"].slice(0, b === "2" ? 2 : 4)) child(a + b, a + b + c);
	}
}
const GRIDS = 1 + 4 + 10;
export async function run(page) {
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const wait = (ms = 500) => page.waitForTimeout(ms);
	const shot = (n) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${n}.png` }) : null);
	const kept = () => page.evaluate(() => JSON.parse(JSON.stringify(window.rootData.gridPages ?? null)));
	const press = async (cls) => {
		await page.click(`.opc-gp-bar .opc-gp-${cls}`, { timeout: 4000 });
		await wait(700);
	};
	const pick = async (c) => {
		await page.click(`[data-choice="${c}"]`, { timeout: 4000 });
		await wait(700);
	};
	const state = () =>
		page.evaluate(() => {
			const gp = window.gp;
			const z = gp.zoom;
			const grids = [...gp.placed].map(([id, p]) => ({ id, x: p.x, y: p.y, r: p.x + p.w, b: p.y + p.h, up: gp.mother.get(id) }));
			const lines = [...document.querySelectorAll(".opc-gp-line")].map((l) => {
				const n = Math.max(20, Math.ceil(l.getTotalLength() / 1.5));
				return Array.from({ length: n + 1 }, (_, i) => l.getPointAtLength((l.getTotalLength() * i) / n));
			});
			const turn = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
			let cross = 0;
			lines.forEach((a, k) =>
				lines.slice(k + 1).forEach((b) => {
					for (let i = 1; i < a.length; i++) for (let j = 1; j < b.length; j++) if (Math.abs(a[i].x - b[j].x) < 4 && Math.abs(a[i].y - b[j].y) < 4 && turn(a[i - 1], a[i], b[j - 1]) * turn(a[i - 1], a[i], b[j]) < 0 && turn(b[j - 1], b[j], a[i - 1]) * turn(b[j - 1], b[j], a[i]) < 0) return cross++;
				}),
			);
			const seen = { l: gp.cam.x, t: gp.cam.y, r: gp.cam.x + gp.seen.w / z, b: gp.cam.y + gp.seen.h / z };
			return { grids, lines: lines.length, cross, sheets: document.querySelectorAll(".opc-gp-sheet").length, cuts: document.querySelectorAll(".opc-gp-cut").length, out: grids.filter((g) => g.x < seen.l || g.y < seen.t || g.r > seen.r || g.b > seen.b).length };
		});
	const wrong = (s) => {
		if (s.grids.length !== GRIDS) return `${s.grids.length} grids of ${GRIDS}`;
		for (const [i, a] of s.grids.entries()) for (const b of s.grids.slice(i + 1)) if (Math.min(a.r, b.r) - Math.max(a.x, b.x) > 1 && Math.min(a.b, b.b) - Math.max(a.y, b.y) > 1) return `${a.id} over ${b.id}`;
		return s.cross ? `${s.cross} connectors cross` : "";
	};
	// The panels at the right, where Obsidian's sizes put them.
	await page.addStyleTag({ content: ":root { --size-4-4: 16px; }" });
	await page.evaluate(([s, e]) => window.openGridPages(s, e, {}, null, {}, true), [spec, edges]);
	await wait(1200);
	let s = await state();
	await shot("map-open");
	if (wrong(s)) return `opened: ${wrong(s)}`;
	if (s.sheets || s.lines !== GRIDS - 1) return `one endless page with a connector for each child: ${JSON.stringify([s.sheets, s.lines])}`;
	if (s.out) return `${s.out} grids are out of view`;
	if (await kept()) return "only looking changed the map";
	// 1. The layouts.
	await press("flows");
	const side = { right: (g, m) => g.x >= m.r, left: (g, m) => g.r <= m.x, down: (g, m) => g.y >= m.b, up: (g, m) => g.b <= m.y, both: (g, m) => g.x >= m.r || g.y >= m.b, sides: (g, m) => g.x >= m.r || g.r <= m.x };
	for (const flow of ["down", "left", "up", "sides", "both"]) {
		await pick(`flow-${flow}`);
		s = await state();
		await shot(`map-${flow}`);
		if (wrong(s)) return `${flow}: ${wrong(s)}`;
		if (s.out) return `${flow}: ${s.out} grids are out of view`;
		const bad = s.grids.find((g) => g.up && !side[flow](g, s.grids.find((m) => m.id === g.up)));
		if (bad) return `${flow}: ${bad.id} is on another side of its mother`;
	}
	if ((await kept())?.map?.flow !== "both") return "the layout is not kept";
	await press("flows");
	// 2. Split along lines: a line down put there, one across too.
	await press("split");
	await wait(900);
	if (await page.$(".opc-gp-split-panel [data-choice=split-hand]:not(.is-active)")) return "the scissors should start with the lines";
	await page.click(".opc-gp-split-col", { timeout: 4000 });
	await page.click(".opc-gp-split-row", { timeout: 4000 });
	await wait();
	s = await state();
	await shot("map-lines");
	if (s.cuts < 2) return `a line down and one across: ${s.cuts}`;
	await page.click(".opc-gp-split-done", { timeout: 4000 });
	await wait(900);
	s = await state();
	await shot("map-sheets");
	if (wrong(s)) return `on the sheets: ${wrong(s)}`;
	if (!s.sheets) return "Make the sheets should show the sheets";
	let g = await kept();
	if (g.split?.kind !== "hand" || g.split.cuts?.length !== 2 || g.mode !== "sheets" || g.map?.flow !== "both") return `not kept: ${JSON.stringify({ ...g, grids: 0 })}`;
	// 3. Back to the map, to the sheets, and the lines again.
	const places = JSON.stringify(g.grids);
	await press("to-map");
	s = await state();
	if (s.sheets || wrong(s)) return `back on the whole map: ${s.sheets} sheets, ${wrong(s)}`;
	await press("to-sheets");
	s = await state();
	if (!s.sheets || JSON.stringify((await kept()).grids) !== places) return "the sheets are not as they were";
	await press("split");
	await wait(900);
	s = await state();
	if (s.cuts < 2) return `the lines drawn before should be there: ${s.cuts}`;
	await page.click(".opc-gp-split-back", { timeout: 4000 });
	await page.click(".opc-gp-split-done", { timeout: 4000 });
	await wait(900);
	g = await kept();
	if (g.split.cuts.length !== 1) return "the change of the lines is not kept";
	// 4. By itself, with children below too.
	await press("split-auto");
	await wait(900);
	await pick("split-both");
	s = await state();
	await shot("map-auto-both");
	if (wrong(s)) return `by itself, right and below: ${wrong(s)}`;
	await page.click(".opc-gp-split-done", { timeout: 4000 });
	await wait(900);
	g = await kept();
	if (g.split.kind !== "auto" || !g.split.both || g.split.cuts.length !== 1) return `how it was split by itself: ${JSON.stringify(g.split)}`;
	// 5. Moved by hand on the map: it stays there, the sheets do not change; a new grid finds its place.
	await press("to-map");
	const at = await page.evaluate(() => {
		const r = document.querySelector('.opc-toc[data-grid="d"] .opc-toc-sheet, .opc-toc[data-grid="d"]').getBoundingClientRect();
		return [r.left + 6, r.top + 4];
	});
	const was = (await state()).grids;
	await page.mouse.move(at[0], at[1]);
	await page.mouse.down();
	await page.mouse.move(at[0] + 30, at[1] + 260, { steps: 8 });
	await page.mouse.up();
	await wait(900);
	s = await state();
	await shot("map-moved");
	const d = (l, k) => l.find((x) => x.id === k);
	if (Math.abs(d(s.grids, "d").y - d(was, "d").y) < 50) return "the dragged grid did not move";
	if (Math.abs(d(s.grids, "a").y - d(was, "a").y) > 1 || Math.abs(d(s.grids, "a").x - d(was, "a").x) > 1) return "another grid moved with it";
	g = await kept();
	if (Object.keys(g.map.grids ?? {}).length !== GRIDS) return "the places on the map are not kept";
	await page.evaluate(() => window.gp.addGrid("b1x", 2, 1));
	await wait(900);
	s = await state();
	if (s.grids.length !== GRIDS + 1) return `a new grid should show: ${s.grids.length}`;
	const n = d(s.grids, "b1x");
	const over = s.grids.find((x) => x !== n && Math.min(x.r, n.r) - Math.max(x.x, n.x) > 1 && Math.min(x.b, n.b) - Math.max(x.y, n.y) > 1);
	if (over) return `the new grid is over ${over.id}`;
	return errors.length ? `errors: ${errors.join("; ")}` : "";
}
