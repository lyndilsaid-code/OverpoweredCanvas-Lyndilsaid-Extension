import { makePdfOf } from "../lib/pdf.mjs";

export const id = "reader-notes";
export const bug = "Notes between the lines (2 Jan): a tap on the words opens a note after their paragraph, written by hand or typed; the flowing text makes room and the highlights below stay on their words; beside, closed in a sign, right after the words; a sign on the printed page; kept beside the book and there again when it is opened; an empty one leaves nothing";

const line = (s, x, y) => `BT /F1 11 Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET `;
const pageOf = (n) => Array.from({ length: 8 }, (_, k) => line(`Part ${k} of page ${n} says that the brown house stands near the river and its garden`, 60, 730 - k * 70) + line(`and goes on ${k} until it ends.`, 60, 716 - k * 70)).join("");

export async function run(page, h) {
	page.setDefaultTimeout(6000);
	const pdf = makePdfOf([1, 2].map(pageOf));
	const open = (saved) => page.evaluate(async ([b, notes]) => {
		await window.openReader(b, { flowOn: true }, null);
		if (notes) window.readerFiles.set("Book.pdf.notes.json", notes);
	}, [pdf, saved ?? null]);
	await open();
	const drawn = () => page.waitForFunction(() => window.reader.surface.pages[0].drawn, null, { timeout: 8000 });
	await drawn();
	await h.wait(300);
	const at = (k) => page.evaluate((k) => {
		const s = window.reader.surface.pages[0].spans.find((x) => x.textContent.startsWith(`Part ${k} `));
		const r = s.getClientRects()[0];
		return { x: r.left + 60, y: r.top + r.height / 2 };
	}, k);
	const file = () => page.evaluate(() => JSON.parse(window.readerFiles.get("Book.pdf.notes.json") ?? "null"));
	// A highlight below, to see that it stays on its words.
	const mark = () => page.evaluate(() => {
		const v = window.reader, s = v.surface, p = s.pages[0];
		const i = p.spans.findIndex((x) => x.textContent.startsWith("Part 5 "));
		if (!window.marked++) v.create(`page=1&selection=${i},0,${i},10`, "Part 5 of ", "#ffd000");
		const hl = p.hlEl.querySelector(".opc-reader-hl")?.getBoundingClientRect();
		return hl ? Math.abs(hl.top - p.spans[i].getClientRects()[0].top) : null;
	});
	await page.evaluate(() => { window.marked = 0; });
	await mark();
	const y0 = (await at(5)).y;
	await page.click(".opc-reader-note-button");
	const a = await at(2);
	await page.mouse.click(a.x, a.y);
	await h.wait(300);
	if (!(await page.$(".opc-book-note.is-open"))) return "no note opened";
	const after = await page.evaluate(() => document.querySelector(".opc-book-note").previousElementSibling?.textContent ?? "");
	if (!after.includes("Part 2") || after.includes("Part 3")) return `it stands after "${after.slice(0, 40)}"`;
	// Typed.
	await page.click('.opc-book-note-head [aria-label*="keyboard"]');
	await h.wait(80);
	await page.keyboard.type("My own words");
	await h.wait(900);
	let f = await file();
	if (f?.notes?.[0]?.text !== "My own words") return `not kept: ${JSON.stringify(f)}`;
	// By hand, if the pens are there; else the pad is drawn on through the card.
	const pad = await page.$(".opc-note-pad.is-writing");
	if (!pad) {
		const pen = await page.$('.opc-book-note-head [aria-label*="hand"]');
		if (pen) await pen.click();
		else return "no way to write by hand";
	}
	await h.wait(200);
	const r = await (await page.$(".opc-note-pad.is-writing")).boundingBox();
	await page.mouse.move(r.x + 30, r.y + 40);
	await page.mouse.down();
	for (let i = 1; i <= 12; i++) await page.mouse.move(r.x + 30 + i * 12, r.y + 40 + (i % 3) * 8);
	await page.mouse.up();
	await page.mouse.move(r.x + 40, r.y + r.height - 50);
	await page.mouse.down();
	await page.mouse.move(r.x + 140, r.y + r.height - 20, { steps: 6 });
	await page.mouse.up();
	await h.wait(1400);
	f = await file();
	if (f.notes[0].ink?.strokes.length !== 2) return `strokes: ${f.notes[0].ink?.strokes.length}`;
	const r2 = await (await page.$(".opc-note-pad")).boundingBox();
	if (r2.height <= r.height) return "the sheet did not grow";
	const inked = () => page.evaluate(() => { const c = document.querySelector(".opc-note-pad canvas"); const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i] > 60 ? 1 : 0; return n; });
	if ((await inked()) < 100) return "the writing is not seen";
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/notes-open.png` });
	await page.click(".opc-book-note-done");
	await h.wait(400);
	if ((await inked()) < 100) return "the writing is not seen once closed";
	if ((await at(5)).y < y0 + 40) return "the text made no room";
	let d = await mark();
	if (d === null || d > 3) return `the highlight is ${d} px off its words`;
	// Beside, sign, right after the words.
	const put = (patch) => page.evaluate((patch) => { const l = window.reader.notes; const n = l.store.all()[0]; l.store.put({ ...n, ...patch }, null); }, patch);
	await put({ place: "side" });
	await h.wait(200);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/notes-side.png` });
	const side = await page.evaluate(() => { const n = document.querySelector(".opc-book-note"); return { float: getComputedStyle(n).float, next: n.nextElementSibling?.textContent ?? "" }; });
	if (side.float === "none" || !side.next.includes("Part 2")) return `beside: ${JSON.stringify(side).slice(0, 90)}`;
	await put({ place: "icon" });
	await h.wait(200);
	const sign = await (await page.$(".opc-book-note")).boundingBox();
	if (sign.width > 40 || sign.height > 40) return `the sign is ${sign.width} x ${sign.height}`;
	await put({ place: "text", cut: true });
	await h.wait(200);
	if (!(await page.evaluate(() => document.querySelector(".opc-book-note").previousElementSibling?.dataset.idx))) return "not right after the words";
	d = await mark();
	if (d > 3) return `the highlight is ${d} px off (cut)`;
	// The printed page.
	await page.click(".opc-reader-flow-button");
	await h.wait(900);
	const printed = await page.evaluate(() => {
		const n = document.querySelector(".opc-book-note.is-printed"), s = window.reader.surface.pages[0].spans.find((x) => x.textContent.startsWith("Part 2 "));
		if (!n) return null;
		const [a, b] = [n.getBoundingClientRect(), s.getBoundingClientRect()];
		return Math.abs(a.top + a.height / 2 - (b.top + b.height / 2));
	});
	if (printed === null || printed > 8) return `printed page: the sign is ${printed} px from its words`;
	await page.click(".opc-book-note-sign");
	await h.wait(300);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/notes-printed.png` });
	if (!(await page.$(".opc-book-note.is-printed.is-open"))) return "the sign does not open";
	await page.click(".opc-book-note-done");
	// Nothing written: nothing kept.
	await page.click(".opc-reader-note-button");
	const b = await at(1);
	await page.mouse.click(b.x, b.y);
	await h.wait(200);
	await page.click(".opc-book-note-done");
	await h.wait(900);
	f = await file();
	if (f.notes.length !== 1 || (await page.$$(".opc-book-note")).length !== 1) return `an empty note stays (${f.notes.length})`;
	// Opened again.
	const kept = JSON.stringify(f);
	const again = await page.evaluate(async (text) => {
		const { store } = window.reader.notes;
		store.app.vault.getAbstractFileByPath("Book.pdf.notes.json");
		window.readerFiles.set("Book.pdf.notes.json", text.replace("My own words", "Changed elsewhere"));
		window.reader.host.notes.modified("Book.pdf.notes.json");
		await new Promise((r) => setTimeout(r, 300));
		return store.all()[0].text + "|" + document.querySelector(".opc-book-note-text")?.textContent;
	}, kept);
	if (again !== "Changed elsewhere|Changed elsewhere") return `a change from another device: ${again}`;
}
