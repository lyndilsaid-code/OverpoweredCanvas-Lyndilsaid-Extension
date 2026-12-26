export const id = "smd-pen-text";
export const bug = "Enhanced Markdown (phase 7): pen strokes over words become marks tied to them (underline, box or circle, highlight, zig-zag divider), they follow the words after an edit and when lines wrap, a free stroke follows its word, the eraser and undo";
const note = ["# Title", "", "The quick brown fox jumps over the lazy dog and keeps running far away from here.", "", "Second paragraph here."].join("\n");
export async function run(page) {
	await page.evaluate((t) => window.openMd(t), note);
	await page.evaluate(() => {
		window.smd.fitWidth();
		window.smdSettings.tool = "pen";
	});
	// Where a word is on screen (client px), found in the paragraph's text.
	const word = (w, n = 0) =>
		page.evaluate(
			([w, n]) => {
				const body = [...document.querySelectorAll(".opc-smd-sheet .opc-smd-block .opc-smd-body")].find((b) => b.textContent.includes("quick brown"));
				const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
				for (let t = walker.nextNode(); t; t = walker.nextNode()) {
					let at = -1;
					for (let k = 0; k <= n; k++) at = t.data.indexOf(w, at + 1);
					if (at < 0) continue;
					const r = document.createRange();
					r.setStart(t, at);
					r.setEnd(t, at + w.length);
					const rs = [...r.getClientRects()];
					return rs.map((x) => ({ left: x.left, top: x.top, right: x.right, bottom: x.bottom }));
				}
				return [];
			},
			[w, n],
		);
	const stroke = (pts) =>
		page.evaluate((pts) => {
			const el = document.querySelector(".opc-smd");
			const fire = (type, p) => el.dispatchEvent(new PointerEvent(type, { pointerId: 21, pointerType: "pen", clientX: p.x, clientY: p.y, pressure: 0.5, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
			fire("pointerdown", pts[0]);
			for (const p of pts.slice(1)) fire("pointermove", p);
			fire("pointerup", pts[pts.length - 1]);
		}, pts);
	const marks = () => page.evaluate(() => window.smd.debugMarks());
	const base = await page.evaluate(() => {
		const r = document.querySelector(".opc-smd").getBoundingClientRect();
		return { left: r.left, top: r.top };
	});
	const line = (x0, x1, y) => Array.from({ length: 16 }, (_, i) => ({ x: x0 + ((x1 - x0) * i) / 15, y }));
	// 1. A line under "quick brown": an underline tied to those words.
	const q = (await word("quick"))[0];
	const b = (await word("brown"))[0];
	await stroke(line(q.left + 1, b.right - 1, q.bottom - 1));
	let m = await marks();
	if (m.length !== 1 || m[0].kind !== "underline" || m[0].q !== "quick brown") return `a line under two words did not make an underline: ${JSON.stringify(m.map((x) => [x.kind, x.q]))}`;
	if (await page.evaluate(() => window.smd.inkFile.strokes.length)) return "the underline was also kept as a free stroke";
	// 2. A loop round "fox": a box or a circle round it.
	const f = (await word("fox"))[0];
	const cx = (f.left + f.right) / 2;
	const cy = (f.top + f.bottom) / 2;
	const rx = (f.right - f.left) / 2 + 8;
	const ry = (f.bottom - f.top) / 2 + 6;
	await stroke(Array.from({ length: 33 }, (_, i) => ({ x: cx + Math.cos((i / 32) * Math.PI * 2) * rx, y: cy + Math.sin((i / 32) * Math.PI * 2) * ry })));
	m = await marks();
	const loop = m.find((x) => x.q === "fox");
	if (!loop || !["box", "ellipse"].includes(loop.kind)) return `a loop round a word did not make a box or circle: ${JSON.stringify(m.map((x) => [x.kind, x.q]))}`;
	// 3. A line through "lazy dog": an underline too (26 Dec: the pen never highlights).
	const l = (await word("lazy"))[0];
	const d = (await word("dog"))[0];
	await stroke(line(l.left + 1, d.right - 1, (l.top + l.bottom) / 2 + 1));
	m = await marks();
	if (!m.some((x) => x.kind === "underline" && x.q === "lazy dog")) return `a line through words did not underline them: ${JSON.stringify(m.map((x) => [x.kind, x.q]))}`;
	// 4. A zig-zag between "over" and "the": a divider after "over".
	const o = (await word("over"))[0];
	const gx = o.right + 3;
	await stroke(Array.from({ length: 12 }, (_, i) => ({ x: gx + (i % 2) * 4, y: o.top - 4 + i * ((o.bottom - o.top + 8) / 11) })));
	m = await marks();
	if (!m.some((x) => x.kind === "divider" && x.q === "over")) return `a zig-zag between words did not make a divider: ${JSON.stringify(m.map((x) => [x.kind, x.q]))}`;
	// 5. A free stroke by "running" remembers that word.
	const r = (await word("running"))[0];
	await stroke([{ x: r.left + 4, y: r.top - 6 }, { x: r.left + 10, y: r.top - 10 }, { x: r.left + 16, y: r.top - 6 }]);
	const free = await page.evaluate(() => window.smd.inkFile.strokes.map((s) => ({ id: s.id, w: s.w?.q })));
	if (free.length !== 1 || free[0].w !== "running") return `the free stroke did not remember its word: ${JSON.stringify(free)}`;
	const freeAt = await page.evaluate((id) => window.smd.debugStrokeAt(id), free[0].id);
	// 6. Words added at the start of the paragraph: every mark and the free stroke follow their words.
	await page.evaluate(async () => {
		const next = window.md.file.replace("The quick", "Today, as every morning, the quick");
		window.md.file = next;
		await window.smd.setText(next);
		await new Promise((res) => setTimeout(res, 150));
	});
	m = await marks();
	const q2 = (await word("quick"))[0];
	const under = m.find((x) => x.kind === "underline");
	if (!under || Math.abs(under.rects[0].x + base.left - q2.left) > 2 || Math.abs(under.rects[0].y + base.top - q2.top) > 2) return `the underline did not follow its words (${JSON.stringify(under?.rects[0])} vs ${JSON.stringify(q2)})`;
	const r2 = (await word("running"))[0];
	const freeAt2 = await page.evaluate((id) => window.smd.debugStrokeAt(id), free[0].id);
	const moved = { x: freeAt2.x - freeAt.x, y: freeAt2.y - freeAt.y };
	const wordMoved = { x: r2.left - r.left, y: r2.top - r.top };
	if (Math.abs(moved.x - wordMoved.x) > 2 || Math.abs(moved.y - wordMoved.y) > 2) return `the free stroke did not follow its word (moved ${JSON.stringify(moved)}, word ${JSON.stringify(wordMoved)})`;
	// 7. Bigger text: the underlined words wrap onto two lines and the underline with them.
	await page.evaluate(async () => {
		window.smdSettings.scale = 2.6;
		window.smd.refresh();
		await new Promise((res) => setTimeout(res, 200));
	});
	const qq = await word("quick brown");
	m = await marks();
	const u3 = m.find((x) => x.kind === "underline");
	if (qq.length >= 2 && u3.rects.length < 2) return "the underline did not wrap with its words";
	if (Math.abs(u3.rects[0].x + base.left - qq[0].left) > 3) return "the underline is not under its words after the text grew";
	// The free stroke grows with its word, round it (it keeps the same place against the word).
	const r3 = (await word("running"))[0];
	const freeAt3 = await page.evaluate((id) => window.smd.debugStrokeAt(id), free[0].id);
	const ratio = (r3.bottom - r3.top) / (r2.bottom - r2.top);
	const want = { x: (freeAt2.x + base.left - r2.left) * ratio, y: (freeAt2.y + base.top - r2.top) * ratio };
	const got = { x: freeAt3.x + base.left - r3.left, y: freeAt3.y + base.top - r3.top };
	if (ratio < 1.5 || Math.abs(got.x - want.x) > 3 || Math.abs(got.y - want.y) > 3) return `the free stroke did not grow with its word (ratio ${ratio.toFixed(2)}, at ${JSON.stringify(got)}, expected ${JSON.stringify(want)})`;
	await page.evaluate(async () => {
		window.smdSettings.scale = 1;
		window.smd.refresh();
		await new Promise((res) => setTimeout(res, 200));
	});
	// 8. The eraser over the circle takes it away; undo brings it back.
	const hl = (await marks()).find((x) => x.q === "fox").rects[0];
	await page.evaluate(() => (window.smdSettings.tool = "eraser"));
	await stroke([{ x: base.left + hl.x + hl.w / 2, y: base.top + hl.y + hl.h / 2 }, { x: base.left + hl.x + hl.w / 2 + 2, y: base.top + hl.y + hl.h / 2 }]);
	if ((await marks()).some((x) => x.q === "fox")) return "the eraser did not take the circle away";
	await page.evaluate(() => window.smd.undo());
	if (!(await marks()).some((x) => x.q === "fox")) return "undo did not bring the circle back";
	if (await page.evaluate(() => window.md.writes.length)) return "marks changed the note's text";
	return null;
}
