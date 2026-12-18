import { makePdf } from "../lib/pdf.mjs";

export const id = "reader-auto-color-drop";
export const bug = "Reader (18 Dec evening): automatic color (dark, see-through, unlike the highlights before and after); an arrow being drawn lights its start and landing; a drawer entry let go on a highlight makes the arrow";

const hl = (id, line, color = "#ffd43b") => ({ id, anchor: `page=1&selection=${line - 1},0,${line - 1},20`, color, text: `line ${line}`, at: line });

export async function run(page, h) {
	await page.evaluate((b) => window.openReader(b, { autoColor: true }, { version: 1, highlights: [] }), makePdf(2, 12));
	await h.wait(1000);
	const button = (label) => page.evaluate((l) => [...document.querySelectorAll(".opc-reader-bar button")].find((b) => b.getAttribute("aria-label")?.startsWith(l))?.click(), label);
	// The highlighter with the mouse over lines 1, 3, 2 (the middle one made last: it must differ from both).
	await button("Highlighter");
	await h.wait(100);
	const line = (n) => page.evaluate((n) => { const s = document.querySelectorAll(".opc-pdf-page")[0].querySelectorAll(".opc-pdf-text > span")[n - 1].getBoundingClientRect(); return { l: s.left + 2, r: s.left + s.width * 0.6, y: s.top + s.height / 2 }; }, n);
	for (const n of [1, 3, 2]) {
		const p = await line(n);
		await page.mouse.move(p.l, p.y);
		await page.mouse.down();
		await page.mouse.move(p.r, p.y, { steps: 5 });
		await page.mouse.up();
		await h.wait(80);
	}
	const made = await page.evaluate(() => window.reader.entries().map((e) => e.color));
	if (made.length !== 3) return `expected 3 highlights, got ${made.length}`;
	if (made[0] === made[1] || made[1] === made[2]) return `neighbours share a color: ${made.join(" ")}`;
	if (!made.every((c) => /^#(1c4e80|7a1f2b|1f6b46|5b2a86|8a5a12|0f6b73)$/.test(c))) return `not automatic colors: ${made.join(" ")}`;
	await page.screenshot({ path: "/tmp/auto-color.png", clip: { x: 0, y: 40, width: 800, height: 360 } });
	const fill = await page.evaluate(() => document.querySelector(".opc-reader-hl").style.getPropertyValue("--opc-hl"));
	if (!/ 19%/.test(fill)) return `a dark automatic color is not see-through enough: ${fill}`;
	if (await page.evaluate(() => window.reader.ctx.settings.lastColor) !== "#ffd43b") return "the automatic color replaced the chosen color";

	// A fresh book with three yellow highlights: the arrow being drawn lights both ends.
	await page.evaluate((b) => window.openReader(b, {}, { version: 1, highlights: [{ id: "A", anchor: "page=1&selection=0,0,0,20", color: "#ffd43b", text: "a", at: 1 }, { id: "B", anchor: "page=1&selection=3,0,3,20", color: "#ffd43b", text: "b", at: 2 }, { id: "C", anchor: "page=1&selection=6,0,6,20", color: "#ffd43b", text: "c", at: 3 }] }), makePdf(2, 12));
	await h.wait(1000);
	await button("Arrows between");
	const mid = (k) => page.evaluate((k) => { const r = window.reader.surface.rectsOf(k)[0]; return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, k);
	const [A, B, C] = [await mid("A"), await mid("B"), await mid("C")];
	const lit = () => page.$$eval(".opc-reader-hl.is-arrow-end", (l) => [...new Set(l.map((d) => d.dataset.key))].sort().join(","));
	await page.evaluate(([a, b]) => {
		const o = (x, y) => ({ bubbles: true, cancelable: true, pointerId: 5, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, button: 0 });
		document.elementFromPoint(a.x, a.y).dispatchEvent(new PointerEvent("pointerdown", o(a.x, a.y)));
		for (let i = 1; i <= 6; i++) window.dispatchEvent(new PointerEvent("pointermove", o(a.x + ((b.x - a.x) * i) / 6, a.y + ((b.y - a.y) * i) / 6)));
	}, [A, B]);
	await page.screenshot({ path: "/tmp/arrow-lit.png", clip: { x: 0, y: 40, width: 800, height: 420 } });
	if ((await lit()) !== "A,B") return `while drawing over B: lit ${await lit()} (want A,B)`;
	await page.evaluate((b) => window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 5, pointerType: "pen", clientX: b.x, clientY: b.y })), B);
	if ((await lit()) !== "") return `still lit after the arrow: ${await lit()}`;
	if (await page.evaluate(() => window.reader.store.get("B").parent) !== "A") return "the arrow A→B was not made";

	// A drawer entry (A's quote) held over C, then let go: C becomes A's child.
	const r = await page.evaluate(({ x, y }) => {
		let spot = null;
		for (const at of window.viewTargets) spot ??= at(x, y);
		if (!spot) return "no drop place over a highlight";
		spot.show();
		const keys = [...new Set([...document.querySelectorAll(".opc-reader-hl.is-arrow-end")].map((d) => d.dataset.key))].join(",");
		if (keys !== "C") return `over C, lit: ${keys}`;
		const ok = spot.drop([{ text: "- ([[Book.pdf#page=1&selection=0,0,0,20&color=255,212,59|📖]])a", children: [] }]);
		spot.hide();
		return ok && spot.result === "link" ? null : `drop returned ${ok} ${spot.result}`;
	}, C);
	if (r) return r;
	if (await page.evaluate(() => window.reader.store.get("C").parent) !== "A") return "the drop did not make A the mother of C";
	// An entry from another book: no arrow.
	const other = await page.evaluate(({ x, y }) => { let spot = null; for (const at of window.viewTargets) spot ??= at(x, y); return spot.drop([{ text: "- ([[Other.pdf#page=1&selection=0,0,0,20|📖]])x", children: [] }]); }, B);
	if (other) return "an entry of another book made an arrow";
}
