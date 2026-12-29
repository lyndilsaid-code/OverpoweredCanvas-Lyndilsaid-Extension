export const id = "imap-ink-edge";
export const bug = "Infinite mind map (29 Dec 11:47): handwriting at a card's edge was gone (it stuck to no card), and words moved to another line from under their circles when a border or style changed";

export async function run(page, h) {
	await h.board([{ id: "A", text: "one two three four five six seven eight nine ten", x: 0, y: 0, width: 300, height: 200 }]);
	await page.evaluate(() => {
		window.rootData = {};
		window.canvasRef.importData({ nodes: [{ id: "B", type: "text", text: "other", x: 500, y: 0, width: 200, height: 80 }, { id: "far", type: "text", text: "far", x: 420, y: 40, width: 60, height: 60 }], edges: [{ id: "e", fromNode: "A", toNode: "B", fromSide: "right", toSide: "left" }] });
		window.openMap({});
	});
	await h.wait(300);
	const bad = await page.evaluate(async () => {
		const out = [];
		const wait = (ms) => new Promise((r) => setTimeout(r, ms));
		const m = window.imap;
		m.cam = m.fitCamera("A");
		m.refreshAll();
		await wait(200);
		m.toggleInk();
		await wait(50);
		const el = document.querySelector(".opc-ink-overlay");
		const card = () => document.querySelector('.opc-imap-card[data-id="A"]');
		const fire = (type, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "pen", isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: 0.5, clientX: x, clientY: y, bubbles: true, cancelable: true }));
		const draw = async (pts) => {
			fire("pointerdown", ...pts[0]);
			for (const p of pts.slice(1)) fire("pointermove", ...p);
			fire("pointerup", ...pts[pts.length - 1]);
			await wait(120);
		};
		const inks = () => [...window.nodes.values()].map((n) => n.getData()["x-opc"]).filter((x) => x?.kind === "ink");
		const r = card().getBoundingClientRect();
		// Round the last word: most of it past the edge.
		await draw([[r.right - 12, r.top + 40], [r.right + 20, r.top + 30], [r.right + 50, r.top + 45], [r.right + 40, r.top + 60], [r.right - 10, r.top + 55]]);
		if (inks().length !== 1 || inks()[0].anchor !== "A") out.push(`a stroke past the card's edge is of card ${inks()[0]?.anchor}`);
		// Begun just outside the card.
		await draw([[r.left - 10, r.top + 30], [r.left + 40, r.top + 35], [r.left + 90, r.top + 30]]);
		if (inks().length !== 2 || inks()[1].anchor !== "A") out.push(`a stroke begun just outside the card: ${inks().length} strokes, card ${inks()[1]?.anchor}`);
		m.refreshAll();
		await wait(200);
		if (card().querySelectorAll(".opc-columns-ink path").length !== 2) out.push(`the map shows ${card().querySelectorAll(".opc-columns-ink path").length} of 2 strokes`);
		// Older strokes that stuck to nothing show on the card they cover most.
		const n = window.nodes.get("A");
		window.canvasRef.importData({ nodes: [{ id: "old", type: "text", text: "ink", x: n.x + 270, y: n.y + 80, width: 100, height: 40, "x-opc": { kind: "ink", strokes: [{ ...inks()[0].strokes[0] }] } }], edges: [] });
		m.refreshAll();
		await wait(200);
		if (card().querySelectorAll(".opc-columns-ink path").length !== 3) out.push("an older stroke mostly past the edge is not shown");
		// The lines of a card written on stay as they are when its border gets thicker.
		const sizer = () => card().querySelector(".markdown-preview-sizer");
		const w = sizer().offsetWidth;
		const kept = window.nodes.get("A").getData()["x-opc"]?.inkText;
		if (!kept || kept.card !== 300 || Math.abs(kept.text - w) > 1) out.push(`the card remembers ${JSON.stringify(kept)}, its text is ${w} px wide`);
		// (The module marks the board's card; there is no board card to mark here.)
		window.nodes.get("A").nodeEl.setAttribute("data-opc-ink-text", "");
		window.nodes.get("A").nodeEl.style.setProperty("--opc-ink-text", `${kept?.text}px`);
		window.nodes.get("A").nodeEl.style.setProperty("--opc-border-width", "14px");
		window.nodes.get("A").nodeEl.classList.add("opc-has-border-width");
		m.el.insertAdjacentHTML("beforeend", "<style>.opc-imap .canvas-node-container{border:2px solid;box-sizing:border-box;height:100%}</style>");
		card().ownerDocument.body.classList.add("opc-mod-node-borders");
		m.refreshAll();
		await wait(200);
		if (Math.abs(sizer().offsetWidth - w) > 1) out.push(`the text got ${sizer().offsetWidth} px instead of ${w}`);
		return out;
	});
	if (bad.length) return bad.join("; ");
}
