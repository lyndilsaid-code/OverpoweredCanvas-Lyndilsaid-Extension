export const id = "imap-table-down";
export const bug = "Indented table going down (30 Dec): children under their mother, side by side, as wide together as she is, in all three ways (rows, titled grids, grid and list); cards dropped at the left or right of another; the map's own directions untouched; turned back by the same button";

export async function run(page, h) {
	const T = { R: ["A", "B", "C"], A: ["A1", "A2", "A3", "A4"], B: ["B1", "B2"], C: ["C1", "C2"], A1: ["A11", "A12"] };
	const ids = ["R", ...Object.values(T).flat()];
	const open = async () => {
		await h.board([]);
		await page.evaluate(({ T, ids }) => {
			window.rootData = {};
			const nodes = ids.map((id, i) => ({ id, type: "text", text: `Card ${id} ${id.length > 1 ? "with some words" : ""}`, x: id.length * 400, y: i * 150, width: 220, height: 110 }));
			const edges = Object.entries(T).flatMap(([a, k]) => k.map((b) => ({ id: `e${b}`, fromNode: a, toNode: b, fromSide: "right", toSide: "left" })));
			window.canvasRef.importData({ nodes, edges });
			window.openMap({}, true);
		}, { T, ids });
		await h.wait(600);
	};
	const press = async (sel) => {
		await page.click(`.opc-imap ${sel}`);
		await h.wait(700);
	};
	const shot = async (name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/down-${name}.png` });
	/** Cells, frames and places in the lists, on the page. */
	const look = () => page.evaluate(() => {
		const m = window.imap;
		const at = m.el.getBoundingClientRect();
		const k = Object.fromEntries(m.debugState().shown.map((s) => [s.id, s]));
		const on = (s, r) => ({ x: at.left + s.x + s.k * r.x, y: at.top + s.y + s.k * r.y, w: s.k * r.w, h: s.k * r.h });
		const out = { cells: {}, frames: {}, slots: {}, kids: Object.fromEntries([...m.placed].map(([id, p]) => [id, p.kids.join(" ")])) };
		for (const [id, c] of m.cells) if (k[id]) out.cells[id] = on(k[id], c);
		for (const [id, f] of m.frames) if (k[id]) {
			out.frames[id] = { ...on(k[id], f), title: f.title * k[id].k };
			for (const s of f.strip?.slots ?? []) out.slots[s.id] = on(k[id], s);
		}
		return out;
	});
	const test = async (what) => {
		const l = await look();
		for (const [m, k] of Object.entries(T)) {
			const [me, f] = [l.cells[m], l.frames[m]];
			if (!f) return `${what}: no children's cell for ${m}`;
			const above = l.slots[m] ?? me;
			// In titled grids a family hangs from its mother's whole grid, under it.
			if (f.y < above.y + above.h - 1) return `${what}: the children of ${m} do not stand under her`;
			if (f.x < above.x - 1 && what === "rows") return `${what}: the children of ${m} start left of her`;
			for (const id of k) {
				const c = l.cells[id];
				if (c.y < f.y + f.title - 1 || c.x < f.x - 1 || c.x + c.w > f.x + f.w + 1 || c.y + c.h > f.y + f.h + 1) return `${what}: ${id} is out of its mother's children's cell, or over its title`;
			}
			if (what === "rows") {
				const sum = k.reduce((a, id) => a + l.cells[id].w, 0);
				if (sum > me.w + 1 || sum < me.w * 0.75) return `children of ${m} are ${sum.toFixed(1)} px wide together, she is ${me.w.toFixed(1)}`;
				if (k.some((id) => Math.abs(l.cells[id].y - l.cells[k[0]].y) > 1)) return `the children of ${m} are not side by side`;
			}
		}
		const c = Object.entries(l.cells);
		for (const [a, p] of c) for (const [b, q] of c) if (a < b && Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x) > 1 && Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y) > 1) return `${what}: the cells of ${a} and ${b} overlap`;
		return "";
	};
	await open();
	const dirs = () => page.evaluate(() => JSON.stringify([...window.canvasRef.nodes.values()].map((n) => n.getData()["x-opc"]?.mapDir ?? null)));
	const was = await dirs();
	await press('[data-table="down"]');
	for (const [what, b] of [["rows", ""], ["grid", "grid"], ["both", "both"]]) {
		if (b) await press(`[data-table="${b}"]`);
		for (const size of ["", "real", "cell", "compact"]) {
			if (size) await press(`[data-table="${size}"]`);
			await shot(`${what}-${size || "fitted"}`);
			const bad = size === "compact" && what === "rows" ? "" : await test(what);
			if (bad) return `${bad} (${size || "fitted"})`;
			const [low, bar] = await page.evaluate(() => [Math.max(...[...window.imap.frames].map(([id, f]) => { const s = window.imap.debugState().shown.find((v) => v.id === id); return s ? s.y + s.k * (f.y + f.h) : 0; })), window.imap.bar.getBoundingClientRect().top - window.imap.el.getBoundingClientRect().top]);
			if (size !== "cell" && size !== "compact" && low > bar) return `${what} (${size || "fitted"}): the table ends behind the bar (${low.toFixed(0)}, bar at ${bar.toFixed(0)})`;
			if (size) await press(`[data-table="${size}"]`);
		}
	}
	const idle = await page.evaluate(() => new Promise((res) => {
		const m = window.imap;
		const draw = m.drawCells;
		let n = 0;
		m.drawCells = function (...a) { n++; return draw.apply(this, a); };
		setTimeout(() => { delete m.drawCells; res(n); }, 800);
	}));
	if (idle) return `drawn ${idle} times at rest`;
	await press('[data-table="both"]');

	// At the left edge of a sister: before her. In the middle: into her.
	const drag = async (id, ref, u, v) => {
		const { cells } = await look();
		const [a, b] = [cells[id], cells[ref]];
		await page.mouse.move(a.x + a.w / 2, a.y + a.h / 2);
		await page.mouse.down();
		await h.wait(450);
		await page.mouse.move(b.x + b.w * u, b.y + b.h * v, { steps: 6 });
		await h.wait(80);
		const side = await page.evaluate(() => document.querySelector(".opc-imap-table-bar")?.dataset.side ?? "in");
		await page.mouse.up();
		await h.wait(700);
		return side;
	};
	let side = await drag("C1", "B2", 0.06, 0.5);
	let { kids } = await look();
	if (side !== "left" || kids.B !== "B1 C1 B2" || kids.C !== "C2") return `C1 dropped at the left edge of B2 (${side}) gave ${JSON.stringify(kids)}`;
	side = await drag("C2", "B1", 0.5, 0.95);
	kids = (await look()).kids;
	if (side !== "in" || kids.B1 !== "C2") return `C2 dropped low in B1 (${side}) gave ${JSON.stringify(kids)}`;
	const b2 = (await look()).cells.B2;
	await page.mouse.click(b2.x + b2.w / 2, b2.y + b2.h / 2);
	await h.wait(800);
	await press('[data-act="up"]');
	kids = (await look()).kids;
	if (kids.B !== "B1 B2 C1") return `B2 moved left gave ${kids.B}`;
	if ((await dirs()) !== was) return "the table changed the ways of the branches in the map";
	await press('[data-table="down"]');
	const back = await look();
	if (Math.abs(back.cells.B1.x - (back.cells.B.x + back.cells.B.w)) > 1) return "the button did not turn the table back";
	return "";
}
