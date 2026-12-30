export const id = "grid-pages-links";
export const bug = "Grid pages, connectors to another page (29 Dec): they work as in handwriting: out to the sheet's edge, a link ON the edge, and on the other sheet in from the link back to the grid; a grid can be sent to any page; lines and links are as big as the mother grid is drawn; nothing runs over another grid";
const card = (id, text, x, y, width = 200, height = 60) => ({ id, text, x, y, width, height });
const spec = [card("R", "Heart", 0, 0, 260, 70), card("A", "Valves", 300, 0), card("B", "Rhythm", 300, 140), card("C", "Vessels", 300, 220), ...["A1", "A2", "B1", "B2", "C1", "C2"].map((k, i) => card(k, k, 700, i * 80, 160))];
const edges = ["R>A", "R>B", "R>C", "A>A1", "A>A2", "B>B1", "B>B2", "C>C1", "C>C2"].map((e, i) => ({ id: `e${i}`, fromNode: e.split(">")[0], toNode: e.split(">")[1] }));
export async function run(page, h) {
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	await page.evaluate(([s, e]) => window.openGridPages(s, e, {}), [spec, edges]);
	await h.wait(600);
	const H = 1123 + 48;
	// Everything in px of the page.
	const read = () => page.evaluate(() => {
		const z = window.gp.zoom;
		const l0 = document.querySelector(".opc-gp-layer").getBoundingClientRect();
		const o = { left: l0.left - window.gp.cam.x * z, top: l0.top - window.gp.cam.y * z };
		const box = (e) => { const r = e.getBoundingClientRect(); return { x: (r.left - o.left) / z, y: (r.top - o.top) / z, w: r.width / z, h: r.height / z }; };
		const links = [...document.querySelectorAll(".opc-gp-link")].map((l) => { const b = box(l); return { cls: l.classList.contains("is-out") ? "out" : "back", to: l.dataset.to, text: l.textContent, cx: b.x + b.w / 2, cy: b.y + b.h / 2, size: b.w }; });
		const lines = [...document.querySelectorAll(".opc-gp-line")].map((l) => ({ edge: l.classList.contains("is-edge"), loose: l.classList.contains("is-loose"), w: parseFloat(getComputedStyle(l).strokeWidth) / z, pts: Array.from({ length: 41 }, (_, i) => { const p = l.getPointAtLength((l.getTotalLength() * i) / 40); return { x: p.x / z + window.gp.cam.x, y: p.y / z + window.gp.cam.y }; }) }));
		return { links, lines, grids: Object.fromEntries([...document.querySelectorAll(".opc-gp-layer > .opc-toc")].map((g) => [g.dataset.grid, box(g)])), places: window.rootData.gridPages?.grids ?? {} };
	});
	const crossing = (s) => {
		for (const l of s.lines) for (const [g, b] of Object.entries(s.grids)) if (l.pts.some((p) => p.x > b.x + 2 && p.x < b.x + b.w - 2 && p.y > b.y + 2 && p.y < b.y + b.h - 2)) return g;
		return "";
	};
	await page.evaluate(() => { window.gp.placeAll(); });
	await h.wait(600);
	// 1. Sent by the button on the grid's title: to the second page, and another to a new one.
	await page.evaluate(() => document.querySelector('.opc-toc[data-grid="A"] .opc-gp-send').click());
	const menu = await page.evaluate(() => window.menuLog);
	if (!menu.includes("New page")) return `the pages offered: ${JSON.stringify(menu)}`;
	await page.evaluate(() => window.lastMenu.click("New page"));
	await h.wait(400);
	await page.evaluate(() => window.gp.sendTo("B", 1));
	await h.wait(500);
	let s = await read();
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/gp-links.png` });
	if (!(s.places.A.y > H && s.places.B.y > H)) return `not on the second page: ${JSON.stringify(s.places)}`;
	if (s.links.length !== 4) return `2 links at each end expected: ${JSON.stringify(s.links)}`;
	for (const l of s.links) {
		const k = l.cls === "out" ? 0 : 1;
		const dy = l.cy - k * H;
		const on = Math.min(Math.abs(l.cx), Math.abs(l.cx - 794), Math.abs(dy), Math.abs(dy - 1123));
		if (on > 1 || dy < -1 || dy > 1124) return `a link is not on its sheet's edge: ${JSON.stringify(l)}`;
		if (l.text !== (k ? "1" : "2")) return `a link should name the other page: ${JSON.stringify(l)}`;
		const met = s.lines.some((x) => x.edge && x.pts.some((p) => Math.hypot(p.x - l.cx, p.y - l.cy) < 1.5));
		if (!met) return `no connector comes to the link ${JSON.stringify(l)}`;
	}
	for (const a of s.links) for (const b of s.links) if (a !== b && Math.hypot(a.cx - b.cx, a.cy - b.cy) < a.size) return "two links lie on each other";
	if (crossing(s)) return `a connector runs over the grid ${crossing(s)}`;
	// Each leaves from its own cell, and none crosses another.
	const cut = (s) => {
		const turn = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
		for (const a of s.lines) for (const b of s.lines) if (a !== b) for (let i = 1; i < a.pts.length; i++) for (let j = 1; j < b.pts.length; j++) {
			const [p, q, r, t] = [a.pts[i - 1], a.pts[i], b.pts[j - 1], b.pts[j]];
			if (turn(p, q, r) * turn(p, q, t) < 0 && turn(r, t, p) * turn(r, t, q) < 0) return true;
		}
		return false;
	};
	if (cut(s)) return "two connectors cross";
	const starts = s.lines.filter((l) => l.pts[0].y < H - 48).map((l) => `${Math.round(l.pts[0].x)},${Math.round(l.pts[0].y)}`);
	if (new Set(starts).size !== starts.length) return `connectors of different cells leave from the same spot: ${starts}`;
	// 2. A smaller mother: thinner connectors and smaller links, in proportion.
	// Near enough that neither is as small as they are let be on screen.
	const near = () => page.evaluate(() => { window.gp.zoom = 1.6; window.gp.layout(); });
	await near();
	const full = await read();
	await page.evaluate(() => { window.rootData.gridPages.grids.R = { x: 36, y: 36, scale: 0.5 }; window.gp.render(); });
	await h.wait(500);
	await near();
	s = await read();
	const out = (x) => x.links.find((l) => l.cls === "out");
	const was = full.lines.find((l) => l.edge).w;
	const now = s.lines.find((l) => l.edge).w;
	if (Math.abs(out(s).size / out(full).size - 0.5) > 0.05 || Math.abs(now / was - 0.5) > 0.05) return `at half its size: link ${out(full).size} -> ${out(s).size}, line ${was} -> ${now}`;
	if (crossing(s)) return `with a smaller mother a connector runs over ${crossing(s)}`;
	// 3. Zooming keeps them on the page: the same size in page px.
	await page.evaluate(() => { document.querySelector(".opc-gp-zoom-out").click(); });
	await h.wait(200);
	const zoomed = await read();
	if (Math.abs(out(zoomed).size - out(s).size) > 1) return "links change their size on the page with the zoom";
	// 4. Dragged past the right edge: while held, the connector reaches the edge and its link; let go, it is on the next page.
	await page.evaluate(() => { const g = window.rootData.gridPages.grids; delete g.A; delete g.B; g.R = { x: 36, y: 36 }; window.gp.zoom = 0.6; window.gp.render(); window.gp.cam = { x: 0, y: 0 }; window.gp.moved(); });
	await h.wait(500);
	const head = await page.locator('.opc-toc[data-grid="C"] .opc-toc-head').boundingBox();
	await page.mouse.move(head.x + 12, head.y + 12);
	await page.mouse.down();
	await page.mouse.move(head.x + 60, head.y + 20, { steps: 4 });
	await page.mouse.move(700, head.y + 30, { steps: 8 });
	await h.wait(100);
	s = await read();
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/gp-links-drag.png` });
	const held = s.links.find((l) => l.cls === "out" && l.to === "C");
	if (!held || Math.abs(held.cx - 794) > 1 || !s.lines.some((l) => l.loose)) return `held past the edge there is no link on it: ${JSON.stringify(s.links)}`;
	await page.mouse.up();
	await h.wait(400);
	s = await read();
	if (!(s.places.C.y > H) || s.places.C.via !== "right" || s.links.length !== 2) return `let go past the edge: ${JSON.stringify([s.places.C, s.links])}`;
	const back = s.links.find((l) => l.cls === "back");
	if (Math.abs(back.cx) > 1) return `out on the right, it should come in on the left: ${JSON.stringify(back)}`;
	// 5. The link takes there.
	await page.evaluate(() => document.querySelector(".opc-gp-link.is-out").click());
	await h.wait(900);
	const top = await page.evaluate(() => document.querySelector('.opc-toc[data-grid="C"]').getBoundingClientRect().top);
	if (top < 0 || top > 700) return "a tap on a link does not show the grid";
	return errors.join(" | ");
}
