export const id = "smd-view-basics";
export const bug = "Enhanced Markdown (phase 1): sheets, zoom, tap to edit only that block's lines, pen ink sticks to its block, fingers move once the pen is used";
const note = ["# Title", "", ...Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} with some words to fill the line and more words.\n`), "- item one", "  - item two", "", "See [[Other note]] here."].join("\n");
export async function run(page) {
	await page.evaluate((text) => window.openMd(text), note);
	const lay = await page.evaluate(() => window.smd.debugLayout());
	if (lay.sheets < 2) return `expected the note on more than one sheet, got ${lay.sheets}`;
	// Zoom: Ctrl + wheel zooms around the pointer; the sheet is drawn with the new scale.
	const z0 = await page.evaluate(() => window.smd.cam.z);
	await page.mouse.move(600, 300);
	await page.keyboard.down("Control");
	await page.mouse.wheel(0, -400);
	await page.keyboard.up("Control");
	await page.waitForTimeout(50);
	const z1 = await page.evaluate(() => window.smd.cam.z);
	if (!(z1 > z0 * 2)) return `Ctrl+wheel did not zoom in (${z0} -> ${z1})`;
	const tf = await page.evaluate(() => document.querySelector(".opc-smd-sheet:not(.opc-smd-measure):not(.is-off)")?.style.transform ?? "");
	const scale = Number(/scale\(([\d.e-]+)\)/.exec(tf)?.[1]);
	if (!(Math.abs(scale - z1) < 1e-3)) return `sheet not drawn at the new zoom: ${tf}`;
	await page.evaluate(() => window.smd.fitWidth());
	// Tap on the third block (Paragraph 2) with a finger: its Markdown opens; the edit changes only its lines.
	const r = await page.evaluate(async () => {
		const el = document.querySelector(".opc-smd");
		const box = window.smd.blockRect(2);
		const base = el.getBoundingClientRect();
		const x = base.left + box.x + 20;
		const y = base.top + box.y + box.h / 2;
		const target = document.elementFromPoint(x, y);
		const fire = (type) => target.dispatchEvent(new PointerEvent(type, { pointerId: 5, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
		// First tap selects the block (its line tools show), the second edits it.
		fire("pointerdown");
		fire("pointerup");
		if (!document.querySelector(".opc-smd-linebar.is-shown")) return { err: "a first tap did not select the block" };
		fire("pointerdown");
		fire("pointerup");
		const ta = document.querySelector(".opc-smd-editor");
		if (!ta) return { err: "no editor after a tap on a block" };
		const was = ta.value;
		ta.value = "Paragraph 2, edited";
		ta.blur();
		await new Promise((res) => setTimeout(res, 80));
		return { was, writes: window.md.writes.length, file: window.md.file };
	});
	if (r.err) return r.err;
	if (r.was !== "Paragraph 2 with some words to fill the line and more words.") return `editor opened with the wrong text: ${JSON.stringify(r.was)}`;
	const expected = note.replace("Paragraph 2 with some words to fill the line and more words.", "Paragraph 2, edited");
	if (r.writes !== 1 || r.file !== expected) return `the edit did not change exactly that block (writes ${r.writes})`;
	// The pen draws on Paragraph 5; text added above moves the stroke with its block.
	const ink = await page.evaluate(async () => {
		window.smdSettings.tool = "pen";
		window.smdSettings.smartPen = false; // free ink here; marks are checked in smd-pen-text
		const el = document.querySelector(".opc-smd");
		const base = el.getBoundingClientRect();
		const box = window.smd.blockRect(5);
		const y = base.top + box.y + box.h / 2;
		const fire = (type, x, id = 9, kind = "pen") => el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: kind, clientX: x, clientY: y, pressure: 0.5, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
		fire("pointerdown", base.left + 120);
		for (let i = 1; i <= 8; i++) fire("pointermove", base.left + 120 + i * 20);
		fire("pointerup", base.left + 280);
		const strokes = window.smd.inkFile.strokes.length;
		const anchor = JSON.stringify(window.smd.inkFile.strokes[0]?.a ?? null);
		const before = window.smd.blockRect(5).y;
		// Text above changes (as if typed in the normal view).
		await window.smd.setText(window.md.file.replace("# Title", "# Title\n\nA new paragraph on top.\n\nAnd another one."));
		const idx = window.smd.blocks.findIndex((b) => b.body.startsWith("Paragraph 5 "));
		const o = window.smd.origin(window.smd.inkFile.strokes[0]);
		const p = window.smd.flow.placed[idx];
		const at = window.smd.pos[p.sheet];
		// A finger after the pen (once it has rested: sooner it may be the writing hand, see paper-pen-palm): moves the view, draws nothing.
		await new Promise((r) => setTimeout(r, 1050));
		const cy = window.smd.cam.y;
		fire("pointerdown", base.left + 300, 11, "touch");
		for (let i = 1; i <= 6; i++) el.dispatchEvent(new PointerEvent("pointermove", { pointerId: 11, pointerType: "touch", clientX: base.left + 300, clientY: y - i * 15, bubbles: true }));
		fire("pointerup", base.left + 300, 11, "touch");
		return { strokes, anchor, before, sticks: Math.abs(o.x - (at.x + p.x)) < 0.01 && Math.abs(o.y - (at.y + p.y)) < 0.01, after: window.smd.inkFile.strokes.length, moved: window.smd.cam.y !== cy };
	});
	if (ink.strokes !== 1) return `the pen made ${ink.strokes} strokes`;
	if (!ink.anchor.includes('"b"')) return `the stroke did not stick to a block: ${ink.anchor}`;
	if (!ink.sticks) return "after text above changed, the stroke is no longer at its block's corner";
	if (ink.after !== 1) return `a finger after the pen drew (${ink.after} strokes)`;
	if (!ink.moved) return "a finger after the pen did not move the view";
	// A tap on a link opens it, it does not edit.
	const link = await page.evaluate(() => {
		window.smdSettings.tool = "text";
		const a = [...document.querySelectorAll(".opc-smd-sheet a.internal-link")][0];
		if (!a) return "no link drawn";
		window.smd.cam.y = 0;
		const idx = window.smd.blocks.findIndex((b) => b.text.includes("[[Other note]]"));
		const sheet = window.smd.flow.placed[idx].sheet;
		window.smd.cam = { ...window.smd.cam, y: window.smd.pos[sheet].y + window.smd.flow.placed[idx].y - 100 };
		window.smd.place();
		const r = a.getBoundingClientRect();
		const fire = (type) => a.dispatchEvent(new PointerEvent(type, { pointerId: 12, pointerType: "mouse", clientX: r.left + 3, clientY: r.top + 3, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
		fire("pointerdown");
		fire("pointerup");
		return { opened: window.md.opened, editing: !!document.querySelector(".opc-smd-editor") };
	});
	if (typeof link === "string") return link;
	if (link.opened[0] !== "Other note" || link.editing) return `link tap: ${JSON.stringify(link)}`;
}
