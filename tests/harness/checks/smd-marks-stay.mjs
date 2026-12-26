import { touch } from "../touch.mjs";
export const id = "smd-marks-stay";
export const bug = "Enhanced Markdown (26 Dec): circles, boxes and underlines keep their words when lines are added, moved, split or corrected at once, and come back after Undo; when the browser scrolls the page itself (keyboard), the marks and the selection stay on the words, not about 255 px below";
const note = ["# Stones", "", ...Array.from({ length: 30 }, (_, k) => `- Line number ${k} of the outline`), "- Renl calcium stones hurt a lot", "- The urinary bladder is below", "", "Last words."].join("\n");
export async function run(page) {
	const wait = (ms = 250) => page.waitForTimeout(ms);
	const hand = await touch(page);
	await page.evaluate((t) => window.openMd(t, { portals: false, penColor: "#ff0000", penSize: 3 }), note);
	await page.evaluate(() => window.smd.fitWidth());
	await wait();
	// Marks as an older version kept them.
	await page.evaluate(() => {
		const s = window.smd;
		const mark = (kind, words) => {
			const i = s.blocks.findIndex((b) => b.text.includes(words));
			return { id: words, kind, a: { b: s.blocks[i].key, n: 0, line: s.blocks[i].from }, q: words, n: 0, color: "#ff0000", size: 2 };
		};
		s.setInk({ v: 1, strokes: [], marks: [mark("box", "Renl calcium"), mark("underline", "urinary bladder"), mark("ellipse", "Last words")] });
		s.relayout?.();
		s.measureMarks();
		s.draw();
	});
	// Which words lie under each mark, by where they are on the page now.
	const under = () => page.evaluate(() => {
		const s = window.smd;
		const keep = { ...s.cam };
		const er = s.el.getBoundingClientRect();
		const out = {};
		for (const m of s.inkFile.marks) {
			const g = s.markGeo.get(m)?.[0];
			if (!g) { out[m.id] = null; continue; }
			// Its page in sight (pages out of sight are not placed).
			s.cam.y = g.y - 200;
			s.place();
			const x = (g.x - s.cam.x) * s.cam.z + er.left, y = (g.y - s.cam.y) * s.cam.z + er.top, w = g.w * s.cam.z, h = g.h * s.cam.z;
			let text = "";
			for (const el of document.querySelectorAll(".opc-smd-sheet:not(.is-off) .opc-smd-body")) {
				const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
				for (let n = tw.nextNode(); n; n = tw.nextNode()) for (let k = 0; k < n.data.length; k++) {
					const r = document.createRange(); r.setStart(n, k); r.setEnd(n, k + 1);
					const b = r.getBoundingClientRect();
					const cx = b.left + b.width / 2, cy = b.top + b.height / 2;
					if (cx > x && cx < x + w && cy > y && cy < y + h) text += n.data[k];
				}
			}
			out[m.id] = text;
		}
		s.cam.y = keep.y;
		s.place();
		return out;
	});
	const set = async (t) => { await page.evaluate(async (x) => { await window.smd.setText(x); }, t); await wait(); };
	const same = (got, want, what) => (JSON.stringify(got) === JSON.stringify(want) ? "" : `${what}: ${JSON.stringify(got)}`);
	const first = { "Renl calcium": "Renl calcium", "urinary bladder": "urinary bladder", "Last words": "Last words" };
	let bad = same(await under(), first, "the marks are not on their words to begin with");
	if (bad) return bad;
	// Lines added above, and the marked words themselves corrected, in one change.
	const more = note.replace("# Stones\n", `# Stones\n\n${Array.from({ length: 12 }, (_, k) => `- Added ${k}`).join("\n")}`).replace("Renl calcium stones hurt", "The renal calcium stones really hurt").replace("Last words.", "The very Last words.");
	await set(more);
	bad = same(await under(), { ...first, "Renl calcium": "renal calcium" }, "after lines added above and a word corrected, the marks lost their words");
	if (bad) return bad;
	// The line split just before the marked words, then moved to the top.
	const split = more.replace("- The urinary bladder", "- The\n- urinary bladder");
	await set(split);
	if ((await under())["urinary bladder"] !== "urinary bladder") return `after splitting the line the underline lost its words: ${JSON.stringify(await under())}`;
	const moved = split.replace("- urinary bladder is below\n", "").replace("- Added 0", "- urinary bladder is below\n- Added 0");
	await set(moved);
	if ((await under())["urinary bladder"] !== "urinary bladder") return `after moving the line the underline lost its words: ${JSON.stringify(await under())}`;
	// The words deleted, then back (undo).
	await set(moved.replace("Last words.", "end."));
	if ((await page.evaluate(() => window.smd.inkFile.marks.length)) !== 3) return "a mark was thrown away with its words";
	await set(moved);
	if ((await under())["Last words"] !== "Last words") return `a mark did not come back with its words: ${JSON.stringify(await under())}`;
	// The browser scrolls the page's box by itself (the keyboard comes up).
	await set(note);
	for (const box of [".opc-smd-desk", ".opc-smd"]) {
		await page.evaluate((c) => { const d = document.querySelector(c); const x = document.createElement("div"); x.className = "far"; x.style.cssText = "position:absolute;top:4000px;width:1px;height:1px"; d.append(x); d.scrollTop = 255; }, box);
		await wait(150);
		bad = same(await under(), await page.evaluate(() => Object.fromEntries(window.smd.inkFile.marks.map((m) => [m.id, window.smd.markGeo.has(m) ? m.q : null]))), `after ${box} was scrolled by the browser, the marks are off their words`);
		await page.evaluate(() => document.querySelectorAll(".far").forEach((x) => x.remove()));
		if (bad) return bad;
	}
	// And the selection is drawn on the words held.
	await page.evaluate(() => window.smd.jumpTo(8));
	await wait(700);
	await page.evaluate(() => { const d = document.querySelector(".opc-smd-desk"); const x = document.createElement("div"); x.style.cssText = "position:absolute;top:4000px;width:1px;height:1px"; d.append(x); d.scrollTop = 60; });
	await wait(150);
	const word = await page.evaluate(() => {
		const all = [...document.querySelectorAll(".opc-smd-sheet:not(.is-off) .opc-smd-body")];
		const el = all.find((b) => { const r = b.getBoundingClientRect(); return /Line number/.test(b.textContent) && r.top > 150 && r.top < 600; });
		const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		let n = tw.nextNode();
		while (!n.data.includes("Line number")) n = tw.nextNode();
		const r = document.createRange(); r.setStart(n, 5); r.setEnd(n, 11);
		const b = r.getBoundingClientRect();
		return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
	});
	await hand.drag(word, { x: word.x + 2, y: word.y }, { hold: 600 });
	await wait();
	const h = await page.evaluate(() => { const r = document.querySelector(".opc-smd-selhandle.is-start").getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
	if (!(h.top < word.y && h.bottom > word.y - 4)) return `the selection is drawn away from the word: ${JSON.stringify({ h, word })}`;
	return "";
}
