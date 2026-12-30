export const id = "imap-table-family";
export const bug = "Indented table (30 Dec 15:52): a sign on each family shows only it as a grid and puts it back, the rest of the table stays still; the strength of the cells' colors must be seen to change along the whole slider";

export async function run(page, h) {
	const T = { R: ["A", "B", "C", "D", "E", "F"], A: ["A1", "A2", "A3", "A4", "A5"], C: ["C1", "C2"], A2: ["A21", "A22"], A5: ["A51", "A52", "A53"] };
	const ids = ["R", ...Object.values(T).flat()];
	await h.board([]);
	await page.evaluate(({ T, ids }) => {
		window.rootData = {};
		const nodes = ids.map((id, i) => ({ id, type: "text", text: `Card ${id}`, x: id.length * 400, y: i * 150, width: 220, height: 110 }));
		const edges = Object.entries(T).flatMap(([a, k]) => k.map((b) => ({ id: `e${b}`, fromNode: a, toNode: b, fromSide: "right", toSide: "left" })));
		window.canvasRef.importData({ nodes, edges });
		window.openMap({}, true);
	}, { T, ids });
	await h.wait(600);
	const shot = async (n) => process.env.SHOTS && (await page.screenshot({ path: `${process.env.SHOTS}/family-${n}.png` }));
	const press = async (name) => {
		await page.click(`.opc-imap [data-table="${name}"]`);
		await h.wait(700);
	};
	const look = () => page.evaluate(() => {
		const m = window.imap;
		const box = m.el.getBoundingClientRect();
		const scr = m.screen();
		const cam = m.cam;
		const out = { at: { x: box.left, y: box.top }, cells: {}, frames: {}, signs: m.kidsDots() };
		for (const [id, r] of m.rels) {
			const k = cam.z * r.s;
			const [ox, oy] = [scr.mx + (r.tx - cam.cx) * cam.z, scr.my + (r.ty - cam.cy) * cam.z];
			const on = (q) => ({ x: ox + k * q.x, y: oy + k * q.y, w: k * q.w, h: k * q.h });
			out.cells[id] = on(m.cells.get(id));
			if (m.frames.has(id)) out.frames[id] = { ...on(m.frames.get(id)), grid: !!m.frames.get(id).grid };
		}
		return out;
	});
	const tap = async (mother, kind) => {
		const l = await look();
		const s = l.signs.find((d) => d.mother === mother);
		if (s?.kind !== kind) return `${mother}: no "${kind}" sign (${JSON.stringify(l.signs)})`;
		await page.mouse.click(l.at.x + s.x, l.at.y + s.y);
		await h.wait(600);
		return "";
	};
	const near = (a, b, d = 1) => Math.abs(a - b) <= d;
	const test = (l, was, down, what) => {
		const [Y, H, X, W] = down ? ["x", "w", "y", "h"] : ["y", "h", "x", "w"];
		const f = l.frames.A;
		if (!f?.grid) return `${what}: the children of A are not a grid`;
		if (Object.entries(l.frames).some(([id, g]) => g.grid && id !== "A")) return `${what}: another family became a grid too`;
		// (What is off screen is not worked out.)
		for (const id of ["R", "A", "B", "C", "D", "C1", "C2"].filter((i) => l.cells[i] && was.cells[i])) for (const k of ["x", "y", "w", "h"]) if (!near(l.cells[id][k], was.cells[id][k])) return `${what}: ${id} moved (${k} ${was.cells[id][k]} → ${l.cells[id][k]})`;
		const kids = T.A.map((id) => l.cells[id]);
		if (new Set(kids.map((c) => Math.round(c[X]))).size < 2 || new Set(kids.map((c) => Math.round(c[Y]))).size < 2) return `${what}: A's children stand in one line`;
		for (const c of kids) if (c.x < f.x - 1 || c.y < f.y - 1 || c.x + c.w > f.x + f.w + 1 || c.y + c.h > f.y + f.h + 1) return `${what}: a cell is out of its grid`;
		if (f[Y] < l.cells.A[Y] - 1 || f[Y] + f[H] > l.cells.A[Y] + l.cells.A[H] + 1) return `${what}: the grid is bigger than A's cell`;
		if (l.cells.A1.w * l.cells.A1.h <= was.cells.A1.w * was.cells.A1.h) return `${what}: the cells are not bigger than in rows`;
		for (const m of ["A2", "A5"]) {
			const g = l.frames[m];
			if (!near(g[X], f[X] + f[W])) return `${what}: the children of ${m} do not start where the grid ends`;
			if (!near(g[Y], was.frames[m][Y]) || !near(g[H], was.frames[m][H])) return `${what}: the children of ${m} are not at the height they had`;
		}
		return "";
	};
	for (const down of [false, true]) for (const mode of [null, "real", "compact"]) {
		if (mode) await press(mode);
		const what = `${down ? "down" : "right"}${mode ? `, ${mode}` : ""}`;
		// Near enough for the sign (it is not drawn on a family too small to tap).
		const f = (await look()).frames.A;
		await page.evaluate(({ f, down }) => {
			const m = window.imap;
			const scr = m.screen();
			const c = m.cam;
			const up = 420 / (down ? f.w : f.h);
			const x = c.cx + (f.x + f.w / 2 - scr.mx) / c.z;
			const y = c.cy + (f.y + f.h / 2 - scr.my) / c.z;
			m.cam = { ...c, z: c.z * up, cx: x + (down ? 0 : 200 / (c.z * up)), cy: y + 80 / (c.z * up) };
			m.request();
		}, { f, down });
		await h.wait(500);
		const was = await look();
		await shot(`${what.replace(/\W+/g, "-")}-rows`);
		const bad = (await tap("A", "grid")) || test(await look(), was, down, what);
		await shot(what.replace(/\W+/g, "-"));
		if (bad) return bad.includes(what) ? bad : `${what}: ${bad}`;
		const back = await tap("A", "rows");
		if (back) return `${what}: ${back}`;
		const l = await look();
		for (const id of Object.keys(was.cells)) for (const k of ["x", "y", "w", "h"]) if (!near(l.cells[id]?.[k], was.cells[id][k])) return `${what}: ${id} is not back in its row`;
		if (mode) await press(mode);
		if (mode === "compact") await press("down");
	}
	// The button takes the signs away.
	await press("signs");
	if ((await look()).signs.length) return "signs shown with the option off";
	await press("signs");

	// Strength: each step of the slider changes the cells, in both looks; the first one shows the color if it was off.
	const mean = () => page.evaluate(() => {
		const c = document.querySelector(".opc-imap canvas.opc-imap-marks");
		const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
		let n = 0;
		for (let i = 0; i < d.length; i += 4) n += ((255 * 3 - d[i] - d[i + 1] - d[i + 2]) * d[i + 3]) / 255;
		return n / (d.length / 4);
	});
	await page.addStyleTag({ content: ".opc-imap-card, .opc-imap-card .canvas-node-container, .opc-imap-card .canvas-node-content { background-color: #fff; }" });
	await press("options");
	for (const cell of [false, true]) {
		if (cell) await press("cell");
		let last = null;
		for (const v of [0, 10, 22, 40, 70, 100]) {
			const ok = await page.evaluate((v) => {
				const s = document.querySelector('.opc-zg-panel input[data-choice="strength"]');
				if (!s) return document.querySelector(".opc-zg-panel").innerHTML.slice(0, 200);
				s.value = String(v);
				s.dispatchEvent(new Event("input", { bubbles: true }));
				s.dispatchEvent(new Event("change", { bubbles: true }));
				return "";
			}, v);
			if (ok) return `no strength slider: ${ok}`;
			await h.wait(250);
			const now = await mean();
			await shot(`strength-${cell ? "cell" : "inside"}-${v}`);
			if (last !== null && now < last + 1) return `strength ${v}${cell ? " (card = cell)" : ""}: the cells look the same (${last.toFixed(2)} → ${now.toFixed(2)})`;
			last = now;
			// The theme's white card must not hide the color.
			const white = await page.evaluate(() => [...document.querySelectorAll(".opc-imap-card, .opc-imap-card .canvas-node-container, .opc-imap-card .canvas-node-content")].filter((e) => getComputedStyle(e).backgroundColor !== "rgba(0, 0, 0, 0)").length);
			if (white) return `${cell ? "card = cell" : "inside"}: ${white} card backgrounds hide the cells' color`;
		}
	}
	return "";
}
