import { touch } from "../touch.mjs";
export const id = "smd-select-across";
export const bug = "Enhanced Markdown (24 and 26 Dec, reported twice): with a finger, hold on a word and drag selects text from one block into the next ones, as in a text editor; two handles change it; copy, bold and delete work on exactly those words; a tap elsewhere clears it; a mouse drag over words selects too";
const note = ["# Kidney", "", "- First item [[Alpha]] here", "- Second item", "\t- Child **item** deep", "", "A paragraph after them.", "", "Last one."].join("\n");
export async function run(page) {
	const wait = (ms = 250) => page.waitForTimeout(ms);
	const hand = await touch(page);
	const open = async () => {
		await page.evaluate((t) => window.openMd(t, { portals: false }), note);
		await page.evaluate(() => window.smd.fitWidth());
		await wait(350);
	};
	// The middle of a word on the screen.
	const at = (word, side = 0.5) => page.evaluate(({ word, side }) => {
		for (const el of document.querySelectorAll(".opc-smd-sheet .opc-smd-block")) {
			const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
			for (let n = w.nextNode(); n; n = w.nextNode()) {
				const k = n.data.indexOf(word);
				if (k < 0) continue;
				const r = document.createRange();
				r.setStart(n, k);
				r.setEnd(n, k + word.length);
				const b = r.getBoundingClientRect();
				return { x: b.left + b.width * side, y: b.top + b.height / 2 };
			}
		}
		return null;
	}, { word, side });
	const click = async (cls) => { const p = await page.evaluate((c) => { const r = document.querySelector(c)?.getBoundingClientRect(); return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, cls); if (!p) return false; await hand.tap(p); await wait(200); return true; };
	const file = () => page.evaluate(() => window.md.file);
	await open();
	// 1. Hold on "Second", drag to "paragraph" two blocks below: words, not a moved line.
	await hand.drag(await at("Second"), await at("paragraph"), { hold: 600 });
	await wait();
	if ((await file()) !== note) return `holding on a word and dragging changed the note instead of selecting: ${JSON.stringify(await file())}`;
	if (!(await click(".opc-smd-sel-copy"))) return "no bar with Copy after holding on a word and dragging into another block";
	let copied = await page.evaluate(() => window.md.copied);
	if (copied !== "- Second item\n\t- Child **item** deep\n\nA paragraph") return `the text copied across blocks is wrong: ${JSON.stringify(copied)}`;
	const hs = await page.evaluate(() => [...document.querySelectorAll(".opc-smd-selhandle")].map((h) => { const r = h.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, h: r.height, on: getComputedStyle(h).display !== "none" }; }));
	if (hs.length !== 2 || hs.some((h) => !h.on || h.h < 8)) return `the two handles do not show: ${JSON.stringify(hs)}`;
	await page.screenshot({ path: "/tmp/sel.png" });
	// 2. The end handle back to after "Child", the start one up to before "here".
	await hand.drag(hs[1], await at("Child", 1), {});
	await wait();
	const h0 = await page.evaluate(() => { const r = document.querySelector(".opc-smd-selhandle.is-start").getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2 }; });
	await hand.drag(h0, await at("here", 0), {});
	await wait();
	await click(".opc-smd-sel-copy");
	copied = await page.evaluate(() => window.md.copied);
	if (copied !== "here\n- Second item\n\t- Child") return `the handles did not change the selection: ${JSON.stringify(copied)}`;
	// 3. Bold, in each block; then delete, joining the first and the last.
	await click(".opc-smd-sel-bold");
	const bold = await file();
	if (bold !== note.replace("here", "**here**").replace("Second item", "**Second item**").replace("- Child ", "- **Child** ")) return `bold across blocks is wrong: ${JSON.stringify(bold)}`;
	await click(".opc-smd-sel-bold");
	if ((await file()) !== note) return `bold a second time did not take it off: ${JSON.stringify(await file())}`;
	await click(".opc-smd-sel-remove");
	const cut = await file();
	if (cut !== ["# Kidney", "", "- First item [[Alpha]]  **item** deep", "", "A paragraph after them.", "", "Last one."].join("\n")) return `deleting across blocks is wrong: ${JSON.stringify(cut)}`;
	// 4. A tap elsewhere clears the selection.
	await open();
	await hand.drag(await at("First"), await at("Second"), { hold: 600 });
	await wait();
	if (!(await page.evaluate(() => !!window.smd.textSel))) return "nothing selected by a second hold";
	await hand.tap(await at("Last"));
	await wait();
	if (await page.evaluate(() => !!window.smd.textSel)) return "a tap elsewhere did not clear the selection";
	// 4b. From inside an open block: words chosen in the editor can be typed over; once an end is
	// dragged, the selection goes on into the other blocks by its handles, with no button.
	const inside = async () => {
		await open();
		await hand.tap(await at("Second"));
		await wait();
		await hand.tap(await at("Second"));
		await wait();
		const box = await page.evaluate(() => { const r = document.querySelector(".opc-smd-editor")?.getBoundingClientRect(); return r ? { x: r.left + 30, y: r.top + 12 } : null; });
		if (!box) return false;
		await wait(600);
		await hand.tap(box);
		await wait(100);
		await page.evaluate(() => { const ta = document.querySelector(".opc-smd-editor"); ta.setSelectionRange(2, 8); });
		await wait(700);
		return true;
	};
	if (!(await inside())) return "a second tap did not open the block";
	if (await page.evaluate(() => !document.querySelector(".opc-smd-editor"))) return "choosing a word in an open block closed its editor";
	await page.keyboard.type("Other");
	await page.keyboard.press("Escape");
	await wait();
	if ((await file()) !== note.replace("Second", "Other")) return `typing over a word chosen in an open block is wrong: ${JSON.stringify(await file())}`;
	await inside();
	await page.evaluate(() => document.querySelector(".opc-smd-editor").setSelectionRange(2, 13));
	await wait(900);
	const end = await page.evaluate(() => { const h = document.querySelector(".opc-smd-selhandle.is-end.is-shown"); const r = h?.getBoundingClientRect(); return r ? { x: r.left, y: r.top + r.height / 2 } : null; });
	if (!end) return "words dragged longer in an open block did not go on as a selection that reaches other blocks";
	await hand.drag(end, await at("paragraph", 1));
	await wait();
	await click(".opc-smd-sel-copy");
	copied = await page.evaluate(() => window.md.copied);
	if (copied !== "- Second item\n\t- Child **item** deep\n\nA paragraph" || (await file()) !== note) return `from an open block into the next ones, the selection is wrong: ${JSON.stringify([copied, await file()])}`;
	// 5. A mouse drags over words, no hold; Delete removes them.
	await open();
	const a = await at("Second", 0), z = await at("Child", 1);
	await page.mouse.move(a.x + 1, a.y);
	await page.mouse.down();
	await page.mouse.move((a.x + z.x) / 2, (a.y + z.y) / 2, { steps: 5 });
	await page.mouse.move(z.x + 1, z.y, { steps: 5 });
	await page.mouse.up();
	await wait();
	await page.keyboard.press("Delete");
	await wait();
	const gone = await file();
	if (gone !== note.replace("- Second item\n\t- Child **item** deep", "-  **item** deep")) return `a mouse selection and Delete is wrong: ${JSON.stringify(gone)}`;
	return "";
}
