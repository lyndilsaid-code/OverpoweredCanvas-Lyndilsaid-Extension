export const id = "imap-walk";
export const bug = "Infinite map, one card at a time (29 Dec): a tap on a child brings her and her children near with the mother still in view, the rest faded; back up, next, zoom in and out, cards put by hand only with the move button on; leaving gives the whole map back and the board never moves";

const T = { R: ["A", "B", "C"], A: ["A1", "A2", "A3"], B: ["B1", "B2"], A1: ["X", "Y"] };

export async function run(page, h) {
	await h.board([]);
	await page.evaluate((T) => {
		window.rootData = {};
		const ids = ["R", ...Object.values(T).flat()];
		const nodes = ids.map((id, i) => ({ id, type: "text", text: id, x: id.length * 300, y: i * 120, width: 200, height: 80 }));
		const edges = Object.entries(T).flatMap(([a, k]) => k.map((b) => ({ id: `e${b}`, fromNode: a, toNode: b, fromSide: "right", toSide: "left" })));
		window.canvasRef.importData({ nodes, edges });
		window.openMap({ splitFrom: 0 });
	}, T);
	await h.wait(500);
	const at = () => page.evaluate(() => ({ hand: window.imap.walkCard(), shown: Object.fromEntries(window.imap.debugState().shown.map((s) => [s.id, s])), wires: window.imap.debugWires().length }));
	const ids = (s) => Object.keys(s.shown).sort().join(",");
	const board = () => page.evaluate(() => JSON.stringify([...window.nodes.values()].map((n) => [n.id, n.x, n.y, n.width, n.height])));
	const tap = async (card, type = "touch", dx = 0, dy = 0) => {
		await page.evaluate(
			async ({ card, type, dx, dy }) => {
				const el = window.imap.el;
				const box = el.getBoundingClientRect();
				const s = window.imap.debugState().shown.find((x) => x.id === card);
				const x = box.left + s.x + s.w / 2;
				const y = box.top + s.y + s.h / 2;
				const fire = (t, x, y) => (t === "pointerdown" ? el : el).dispatchEvent(new PointerEvent(t, { pointerId: 7, pointerType: type, clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: t === "pointerup" ? 0 : 1 }));
				fire("pointerdown", x, y);
				if (dx || dy) for (let i = 1; i <= 5; i++) {
					fire("pointermove", x + (dx * i) / 5, y + (dy * i) / 5);
					await new Promise((r) => setTimeout(r, 16));
				}
				fire("pointerup", x + dx, y + dy);
			},
			{ card, type, dx, dy },
		);
		await h.wait(800);
	};
	const press = async (name) => {
		await page.evaluate((n) => document.querySelector(`.opc-imap-bar [data-walk="${n}"]`).click(), name);
		await h.wait(700);
	};
	const before = await board();
	await page.click(".opc-imap-bar .opc-imap-swap");
	await page.evaluate(() => window.lastMenu.click("One card at a time"));
	await h.wait(700);
	let s = await at();
	if (s.hand !== "R" || ids(s) !== "A,B,C,R") return `started on ${s.hand} showing ${ids(s)}`;
	await tap("A");
	s = await at();
	if (s.hand !== "A" || ids(s) !== "A,A1,A2,A3,R") return `a tap on A shows ${ids(s)} (in hand ${s.hand})`;
	if (s.wires) return `${s.wires} connectors cross or run under a card`;
	const view = await page.evaluate(() => [window.imap.el.clientWidth, window.imap.el.clientHeight]);
	for (const [id, c] of Object.entries(s.shown)) if (c.x < 0 || c.y < 0 || c.x + c.w > view[0] || c.y + c.h > view[1]) return `${id} is out of view`;
	if (Math.abs(s.shown.A1.w / s.shown.A1.h - 2.5) > 0.01) return "a child lost its proportions";
	await press("grand");
	s = await at();
	if (ids(s) !== "A,A1,A2,A3,R,X,Y") return `with the children's children: ${ids(s)}`;
	if (s.shown.X.w >= s.shown.A1.w) return "a grandchild is as big as a child";
	await press("grand");

	// Dragging without the move button only moves the view.
	const saved = () => page.evaluate(() => JSON.stringify([...window.nodes.values()].map((n) => window.imap.ctx.data.node(n).get().mapNear ?? null).filter(Boolean)));
	const rel = (s, id, m) => [(s.shown[id].x + s.shown[id].w / 2 - s.shown[m].x - s.shown[m].w / 2) / s.shown[m].k, (s.shown[id].y + s.shown[id].h / 2 - s.shown[m].y - s.shown[m].h / 2) / s.shown[m].k];
	s = await at();
	const was = rel(s, "A2", "A");
	await tap("A2", "pen", 60, 90);
	let r = rel(await at(), "A2", "A");
	if (Math.hypot(r[0] - was[0], r[1] - was[1]) > 1 || (await saved()) !== "[]") return "a card moved with the move button off";
	await press("move");
	s = await at();
	await tap("A2", "touch", was[0] >= 0 ? 120 : -120, was[1] >= 0 ? 60 : -60);
	const want = rel(s, "A2", "A").map((v, i) => v + ((i ? (was[1] >= 0 ? 60 : -60) : was[0] >= 0 ? 120 : -120) / s.shown.A.k));
	r = rel(await at(), "A2", "A");
	if (Math.hypot(r[0] - want[0], r[1] - want[1]) > 2) return `dragged to ${want.map(Math.round)}, went to ${r.map(Math.round)}`;
	await press("move");
	// To another card and back: still there.
	await tap("A1");
	if (ids(await at()) !== "A,A1,X,Y") return `A1 shows ${ids(await at())}`;
	await page.click(".opc-imap-arrow.is-view-out");
	await h.wait(700);
	s = await at();
	r = rel(s, "A2", "A");
	if (s.hand !== "A" || Math.hypot(r[0] - want[0], r[1] - want[1]) > 2) return "a card put by hand did not stay there";
	if ((await at()).wires) return "connectors cross after a card was put by hand";
	// The other way to place cards has its own places.
	await press("places");
	r = rel(await at(), "A2", "A");
	if (Math.hypot(r[0] - want[0], r[1] - want[1]) < 2) return "the card's place was used in the other arrangement too";
	await press("places");

	// Next goes through the map; the path of names goes back.
	await page.click('.opc-imap-arrow[aria-label="Next card"]');
	await h.wait(700);
	await page.click('.opc-imap-arrow[aria-label="Next card"]');
	await h.wait(700);
	if ((await at()).hand !== "X") return `two steps on from A: ${(await at()).hand}`;
	await page.click('.opc-imap-path-step[data-card="R"]');
	await h.wait(700);
	if ((await at()).hand !== "R") return "the path did not go to the start";

	// Zoom into B with the wheel: to it; out: back.
	const wheel = async (card, dy, n) => {
		for (let i = 0; i < n; i++) {
			await page.evaluate(
				({ card, dy }) => {
					const el = window.imap.el;
					const box = el.getBoundingClientRect();
					const s = window.imap.debugState().shown.find((x) => x.id === card);
					el.dispatchEvent(new WheelEvent("wheel", { deltaY: dy, ctrlKey: true, clientX: box.left + (s ? s.x + s.w / 2 : box.width / 2), clientY: box.top + (s ? s.y + s.h / 2 : box.height / 2), bubbles: true, cancelable: true }));
				},
				{ card, dy },
			);
			await h.wait(30);
		}
		await h.wait(700);
	};
	const mid = await page.evaluate(() => { const s = window.imap.debugState().shown.find((x) => x.id === "B"); const el = window.imap.el; window.imap.setCamera({ ...window.imap.cam, cx: window.imap.cam.cx + (s.x + s.w / 2 - el.clientWidth / 2) / window.imap.cam.z, cy: window.imap.cam.cy + (s.y + s.h / 2 - el.clientHeight / 2) / window.imap.cam.z }); return s.w; });
	await h.wait(100);
	await wheel("B", -60, 14);
	if ((await at()).hand !== "B") return `zooming into B (${Math.round(mid)} px) stays on ${(await at()).hand}`;
	await wheel(null, 60, 8);
	if ((await at()).hand !== "R") return `zooming out of B: ${(await at()).hand}`;

	// Nothing keeps drawing on its own.
	const idle = await page.evaluate(async () => {
		let n = 0;
		const m = window.imap;
		const real = m.render.bind(m);
		m.render = () => (n++, real());
		await new Promise((r) => setTimeout(r, 500));
		delete m.render;
		return n;
	});
	if (idle) return `${idle} redraws while nothing happens`;

	await press("leave");
	s = await at();
	if (s.hand !== null || !Object.keys(s.shown).includes("R")) return "the whole map did not come back";
	if ((await page.evaluate(() => window.imap.placed.size)) !== 11) return "cards missing from the whole map";
	if ((await board()) !== before) return "the cards on the board moved";
	return null;
}
