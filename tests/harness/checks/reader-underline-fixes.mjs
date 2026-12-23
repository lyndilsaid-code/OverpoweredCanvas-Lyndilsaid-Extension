import { makePdf } from "../lib/pdf.mjs";

export const id = "reader-underline-fixes";
export const bug = "Reader 23 Dec (2nd report on underlines): a pen running a little under the words or past the line's end still underlines up to there; underlining over an underline grows it (no second one on top); the words show highlighted while the pen moves; arrowed underlines fully grey; a finger tap or a pen hold on a square shows its words";

const hl = (id, page, line, extra = {}) => ({ id, anchor: `page=${page}&selection=${line - 1},0,${line - 1},20`, color: "#ffd43b", text: `line ${line}`, at: 1, ...extra });

export async function run(page, h) {
	const saved = { version: 1, highlights: [hl("A", 2, 4), hl("B", 2, 6)] };
	await page.evaluate(([b, s]) => window.openReader(b, {}, s), [makePdf(), saved]);
	await h.wait(1200);
	const store = () => page.evaluate(() => window.reader.store.all().map((x) => ({ id: x.id, anchor: x.anchor, text: x.text, parent: x.parent ?? null, kind: x.kind ?? null, style: x.style ?? null })));
	const mid = (key) => page.evaluate((k) => { const r = window.reader.surface.rectsOf(k)[0]; return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, key);
	const press = (type, pts, up = true) => page.evaluate(([type, pts, up]) => {
		const opts = (p) => ({ bubbles: true, cancelable: true, pointerId: 9, pointerType: type, isPrimary: true, clientX: p.x, clientY: p.y, button: 0 });
		const el = document.elementFromPoint(pts[0].x, pts[0].y); if (!el) throw new Error("nothing at " + JSON.stringify(pts[0]) + " " + innerWidth + "x" + innerHeight);
		el.dispatchEvent(new PointerEvent("pointerdown", opts(pts[0])));
		for (const p of pts.slice(1)) window.dispatchEvent(new PointerEvent("pointermove", opts(p)));
		if (up) window.dispatchEvent(new PointerEvent("pointerup", opts(pts.at(-1))));
	}, [type, pts, up]);
	const along = (a, b, n = 10) => Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }));
	const button = (label) => page.evaluate((l) => [...document.querySelectorAll(".opc-reader-bar button")].find((b) => b.getAttribute("aria-label")?.startsWith(l))?.click(), label);
	const line = (n) => page.evaluate((n) => { const p = window.reader.surface.pages[1]; const spans = [...p.el.querySelectorAll(".opc-pdf-text span")].filter((s) => s.textContent.trim()); const s = spans[n]; const r = s.getBoundingClientRect(); return { text: s.textContent.trim(), l: r.left, r: r.right, top: r.top, bottom: r.bottom, mid: r.top + r.height / 2 }; }, n);
	await page.evaluate(() => window.reader.surface.goToPage(2));
	await h.wait(600);
	await button("Underliner");

	// 1. The pen a little under the line, and on past its end: the whole line.
	const l0 = await line(0);
	const under = l0.bottom + 2;
	await press("pen", along({ x: l0.l + 2, y: under }, { x: l0.r + 90, y: under }), false);
	await h.wait(80);
	const live = await page.evaluate(() => { const l = document.querySelector(".opc-reader-live"); const b = l?.querySelector(".opc-reader-live-box"); return l && b ? { under: l.classList.contains("is-underline"), bg: getComputedStyle(b).backgroundColor } : null; });
	if (!live) return "nothing shows the words while the underliner moves";
	if (live.under || /rgba\(0, 0, 0, 0\)|transparent/.test(live.bg)) return `while underlining the words are not shown highlighted: ${JSON.stringify(live)}`;
	await page.evaluate((p) => window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 9, pointerType: "pen", clientX: p.x, clientY: p.y })), { x: l0.r + 90, y: under });
	await h.wait(120);
	let list = (await store()).filter((x) => x.style === "underline");
	if (list.length !== 1 || list[0].text !== l0.text) return `under the line, past its end: ${JSON.stringify(list.map((x) => x.text))} (line "${l0.text}")`;

	// 2. Over the same line again (from its middle to past the next): one underline that grows.
	const l1 = await line(1);
	await press("pen", along({ x: (l0.l + l0.r) / 2, y: l0.mid }, { x: l1.r - 2, y: l1.mid }));
	await h.wait(120);
	list = (await store()).filter((x) => x.style === "underline");
	if (list.length !== 1) return `underlining over an underline made ${list.length} of them (they lie on each other)`;
	if (!list[0].text.includes(l0.text) || !list[0].text.includes(l1.text)) return `the grown underline: ${JSON.stringify(list[0].text)}`;
	await button("Undo the last");
	list = (await store()).filter((x) => x.style === "underline");
	if (list.length !== 1 || list[0].text !== l0.text) return `Undo after growing: ${JSON.stringify(list.map((x) => x.text))}`;
	const U = list[0].id;
	await button("Underliner");

	// 3. An arrow joins it: grey, and no line of its old color (a note's link) under it.
	await button("Arrows between");
	await h.wait(200);
	const A = await mid("A");
	const Um = await mid(U);
	await press("pen", along(A, Um));
	await h.wait(150);
	const grey = await page.evaluate((k) => { const d = document.querySelector(`.opc-reader-hl.is-underline[data-key="${k}"]`); if (!d) return null; d.classList.add("is-linked"); const c = getComputedStyle(d); return { arrowed: d.classList.contains("is-arrowed"), border: c.borderBottomColor, shadow: c.boxShadow, bg: c.backgroundColor }; }, U);
	if (!grey?.arrowed || !/140, 140, 140/.test(grey.border)) return `an arrowed underline is not grey: ${JSON.stringify(grey)}`;
	if (grey.shadow !== "none") return `an arrowed underline still shows a colored line under it: ${grey.shadow}`;

	// 4. Squares: a finger tap and a pen hold that wobbles show the mother's words.
	const B2 = await mid("B");
	const empty = { x: B2.x + 260, y: B2.y + 30 };
	await press("pen", along(B2, empty));
	await h.wait(150);
	if (!(await store()).some((x) => x.kind === "relay")) return "no square made";
	await press("touch", [empty]);
	await h.wait(100);
	let tip = await page.evaluate(() => document.querySelector(".opc-reader-square-tip")?.textContent ?? null);
	if (tip !== "line 6") return `a finger tap on a square: ${JSON.stringify(tip)}`;
	await page.evaluate(() => document.querySelector(".opc-reader-square-tip")?.remove());
	await press("pen", [empty, { x: empty.x + 6, y: empty.y + 5 }, { x: empty.x + 4, y: empty.y + 7 }]);
	await h.wait(100);
	tip = await page.evaluate(() => document.querySelector(".opc-reader-square-tip")?.textContent ?? null);
	if (tip !== "line 6") return `a pen held on a square (wobbling): ${JSON.stringify(tip)}`;
	if ((await store()).filter((x) => x.kind === "relay").length !== 1) return "a pen held on a square made another square";
	await page.screenshot({ path: "/tmp/reader-underline-fixes.png" });
}
