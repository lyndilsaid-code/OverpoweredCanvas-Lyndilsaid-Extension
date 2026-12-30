export const id = "imap-table-both";
export const bug = "Indented table, grid and list (30 Dec): a titled grid, then a bar and the cards with children once more in the same cell, each beside its own children's cell; the second card is the same card (tap, edit, ink), and leaves with the mode";

export async function run(page, h) {
	const T = { R: ["A", "B", "C", "D", "E", "F"], A: ["A1", "A2", "A3", "A4"], C: ["C1", "C2"], E: ["E1", "E2", "E3"], A2: ["A21", "A22"], A3: ["A31"] };
	const ids = ["R", ...Object.values(T).flat()];
	await h.board([]);
	await page.evaluate(({ T, ids }) => {
		window.rootData = {};
		const nodes = ids.map((id, i) => ({ id, type: "text", text: `Card ${id} ${id.length > 1 ? "with some words" : ""}`, x: id.length * 400, y: i * 150, width: 220, height: 110, ...(id === "C" ? { color: "#e03131" } : {}) }));
		const edges = Object.entries(T).flatMap(([a, k]) => k.map((b) => ({ id: `e${b}`, fromNode: a, toNode: b, fromSide: "right", toSide: "left" })));
		window.canvasRef.importData({ nodes, edges });
		window.openMap({}, true);
	}, { T, ids });
	await h.wait(600);
	const press = async (name) => {
		await page.click(`.opc-imap [data-table="${name}"]`);
		await h.wait(700);
	};
	/** Every frame, list place and second card, on screen. */
	const look = () => page.evaluate(() => {
		const m = window.imap;
		const st = m.debugState();
		const k = Object.fromEntries(st.shown.map((s) => [s.id, s]));
		const on = (s, r) => ({ x: s.x + s.k * r.x, y: s.y + s.k * r.y, w: s.k * r.w, h: s.k * r.h });
		const out = { again: st.again, frames: {}, slots: {}, els: [...document.querySelectorAll(".opc-imap-card[data-again]")].filter((e) => e.style.display !== "none").map((e) => ({ id: e.dataset.again, text: e.textContent.trim() })) };
		for (const [id, f] of m.frames) if (k[id]) {
			out.frames[id] = on(k[id], f);
			for (const s of f.strip?.slots ?? []) out.slots[s.id] = { ...on(k[id], s), of: id };
		}
		return out;
	});
	await press("both");
	const test = async (what) => {
		const l = await look();
		const deep = Object.keys(T).filter((k) => k !== "R").sort().join();
		if (Object.keys(l.slots).sort().join() !== deep) return `${what}: in the lists ${Object.keys(l.slots)}`;
		for (const [id, s] of Object.entries(l.slots)) {
			const [mine, kids] = [l.frames[s.of], l.frames[id]];
			if (Math.abs(kids.x - (mine.x + mine.w)) > 1) return `${what}: the children of ${id} do not start where the cell of ${id} ends`;
			if (kids.y < s.y - 1 || kids.y + kids.h > s.y + s.h + 1) return `${what}: the children of ${id} are not beside its place in the list`;
			const c = l.again.find((a) => a.id === id);
			if (c && (c.x < s.x - 1 || c.y < s.y - 1 || c.x + c.w > s.x + s.w + 1 || c.y + c.h > s.y + s.h + 1)) return `${what}: ${id} is out of its place in the list`;
		}
		for (const a of ["A", "C", "E"]) if (!l.els.some((e) => e.id === a && e.text.startsWith(`Card ${a}`))) return `${what}: ${a} is not shown in the list of R's children (${JSON.stringify(l.els)})`;
		return "";
	};
	const steps = [["fitted", null], ["the card is the cell", "cell"], ["real size", "real"], ["real, inside", "cell"], ["real, condensed", "compact"], ["fitted, condensed", "real"], ["fitted again", "compact"]];
	for (const [what, b] of steps) {
		if (b) await press(b);
		if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/both-${what.replace(/\W+/g, "-")}.png` });
		const bad = await test(what);
		if (bad) return bad;
	}

	// At rest nothing is drawn again.
	const idle = await page.evaluate(() => new Promise((res) => {
		const m = window.imap;
		const was = m.drawCells;
		let n = 0;
		m.drawCells = function (...a) { n++; return was.apply(this, a); };
		setTimeout(() => { delete m.drawCells; res(n); }, 800);
	}));
	if (idle) return `drawn ${idle} times at rest`;

	// The card in the list is the card itself: a tap takes it in hand, the pen writes on it where it is.
	const box = await page.evaluate(() => { const r = window.imap.el.getBoundingClientRect(); return { x: r.left, y: r.top }; });
	const c = (await look()).again.find((a) => a.id === "C");
	const mid = await page.evaluate(({ x, y }) => {
		const s = window.imap.inkSurface();
		const at = s.toCanvas(x, y, true);
		const n = window.canvasRef.nodes.get("C");
		return { card: s.card(), dx: at && at.x - n.x - n.width / 2, dy: at && at.y - n.y - n.height / 2 };
	}, { x: box.x + c.x + c.w / 2, y: box.y + c.y + c.h / 2 });
	if (mid.card !== "C" || Math.abs(mid.dx) > 1 || Math.abs(mid.dy) > 1) return `the pen on the second C writes elsewhere: ${JSON.stringify(mid)}`;
	await page.evaluate(() => { const n = window.canvasRef.nodes.get("C"); n.setData({ ...n.getData(), text: "Card C changed" }); window.imap.boardChanged("C"); });
	await h.wait(500);
	const now = (await look()).els.find((e) => e.id === "C");
	if (now?.text !== "Card C changed") return `the second C still says ${now?.text}`;
	await page.mouse.click(box.x + c.x + c.w / 2, box.y + c.y + c.h / 2);
	await h.wait(700);
	if ((await page.evaluate(() => window.imap.focus)) !== "C") return "a tap on the second C did not take C in hand";
	await press("both");
	if ((await look()).els.length) return "the second cards stayed after leaving the mode";
	return "";
}
