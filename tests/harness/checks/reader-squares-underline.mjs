import { makePdf } from "../lib/pdf.mjs";

export const id = "reader-squares-underline";
export const bug = "Reader 22 Dec: an arrow let go in the empty page makes a small square; arrows go on from it (and from an arrow's line) and give children to the same mother; a tap on a square shows the mother's words; eraser + Undo; underliner: thick (thickness to choose), colors take turns, grey when an arrow joins it";

const hl = (id, page, line, extra = {}) => ({ id, anchor: `page=${page}&selection=${line - 1},0,${line - 1},20`, color: "#ffd43b", text: `line ${line}`, at: 1, ...extra });

export async function run(page, h) {
	const saved = { version: 1, highlights: [hl("A", 1, 1), hl("B", 1, 4), hl("C", 1, 7)] };
	await page.evaluate(([b, s]) => window.openReader(b, {}, s), [makePdf(), saved]);
	await h.wait(1200);
	const store = () => page.evaluate(() => window.reader.store.all().map((x) => ({ id: x.id, parent: x.parent ?? null, kind: x.kind ?? null, style: x.style ?? null, color: x.color })));
	const mother = (id) => page.evaluate((i) => window.reader.store.motherOf(i) ?? null, id);
	const mid = (key) => page.evaluate((k) => { const r = window.reader.surface.rectsOf(k)[0]; return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, key);
	const stroke = (a, b, type = "pen") => page.evaluate(([a, b, type]) => {
		const opts = (x, y) => ({ bubbles: true, cancelable: true, pointerId: 7, pointerType: type, isPrimary: true, clientX: x, clientY: y, button: 0 });
		document.elementFromPoint(a.x, a.y).dispatchEvent(new PointerEvent("pointerdown", opts(a.x, a.y)));
		for (let i = 1; i <= 8; i++) window.dispatchEvent(new PointerEvent("pointermove", opts(a.x + ((b.x - a.x) * i) / 8, a.y + ((b.y - a.y) * i) / 8)));
		window.dispatchEvent(new PointerEvent("pointerup", opts(b.x, b.y)));
	}, [a, b, type]);
	const tap = (a) => stroke(a, a);
	const button = (label) => page.evaluate((l) => [...document.querySelectorAll(".opc-reader-bar button")].find((b) => b.getAttribute("aria-label")?.startsWith(l))?.click(), label);

	await button("Arrows between");
	await h.wait(200);
	const [A, B, C] = [await mid("A"), await mid("B"), await mid("C")];
	// A → empty page (right of the text): a square.
	const empty1 = { x: A.x + 260, y: A.y + 40 };
	await stroke(A, empty1);
	await h.wait(150);
	let list = await store();
	const sq1 = list.find((x) => x.kind === "relay");
	if (!sq1) return `no square where the arrow was let go: ${JSON.stringify(list)}`;
	if (sq1.parent !== "A") return `the square does not hang from A: ${JSON.stringify(sq1)}`;
	if ((await page.$$(".opc-reader-square")).length !== 1) return "the square is not drawn";
	// Square → another empty place: a second square; then → B: B is A's child.
	const empty2 = { x: empty1.x, y: empty1.y + 90 };
	await stroke(empty1, empty2);
	await h.wait(150);
	list = await store();
	const sq2 = list.find((x) => x.kind === "relay" && x.id !== sq1.id);
	if (!sq2 || sq2.parent !== sq1.id) return `no second square after the first: ${JSON.stringify(list)}`;
	await stroke(empty2, B);
	if ((await mother("B")) !== "A") return `B through two squares: its mother is ${await mother("B")}`;
	// A stroke that starts on an arrow's line goes on from that arrow's mother: arrow A→… line, to C.
	const hit = await page.evaluate((id) => { const g = window.reader.surface; const k = g.arrowHits.find((x) => x.key === id); const p = k.pts[Math.floor(k.pts.length / 2)]; const r = g.pagesEl.getBoundingClientRect(); return { x: r.left + p.x, y: r.top + p.y }; }, sq1.id);
	await stroke(hit, C);
	if ((await mother("C")) !== "A") return `a stroke from the arrow A→square to C: C's mother is ${await mother("C")}`;
	await page.screenshot({ path: "/tmp/reader-squares.png" });
	// A tap on a square shows A's words, gone after a few seconds.
	await tap(empty1);
	await h.wait(100);
	const tip = await page.evaluate(() => document.querySelector(".opc-reader-square-tip")?.textContent ?? null);
	if (tip !== "line 1") return `a tap on a square: tip ${JSON.stringify(tip)}`;
	await h.wait(4800);
	if (await page.$(".opc-reader-square-tip")) return "the square's words do not go away";
	// A mother dragged out brings the children reached through squares.
	await button("Arrows between");
	await page.mouse.move(A.x, A.y);
	await page.mouse.down();
	await page.mouse.move(A.x + 40, A.y + 40, { steps: 4 });
	await page.mouse.up();
	const d = await page.evaluate(() => window.dragged);
	const text = d.at(-1)?.texts?.[0] ?? "";
	if (!/^- .*\n\t- .*\n\t- /.test(text) || text.split("\n").length !== 3) return `A's outline through squares: ${JSON.stringify(text)}`;
	await button("Arrows between");
	await h.wait(150);
	// Eraser over the first square: it goes, and its arrows go on from A; Undo brings it back.
	await button("Eraser for arrows");
	await stroke({ x: empty1.x - 4, y: empty1.y }, { x: empty1.x + 4, y: empty1.y });
	list = await store();
	if (list.some((x) => x.id === sq1.id)) return "the eraser did not remove the square";
	if ((await mother("B")) !== "A") return "after erasing a square B lost its mother";
	await button("Undo the last");
	list = await store();
	if (!list.some((x) => x.id === sq1.id)) return "Undo did not bring the square back";
	await button("Eraser for arrows");
	// Saved in the book's file.
	const file = await page.evaluate(() => JSON.parse(window.readerFiles.get("Book.pdf.highlights.json")));
	if (!file.highlights.some((x) => x.kind === "relay" && /relay=/.test(x.anchor))) return "squares not saved with the highlights";
	await button("Arrows between");

	// Underliner: thick line, colors take turns, grey once an arrow joins it.
	await button("Underliner");
	const line = async (n) => page.evaluate((n) => { const g = window.reader.surface; const p = g.pages[1]; const spans = [...p.el.querySelectorAll(".opc-pdf-text span")].filter((s) => s.textContent.trim()); const s = spans[n]; const r = s.getBoundingClientRect(); return { a: { x: r.left + 2, y: r.top + r.height / 2 }, b: { x: r.right - 2, y: r.top + r.height / 2 } }; }, n);
	await page.evaluate(() => window.reader.surface.goToPage(2));
	await h.wait(500);
	for (const n of [0, 2, 4]) {
		const l = await line(n);
		await page.mouse.move(l.a.x, l.a.y);
		await page.mouse.down();
		await page.mouse.move(l.b.x, l.b.y, { steps: 6 });
		await page.mouse.up();
		await h.wait(100);
	}
	list = (await store()).filter((x) => x.style === "underline");
	if (list.length !== 3) return `3 underlines expected, got ${list.length}`;
	if (list[0].color === list[1].color || list[1].color === list[2].color) return `underline colors repeat: ${list.map((x) => x.color)}`;
	const css = await page.evaluate((k) => { const d = document.querySelector(`.opc-reader-hl.is-underline[data-key="${k}"]`); const c = d && getComputedStyle(d); return c ? { w: parseFloat(c.borderBottomWidth), color: c.borderBottomColor } : null; }, list[0].id);
	if (!css || css.w < 3) return `the underline is not thick: ${JSON.stringify(css)}`;
	// Thickness: pick the thickest sample, the next underline takes it; the old ones keep theirs.
	await page.evaluate(() => [...document.querySelectorAll(".opc-reader-under-width")].at(-1)?.click());
	await h.wait(100);
	{
		const l = await line(6);
		await page.mouse.move(l.a.x, l.a.y);
		await page.mouse.down();
		await page.mouse.move(l.b.x, l.b.y, { steps: 6 });
		await page.mouse.up();
		await h.wait(100);
	}
	const widths = await page.evaluate(() => [...document.querySelectorAll(".opc-reader-hl.is-underline")].map((d) => parseFloat(getComputedStyle(d).borderBottomWidth)));
	if (widths.length !== 4 || widths[3] !== 11 || widths[0] !== css.w) return `underline thickness: ${JSON.stringify(widths)}`;
	await button("Underliner");
	await button("Arrows between");
	await h.wait(200);
	const [U0, U1] = [await mid(list[0].id), await mid(list[1].id)];
	await stroke(U0, U1);
	await h.wait(150);
	const grey = await page.evaluate((k) => { const d = document.querySelector(`.opc-reader-hl.is-underline[data-key="${k}"]`); return d ? [d.classList.contains("is-arrowed"), getComputedStyle(d).borderBottomColor] : null; }, list[1].id);
	if (!grey?.[0] || !/140, 140, 140/.test(grey[1])) return `an underline with an arrow is not grey: ${JSON.stringify(grey)}`;
	const third = await page.evaluate((k) => document.querySelector(`.opc-reader-hl[data-key="${k}"]`)?.classList.contains("is-arrowed"), list[2].id);
	if (third) return "an underline without arrows went grey";
	await page.screenshot({ path: "/tmp/reader-underline.png" });
}
