export const id = "space-model";
export const bug = "The grid as a 3D model (27 Dec): rooms open as you come near and shut again, the lid becomes the sign at the entrance; groups, courtyards and named groups; a tap on a shut room or its floor; a drag moves the ground; ground in light colors; presenting; idle draws nothing";

export async function run(page) {
	const spec = [{ id: "R", text: "Root", x: 0, y: 0, width: 260, height: 80 }];
	const edges = [];
	const add = (cid, up, more = {}) => (spec.push({ id: cid, text: `Card ${cid}`, x: 300, y: spec.length * 90, width: 260, height: 80, ...more }), edges.push({ id: `e-${cid}`, fromNode: up, toNode: cid }));
	for (const k of ["a", "b", "c", "d", "e", "f"]) add(k, "R");
	add("n", "R", { type: "group", label: "Named", x: 5000 });
	for (const k of ["n1", "n2"]) add(k, "n");
	for (const k of ["a1", "a2"]) add(k, "a");
	for (const k of ["e1", "e2", "e3"]) add(k, "e");
	for (const k of ["e1x", "e1y"]) add(k, "e1");
	const sub = { dir: "col", items: ["b", "c"], group: { id: "s1", color: "6", colorSet: true } };
	const layouts = { R: { rows: [[{ id: "g1", color: "4", colorSet: true, tree: { dir: "row", items: ["a", sub] } }, { id: "g2", color: "1", colorSet: true, card: "n", tree: { dir: "row", items: ["n1", "n2"] } }], [{ id: "x", tree: "d" }, { id: "y", tree: "e" }, { id: "z", tree: "f" }]] } };
	await page.addStyleTag({ content: "body{--background-primary:#fff;--text-normal:#222}" });
	const rest = async () => { await page.waitForTimeout(80); await page.waitForFunction(() => !window.space.fly && !window.space.frame, null, { timeout: 8000 }); };
	const open = (o = {}) => page.evaluate(([s, e, l, o]) => { window.space?.destroy(); window.rootData = { tocLayouts: l }; window.openSpace(s, e, null, { mode: "model", reading: false, ...o }); }, [spec, edges, layouts, o]);
	const now = () => page.evaluate(() => { const v = window.space; return { focus: v.focus, draws: v.draws, n: v.blocks.size, cam: v.cam, seen: [...v.seen].sort().join(), at: Object.fromEntries([...v.pos].map(([id, p]) => [id, { ...p, box: v.boxOf(id) }])) }; });
	const spot = (cid) => page.evaluate((cid) => { const v = window.space; const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); for (let y = r.top + 10; y < r.bottom - 10; y += 6) for (let x = r.left + 6; x < r.right - 6; x += 6) if (v.at(x, y) === cid && document.elementFromPoint(x, y)?.closest(".opc-3d-stage")) return [x + 1, y + 1]; return null; }, cid);
	const tap = async (cid) => { const p = await spot(cid); if (!p) throw new Error(`${cid} cannot be tapped`); await page.mouse.click(p[0], p[1]); await rest(); };

	await open();
	await rest();
	let s = await now();
	if (s.n !== spec.length) return `${s.n} cards of ${spec.length}`;
	if (s.seen !== "R") return `from afar only the first room is open, not ${s.seen}`;
	const levels = await page.evaluate(() => window.space.model.quarters.map((q) => `${q.level}${q.gate ? "n" : ""}`).join());
	if (levels !== "0,1,0n") return `groups, courtyard and named group: ${levels}`;
	// The floor is pale, not in the shade (it once came out black).
	const floor = await page.evaluate(() => { const v = window.space; const p = v.model.places.get("R"); const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); v.stale = true; v.draw(); const gl = v.gl.gl; const c = gl.canvas; const px = new Uint8Array(4); let best = 0; for (let y = 0.1; y < 0.95; y += 0.05) for (let x = 0.05; x < 0.95; x += 0.05) { const g = v.groundAt(r.left + r.width * x, r.top + r.height * y); if (!g || Math.abs(g.x - p.lot.x) > p.lot.w * 0.45 || Math.abs(g.z - p.lot.z) > p.lot.d * 0.45 || v.at(r.left + r.width * x, r.top + r.height * y)) continue; gl.readPixels(Math.round(c.width * x), Math.round(c.height * (1 - y)), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); best = Math.max(best, (px[0] + px[1] + px[2]) / 3); } return best; });
	if (floor < 190) return `the floor of a room is dark: ${floor}`;

	// Shut: a tap anywhere on the room is its card. It opens, and its card goes to the entrance.
	const lid = s.at.e;
	await tap("e");
	s = await now();
	if (s.focus !== "e" || !s.seen.split(",").includes("e")) return `a tap on a shut room should open it: ${s.focus}, ${s.seen}`;
	if (!(s.at.e.z < lid.z) || !(s.at.e.y > lid.y)) return "the lid did not go down to the entrance";
	if (!(s.at.e.z < s.at.e1.z)) return "the sign should be before the cards of its room";
	const { width: w, height: h } = await page.evaluate(() => { const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); return { width: r.width, height: r.height }; });
	for (const k of ["e", "e1", "e2", "e3"]) { const b = s.at[k].box; if (!b || b.l < -2 || b.r > w + 2 || b.t < -2 || b.b > h + 2) return `${k} is out of sight`; }
	const d0 = s.draws;
	await page.waitForTimeout(350);
	if ((await now()).draws !== d0) return "draws while idle";

	// The arrows never lie on the first card of the room.
	const cover = await page.evaluate(() => { const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); const b = window.space.boxOf("e1"); return [...document.querySelectorAll(".opc-3d-arrows button")].filter((x) => x.style.display !== "none").some((x) => { const q = x.getBoundingClientRect(); return q.bottom - r.top > b.t + 4 && q.right - r.left > b.l && q.left - r.left < b.r && q.top - r.top < b.b; }); });
	if (cover) return "the arrows cover the first card of the room";

	// From above again: the room shuts, its card is the lid once more.
	await page.click(".opc-3d-home");
	await rest();
	s = await now();
	if (s.seen !== "R") return `the rooms should shut from afar: ${s.seen}`;
	if (Math.hypot(s.at.e.x - lid.x, s.at.e.y - lid.y, s.at.e.z - lid.z) > 1) return "the lid is not back on its room";

	// Zoom on the pointer opens the room under it, then the one inside, with nothing touched.
	const p = await spot("e");
	await page.mouse.move(p[0] + 20, p[1] + 20);
	for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -200); await page.waitForTimeout(60); }
	await rest();
	s = await now();
	if (!s.seen.split(",").includes("e") || s.focus) return `zooming in should open the room: ${s.seen}, ${s.focus}`;

	// A drag moves the ground under the finger; the eye does not turn.
	await page.click(".opc-3d-home");
	await rest();
	const a = await now();
	await page.mouse.move(600, 760);
	await page.mouse.down();
	await page.mouse.move(660, 740, { steps: 4 });
	await page.mouse.up();
	await rest();
	s = await now();
	if (s.cam.yaw !== a.cam.yaw || Math.abs(s.at.d.box.l - a.at.d.box.l) < 25) return "a drag should move the model, not turn it";

	// Presenting: every card in reading order, near enough to read, facing up.
	await page.click(".opc-3d-home");
	await rest();
	await page.click(".opc-3d-present");
	await rest();
	const order = [];
	for (let i = 0; i < 5; i++) {
		if (i) { await page.click(".opc-3d-present-next"); await rest(); }
		s = await now();
		order.push(s.focus);
		const b = s.at[s.focus].box;
		if (b.r - b.l < w * 0.2 || b.l < 0 || b.r > w || b.t < 0 || b.b > h) return `${s.focus} is not shown near enough: ${JSON.stringify(b)}`;
	}
	if (order.join() !== "R,a,a1,a2,b") return `presented in the order ${order}`;
	await page.keyboard.press("Escape");

	// Straight from above.
	await page.click(".opc-3d-variant-model-above");
	await rest();
	s = await now();
	if (s.cam.pitch < 1.55) return `not seen from above: ${s.cam.pitch}`;

	// 28 Dec: the pad tilts it, two fingers side by side too, a turn goes all the way round, and the next flight keeps the tilt.
	await page.evaluate(() => { const v = window.space; if (!document.querySelector(".opc-3d-nav")) v.change({ nav: true }); });
	await page.click(".opc-3d-nav-lower");
	await rest();
	s = await now();
	if (s.cam.pitch > 1.4) return "the button did not tilt the view";
	await page.evaluate(() => {
		const el = document.querySelector(".opc-3d-stage");
		const ev = (type, id, x, y) => (type === "pointerdown" ? el : window).dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true }));
		ev("pointerdown", 91, 500, 300);
		ev("pointerdown", 92, 640, 310);
		for (let i = 1; i <= 12; i++) { ev("pointermove", 91, 500, 300 + i * 10); ev("pointermove", 92, 640, 310 + i * 10); }
		ev("pointerup", 91, 500, 420);
		ev("pointerup", 92, 640, 430);
	});
	await rest();
	const tilted = (await now()).cam;
	if (tilted.pitch < 1.55 || tilted.yaw !== s.cam.yaw) return `two fingers down should end straight above: ${tilted.pitch}`;
	for (let i = 0; i < 4; i++) { await page.click(".opc-3d-nav-left"); await rest(); }
	if (Math.abs((await now()).cam.yaw - tilted.yaw) < 3) return "the model does not turn all the way";
	await page.click(".opc-3d-nav-lower");
	await rest();
	const kept = (await now()).cam.pitch;
	await page.click(".opc-3d-home");
	await rest();
	s = await now();
	if (Math.abs(s.cam.pitch - kept) > 0.01) return "the tilt given by hand was not kept";

	// No holes: in each level the cells leave only the streets between them.
	const holes = await page.evaluate(() => { const m = window.space.model; const area = (id) => m.tiles.filter((t) => t.room === id).reduce((a, t) => a + t.lot.w * t.lot.d, 0); return ["e", "a"].map((id) => { const p = m.places.get(id); const sign = p.sign; return area(id) / (p.lot.w * (p.lot.z + p.lot.d / 2 - sign.pos.z - sign.half.z)); }); });
	return holes.every((k) => k > 0.5) ? "" : `the cells leave holes: ${holes}`;
}
