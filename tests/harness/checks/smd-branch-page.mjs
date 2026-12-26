import { touch } from "../touch.mjs";
export const id = "smd-branch-page";
export const bug = "Enhanced Markdown (26 Dec, asked twice): a chosen line sends everything under it to another page, at the note's end (view only) or in a new note, with a link after the line and a link back; it can come back";
const note = ["# Kidney", "", "- Stones", "\t- Calcium", "\t\t- Oxalate", "\t- Uric", "- Cancer", "", "Last one."].join("\n");
export async function run(page) {
	const wait = (ms = 300) => page.waitForTimeout(ms);
	await page.evaluate((t) => window.openMd(t, { portals: false }), note);
	await page.evaluate(() => { window.smd.fitWidth(); window.made = []; window.smd.host.createNote = async (n, text, back) => { window.made.push([n, text("[[SRC]]"), back]); return n; }; });
	await wait();
	const i = await page.evaluate(() => window.smd.blocks.findIndex((b) => b.text === "- Stones"));
	const menu = async (cls) => {
		await page.evaluate((k) => window.smd.select([k]), i);
		await wait(150);
		const ok = await page.evaluate(() => { const b = document.querySelector(".opc-smd-line-topage"); if (!b) return false; b.click(); return true; });
		if (!ok) return "no 'To another page' button in a line's tools";
		await wait(150);
		const c = await page.evaluate((c) => { const b = document.querySelector(c); if (!b) return false; b.click(); return true; }, cls);
		await wait(500);
		return c ? "" : `no ${cls} in the menu`;
	};
	let bad = await menu(".opc-smd-topage-here");
	if (bad) return bad;
	const sheetOf = (text) => page.evaluate((t) => { const el = [...document.querySelectorAll(".opc-smd-sheet .opc-smd-block")].find((b) => b.textContent.includes(t)); return el ? [...document.querySelectorAll(".opc-smd-sheet")].indexOf(el.closest(".opc-smd-sheet")) : -1; }, text);
	await page.evaluate(() => window.smd.showAll?.());
	const s = await page.evaluate(() => ({ sheets: window.smd.flow.sheets.length, head: document.querySelectorAll(".opc-smd-rest-head.is-rest-page").length, title: document.querySelector(".opc-smd-rest-title")?.textContent ?? "" }));
	if ((await page.evaluate(() => window.md.file)) !== note) return "the note's text changed for a page of its own";
	if (s.sheets < 2) return `the branch did not go to a page of its own: ${JSON.stringify(s)}`;
	const home = await sheetOf("Cancer");
	const last = await sheetOf("Last one");
	if (home !== 0 || last !== 0) return `the lines after the branch did not stay on the first page (${home}, ${last})`;
	await page.screenshot({ path: "/tmp/branch1.png" });
	// There by the line's link, back by the page's.
	const hand = await touch(page);
	const go = async (sel) => { const p = await page.evaluate((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, sel); if (p) await hand.tap(p); await wait(1200); return !!p; };
	await page.evaluate(() => window.smd.select([]));
	if (!(await go(".opc-smd-look-link"))) return "no link after the line whose branch went to another page";
	const on = await page.evaluate(() => ({ mid: window.smd.middleSheet(), title: document.querySelector(".is-rest-page .opc-smd-rest-title")?.textContent ?? "", ox: [...document.querySelectorAll(".opc-smd-sheet .opc-smd-block")].some((b) => b.textContent.includes("Oxalate")) }));
	if (on.mid < 1 || !on.ox || !on.title.includes("Stones")) return `the link does not lead to the branch's page: ${JSON.stringify(on)}`;
	await page.screenshot({ path: "/tmp/branch2.png" });
	const back = await go(".is-rest-page .opc-smd-rest-back");
	if ((await page.evaluate(() => window.smd.middleSheet())) !== 0) return `the page's link back does not lead to the line (${back})`;
	bad = await menu(".opc-smd-topage-back");
	if (bad) return bad;
	if ((await page.evaluate(() => document.querySelectorAll(".is-rest-page").length)) !== 0) return "the branch did not come back";
	// Into a new note.
	bad = await menu(".opc-smd-topage-note");
	if (bad) return bad;
	const r = await page.evaluate(() => ({ file: window.md.file, made: window.made }));
	if (r.made.length !== 1 || r.file.includes("Oxalate") || !/- Stones.*\[\[/.test(r.file) || !r.file.includes("- Cancer")) return `the branch did not move to a new note: ${JSON.stringify(r)}`;
	if (!/Calcium[\s\S]*Oxalate[\s\S]*Uric/.test(r.made[0][1]) || !r.made[0][1].includes("[[SRC")) return `the new note lacks the branch or the link back: ${JSON.stringify(r.made)}`;
	return "";
}
