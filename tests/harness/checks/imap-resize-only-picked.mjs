export const id = "imap-resize-only-picked";
export const bug = "Infinite mind map lasso (28 Dec 12:55): making the selected cards smaller also shrank cards outside the selection: the ones under a selected card, and the other entries of a table card";

export async function run(page, h) {
	const card = (id, x, y, xopc) => ({ id, text: `Card ${id}`, x, y, width: 200, height: 70, ...(xopc ? { "x-opc": xopc } : {}) });
	const cards = [card("R", 0, 0), card("A", 300, 0), card("B", 300, 100), card("A1", 600, 0), card("A2", 600, 100), card("A11", 900, 0), card("T", 300, 300, { mapKidsShow: "table" }), card("T1", 600, 300), card("T2", 600, 400), card("T3", 600, 500)];
	const edges = [["R", "A"], ["R", "B"], ["A", "A1"], ["A", "A2"], ["A1", "A11"], ["R", "T"], ["T", "T1"], ["T", "T2"], ["T", "T3"]].map(([a, b]) => ({ id: `e${b}`, fromNode: a, toNode: b, fromSide: "right", toSide: "left" }));
	await h.board([]);
	await page.evaluate(({ cards, edges }) => {
		window.rootData = {};
		window.canvasRef.importData({ nodes: cards, edges });
		window.openMap({});
	}, { cards, edges });
	await h.wait(300);
	const r = await page.evaluate(async () => {
		const m = window.imap;
		const wait = (ms) => new Promise((res) => setTimeout(res, ms));
		const view = async () => {
			m.cam = m.fitCamera("R");
			m.refreshAll();
			await wait(200);
		};
		const sizes = () => Object.fromEntries(["R", "A", "B", "A1", "A2", "A11", "T1", "T2", "T3"].map((k) => [k, Math.round(m.absScale(k) * 1000) / 1000]));
		await view();
		m.togglePicking();
		const drag = async (ids, factor) => {
			await view();
			m.picked = new Set(ids);
			m.drawOverlay();
			const box = m.scaleHandle().box;
			const at = m.el.getBoundingClientRect();
			const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
			const fire = (t, k) => m.el.dispatchEvent(new PointerEvent(t, { pointerId: 5, pointerType: "pen", clientX: at.left + cx + (box.w / 2) * k, clientY: at.top + cy + (box.h / 2) * k, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: t === "pointerup" ? 0 : 1 }));
			fire("pointerdown", 1);
			fire("pointermove", factor);
			fire("pointerup", factor);
			await wait(150);
			return sizes();
		};
		const before = sizes();
		const one = await drag(["A", "A1"], 0.5);
		const table = await drag(["T1"], 0.5);
		return { before, one, table };
	});
	const near = (a, b) => Math.abs(a - b) < 0.03;
	const expect = (got, want, what) => {
		const bad = Object.keys(want).filter((k) => !near(got[k], want[k]));
		return bad.length ? `${what}: ${bad.map((k) => `${k} is ${got[k]} instead of ${want[k]}`).join(", ")}` : "";
	};
	const all = { R: 1, A: 1, B: 1, A1: 1, A2: 1, A11: 1, T1: 1, T2: 1, T3: 1 };
	return expect(r.before, all, "before") || expect(r.one, { ...all, A: 0.5, A1: 0.5 }, "A and A1 made half as big") || expect(r.table, { ...all, A: 0.5, A1: 0.5, T1: 0.5 }, "one entry of a table made half as big");
}
