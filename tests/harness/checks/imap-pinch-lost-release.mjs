export const id = "imap-pinch-lost-release";
export const bug = "Infinite mind map: after a tap on a table entry, two fingers moved the map to one side instead of zooming (17 Dec, again): a finger whose release was lost stayed in the pinch";

export async function run(page, h) {
	const cards = [
		{ id: "A", text: "Mother", x: 0, y: 0, width: 240, height: 90, "x-opc": { mapKidsShow: "table" } },
		...[0, 1, 2, 3].map((i) => ({ id: `K${i}`, text: `Child ${i}`, x: 400, y: i * 90, width: 200, height: 70 })),
	];
	const edges = [0, 1, 2, 3].map((i) => ({ id: `e${i}`, fromNode: "A", toNode: `K${i}`, fromSide: "right", toSide: "left" }));
	await h.board([]);
	await page.evaluate(({ cards, edges }) => {
		window.rootData = {};
		window.canvasRef.importData({ nodes: cards, edges });
		window.openMap({});
	}, { cards, edges });
	await h.wait(250);
	await page.evaluate(() => {
		window.imap.cam = window.imap.fitCamera("A");
		window.imap.refreshAll();
	});
	await h.wait(250);
	const r = await page.evaluate(async () => {
		const el = window.imap.el;
		const wait = (ms) => new Promise((res) => setTimeout(res, ms));
		const fire = (target, type, id, x, y, primary) =>
			target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: primary, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
		const cell = document.querySelector('.opc-imap-kids-cell[data-kid="K1"]');
		const c = cell.getBoundingClientRect();
		// A tap on a table entry whose release never reaches anything (the table is redrawn under it).
		fire(cell, "pointerdown", 301, c.left + c.width / 2, c.top + c.height / 2, true);
		await wait(40);
		// A second lost one, released outside the map.
		fire(el, "pointerdown", 302, 300, 300, true);
		await wait(20);
		fire(document.body, "pointerup", 302, 300, 300, true);
		await wait(600);
		const center = () => {
			const a = document.querySelector('.opc-imap-card[data-id="A"]').getBoundingClientRect();
			return { x: a.left + a.width / 2, y: a.top + a.height / 2 };
		};
		const m = center();
		const z0 = window.imap.cam.z;
		// A pinch around the mother card: fingers spread apart symmetrically.
		fire(el, "pointerdown", 303, m.x - 60, m.y, true);
		fire(el, "pointerdown", 304, m.x + 60, m.y, false);
		for (let i = 1; i <= 10; i++) {
			fire(el, "pointermove", 303, m.x - 60 - i * 8, m.y, true);
			fire(el, "pointermove", 304, m.x + 60 + i * 8, m.y, false);
			await wait(16);
		}
		fire(el, "pointerup", 303, m.x - 140, m.y, true);
		fire(el, "pointerup", 304, m.x + 140, m.y, false);
		await wait(100);
		const after = center();
		return { z0, z1: window.imap.cam.z, dx: after.x - m.x, dy: after.y - m.y };
	});
	if (!(r.z1 > r.z0 * 1.5)) return `the pinch did not zoom in (${r.z0} -> ${r.z1})`;
	if (Math.hypot(r.dx, r.dy) > 6) return `the map moved to one side while zooming: the point between the fingers moved ${Math.round(r.dx)},${Math.round(r.dy)} px`;
}
