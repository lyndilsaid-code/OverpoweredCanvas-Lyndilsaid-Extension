export const id = "smd-picture-draw";
export const bug = "Enhanced Markdown: a tap on a picture of a selected line opens it on an inner infinite paper to draw on; the line embeds the drawing in the picture's place, nothing else in the note changes, one undo brings the picture back";
const note = "# Cuore\n\n- Atrio ![[cuore.png|300]] destro\n- Ventricolo";
export async function run(page) {
	await page.evaluate((t) => window.openMd(t, {}), note);
	const tapAt = (sel) =>
		page.evaluate(async (sel) => {
			const el = document.querySelector(sel);
			const r = el.getBoundingClientRect();
			const x = r.left + Math.min(10, r.width / 2);
			const y = r.top + r.height / 2;
			const target = document.elementFromPoint(x, y);
			const fire = (t) => target.dispatchEvent(new PointerEvent(t, { pointerId: 71, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: t === "pointerup" ? 0 : 1 }));
			fire("pointerdown");
			fire("pointerup");
			await new Promise((res) => setTimeout(res, 350));
			return target.className;
		}, sel);
	// First tap selects the line; a tap on its picture then opens it to draw on.
	await tapAt('.opc-smd-sheet .internal-embed[src="cuore.png"]');
	if (!(await page.evaluate(() => window.smd.selected.size === 1))) return "the first tap did not select the line";
	await tapAt('.opc-smd-sheet .internal-embed[src="cuore.png"]');
	await page.waitForTimeout(200);
	const r = await page.evaluate(() => ({ file: window.md.file, opened: window.md.opened, pictures: window.md.pictures }));
	if (r.file !== "# Cuore\n\n- Atrio ![[cuore drawing.canvas]] destro\n- Ventricolo") return `note after: ${JSON.stringify(r.file)}`;
	if (!r.opened.includes("cuore drawing.canvas")) return `the drawing did not open: ${JSON.stringify(r.opened)}`;
	if (JSON.stringify(r.pictures) !== '["cuore.png|300"]' && JSON.stringify(r.pictures) !== '["cuore.png"]') return `picture asked: ${JSON.stringify(r.pictures)}`;
	await page.evaluate(() => window.smd.undo());
	await page.waitForTimeout(200);
	if ((await page.evaluate(() => window.md.file)) !== note) return "undo did not bring the picture back";
}
