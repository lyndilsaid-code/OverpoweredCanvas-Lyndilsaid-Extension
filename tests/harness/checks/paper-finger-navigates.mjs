export const id = "paper-finger-navigates";
export const bug = "Once the pen is used, a finger only moves the paper: it never selects or moves cards and boxes (16 Dec 15:49)";
export async function run(page, h) {
	await h.board([{ id: "a", text: "Card", x: -100, y: -50, width: 200, height: 100 }]);
	const r = await page.evaluate(async () => {
		const el = document.querySelector(".opc-paper");
		const fire = (type, id, kind, x, y) =>
			el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: kind, clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
		const wait = (ms) => new Promise((res) => setTimeout(res, ms));
		const card = () => window.nodes.get("a");
		// The pen once, on the empty paper.
		fire("pointerdown", 21, "pen", 200, 150);
		fire("pointerup", 21, "pen", 200, 150);
		await wait(450);
		window.paper.select([]);
		// A finger taps the card: not selected.
		fire("pointerdown", 22, "touch", 600, 400);
		await wait(40);
		fire("pointerup", 22, "touch", 600, 400);
		await wait(450);
		const selAfterTap = [...window.paper.sel];
		// A finger drags from the card: the card stays, the view moves.
		const before = { x: card().x, y: card().y, cx: window.paper.cam.cx, cy: window.paper.cam.cy };
		fire("pointerdown", 23, "touch", 600, 400);
		for (let i = 1; i <= 10; i++) {
			fire("pointermove", 23, "touch", 600 + i * 12, 400 + i * 8);
			await wait(16);
		}
		fire("pointerup", 23, "touch", 720, 480);
		await wait(300);
		return { selAfterTap, before, after: { x: card().x, y: card().y, cx: window.paper.cam.cx, cy: window.paper.cam.cy } };
	});
	if (r.selAfterTap.length) return `a finger tap selected ${r.selAfterTap.join(",")}`;
	if (r.after.x !== r.before.x || r.after.y !== r.before.y) return `a finger moved the card (${r.before.x},${r.before.y} -> ${r.after.x},${r.after.y})`;
	if (r.after.cx === r.before.cx && r.after.cy === r.before.cy) return "the finger did not move the view";
	// The pen still picks the card.
	const sel = await page.evaluate(async () => {
		const el = document.querySelector(".opc-paper");
		const fire = (type, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: 30, pointerType: "pen", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
		const b = document.querySelector('.opc-paper-card[data-id="a"], [data-id="a"]')?.getBoundingClientRect();
		const x = b ? b.x + b.width / 2 : 600;
		const y = b ? b.y + b.height / 2 : 400;
		fire("pointerdown", x, y);
		fire("pointerup", x, y);
		await new Promise((res) => setTimeout(res, 500));
		return [...window.paper.sel];
	});
	if (!sel.includes("a")) return `the pen no longer selects the card (${JSON.stringify(sel)})`;
}
