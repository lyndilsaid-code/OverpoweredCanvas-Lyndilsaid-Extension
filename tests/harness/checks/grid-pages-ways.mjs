export const id = "grid-pages-ways";
export const bug = "Grid pages, connectors (30 Dec): none crosses another or runs over a grid, wherever the grids are; as thick as the lines of the grid they leave ask for, and still seen when the grids are tiny, as after a split along drawn lines; the cut down works too, and every child on another sheet keeps its two links";
const card = (id, text) => ({ id, text, x: 0, y: 0, width: 200, height: 70 });
const spec = [card("R", "Heart")];
const edges = [];
const child = (m, k) => {
	spec.push(card(k, `Card ${k}`));
	edges.push({ id: `e-${k}`, fromNode: m, toNode: k });
};
for (const a of ["a", "b", "c", "d", "f", "g"]) {
	child("R", a);
	for (const b of ["1", "2", "3"]) {
		child(a, a + b);
		for (const c of ["x", "y"]) child(a + b, a + b + c);
	}
}
export async function run(page, h) {
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const shot = (n) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${n}.png` }) : null);
	const read = () =>
		page.evaluate(() => {
			const gp = window.gp;
			const z = gp.zoom;
			const lines = [...document.querySelectorAll(".opc-gp-line")].map((l) => {
				const n = l.getTotalLength(); const N = Math.ceil(n / 1.5);
				return { to: l.dataset.to, seen: parseFloat(getComputedStyle(l).strokeWidth), pts: Array.from({ length: N + 1 }, (_, i) => { const p = l.getPointAtLength((n * i) / N); return { x: p.x / z + gp.cam.x, y: p.y / z + gp.cam.y }; }) };
			});
			const turn = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
			const seg = (p, q, r, t) => Math.max(p.x, q.x) >= Math.min(r.x, t.x) && Math.max(r.x, t.x) >= Math.min(p.x, q.x) && Math.max(p.y, q.y) >= Math.min(r.y, t.y) && Math.max(r.y, t.y) >= Math.min(p.y, q.y);
			const cross = (a, b) => { for (let i = 1; i < a.length; i++) for (let j = 1; j < b.length; j++) { const [p, q, r, t] = [a[i - 1], a[i], b[j - 1], b[j]]; if (seg(p, q, r, t) && turn(p, q, r) * turn(p, q, t) < 0 && turn(r, t, p) * turn(r, t, q) < 0) return true; } return false; };
			const grids = [...gp.placed].filter(([, p]) => !p.inside);
			let bad = "";
			lines.forEach((a, i) => {
				if (lines.slice(i + 1).some((b) => cross(a.pts, b.pts))) bad ||= "two connectors cross";
				const on = grids.find(([, g]) => a.pts.some((p) => p.x > g.x + 2 * g.s && p.x < g.x + g.w - 2 * g.s && p.y > g.y + 2 * g.s && p.y < g.y + g.h - 2 * g.s));
				if (on) bad ||= `a connector runs over the grid ${on[0]}`;
			});
			const links = [...document.querySelectorAll(".opc-gp-link")];
			const sheetOf = (id) => gp.placed.get(id).sheet;
			for (const [k] of grids) {
				if (k === "R") continue;
				const up = gp.mother.get(k);
				const out = links.some((l) => l.classList.contains("is-out") && l.dataset.to === k);
				if (!out && !(sheetOf(k) === sheetOf(up) && lines.some((l) => l.to === k))) bad ||= `${k} has lost its connector`;
			}
			return { bad, seen: Math.min(...lines.map((l) => l.seen)), link: Math.min(...links.map((l) => l.getBoundingClientRect().width)), out: links.filter((l) => l.classList.contains("is-out")).length, back: links.filter((l) => l.classList.contains("is-back")).length, zoom: z, cuts: document.querySelectorAll(".opc-gp-cut.is-down").length, says: document.querySelector(".opc-gp-split-result")?.textContent ?? "" };
		});
	await page.evaluate(([s, e]) => window.openGridPages(s, e, {}), [spec, edges]);
	await h.wait(500);
	await page.evaluate(() => window.gp.placeAll());
	await h.wait(700);
	let s = await read();
	await shot("ways-sheets");
	if (s.bad) return `placed by itself on sheets: ${s.bad}`;
	// Thicker lines of the grid: thicker connectors.
	const thick = () => page.evaluate(() => Math.max(...window.gp.planLinks().lines.filter((l) => l.to || l.edge).map((l) => l.w)));
	const was = await thick();
	await page.evaluate(() => { window.rootData.gridPages.grids.R = { ...(window.rootData.gridPages.grids.R ?? { x: 36, y: 36 }), border: 8 }; window.gp.render(); });
	await h.wait(500);
	const now = await thick();
	if (!(now >= 8 && now > was * 2)) return `lines of 8 px: connectors go from ${was} to ${now}`;
	// Mixed up on the endless page.
	await page.evaluate(() => {
		const ids = [...window.gp.placed.keys()];
		const g = {};
		ids.forEach((id, i) => { const k = (i * 7) % ids.length; g[id] = { x: (k % 5) * 760, y: Math.floor(k / 5) * 420 }; });
		window.rootData.gridPages = { mode: "endless", grids: g };
		window.gp.render();
		window.gp.fit(true);
	});
	await h.wait(700);
	s = await read();
	await shot("ways-mixed");
	if (s.bad) return `mixed up: ${s.bad}`;
	// Split along lines drawn, one down and one across: nothing lost, all seen.
	await page.evaluate(() => { window.rootData.gridPages = undefined; window.gp.render(); window.gp.split(); });
	await h.wait(1500);
	await page.click('.opc-gp-split-panel [data-choice="split-hand"]', { timeout: 4000 });
	await h.wait(500);
	const at = await page.evaluate(() => { const o = window.gp.stage.getBoundingClientRect(); const p = window.gp.splitting.page; const { zoom: z, cam } = window.gp; return { l: o.left + (p.x - cam.x) * z, t: o.top + (p.y - cam.y) * z, w: p.w * z, h: p.h * z }; });
	const draw = async (x1, y1, x2, y2) => { await page.mouse.move(x1, y1); await page.mouse.down(); await page.mouse.move(x2, y2, { steps: 6 }); await page.mouse.up(); await h.wait(300); };
	await draw(at.l + at.w * 0.6, at.t + 3, at.l + at.w * 0.6, at.t + at.h - 3);
	s = await read();
	if (s.cuts !== 1) return "a line drawn down does not cut";
	if (s.bad || s.seen < 1.5) return `while cutting: ${s.bad || `connectors ${s.seen} px thin`}`;
	await shot("ways-cut");
	await draw(at.l + 3, at.t + at.h / 2, at.l + at.w * 0.55, at.t + at.h / 2);
	await page.click(".opc-gp-split-done");
	await h.wait(900);
	s = await read();
	await shot("ways-split");
	if (s.bad) return `split along the lines: ${s.bad}`;
	if (!s.out || s.out !== s.back) return `links out and back: ${s.out} and ${s.back}`;
	if (s.seen < 1.5 || s.link < 5) return `too small to see: connectors ${s.seen} px, links ${s.link} px`;
	return errors.join(" | ");
}
