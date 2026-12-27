export const id = "paper-lasso-deep";
export const bug = "Infinite paper, lasso on small writing deep in the zoom (27 Dec): the selection's box was hundreds of pixels bigger than the strokes, and what was moved jumped back to the nearest whole board unit";

export async function run(page, h) {
	// Two words written at 300 times the board's size, near a fraction of a board unit.
	const word = (y) => ({ id: `s${y}`, tool: "pen", color: "#1e1e1e", size: 3, smoothing: 0, pts: Array.from({ length: 30 }, (_, i) => [i * 4, y + (i % 2) * 20, 0.5]).flat() });
	const k = 1 / 256;
	const ink = (id, x) => ({ id, type: "text", text: "✏️", x, y: 0, width: 1, height: 1, "x-opc": { kind: "ink", inkScale: k, inkOffset: [0.3, 0.3], strokes: [word(0)] } });
	for (const z of [300, 40]) {
		await h.board([ink("a", 0), ink("b", 1)], { cx: 0.6, cy: 0.35, z });
		const spot = (id) => page.evaluate((id) => { const p = window.paper; p.build(); p.localize(); const c = p.carriers.find((v) => v.id === id); const [a] = p.toScreen([{ x: c.frame.x, y: c.frame.y }]); return a; }, id);
		const at = await spot("a");
		const wide = 116 * k * z;
		await page.evaluate(() => { const p = window.paper; if (!p.lassoOn) p.toggleLasso(); });
		const r = await page.evaluate(() => { const q = window.paper.el.getBoundingClientRect(); return { x: q.left, y: q.top }; });
		const [x0, y0] = [r.x + at.x, r.y + at.y];
		const m = 12;
		const tall = 20 * k * z;
		await h.stroke([[x0 - m, y0 - m], [x0 + wide + m, y0 - m], [x0 + wide + m, y0 + tall + m], [x0 - m, y0 + tall + m], [x0 - m, y0 - m]]);
		await h.wait(150);
		const sel = await page.evaluate(() => { const b = document.querySelector(".opc-paper-sel-all")?.getBoundingClientRect(); return b ? { x: b.left, y: b.top, w: b.width, h: b.height, ids: [...window.paper.selInk].join() } : null; });
		if (!sel) return `zoom ${z}: nothing selected ${JSON.stringify([at, r, wide, await page.evaluate(() => [window.paper.lassoOn, window.paper.locked, [...window.paper.selInk], window.paper.carriers.length, window.paper.cam])])}`;
		if (sel.ids !== "a") return `zoom ${z}: selected ${sel.ids}`;
		if (Math.abs(sel.w - wide) > 30 || Math.abs(sel.h - tall) > 30) return `zoom ${z}: the box is ${Math.round(sel.w)} x ${Math.round(sel.h)} round strokes of ${Math.round(wide)} x ${Math.round(tall)}`;
		// Moved twice by a little, each time it stays where it is put (also once the board has rounded its cards).
		let want = { ...at };
		for (const [dx, dy] of [[37, 21], [-52, 33]]) {
			const p = await page.evaluate(() => { const b = document.querySelector(".opc-paper-sel-all").getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
			await h.stroke([p, [p[0] + dx, p[1] + dy]]);
			await h.wait(150);
			want = { x: want.x + dx, y: want.y + dy };
			const now = await spot("a");
			if (Math.hypot(now.x - want.x, now.y - want.y) > 1.5) return `zoom ${z}: let go at ${want.x.toFixed(0)},${want.y.toFixed(0)}, it went to ${now.x.toFixed(0)},${now.y.toFixed(0)}`;
		}
		// Made half as big: its corner stays, its strokes shrink.
		await page.evaluate(() => window.paper.scaleSelectionBy(0.5));
		await h.wait(150);
		const half = await page.evaluate(() => { const b = document.querySelector(".opc-paper-sel-all").getBoundingClientRect(); return b.width; });
		if (Math.abs(half - (24 + (sel.w - 24) / 2)) > 4) return `zoom ${z}: half of ${sel.w.toFixed(0)} px is ${half.toFixed(0)}`;
		const now = await spot("a");
		const tl = { x: want.x, y: want.y };
		if (Math.hypot(now.x - tl.x, now.y - tl.y) > 8) return `zoom ${z}: scaled, it moved from ${tl.x.toFixed(0)},${tl.y.toFixed(0)} to ${now.x.toFixed(0)},${now.y.toFixed(0)}`;
		// The board's card still holds the ink.
		const card = await page.evaluate(() => { const n = window.nodes.get("a"); const e = window.extra.get("a"); return { n: [n.x, n.y, n.width, n.height], off: e.inkOffset }; });
		if (card.n[2] < 1 || card.off[0] < 0 || card.off[0] > card.n[2]) return `zoom ${z}: the card lost its ink ${JSON.stringify(card)}`;
	}
}
