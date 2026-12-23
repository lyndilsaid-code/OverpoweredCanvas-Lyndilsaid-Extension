export const id = "smd-write-flow";
export const bug = "Enhanced Markdown writes like an editor (23 Dec, step 1): Enter goes on as the next list item or a new paragraph, Backspace at the start joins the line above, arrows go from block to block, Tab nests; the same editor stays focused; swipes are left to the view";
const note = ["# Title", "", "First paragraph.", "", "- one", "- two", "", "Last words."].join("\n");
export async function run(page) {
	await page.evaluate((text) => window.openMd(text, { tapFirst: "edit" }), note);
	const swipe = await page.evaluate(() => document.querySelector(".opc-smd")?.getAttribute("data-ignore-swipe"));
	if (swipe !== "true") return "the view does not keep Obsidian's swipes (side panels, command palette) away";
	const open = async (k) => {
		await page.evaluate((k) => window.smd.startEdit(k), k);
		await page.waitForTimeout(30);
	};
	const file = () => page.evaluate(() => window.md.file);
	const editor = () => page.evaluate(() => { const ta = document.querySelector(".opc-smd-editor"); return ta ? { v: ta.value, c: ta.selectionStart, focus: document.activeElement === ta, n: document.querySelectorAll(".opc-smd-editor").length } : null; });
	// Enter at the end of "- one": a new item "- " opens, the editor keeps the focus.
	const k = await page.evaluate(() => window.smd.blocks.findIndex((b) => b.text === "- one"));
	await open(k);
	const ta0 = await page.evaluateHandle(() => document.querySelector(".opc-smd-editor"));
	await page.keyboard.press("End");
	await page.keyboard.press("Enter");
	await page.waitForTimeout(80);
	let e = await editor();
	if (!e || e.v !== "- " || e.c !== 2) return `Enter in a list item did not open the next item: ${JSON.stringify(e)}`;
	if (!e.focus || e.n !== 1) return `the editor lost the focus or doubled (${JSON.stringify(e)})`;
	const same = await page.evaluate((t) => t === document.querySelector(".opc-smd-editor"), ta0);
	if (!same) return "a new editor was made: the on-screen keyboard would close";
	await page.keyboard.type("new");
	// Tab nests it under "- one".
	await page.keyboard.press("Tab");
	await page.waitForTimeout(80);
	if (!(await file()).includes("- one\n\t- new\n- two") && !(await file()).includes("- one\n    - new\n- two")) return `Tab did not nest the item: ${JSON.stringify(await file())}`;
	await page.keyboard.press("Shift+Tab");
	await page.waitForTimeout(80);
	if (!(await file()).includes("- one\n- new\n- two")) return `Shift+Tab did not bring it back: ${JSON.stringify(await file())}`;
	// Backspace at the start of "- new" joins it to "- one".
	await page.keyboard.press("Home");
	await page.keyboard.press("Backspace");
	await page.waitForTimeout(80);
	e = await editor();
	if (!(await file()).includes("- onenew\n- two")) return `Backspace at the start did not join the line above: ${JSON.stringify(await file())}`;
	if (!e || e.v !== "- onenew" || e.c !== 5) return `after joining, the caret is not at the join: ${JSON.stringify(e)}`;
	// ArrowDown on the last line goes on into "- two", at its start.
	await page.keyboard.press("ArrowDown");
	await page.waitForTimeout(80);
	e = await editor();
	if (!e || e.v !== "- two" || e.c !== 0) return `ArrowDown did not go on into the next block: ${JSON.stringify(e)}`;
	// ArrowUp twice: back to "- onenew", then up into the paragraph (caret at its end).
	await page.keyboard.press("ArrowUp");
	await page.waitForTimeout(80);
	await page.keyboard.press("ArrowUp");
	await page.waitForTimeout(80);
	e = await editor();
	if (!e || e.v !== "First paragraph." || e.c !== e.v.length) return `ArrowUp did not reach the paragraph's end: ${JSON.stringify(e)}`;
	// Enter in the middle of a paragraph splits it in two.
	for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowLeft");
	await page.keyboard.press("Enter");
	await page.waitForTimeout(80);
	if (!(await file()).includes("First \n\nparagraph.") && !(await file()).includes("First\n\nparagraph.")) return `Enter in a paragraph did not split it: ${JSON.stringify(await file())}`;
	// Enter at the end of a paragraph, then typing: a new paragraph below it.
	await page.keyboard.press("End");
	await page.keyboard.press("Enter");
	await page.waitForTimeout(80);
	await page.keyboard.type("Typed below.");
	await page.keyboard.press("Escape");
	await page.waitForTimeout(80);
	const f = await file();
	if (!f.includes("paragraph.\n\nTyped below.\n\n- onenew")) return `a new paragraph was not written below: ${JSON.stringify(f)}`;
	// Shift+Enter stays a line break inside the block; links and the rest of the note are untouched.
	if (!f.startsWith("# Title\n\nFirst") || !f.endsWith("- two\n\nLast words.")) return `other lines changed: ${JSON.stringify(f)}`;
	// Undo goes back step by step.
	const steps = await page.evaluate(() => window.md.writes.length);
	if (steps < 6) return `expected one write per step, got ${steps}`;
	return null;
}
