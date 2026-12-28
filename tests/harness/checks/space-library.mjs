export const id = "space-library";
export const bug = "Furnished rooms as a library (27 Dec): the name in sight and over no door, doors on several walls and levels, stairs climbed by a tap and on the way to a card, no falling off a gallery, quiet colors by default, idle draws nothing";

export async function run(page) {
	const spec = [{ id: "R", text: "Root", x: 0, y: 0, width: 260, height: 80 }];
	const edges = [];
	const add = (id, up) => (spec.push({ id, text: `Card ${id}`, x: 300, y: spec.length, width: 260, height: 80 }), edges.push({ id: `e-${id}`, fromNode: up, toNode: id }));
	for (let i = 0; i < 12; i++) add(`k${i}`, "R");
	for (let k = 0; k < 12; k++) for (let i = 0; i < 2; i++) add(`k${k}-${i}`, `k${k}`);
	await page.evaluate(([s, e]) => { window.space?.destroy(); window.openSpace(s, e, null, { mode: "furnished", furnishedAs: "library", reading: false, walkSpeed: 400, turnSpeed: 400 }); }, [spec, edges]);
	const rest = async () => { await page.waitForTimeout(80); await page.waitForFunction(() => { const v = window.space; return !v.fly && !v.frame && !document.querySelector(".opc-3d-stage.is-fading"); }, null, { timeout: 9000 }); };
	await rest();
	const first = await page.evaluate(() => { const v = window.space, r = v.inside.sites.get("R"); return { ups: r.ups, sides: new Set(r.doors.map((d) => d.side)).size, tones: v.options().tones }; });
	if (first.ups.length < 2) return "a room with 12 doors has one level";
	if (first.sides !== 3) return `doors on ${first.sides} walls`;
	if (first.tones !== "calm") return "the colors are not quiet by default";
	const seen = await page.evaluate(() => { const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); for (let y = r.top + 45; y < r.bottom; y += 6) for (let x = r.left + 5; x < r.right; x += 12) if (window.space.at(x, y) === "R") return true; return false; });
	if (!seen) return "the room's name is not in sight on entering";
	/** The height of the feet, in widths of a card. */
	const up = () => page.evaluate(() => { const v = window.space, r = v.inside.sites.get(v.here), { e } = v.ray(1, 1); return (r.floor - e.y) / v.options().cardWidth - 0.95; });
	// Before the stairs, looking at them: a tap on a step climbs.
	const stand = (x, z, lift, yaw, pitch) => page.evaluate(([x, z, lift, yaw, pitch]) => { const v = window.space, r = v.inside.sites.get(v.here), c = v.options().cardWidth, cp = Math.cos(pitch); const e = { x: r.x + x * c, y: r.floor - (lift + 0.95) * c, z: r.z + z * c }; v.focus = null; v.cam = { yaw, pitch, dist: c, target: { x: e.x - c * Math.sin(yaw) * cp, y: e.y + c * Math.sin(pitch), z: e.z - c * Math.cos(yaw) * cp } }; v.draw(); }, [x, z, lift, yaw, pitch]);
	await stand(0.4, 0.6, 0, Math.PI / 2, 0.2);
	await rest();
	const step = await page.evaluate(() => {
		const v = window.space, r = v.inside.sites.get("R"), c = v.options().cardWidth;
		const s = document.querySelector(".opc-3d-stage").getBoundingClientRect();
		// The point of the screen that looks at the lower part of the stairs.
		let best = null, near = 1e9;
		const w = { x: r.x - r.wide / 2 + 0.7 * c, y: r.floor - r.ups[1] * 0.3 * c, z: r.z + r.run * 0.4 * c };
		for (let y = s.top + 60; y < s.bottom - 10; y += 6) for (let x = s.left + 6; x < s.right - 200; x += 6) {
			const { e, dir } = v.ray(x, y);
			const l = Math.hypot(w.x - e.x, w.y - e.y, w.z - e.z), m = Math.hypot(dir.x, dir.y, dir.z);
			const off = Math.hypot(e.x + (dir.x / m) * l - w.x, e.y + (dir.y / m) * l - w.y, e.z + (dir.z / m) * l - w.z);
			if (off < near) [near, best] = [off, [x, y]];
		}
		return near < 0.1 * c ? best : null;
	});
	if (!step) return "the stairs are not in sight";
	await page.mouse.click(step[0], step[1]);
	await rest();
	let h = await up();
	if (Math.abs(h - first.ups[1]) > 0.05) return `a tap on the stairs led to height ${h.toFixed(2)}, the gallery is at ${first.ups[1].toFixed(2)}`;
	// Straight on over the railing, again and again: still up there.
	for (const yaw of [-Math.PI / 2, Math.PI, 0.6]) {
		await page.evaluate((yaw) => { const v = window.space, c = v.options().cardWidth, { e } = v.ray(1, 1); v.cam = { yaw, pitch: 0, dist: c, target: { x: e.x - Math.sin(yaw) * c, y: e.y, z: e.z - Math.cos(yaw) * c } }; for (let i = 0; i < 12 && v.here === "R" && !v.fly; i++) v.stride(0.25 * c); }, yaw);
		await rest();
		if ((await page.evaluate(() => window.space.here)) !== "R") { await page.evaluate(() => window.space.focusOn("k5", false)); await rest(); continue; }
		h = await up();
		if (!first.ups.slice(1).some((u) => h > u - 0.75)) return `walking on fell to height ${h.toFixed(2)}`;
	}
	// Through an upper door and back.
	const door = await page.evaluate(() => window.space.inside.sites.get("R").doors.find((d) => d.up > 0).id);
	await page.evaluate((d) => window.space.enterRoom(d, false), door);
	await rest();
	await page.evaluate(() => window.space.up());
	await rest();
	const back = await page.evaluate(() => ({ here: window.space.here, focus: window.space.focus }));
	if (back.here !== "R" || back.focus !== door) return `back from the upper door: ${JSON.stringify(back)}`;
	// Presenting goes over the stairs by itself, up to the cards of every level.
	await page.evaluate(() => window.space.enterRoom("R", false));
	await rest();
	await page.click(".opc-3d-present");
	await rest();
	const levels = new Set();
	for (let i = 0; i < 13; i++) {
		const now = await page.evaluate(() => { const v = window.space, r = v.inside.sites.get("R"), d = r.doors.find((x) => x.id === v.focus); return { ok: v.inside.roomOf.get(v.focus) === v.here, up: v.here === "R" && d ? d.up : null }; });
		if (!now.ok) return "presenting shows a card from another room";
		if (now.up !== null) levels.add(now.up);
		await page.click(".opc-3d-present-next");
		await rest();
	}
	if (levels.size < 2) return "presenting stayed on one level";
	await page.click(".opc-3d-present");
	await rest();
	const d0 = await page.evaluate(() => window.space.draws);
	await page.waitForTimeout(350);
	if ((await page.evaluate(() => window.space.draws)) !== d0) return "draws while idle";
	return "";
}
