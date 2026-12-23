export const id = "space-3d";
export const bug = "3D view (23 Dec, session 15): every card in space with the first card on top; nothing is drawn while idle; a drag turns the map; a tap flies to a card (it comes to the middle, its branch stays bright, the others dim, the path shows on the bar) and Up goes back one level; zoomed far out the cards become colored chips; the sphere puts the first card in the middle; the auto spin runs only while on; a second tap shows the card on the board; Esc closes";
const card = (id, text, x, y) => ({ id, text, x, y, width: 200, height: 60 });
export async function run(page) {
	const wait = (ms = 300) => page.waitForTimeout(ms);
	const kids = ["Valves", "Rhythm", "Vessels", "Muscle"];
	const spec = [card("R", "Heart", 0, 0)];
	const edges = [];
	kids.forEach((k, i) => {
		spec.push(card(`k${i}`, k, 300, i * 100));
		edges.push({ id: `e${i}`, fromNode: "R", toNode: `k${i}` });
		for (let j = 0; j < 3; j++) {
			spec.push(card(`k${i}-${j}`, `${k} ${j + 1}`, 600, i * 100 + j * 30));
			edges.push({ id: `e${i}-${j}`, fromNode: `k${i}`, toNode: `k${i}-${j}` });
		}
	});
	await page.evaluate(([s, e]) => window.openSpace(s, e), [spec, edges]);
	await wait(700);
	const box = (id) =>
		page.evaluate((id) => {
			const el = document.querySelector(`.opc-3d-card[data-id="${id}"]`);
			if (!el || el.style.display === "none") return null;
			const r = el.getBoundingClientRect();
			return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, far: el.classList.contains("is-far"), dim: el.classList.contains("is-dim") };
		}, id);
	const n = await page.evaluate(() => document.querySelectorAll(".opc-3d-card").length);
	if (n !== spec.length) return `${n} cards in space for ${spec.length} on the board`;
	const r0 = await box("R");
	const k0 = await box("k0");
	const leaf = await box("k0-0");
	if (!r0 || !k0 || !leaf || !(r0.y < k0.y && k0.y < leaf.y)) return `the first card should be on top, then its children, then theirs: ${JSON.stringify({ r0, k0, leaf })}`;
	// Idle: nothing drawn.
	let d0 = await page.evaluate(() => window.space.draws);
	await wait(1000);
	let d1 = await page.evaluate(() => window.space.draws);
	if (d1 !== d0) return `the view draws while idle (${d1 - d0} frames in 1 s)`;
	// A drag turns the map.
	const stage = await page.evaluate(() => { const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height - 40 }; });
	const yaw0 = await page.evaluate(() => window.space.cam.yaw);
	const before = await box("k1");
	await page.mouse.move(stage.x, stage.y);
	await page.mouse.down();
	await page.mouse.move(stage.x + 150, stage.y, { steps: 8 });
	await page.mouse.up();
	await wait();
	const after = await box("k1");
	const yaw1 = await page.evaluate(() => window.space.cam.yaw);
	if (Math.abs(yaw1 - yaw0) < 0.3 || !after || Math.abs(after.x - before.x) < 10) return `a drag did not turn the map: yaw ${yaw0} -> ${yaw1}`;
	if ((await page.evaluate(() => window.space.focus)) !== null) return "a drag should not pick a card";
	// A tap flies to a card.
	const k2 = await box("k2");
	await page.mouse.click(k2.x, k2.y);
	await wait(900);
	const f = await page.evaluate(() => ({ focus: window.space.focus, path: document.querySelector(".opc-3d-path").textContent, mid: (() => { const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })() }));
	if (f.focus !== "k2") return `a tap did not go to the card: ${f.focus}`;
	if (!f.path.includes("Heart") || !f.path.includes("Vessels")) return `the bar does not show the path: ${f.path}`;
	const k2b = await box("k2");
	if (!k2b || Math.abs(k2b.x - f.mid.x) > f.mid.w * 0.15) return `the tapped card is not in the middle: ${JSON.stringify(k2b)} vs ${JSON.stringify(f.mid)}`;
	const kid = await box("k2-1");
	const other = await box("k0");
	if (!kid || kid.dim) return "the tapped card's branch should stay bright";
	if (other && !other.dim) return "other branches should be dimmed";
	// Its children's circle in front of the others (largest scale among siblings: the first child faces us).
	await page.click(".opc-3d-up");
	await wait(900);
	if ((await page.evaluate(() => window.space.focus)) !== "R") return "Up did not go to the mother";
	// Zoomed far out: chips.
	await page.evaluate(() => { for (let i = 0; i < 12; i++) document.querySelector(".opc-3d-zoom-out").click(); });
	await wait();
	const chips = await page.evaluate(() => [...document.querySelectorAll(".opc-3d-card")].filter((c) => c.style.display !== "none" && c.classList.contains("is-far")).length);
	if (chips < spec.length - 2) return `zoomed far out, cards should be chips: ${chips}`;
	// Sphere: the first card in the middle of the others.
	await page.evaluate(() => { window.spaceOpts.layout = "sphere"; window.space.home(false); });
	await wait();
	const sr = await box("R");
	const sides = await Promise.all(["k0", "k1", "k2", "k3"].map(box));
	const xs = sides.filter(Boolean).map((b) => b.x);
	if (!sr || !(Math.min(...xs) < sr.x && sr.x < Math.max(...xs))) return `on the sphere the first card should be in the middle: ${JSON.stringify({ sr, xs })}`;
	// Auto spin: runs while on, stops when off.
	await page.click(".opc-3d-spin");
	d0 = await page.evaluate(() => window.space.draws);
	await wait(600);
	d1 = await page.evaluate(() => window.space.draws);
	if (d1 - d0 < 10) return `the auto spin does not turn the map (${d1 - d0} frames)`;
	await page.click(".opc-3d-spin");
	await wait(200);
	d0 = await page.evaluate(() => window.space.draws);
	await wait(600);
	d1 = await page.evaluate(() => window.space.draws);
	if (d1 !== d0) return `the auto spin goes on once off (${d1 - d0} frames)`;
	// Second tap on a card: shown on the board (view closed, card selected).
	await page.evaluate(() => window.space.home(false));
	await wait();
	const k1 = await box("k1");
	await page.mouse.click(k1.x, k1.y);
	await wait(80);
	await page.mouse.click(k1.x, k1.y);
	await wait(300);
	const closed = await page.evaluate(() => ({ gone: !document.querySelector(".opc-3d"), closed: !!window.spaceClosed, sel: [...window.space.canvas.selection].map((n) => n.id) }));
	if (!closed.gone || !closed.closed || closed.sel.join() !== "k1") return `a second tap should show the card on the board: ${JSON.stringify(closed)}`;
	// Esc closes.
	await page.evaluate(([s, e]) => window.openSpace(s, e), [spec, edges]);
	await wait(400);
	await page.keyboard.press("Escape");
	await wait(200);
	if (await page.evaluate(() => !!document.querySelector(".opc-3d"))) return "Esc did not close the 3D view";
}
