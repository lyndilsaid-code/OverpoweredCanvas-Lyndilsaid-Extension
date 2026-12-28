export const id = "paper-pen-palm";
export const bug = "Writing by pen (28 Dec, fourth report): the hand resting between two words moved the paper, and in enhanced Markdown a hand landing during a stroke ended it; a pinch right after writing still zooms";
const tools = () => {
	const wait = (ms) => new Promise((r) => setTimeout(r, ms));
	const fire = (el, type, id, kind, x, y, size = 1, primary = true) =>
		el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: kind, clientX: x, clientY: y, width: size, height: size, pressure: 0.5, bubbles: true, cancelable: true, isPrimary: primary, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
	const stroke = async (el, id, x, y) => {
		fire(el, "pointerdown", id, "pen", x, y);
		for (let i = 1; i <= 8; i++) {
			fire(el, "pointermove", id, "pen", x + i * 6, y + (i % 2) * 8);
			await wait(4);
		}
		fire(el, "pointerup", id, "pen", x + 48, y);
	};
	window.penTools = { wait, fire, stroke };
};
export async function run(page, h) {
	await h.board([{ id: "a", text: "Card", x: -400, y: -250, width: 200, height: 100 }]);
	await page.evaluate(tools);
	const out = await page.evaluate(async () => {
		const { wait, fire, stroke } = window.penTools;
		window.paper.toggleInk();
		await wait(100);
		const el = document.querySelector(".opc-ink-overlay");
		const cam = () => ({ ...window.paper.cam });
		const same = (a, b) => Math.abs(a.cx - b.cx) < 0.01 && Math.abs(a.cy - b.cy) < 0.01 && a.z === b.z;
		const ink = () => [...window.nodes.values()].reduce((n, c) => n + (c.getData()["x-opc"]?.strokes?.length ?? 0), 0);
		const bad = [];
		const start = cam();
		await stroke(el, 1, 400, 300);
		// The hand between two words: small and large contacts, sliding along.
		for (const [i, size, gap] of [[0, 42, 60], [1, 104, 60], [2, 21, 300], [3, 125, 500]]) {
			await wait(gap);
			fire(el, "pointerdown", 20 + i, "touch", 560, 420, size);
			for (let k = 1; k <= 6; k++) {
				fire(el, "pointermove", 20 + i, "touch", 560 + k * 8, 420, size);
				await wait(8);
			}
			if (!same(cam(), start)) bad.push(`a hand of ${size} px, ${gap} ms after the pen, moved the paper`);
			await stroke(el, 2 + i, 430 + i * 20, 300);
			fire(el, "pointerup", 20 + i, "touch", 608, 420, size);
			if (!same(cam(), start)) bad.push(`a hand of ${size} px moved the paper once the pen wrote`);
		}
		await wait(200);
		if (ink() !== 5) bad.push(`${ink()} strokes instead of 5`);
		// Two parts of the hand sliding together are not a pinch.
		fire(el, "pointerdown", 30, "touch", 520, 420, 42);
		fire(el, "pointerdown", 31, "touch", 640, 560, 104, false);
		for (let k = 1; k <= 6; k++) {
			fire(el, "pointermove", 30, "touch", 520 + k * 8, 420, 42);
			fire(el, "pointermove", 31, "touch", 640 + k * 8, 560, 104, false);
		}
		fire(el, "pointerup", 30, "touch", 568, 420, 42);
		fire(el, "pointerup", 31, "touch", 688, 560, 104, false);
		if (!same(cam(), start)) bad.push("two parts of the hand moved the paper");
		// A pinch 150 ms after the pen lifted zooms.
		await stroke(el, 10, 400, 340);
		await wait(150);
		fire(el, "pointerdown", 40, "touch", 500, 400, 42);
		await wait(20);
		fire(el, "pointerdown", 41, "touch", 560, 460, 104, false);
		for (let k = 1; k <= 12; k++) {
			fire(el, "pointermove", 40, "touch", 500 - k * 8, 400 - k * 8, 42);
			fire(el, "pointermove", 41, "touch", 560 + k * 8, 460 + k * 8, 104, false);
			await wait(8);
		}
		fire(el, "pointerup", 40, "touch", 404, 304, 42);
		fire(el, "pointerup", 41, "touch", 656, 556, 104, false);
		const z = cam().z;
		if (!(z > start.z * 1.5)) bad.push(`a pinch right after writing did not zoom (${start.z} -> ${z})`);
		// One finger, once the pen has rested, moves the paper at once.
		await wait(1100);
		const b = cam();
		fire(el, "pointerdown", 50, "touch", 500, 400, 42);
		fire(el, "pointermove", 50, "touch", 510, 400, 42);
		fire(el, "pointerup", 50, "touch", 510, 400, 42);
		if (same(cam(), b)) bad.push("a finger no longer moves the paper");
		return bad;
	});
	if (out.length) return out.join("; ");
	await page.evaluate((t) => window.openMd(t), ["# Title", "", "Some words", "", "More words"].join("\n"));
	const smd = await page.evaluate(async () => {
		const { wait, fire, stroke } = window.penTools;
		window.smd.fitWidth();
		document.querySelector(".opc-smd-tool-pen").click();
		const el = document.querySelector(".opc-smd");
		const n = () => window.smd.inkFile.strokes.length;
		const cam = JSON.stringify(window.smd.cam);
		const [x, y] = [600, 520];
		fire(el, "pointerdown", 61, "pen", x, y);
		for (let i = 1; i <= 10; i++) {
			if (i === 5) fire(el, "pointerdown", 62, "touch", x + 100, y + 120, 42);
			fire(el, "pointermove", 61, "pen", x + i * 8, y + (i % 2) * 30);
		}
		fire(el, "pointerup", 61, "pen", x + 80, y);
		fire(el, "pointerup", 62, "touch", x + 100, y + 120, 42);
		const bad = [];
		if (n() !== 1) bad.push(`enhanced Markdown: a hand landing during a stroke left ${n()} strokes instead of 1`);
		await wait(100);
		fire(el, "pointerdown", 63, "touch", x + 100, y + 120, 42);
		for (let k = 1; k <= 6; k++) fire(el, "pointermove", 63, "touch", x + 100, y + 120 - k * 10, 42);
		await wait(50);
		if (JSON.stringify(window.smd.cam) !== cam) bad.push("enhanced Markdown: the hand between two words moved the page");
		fire(el, "pointerup", 63, "touch", x + 100, y + 60, 42);
		return bad;
	});
	if (smd.length) return smd.join("; ");
}
