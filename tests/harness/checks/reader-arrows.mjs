import { makePdf } from "../lib/pdf.mjs";

export const id = "reader-arrows";
export const bug = "Reader arrows (18 Dec): hidden unless the button is on, pen only (a finger scrolls), mother→child, one mother, no loops, eraser + Undo, sign to another page, a mother drags out with her children as branches";

const hl = (id, page, line, extra = {}) => ({ id, anchor: `page=${page}&selection=${line - 1},0,${line - 1},20`, color: "#ffd43b", text: `line ${line}`, at: 1, ...extra });

export async function run(page, h) {
	const saved = { version: 1, highlights: [hl("A", 1, 1), hl("B", 1, 4), hl("C", 1, 7), hl("D", 3, 2, { parent: "A" })] };
	await page.evaluate(([b, s]) => window.openReader(b, {}, s), [makePdf(), saved]);
	await h.wait(1200);
	const parent = (id) => page.evaluate((i) => window.reader.store.get(i)?.parent ?? null, id);
	const mid = (key) => page.evaluate((k) => { const r = window.reader.surface.rectsOf(k)[0]; return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, key);
	// A pen (or finger) stroke from a to b, as the iPad sends it.
	const stroke = (a, b, type = "pen") => page.evaluate(([a, b, type]) => {
		const opts = (x, y) => ({ bubbles: true, cancelable: true, pointerId: 7, pointerType: type, isPrimary: true, clientX: x, clientY: y, button: 0 });
		document.elementFromPoint(a.x, a.y).dispatchEvent(new PointerEvent("pointerdown", opts(a.x, a.y)));
		for (let i = 1; i <= 8; i++) window.dispatchEvent(new PointerEvent("pointermove", opts(a.x + ((b.x - a.x) * i) / 8, a.y + ((b.y - a.y) * i) / 8)));
		window.dispatchEvent(new PointerEvent("pointerup", opts(b.x, b.y)));
	}, [a, b, type]);
	const button = (label) => page.evaluate((l) => [...document.querySelectorAll(".opc-reader-bar button")].find((b) => b.getAttribute("aria-label")?.startsWith(l))?.click(), label);

	if (await page.$(".opc-reader-arrows")) return "arrows are drawn while the button is off";
	await button("Arrows between");
	await h.wait(200);
	let n = await page.$$eval(".opc-reader-arrow", (l) => l.length);
	if (n !== 1) return `the button on: expected 1 arrow (A to page 3, as a sign), got ${n}`;
	if (!(await page.$(".opc-reader-arrow-sign"))) return "no sign for an arrow whose other end is on a page not drawn";

	const [A, B, C] = [await mid("A"), await mid("B"), await mid("C")];
	await stroke(A, B, "touch");
	if (await parent("B")) return "a finger drew an arrow (pen only)";
	await stroke(A, B);
	if ((await parent("B")) !== "A") return `pen A→B: B's mother is ${await parent("B")}`;
	await h.wait(100);
	n = await page.$$eval(".opc-reader-arrow", (l) => l.length);
	if (n !== 2) return `after A→B: ${n} arrows shown`;
	await stroke(A, C);
	await stroke(B, C);
	if ((await parent("C")) !== "B") return "one mother: B→C did not replace A→C";
	const notices = await page.evaluate(() => window.notices ?? []);
	if (!notices.some((m) => m.includes("one mother"))) return "no notice that the old mother was replaced";
	await stroke(C, A);
	if (await parent("A")) return "a loop was made (C→A while A is above C)";
	await h.wait(100);
	await page.screenshot({ path: "/tmp/reader-arrows.png" });
	if (!(await page.evaluate(() => (window.notices ?? []).some((m) => m.includes("circle"))))) return "no notice for the refused loop";

	// The mouse draws too (a computer); a tap on an arrow opens its menu.
	await page.evaluate(() => (window.lastMenu = null));
	const hit = await page.evaluate(() => { const g = window.reader.surface; const hits = g.arrowHits; const k = hits.find((x) => x.key === "C"); const p = k.pts[8]; const r = g.pagesEl.getBoundingClientRect(); return { x: r.left + p.x, y: r.top + p.y }; });
	await page.mouse.click(hit.x, hit.y);
	const menu = await page.evaluate(() => window.menuLog);
	if (!JSON.stringify(menu ?? []).includes("Remove the arrow")) return `a tap on an arrow: menu ${JSON.stringify(menu)}`;

	// Eraser: a stroke across the arrow B→C removes it; Undo puts it back.
	await button("Eraser for arrows");
	await stroke({ x: hit.x - 30, y: hit.y }, { x: hit.x + 30, y: hit.y });
	if (await parent("C")) return "the eraser did not remove the arrow it crossed";
	await button("Undo the last");
	if ((await parent("C")) !== "B") return "Undo did not bring the erased arrow back";
	await button("Eraser for arrows");

	// The sign of the arrow to page 3 goes there.
	const before = await page.evaluate(() => window.reader.surface.el.scrollTop);
	await page.evaluate(() => { const s = document.querySelector(".opc-reader-arrow-sign"); const r = s.getBoundingClientRect(); const o = { bubbles: true, pointerId: 9, pointerType: "pen", clientX: r.left + 5, clientY: r.top + 5 }; s.dispatchEvent(new PointerEvent("pointerdown", o)); s.dispatchEvent(new PointerEvent("pointerup", o)); });
	await h.wait(400);
	const shown = await page.evaluate(() => { const r = window.reader.surface.rectsOf("D")[0]; return r ? r.top > 0 && r.bottom < innerHeight : false; });
	if (!shown) return `the sign did not show the child on page 3 (scroll ${before} → ${await page.evaluate(() => window.reader.surface.el.scrollTop)})`;
	// There the arrow still shows: whole (page 1 still drawn) or as a sign back to page 1.
	await h.wait(200);
	if (!(await page.$('.opc-reader-arrow[data-key="D"]'))) return "the arrow to the child on page 3 is not shown there";
	await page.screenshot({ path: "/tmp/reader-arrows-p3.png" });

	// Off: nothing drawn at all.
	await button("Arrows between");
	if (await page.$(".opc-reader-arrows")) return "arrows stay on screen with the button off";

	// A mother dragged out brings her children (as an outline, as branches).
	await page.evaluate(() => window.reader.surface.goToPage(1));
	await h.wait(300);
	const a = await mid("A");
	await page.mouse.move(a.x, a.y);
	await page.mouse.down();
	await page.mouse.move(a.x + 40, a.y + 40, { steps: 4 });
	await page.mouse.up();
	const d = await page.evaluate(() => window.dragged);
	const text = d[0]?.texts?.[0] ?? "";
	if (!d[0]?.opts?.tree) return `the drag of a mother is not a tree: ${JSON.stringify(d)}`;
	if (!/^- .*\n\t- .*\n\t\t- .*\n\t- /.test(text)) return `the mother's outline is not A > B > C, D: ${JSON.stringify(text)}`;
	// Saved with the highlights.
	const file = await page.evaluate(() => JSON.parse(window.readerFiles.get("Book.pdf.highlights.json")));
	const p = Object.fromEntries(file.highlights.map((x) => [x.id, x.parent ?? null]));
	if (p.B !== "A" || p.C !== "B" || p.D !== "A" || p.A) return `saved mothers wrong: ${JSON.stringify(p)}`;
}
