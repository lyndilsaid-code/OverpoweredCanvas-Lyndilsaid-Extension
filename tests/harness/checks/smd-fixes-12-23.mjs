export const id = "smd-fixes-12-23";
export const bug = "Enhanced Markdown fixes (23 Dec): windows stay on screen, move by a grip and resize from a corner, long choices wrap; the zoom shows a line as a title; an empty annotation opens ready to type (and has a write button); the index keeps the headings' colors; a justify button on the bar; arrows from each column's end to the next and back; a box stops at an underline; mark backgrounds go under the words; a finger tap on a mark with the pen opens its menu; drawn rectangles are boxes";
const note = ["# Title", "", "## Cardio", "", "- Hypertension risk is high", "\t- Causes", "\t\t- Salt", "\t- Care", "- Failure", "\t- Signs", "", ...Array.from({ length: 40 }, (_, k) => `Paragraph ${k} with enough words to fill the columns of the page nicely and more.`).join("\n\n").split("\n")].join("\n");
export async function run(page) {
	const wait = (ms = 300) => page.waitForTimeout(ms);
	await page.evaluate((t) => window.openMd(t, { portals: false }), note);
	await page.evaluate(() => window.smd.fitWidth());
	await wait(300);
	const click = (sel) => page.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return `nothing at ${sel}`; el.click(); return ""; }, sel);
	const set = (patch) => page.evaluate((p) => Object.assign(window.smdSettings, p), patch);
	const idx = (body) => page.evaluate((b) => window.smd.blocks.findIndex((x) => x.body === b), body);

	// 1. A window near the right edge stays inside the view, with a grip and a corner that work.
	let err = await click(".opc-smd-bar .opc-smd-page-button");
	if (err) return err;
	await wait(120);
	const box = () => page.evaluate(() => { const p = document.querySelector(".opc-smd-pop"); const v = document.querySelector(".opc-smd").getBoundingClientRect(); if (!p) return null; const r = p.getBoundingClientRect(); return { l: r.left - v.left, t: r.top - v.top, r: r.right - v.left, b: r.bottom - v.top, w: r.width, h: r.height, vw: v.width, vh: v.height, grip: !!p.querySelector(".opc-smd-pop-grip"), corner: !!p.querySelector(".opc-smd-pop-corner"), over: [...p.querySelectorAll(".opc-smd-choice")].filter((b) => b.scrollWidth > b.clientWidth + 2).length }; });
	let b = await box();
	if (!b) return "the page window did not open";
	if (b.l < 0 || b.t < 0 || b.r > b.vw + 1 || b.b > b.vh + 1) return `the window goes past the view's edge: ${JSON.stringify(b)}`;
	if (!b.grip || !b.corner) return "the window has no grip or no corner";
	if (b.over) return `${b.over} choices run out of the window`;
	const grip = await page.evaluate(() => { const r = document.querySelector(".opc-smd-pop .opc-smd-pop-grip").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
	await page.mouse.move(grip.x, grip.y);
	await page.mouse.down();
	await page.mouse.move(grip.x - 120, grip.y + 30, { steps: 5 });
	await page.mouse.up();
	const b2 = await box();
	if (!b2 || Math.abs(b2.l - (b.l - 120)) > 3 || Math.abs(b2.t - Math.min(b.t + 30, b.vh - 8 - b.h)) > 3) return `dragging the grip did not move the window: ${JSON.stringify([b, b2])}`;
	const corner = await page.evaluate(() => { const r = document.querySelector(".opc-smd-pop .opc-smd-pop-corner").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
	const hitC = await page.evaluate((c) => document.elementFromPoint(c.x, c.y)?.className ?? null, corner);
	if (hitC !== "opc-smd-pop-corner") return `the corner is covered: ${hitC} at ${JSON.stringify(corner)}`;
	await page.mouse.move(corner.x, corner.y);
	await page.mouse.down();
	await page.mouse.move(corner.x + 60, corner.y - 80, { steps: 5 });
	await page.mouse.up();
	const b3 = await box();
	if (!b3 || Math.abs(b3.w - (b2.w + 60)) > 4) return `the corner did not resize the window: ${JSON.stringify([b2, b3])}`;
	await page.mouse.click(5, 300);
	await wait(80);

	// 2. The index keeps the headings' colors.
	await page.addStyleTag({ content: ".opc-smd-block h2 { color: rgb(200, 30, 30); }" });
	err = await click(".opc-smd-bar .opc-smd-toc-button, .opc-smd-bar [aria-label^='General index']");
	if (err) return err;
	await wait(120);
	const tocColor = await page.evaluate(() => [...document.querySelectorAll(".opc-smd-toc-row .opc-smd-toc-name")].find((x) => x.textContent === "Cardio")?.style.color ?? null);
	if (tocColor !== "rgb(200, 30, 30)") return `the index does not keep the heading's color: ${tocColor}`;
	await page.mouse.click(5, 300);

	// 3. Justify on the bar.
	err = await click(".opc-smd-bar .opc-smd-justify-button");
	if (err) return err;
	await wait(150);
	if (!(await page.evaluate(() => document.querySelector(".opc-smd").classList.contains("is-justified")))) return "the justify button did not justify the text";
	await click(".opc-smd-bar .opc-smd-justify-button");

	// 4. Zoom as a title: the line looks like a level 1 heading, its children start the outline.
	const hyper = await idx("Hypertension risk is high");
	const size0 = await page.evaluate((i) => parseFloat(getComputedStyle(window.smd.views[i].body).fontSize), hyper);
	await page.evaluate(() => window.smd.setLook({ zoomMode: "title" }));
	await page.evaluate((i) => window.smd.zoomTo(i), hyper);
	await wait(400);
	const z = await page.evaluate((i) => { const v = window.smd.views; return { h: v[i].el.dataset.zoomH ?? null, size: parseFloat(getComputedStyle(v[i].body).fontSize), child: v[i + 1].el.style.getPropertyValue("--opc-smd-depth"), mode: !!document.querySelector(".opc-smd-bar .opc-smd-zoom-mode") }; }, hyper);
	if (z.h !== "1" || !(z.size > size0 * 1.4) || z.child !== "0") return `zoom as a title: ${JSON.stringify(z)} (text was ${size0}px)`;
	if (!z.mode) return "no button to choose how the zoom shows the line";
	await page.evaluate(() => window.smd.zoomTo(null));
	await page.evaluate(() => window.smd.setLook({ zoomMode: "alone" }));
	await wait(200);

	// 5. Column arrows: two columns, an arrow at the end of the first goes to the second's start.
	await page.evaluate(() => window.smd.setLayout({ columns: 2 }));
	await wait(500);
	const hops = await page.evaluate(() => document.querySelectorAll(".opc-smd-col-hop.is-next").length);
	if (!hops) return "no arrow at the end of the columns";
	await set({ colAnim: false });
	// From the end of the first column (scrolled there), the arrow goes up to the second's start.
	await page.evaluate(() => { const s = window.smd; const b = document.querySelector(".opc-smd-col-hop.is-next").getBoundingClientRect(); const v = document.querySelector(".opc-smd").getBoundingClientRect(); s.cam = { ...s.cam, y: s.cam.y + (b.top - v.top - v.height + 80) / s.cam.z }; s.place(); });
	await wait(80);
	const cam0 = await page.evaluate(() => ({ ...window.smd.cam }));
	await page.evaluate(() => document.querySelector(".opc-smd-col-hop.is-next").click());
	await wait(100);
	const cam1 = await page.evaluate(() => ({ ...window.smd.cam }));
	const top = await page.evaluate(() => { const s = window.smd; const hop = document.querySelector(".opc-smd-col-hop.is-prev").getBoundingClientRect(); const v = document.querySelector(".opc-smd").getBoundingClientRect(); return hop.top - v.top; });
	if (!(cam1.y < cam0.y - 50) || top < 0 || top > 120) return `the column arrow did not bring the next column's start into view: ${JSON.stringify([cam0, cam1, top])}`;
	await page.evaluate(() => document.querySelector(".opc-smd-col-hop.is-prev").click());
	await wait(100);
	const cam2 = await page.evaluate(() => ({ ...window.smd.cam }));
	if (Math.abs(cam2.y - cam1.y) < 10) return "the arrow back did not move the view";
	await set({ colAnim: true });
	await page.evaluate(() => window.smd.setLayout({ columns: 1 }));
	await wait(400);

	// 6. A box over underlined words stops at the underline; backgrounds are drawn under the words.
	await set({ tool: "marker", markKind: "underline", markFill: "none" });
	await page.evaluate(() => window.smd.renderBar());
	const word = (w) => page.evaluate((w) => { for (const body of document.querySelectorAll(".opc-smd-sheet .opc-smd-block .opc-smd-body")) { const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT); for (let t = walker.nextNode(); t; t = walker.nextNode()) { const at = t.data.indexOf(w); if (at < 0) continue; const r = document.createRange(); r.setStart(t, at); r.setEnd(t, at + w.length); const x = r.getClientRects()[0]; return { left: x.left, top: x.top, right: x.right, bottom: x.bottom }; } } return null; }, w);
	const stroke = (pts, type = "pen") => page.evaluate(([pts, type]) => { const el = document.querySelector(".opc-smd"); const fire = (ev, p) => (document.elementFromPoint(p.x, p.y) ?? el).dispatchEvent(new PointerEvent(ev, { pointerId: 23, pointerType: type, clientX: p.x, clientY: p.y, pressure: 0.5, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: ev === "pointerup" ? 0 : 1 })); fire("pointerdown", pts[0]); for (const p of pts.slice(1)) fire("pointermove", p); fire("pointerup", pts[pts.length - 1]); }, [pts, type]);
	const w1 = await word("risk");
	await stroke([{ x: (w1.left + w1.right) / 2, y: (w1.top + w1.bottom) / 2 }]);
	// A box with a background on the same word (as the marker makes it).
	await page.evaluate(() => { const s = window.smd; const u = s.inkFile.marks[0]; s.inkFile.marks = [...s.inkFile.marks, { ...u, id: "tbox", kind: "box", style: "sharp", fill: "#ffd43b" }]; s.measureMarks(); s.draw(); });
	await wait(200);
	const drawn = await page.evaluate(() => window.smd.debugMarks().map((m) => ({ kind: m.kind, rect: m.rects[0] })));
	if (drawn.length !== 2) return `two marks expected: ${JSON.stringify(drawn)}`;
	const under = await page.evaluate(() => { const c = document.querySelector(".opc-smd-ink-under"); return c ? getComputedStyle(c).mixBlendMode : null; });
	if (under !== "multiply" && under !== "screen") return `mark backgrounds are not drawn under the words: ${under}`;
	// The box's bottom (sampled on the ink canvas) is not below the underline.
	const below = await page.evaluate((w) => {
		const c = document.querySelector(".opc-smd-ink:not(.opc-smd-ink-under)");
		const r = c.getBoundingClientRect();
		const k = c.width / r.width;
		const g = c.getContext("2d");
		// Under the word's left edge: how far down the box's side goes, against the underline's row.
		const x = Math.round((w.left - 3 - r.left) * k);
		let last = -1;
		for (let y = Math.round((w.top - r.top) * k); y < Math.round((w.bottom + 20 - r.top) * k); y++) if (g.getImageData(x, y, 1, 1).data[3] > 100) last = y;
		let line = -1;
		const mx = Math.round(((w.left + w.right) / 2 - r.left) * k);
		for (let y = Math.round((w.top - r.top) * k); y < Math.round((w.bottom + 20 - r.top) * k); y++) if (g.getImageData(mx, y, 1, 1).data[3] > 100) line = y;
		return { side: last / k, line: line / k };
	}, w1);
	if (below.side > below.line + 2.5) return `the box goes on below the underline: ${JSON.stringify(below)}`;
	// 7. With the pen, a finger tap on a mark opens its menu.
	await set({ tool: "pen" });
	await page.evaluate(() => window.smd.renderBar());
	// (Sooner after the pen, a touch may be the writing hand.)
	await wait(300);
	await stroke([{ x: (w1.left + w1.right) / 2, y: (w1.top + w1.bottom) / 2 }], "touch");
	await wait(150);
	if (!(await page.evaluate(() => !!document.querySelector(".opc-smd-mark-menu")))) return "a finger tap on a mark with the pen did not open its menu";
	await page.mouse.click(5, 300);
	await page.screenshot({ path: "/tmp/smd-fixes.png" });

	// 8. An empty annotation opens ready to type, and has a write button.
	await set({ tool: "eraser" });
	await page.evaluate((i) => window.smd.startEdit(i), hyper);
	await wait(150);
	await page.evaluate(() => { const ta = document.querySelector(".opc-smd-editor"); const at = ta.value.indexOf("high"); ta.setSelectionRange(at, at + 4); ta.dispatchEvent(new Event("select")); });
	err = await click(".opc-smd-bar .opc-smd-note-button");
	if (err) return err;
	await wait(600);
	const pane = await page.evaluate(() => ({ editor: !!document.querySelector(".opc-smd-note-pane .opc-smd-editor"), write: !!document.querySelector(".opc-smd-note-pane .opc-smd-note-write") }));
	if (!pane.write) return "the annotation has no write button";
	if (!pane.editor) return `an empty annotation does not open ready to type: ${await page.evaluate(() => JSON.stringify({ ed: !!window.smd.notePane?.surface.editor, tas: document.querySelectorAll("textarea").length, body: JSON.stringify(window.md.file.slice(-60)) }))}`;
}
