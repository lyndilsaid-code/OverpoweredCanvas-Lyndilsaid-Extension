export const id = "smd-word-marker";
export const bug = "Enhanced Markdown session 9 (23 Dec): the word marker marks the words it is drawn across (from the first to the last word, sized to the text, a heading's bigger), a tap marks one word, a half box drawn with the pen, syllable lines inside a box with each piece's own background, a background (highlighter yellow) for boxes, a tap on a mark and the lasso open a menu changing the line's color and the background apart";
const note = ["# Big title words", "", "The cardiovascular system pumps blood through the body every day.", "", "Second paragraph here."].join("\n");
export async function run(page) {
	const wait = (ms = 250) => page.waitForTimeout(ms);
	await page.evaluate((t) => window.openMd(t, { portals: false }), note);
	await page.evaluate(() => window.smd.fitWidth());
	const word = (w, n = 0) =>
		page.evaluate(
			([w, n]) => {
				for (const body of document.querySelectorAll(".opc-smd-sheet .opc-smd-block .opc-smd-body")) {
					const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
					for (let t = walker.nextNode(); t; t = walker.nextNode()) {
						let at = -1;
						for (let k = 0; k <= n; k++) at = t.data.indexOf(w, at + 1);
						if (at < 0) continue;
						const r = document.createRange();
						r.setStart(t, at);
						r.setEnd(t, at + w.length);
						const x = r.getClientRects()[0];
						return { left: x.left, top: x.top, right: x.right, bottom: x.bottom };
					}
				}
				return null;
			},
			[w, n],
		);
	const stroke = (pts, type = "pen") =>
		page.evaluate(
			([pts, type]) => {
				const el = document.querySelector(".opc-smd");
				const fire = (ev, p) => (document.elementFromPoint(p.x, p.y) ?? el).dispatchEvent(new PointerEvent(ev, { pointerId: 23, pointerType: type, clientX: p.x, clientY: p.y, pressure: 0.5, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: ev === "pointerup" ? 0 : 1 }));
				fire("pointerdown", pts[0]);
				for (const p of pts.slice(1)) fire("pointermove", p);
				fire("pointerup", pts[pts.length - 1]);
			},
			[pts, type],
		);
	const marks = () => page.evaluate(() => (window.smd.inkFile.marks ?? []).map((m) => ({ kind: m.kind, q: m.q, fill: m.fill ?? null, color: m.color, cuts: m.cuts ?? null, segs: m.segs ?? null, style: m.style ?? null })));
	const set = (patch) => page.evaluate((p) => Object.assign(window.smdSettings, p), patch);
	const click = (sel) =>
		page.evaluate((sel) => {
			const el = document.querySelector(sel);
			if (!el) return `nothing at ${sel}`;
			el.click();
			return "";
		}, sel);
	// 1. The marker drawn across words: an underline from the first word to the last, like a selection (even past the words' middle).
	await set({ tool: "marker", markKind: "underline", markFill: "none", penColor: "#1971c2" });
	await page.evaluate(() => window.smd.renderBar());
	const a = await word("cardiovascular");
	const b = await word("pumps");
	const y = (a.top + a.bottom) / 2;
	await stroke(Array.from({ length: 12 }, (_, i) => ({ x: a.left + 6 + ((b.right - 6 - a.left - 6) * i) / 11, y })));
	await wait();
	let m = await marks();
	if (m.length !== 1 || m[0].kind !== "underline" || m[0].q !== "cardiovascular system pumps") return `the marker did not underline the words it went across: ${JSON.stringify(m)}`;
	if (await page.evaluate(() => window.smd.inkFile.strokes.length)) return "the marker also left a free stroke";
	// 2. A tap on a word marks it: a box with the highlighter yellow behind (a heading's box is bigger than a paragraph's).
	await set({ markKind: "box", markFill: "yellow", boxStyle: "dashed" });
	const big = await word("title");
	await stroke([{ x: (big.left + big.right) / 2, y: (big.top + big.bottom) / 2 }]);
	const body = await word("blood");
	await stroke([{ x: (body.left + body.right) / 2, y: (body.top + body.bottom) / 2 }]);
	await wait();
	m = await marks();
	const tBox = m.find((x) => x.q === "title");
	const bBox = m.find((x) => x.q === "blood");
	if (!tBox || !bBox || tBox.kind !== "box" || tBox.fill !== "#ffd43b" || tBox.style !== "dashed") return `a tap did not box one word with the yellow background and the chosen border: ${JSON.stringify(m)}`;
	const hs = await page.evaluate(() => window.smd.debugMarks().map((x) => ({ q: x.q, h: x.rects[0]?.h ?? 0 })));
	const hT = hs.find((x) => x.q === "title")?.h ?? 0;
	const hB = hs.find((x) => x.q === "blood")?.h ?? 0;
	if (!(hT > hB * 1.3)) return `the heading's box does not follow its bigger text: ${hT} vs ${hB}`;
	// 3. Syllable lines: with the pen, a stroke up and down inside the box splits it.
	await set({ tool: "pen", smartPen: true, smartDivider: true });
	const bl = await word("blood");
	const midX = bl.left + (bl.right - bl.left) * 0.4;
	await stroke(Array.from({ length: 8 }, (_, i) => ({ x: midX, y: bl.top - 3 + ((bl.bottom - bl.top + 6) * i) / 7 })));
	await wait();
	m = await marks();
	const cut = m.find((x) => x.q === "blood");
	if (!cut?.cuts || cut.cuts.length !== 1 || cut.cuts[0] < 1 || cut.cuts[0] > 4) return `a stroke inside the box did not add a syllable line: ${JSON.stringify(cut)}`;
	if (m.length !== 3) return `the stroke made another mark instead: ${JSON.stringify(m)}`;
	// 4. A half box drawn with the pen over a word (up, across above it, down).
	const ev = await word("every");
	const hx0 = ev.left - 4;
	const hx1 = ev.right + 4;
	const top = ev.top - 5;
	const bot = ev.bottom - 2;
	const half = [
		...Array.from({ length: 5 }, (_, i) => ({ x: hx0, y: bot - ((bot - top) * i) / 4 })),
		...Array.from({ length: 8 }, (_, i) => ({ x: hx0 + ((hx1 - hx0) * (i + 1)) / 8, y: top })),
		...Array.from({ length: 5 }, (_, i) => ({ x: hx1, y: top + ((bot - top) * (i + 1)) / 5 })),
	];
	await stroke(half);
	await wait();
	m = await marks();
	if (!m.some((x) => x.kind === "halfbox" && x.q === "every")) return `a half box drawn with the pen was not recognized: ${JSON.stringify(m)}`;
	// 5. A tap on the box with the marker opens its menu: a piece's own background, then the line's color and the background apart.
	await set({ tool: "marker" });
	await page.evaluate(() => window.smd.renderBar());
	const bl2 = await word("blood");
	await stroke([{ x: bl2.right - 3, y: (bl2.top + bl2.bottom) / 2 }]);
	await wait(150);
	if (!(await page.evaluate(() => !!document.querySelector(".opc-smd-mark-menu")))) return "a tap on a mark did not open its menu";
	let err = await click('.opc-smd-mark-menu .opc-smd-mark-piece .opc-smd-dot[data-color="#74c0fc"]');
	if (err) return `no background for the piece in the menu (${err})`;
	err = await click('.opc-smd-mark-menu .opc-smd-mark-line .opc-smd-dot[data-color="#2f9e44"]');
	if (err) return err;
	err = await click('.opc-smd-mark-menu .opc-smd-mark-fill .opc-smd-dot[data-color="#f783ac"]');
	if (err) return err;
	await wait(150);
	m = await marks();
	const after = m.find((x) => x.q === "blood");
	if (!after || after.color !== "#2f9e44" || after.fill !== "#f783ac" || after.segs?.[1] !== "#74c0fc" || after.segs?.[0]) return `the menu did not change the line, the background and the piece apart: ${JSON.stringify(after)}`;
	if (m.find((x) => x.q === "title")?.color === "#2f9e44") return "the menu changed a mark that was not tapped";
	await page.mouse.click(5, 5);
	await wait(100);
	// 6. The lasso picks several marks: one menu changes all their line colors.
	await set({ tool: "select" });
	const sheet = await page.evaluate(() => {
		const r = document.querySelector(".opc-smd-sheet").getBoundingClientRect();
		return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
	});
	const para = await word("cardiovascular");
	const ring = [
		{ x: sheet.left + 4, y: sheet.top + 4 },
		{ x: sheet.right - 4, y: sheet.top + 4 },
		{ x: sheet.right - 4, y: para.bottom + 30 },
		{ x: sheet.left + 4, y: para.bottom + 30 },
		{ x: sheet.left + 4, y: sheet.top + 6 },
	];
	const ringPts = ring.flatMap((p, i) => (i ? Array.from({ length: 6 }, (_, k) => ({ x: ring[i - 1].x + ((p.x - ring[i - 1].x) * (k + 1)) / 6, y: ring[i - 1].y + ((p.y - ring[i - 1].y) * (k + 1)) / 6 })) : [p]));
	await stroke(ringPts, "mouse");
	await wait(200);
	const picked = await page.evaluate(() => window.smd.pickedMarks.length);
	if (picked < 4) return `the lasso did not pick the marks inside it: ${picked}`;
	err = await click('.opc-smd-mark-menu .opc-smd-mark-line .opc-smd-dot[data-color="#e03131"]');
	if (err) return `the lasso did not open the marks' menu (${err})`;
	await wait(150);
	m = await marks();
	if (m.some((x) => x.color !== "#e03131")) return `the lasso's menu did not recolor every picked mark: ${JSON.stringify(m.map((x) => [x.q, x.color]))}`;
	if (m.find((x) => x.q === "blood")?.fill !== "#f783ac") return "changing the line's color changed the background too";
	// 7. Remove from the menu, and undo brings it back.
	err = await click(".opc-smd-mark-menu .opc-smd-mark-remove");
	if (err) return err;
	await wait(150);
	if ((await marks()).length) return "Remove did not take the picked marks away";
	await page.evaluate(() => window.smd.undo());
	await wait(150);
	const back = await marks();
	if (back.length !== 4) return `undo did not bring the marks back: ${JSON.stringify(back)}`;
	return "";
}
