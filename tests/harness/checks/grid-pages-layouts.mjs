export const id = "grid-pages-layouts";
export const bug = "Grid pages, the map of grids on a map with no grid placed by hand (1 Jan 14:00): every layout was refused (\"invalid data, change undone\"); each one is kept, with no grid over another and no connectors crossing, one of them all around the first grid; the focus button fades all but the grid in hand, its mother and its children, everything in its place; while the page is zoomed or moved the cards are not put again at every step (the tablet froze), and end where they belong";
const spec = [{ id: "R", text: "Heart", x: 0, y: 0, width: 200, height: 70 }];
const edges = [];
const child = (m, k, color) => {
	spec.push({ id: k, text: `Card ${k}`, x: 0, y: spec.length * 100, width: 180, height: 70, color });
	edges.push({ id: `e-${k}`, fromNode: m, toNode: k });
};
["a", "b", "c", "d", "e", "f", "g"].forEach((a, i) => {
	child("R", a, String(1 + (i % 6)));
	for (const b of ["1", "2", "3"].slice(0, 1 + (i % 3))) {
		child(a, a + b);
		for (const c of ["x", "y", "z"].slice(0, 2 + (i % 2))) child(a + b, a + b + c);
	}
});
export async function run(page) {
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => /change failed/.test(m.text()) && errors.push(m.text().slice(0, 160)));
	const wait = (ms) => page.waitForTimeout(ms);
	const shot = (n) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/lay-${n}.png` }) : null);
	const state = () =>
		page.evaluate(() => {
			const gp = window.gp;
			const o = document.querySelector(".opc-gp-stage").getBoundingClientRect();
			const grids = [...gp.placed].map(([id, p]) => {
				const el = gp.views.get(id).element();
				const r = el.getBoundingClientRect();
				return { id, x: p.x, y: p.y, r: p.x + p.w, b: p.y + p.h, off: el.style.visibility === "hidden" ? 0 : Math.hypot(r.left - o.left - (p.x - gp.cam.x) * gp.zoom, r.top - o.top - (p.y - gp.cam.y) * gp.zoom, r.width - p.w * gp.zoom), faded: getComputedStyle(el).opacity < 0.9 };
			});
			const lines = [...document.querySelectorAll(".opc-gp-line")].map((l) => Array.from({ length: 101 }, (_, i) => l.getPointAtLength((l.getTotalLength() * i) / 100)));
			const turn = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
			let cross = 0;
			lines.forEach((a, k) => lines.slice(k + 1).forEach((b) => { for (let i = 1; i < 101; i++) for (let j = 1; j < 101; j++) if (turn(a[i - 1], a[i], b[j - 1]) * turn(a[i - 1], a[i], b[j]) < 0 && turn(b[j - 1], b[j], a[i - 1]) * turn(b[j - 1], b[j], a[i]) < 0) cross++; }));
			return { grids, lines: lines.length, cross, flow: window.rootData.gridPages?.map?.flow };
		});
	const wrong = (s) => {
		for (const [i, a] of s.grids.entries()) for (const b of s.grids.slice(i + 1)) if (Math.min(a.r, b.r) - Math.max(a.x, b.x) > 0.01 && Math.min(a.b, b.b) - Math.max(a.y, b.y) > 0.01) return `${a.id} over ${b.id}`;
		const off = s.grids.find((g) => g.off > 1.5);
		return s.cross ? `${s.cross} connectors cross` : s.lines !== s.grids.length - 1 ? `${s.lines} connectors for ${s.grids.length} grids` : off ? `${off.id} is ${off.off} px off its place` : "";
	};
	await page.addStyleTag({ content: ":root { --size-4-4: 16px; }" });
	await page.evaluate(([s, e]) => window.openGridPages(s, e, {}, null, { cells: "grid" }, true), [spec, edges]);
	await wait(900);
	await page.click(".opc-gp-bar .opc-gp-flows");
	for (const f of ["around", "star", "both", "down", "sides", "left", "up", "right"]) {
		await page.click(`[data-choice="flow-${f}"]`, { timeout: 4000 });
		await wait(550);
		const s = await state();
		if (errors.length) return `${f}: ${errors[0]}`;
		if (s.flow !== f) return `${f} was not kept: ${s.flow}`;
		if (wrong(s)) return `${f}: ${wrong(s)}`;
		if (f === "star") {
			await shot("star");
			const m = s.grids.find((g) => g.id === "R");
			const on = { right: (g) => g.x >= m.r, left: (g) => g.r <= m.x, above: (g) => g.b <= m.y, under: (g) => g.y >= m.b };
			const none = Object.keys(on).filter((k) => !s.grids.some((g) => g.id.length === 1 && g.id !== "R" && on[k](g)));
			if (none.length) return `all around: no grid ${none.join(", ")}`;
		}
	}
	await page.click('[data-choice="flow-star"]');
	await page.click(".opc-gp-bar .opc-gp-flows");
	await wait(500);
	// Zoomed and moved by steps: no grid is put again on the way, all are where they belong, then and after.
	await page.evaluate(() => {
		window.puts = 0;
		new MutationObserver((l) => (window.puts += l.length)).observe(document.querySelector(".opc-gp-layer"), { subtree: true, attributes: true, attributeFilter: ["style"] });
	});
	await page.evaluate(() => { const g = window.gp; window.puts = 0; for (let i = 0; i < 6; i++) { g.zoomBy(1.04, { x: 700, y: 400 }); g.panBy(6, 4); } });
	const puts = await page.evaluate(() => window.puts);
	let s = await state();
	if (puts > 30) return `${puts} changes of the grids while zooming a little`;
	if (wrong(s)) return `while zooming: ${wrong(s)}`;
	await wait(400);
	s = await state();
	if (wrong(s)) return `after zooming: ${wrong(s)}`;
	if (await page.evaluate(() => !!document.querySelector(".opc-gp-layer").style.transform)) return "not put again after zooming";
	// The focus button.
	const places = (s) => s.grids.map((g) => `${g.id} ${Math.round(g.x)} ${Math.round(g.y)}`).join("|");
	const clear = (s) => s.grids.filter((g) => !g.faded).map((g) => g.id).sort().join(" ");
	const was = places(s);
	await page.evaluate(() => window.gp.goTo("c"));
	await page.click(".opc-gp-bar .opc-gp-focus");
	await wait(900);
	s = await state();
	await shot("focus");
	if (clear(s) !== "R c c1 c2 c3") return `in hand c, clear: ${clear(s)}`;
	const at = await page.evaluate(() => { const r = document.querySelector('.opc-toc[data-grid="c"] .opc-toc-cell[data-id="c2"]').getBoundingClientRect(); return [r.left + r.width * 0.4, r.top + r.height * 0.8]; });
	await page.mouse.click(...at);
	await wait(1100);
	s = await state();
	if (clear(s) !== "c c2") return `a tap on c2: clear: ${clear(s)}`;
	if (places(s) !== was) return "the grids should stay in their place";
	await page.click(".opc-gp-bar .opc-gp-focus");
	await wait(600);
	s = await state();
	if (s.grids.some((g) => g.faded)) return "still faded";
	return errors.length ? `errors: ${errors.join("; ")}` : "";
}
