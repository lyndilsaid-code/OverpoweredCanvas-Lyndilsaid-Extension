export const id = "paper-pen-no-pinch";
export const bug = "A finger release lost outside the paper made every later pen press the second finger of a pinch: moving the pen zoomed (15 Dec 20:11)";
export async function run(page, h) {
	await h.board([{ id: "a", text: "Card", x: -100, y: -50, width: 200, height: 100 }]);
	const z = await page.evaluate(async () => {
		const el = document.querySelector(".opc-paper");
		const fire = (target, type, id, kind, x, y) =>
			target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: kind, clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
		const wait = (ms) => new Promise((r) => setTimeout(r, ms));
		const before = window.paper.cam.z;
		// A finger goes down on the paper; its release lands outside it (a menu opened under it).
		fire(el, "pointerdown", 11, "touch", 820, 700);
		await wait(30);
		fire(document.body, "pointerup", 11, "touch", 820, 700);
		await wait(30);
		// Then the pen: a press and a long move.
		fire(el, "pointerdown", 12, "pen", 500, 400);
		for (let i = 1; i <= 10; i++) {
			fire(el, "pointermove", 12, "pen", 500 + i * 15, 400 + i * 10);
			await wait(10);
		}
		fire(el, "pointerup", 12, "pen", 650, 500);
		await wait(30);
		// A resting palm (still down) and the pen: still no pinch.
		fire(el, "pointerdown", 13, "touch", 900, 650);
		fire(el, "pointerdown", 14, "pen", 400, 300);
		for (let i = 1; i <= 10; i++) {
			fire(el, "pointermove", 14, "pen", 400 - i * 15, 300 - i * 10);
			await wait(10);
		}
		fire(el, "pointerup", 14, "pen", 250, 200);
		fire(el, "pointerup", 13, "touch", 900, 650);
		return { before, after: window.paper.cam.z, pinch: !!window.paper.pinch };
	});
	if (z.after !== z.before) return `the pen zoomed the paper (${z.before} -> ${z.after})`;
	if (z.pinch) return "a pinch is still going on after every finger and the pen were lifted";
}
