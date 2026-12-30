export const id = "space-steps";
export const bug = "The indented table in 3D (29 Dec): every card on a building as long as those of all its children, which stand beside it one step lower; a tap on a card or on its building goes down to that level with mother and children in view, Backspace goes up; drag moves, Shift turns; opened from the table's own bar";

export async function run(page, h) {
	for (const fit of [false, true]) {
		const out = await one(page, h, fit);
		if (out) return `${fit ? "children fitted" : "own sizes"}: ${out}`;
	}
	return null;
}

async function one(page, h, fit) {
	const spec = [{ id: "R", text: "Root", x: 0, y: 0, width: 260, height: 80 }];
	const edges = [];
	const add = (cid, up) => (spec.push({ id: cid, text: `Card ${cid}`, x: 300, y: spec.length * 90, width: 260, height: 80 }), edges.push({ id: `e-${cid}`, fromNode: up, toNode: cid }));
	for (const k of ["a", "b", "c"]) add(k, "R");
	for (const k of ["a1", "a2", "a3"]) add(k, "a");
	for (const k of ["b1", "b2"]) add(k, "b");
	for (const k of ["x", "y"]) add(k, "a1");
	await page.addStyleTag({ content: "body{--background-primary:#fff;--text-normal:#222}" });
	const rest = async () => { await page.waitForTimeout(fit ? 420 : 80); await page.waitForFunction(() => !window.space.fly && !window.space.frame, null, { timeout: 8000 }); };
	await page.evaluate(([s, e, f]) => window.openSpace(s, e, null, { mode: "steps", reading: false, stepsFit: f }), [spec, edges, fit]);
	await rest();
	const now = () => page.evaluate(() => { const v = window.space; return { focus: v.focus, draws: v.draws, n: v.blocks.size, cam: { ...v.cam }, tilt: v.tilt, at: Object.fromEntries([...v.pos].map(([id, p]) => [id, { ...p, box: v.boxOf(id), lot: v.steps.places.get(id).lot }])) }; });
	const { w, h: high, l, t } = await page.evaluate(() => { const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); return { w: r.width, h: r.height, l: r.left, t: r.top }; });
	const click = async (cid) => { const s = await now(); const b = s.at[cid].box; await page.mouse.click(l + (b.l + b.r) / 2, t + (b.t + b.b) / 2); await rest(); };
	const inView = (s, ids) => ids.find((k) => { const b = s.at[k].box; return !b || b.l < -2 || b.r > w + 2 || b.t < -2 || b.b > high + 2; });
	let s = await now();
	if (s.n !== spec.length) return `${s.n} cards of ${spec.length}`;
	if (!(s.at.R.y < s.at.a.y && s.at.a.y < s.at.a1.y && s.at.a1.y < s.at.x.y)) return "a level is not lower than the one before";
	if (Math.abs(s.at.R.lot.d - (s.at.c.lot.z + s.at.c.lot.d / 2 - (s.at.a.lot.z - s.at.a.lot.d / 2))) > 1) return "the first building is not as long as its children's";
	await click("a");
	s = await now();
	if (s.focus !== "a") return `a tap on a card goes to ${s.focus}`;
	let out = inView(s, ["R", "a", "a1", "a2", "a3"]);
	if (out) return `${out} is out of view beside a`;
	// The wall of a building, away from its card.
	const wall = fit ? null : await page.evaluate(() => { const v = window.space; const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); const real = v.focusOn; let got = null; v.focusOn = (id) => (got = id); try { for (let y = r.top + 20; y < r.bottom - 160; y += 8) for (let x = r.left + 20; x < r.right - 220; x += 8) { got = null; if (v.at(x, y)) continue; v.stepTo(x, y); if (got === "a1") return [x, y]; } return null; } finally { v.focusOn = real; } });
	if (!wall && !fit) return "no part of a1's building can be tapped";
	if (fit) await click("a1");
	else await page.mouse.click(wall[0], wall[1]);
	await rest();
	s = await now();
	if (s.focus !== "a1") return `a tap on a building goes to ${s.focus}`;
	out = inView(s, ["a", "a1", "x", "y"]);
	if (out) return `${out} is out of view beside a1`;
	const draws = s.draws;
	await page.waitForTimeout(350);
	if ((await now()).draws !== draws) return "draws while idle";
	await page.keyboard.press("Backspace");
	await rest();
	if ((await now()).focus !== "a") return "Backspace did not go up a level";

	// One drag moves, keeping the turn; the point under the pointer stays under it.
	s = await now();
	const start = s.at.a.box;
	const from = [l + (start.l + start.r) / 2, t + (start.t + start.b) / 2];
	await page.mouse.move(...from);
	await page.mouse.down();
	await page.mouse.move(from[0] + 60, from[1] - 50, { steps: 5 });
	await page.mouse.up();
	await rest();
	s = await now();
	if (Math.abs(s.cam.yaw - 0.2) > 0.01) return `a drag turned the view: ${s.cam.yaw}`;
	const dx = (s.at.a.box.l + s.at.a.box.r - start.l - start.r) / 2;
	if (Math.abs(dx - 60) > 12) return `the card looked at moved ${Math.round(dx)} px with a drag of 60`;
	await page.keyboard.down("Shift");
	await page.mouse.move(...from);
	await page.mouse.down();
	await page.mouse.move(from[0] + 80, from[1], { steps: 5 });
	await page.mouse.up();
	await page.keyboard.up("Shift");
	await rest();
	if (Math.abs((await now()).cam.yaw - 0.2) < 0.02) return "Shift and a drag did not turn it";

	// The pad tilts it, two fingers side by side too, all the way to straight from above; the next flight keeps the tilt.
	await page.evaluate(() => { if (!document.querySelector(".opc-3d-nav")) window.space.change({ nav: true }); });
	await page.click(".opc-3d-variant-model-above");
	await rest();
	if ((await now()).cam.pitch < 1.55) return "not seen straight from above";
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
	if (tilted.pitch < 1.55 || Math.abs(tilted.yaw - s.cam.yaw) > 0.001) return `two fingers down should end straight above: ${tilted.pitch}`;
	await page.click(".opc-3d-nav-lower");
	await rest();
	const kept = (await now()).cam.pitch;
	await page.click(".opc-3d-home");
	await rest();
	if (Math.abs((await now()).cam.pitch - kept) > 0.01) return "the tilt given by hand was not kept";
	await page.evaluate(() => window.space.destroy());

	// From the table's own bar.
	await h.board([]);
	await page.evaluate(([s, e]) => { window.canvasRef.importData({ nodes: s.map((n) => ({ type: "text", ...n })), edges: e.map((x) => ({ fromSide: "right", toSide: "left", ...x })) }); window.openMap({}, true); }, [spec, edges]);
	await page.waitForTimeout(400);
	const swap = await page.$(".opc-imap.is-table .opc-imap-swap");
	if (!swap) return "no eye button on the table's bar";
	const opened = await page.evaluate(() => { let got = null; window.spaceHost.open = (_c, start, mode) => (got = mode); window.imap.focus = "a"; document.querySelector(".opc-imap.is-table .opc-imap-swap").click(); window.lastMenu.click("Table as buildings: children on lower roofs"); window.spaceHost.open = null; return got; });
	if (opened !== "steps") return `the table's own bar opens ${opened}`;
	return null;
}
