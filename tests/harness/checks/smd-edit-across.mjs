export const id = "smd-edit-across";
export const bug = "Enhanced Markdown (24 Dec): text can be selected across several blocks (bullets and paragraphs) and edited as one piece: lines chosen with the lasso open together, Shift+arrow at an editor's edge takes the next block in, a drag past it too; only those lines of the note change";
const note = ["# Kidney", "", "- First item [[Alpha]]", "- Second item", "\t- Child item", "", "A paragraph after.", "", "Last one."].join("\n");
export async function run(page) {
	const wait = (ms = 250) => page.waitForTimeout(ms);
	await page.evaluate((t) => window.openMd(t, { portals: false }), note);
	await page.evaluate(() => window.smd.fitWidth());
	await wait(300);
	const idx = (body) => page.evaluate((b) => window.smd.blocks.findIndex((x) => x.body === b || x.text === b), body);
	const first = await idx("- First item [[Alpha]]");
	const child = await idx("\t- Child item");
	if (first < 0 || child < 0) return `blocks not found: ${JSON.stringify(await page.evaluate(() => window.smd.blocks.map((b) => b.text)))}`;
	// 1. Lines chosen together open as one text.
	await page.evaluate(({ a, z }) => window.smd.select([a, a + 1, z]), { a: first, z: child });
	await wait(150);
	const btn = await page.evaluate(() => { const b = document.querySelector(".opc-smd-linebar .opc-smd-line-edit-all"); if (!b) return false; b.click(); return true; });
	if (!btn) return "no 'Edit these lines together' button with several lines selected";
	await wait(200);
	const value = await page.evaluate(() => document.querySelector(".opc-smd-editor")?.value ?? null);
	if (value !== "- First item [[Alpha]]\n- Second item\n\t- Child item") return `the editor does not hold the three lines: ${JSON.stringify(value)}`;
	const hidden = await page.evaluate(({ a, z }) => [a, a + 1, z].every((k) => document.querySelector(`.opc-smd-sheet .opc-smd-block[data-index="${k}"]`)?.classList.contains("is-editing")), { a: first, z: child });
	if (!hidden) return "the blocks under the editor still show";
	// Select from the middle of the first to the middle of the last and replace: one edit across blocks.
	await page.evaluate(() => { const ta = document.querySelector(".opc-smd-editor"); const v = ta.value; ta.focus(); ta.setSelectionRange(v.indexOf("item [[") , v.indexOf("Child") + 5); });
	await page.keyboard.type("joined");
	await page.keyboard.press("Escape");
	await wait(300);
	const text = await page.evaluate(() => window.md.file);
	if (text !== ["# Kidney", "", "- First joined item", "", "A paragraph after.", "", "Last one."].join("\n")) return `the note is not what the edit across blocks made: ${JSON.stringify(text)}`;
	// 2. Shift+ArrowDown at the end of a block takes the next block in, the selection kept.
	const para = await idx("A paragraph after.");
	await page.evaluate((i) => window.smd.startEdit(i), para);
	await wait(150);
	await page.evaluate(() => { const ta = document.querySelector(".opc-smd-editor"); ta.setSelectionRange(2, ta.value.length); });
	await page.keyboard.press("Shift+ArrowDown");
	await wait(300);
	const grown = await page.evaluate(() => { const ta = document.querySelector(".opc-smd-editor"); return ta ? { v: ta.value, a: ta.selectionStart, z: ta.selectionEnd } : null; });
	if (!grown || grown.v !== "A paragraph after.\n\nLast one.") return `Shift+ArrowDown did not take the next block in: ${JSON.stringify(grown)}`;
	if (grown.a !== 2 || grown.z !== "A paragraph after.".length) return `the selection was not kept: ${JSON.stringify(grown)}`;
	await page.keyboard.press("Escape");
	await wait(200);
	if ((await page.evaluate(() => window.md.file)) !== text) return "opening two blocks together without a change wrote the note";
	return "";
}
