export const id = "imap-lasso-shows-picked";
export const bug = "Infinite mind map lasso (17 Dec 22:52): 16 cards were picked but only one looked picked: cards with their own border thickness draw it as an outline, which hid the picked outline";

export async function run(page, h) {
	const cards = ["A", "B", "C", "D"].map((id, i) => ({ id, text: `Card ${id}`, x: 0, y: i * 100, width: 200, height: 70, "x-opc": { borderWidth: 8 } }));
	const edges = ["B", "C", "D"].map((k) => ({ id: `e${k}`, fromNode: "A", toNode: k, fromSide: "right", toSide: "left" }));
	await h.board([]);
	await page.evaluate(({ cards, edges }) => {
		window.rootData = {};
		window.canvasRef.importData({ nodes: cards, edges });
		window.openMap({});
	}, { cards, edges });
	await h.wait(300);
	const r = await page.evaluate(async () => {
		const m = window.imap;
		m.cam = m.fitCamera("A");
		m.refreshAll();
		await new Promise((res) => setTimeout(res, 200));
		m.togglePicking();
		const W = m.el.clientWidth, H = m.el.clientHeight;
		m.finishLasso([{ x: 1, y: 1 }, { x: W - 1, y: 1 }, { x: W - 1, y: H - 1 }, { x: 1, y: H - 1 }, { x: 1, y: 2 }], 1, 2);
		await new Promise((res) => setTimeout(res, 200));
		return { picked: m.picked.size, frames: document.querySelectorAll(".opc-imap-overlay .opc-imap-picked").length };
	});
	if (r.picked !== 4) return `the lasso round the whole map picked ${r.picked} of 4 cards`;
	if (r.frames !== r.picked) return `${r.picked} cards picked but ${r.frames} look picked`;
}
