export const id = "space-inside";
export const bug = "Furnished rooms from inside (27 Dec): you stand in a room, a tap on a door opens it and leads through (straight or by a corridor), a tap on a card stands before it, the floor can be walked, the way back returns to the door, presenting goes on into the next room, styles and the condensed shelf keep each card's object, idle draws nothing";

export async function run(page) {
	const spec = [{ id: "R", text: "Root", x: 0, y: 0, width: 260, height: 80 }];
	const edges = [];
	const add = (id, up) => (spec.push({ id, text: `Card ${id}`, x: 300, y: spec.length, width: 260, height: 80 }), edges.push({ id: `e-${id}`, fromNode: up, toNode: id }));
	for (let i = 0; i < 6; i++) add(`k${i}`, "R");
	for (const k of ["k1", "k2", "k4"]) for (let i = 0; i < 4; i++) add(`${k}-${i}`, k);
	for (let i = 0; i < 3; i++) add(`k1-1-${i}`, "k1-1");
	const open = (o) => page.evaluate(([s, e, o]) => { window.space?.destroy(); window.openSpace(s, e, null, { mode: "furnished", reading: false, walkSpeed: 400, turnSpeed: 400, ...o }); }, [spec, edges, o]);
	const rest = async () => { await page.waitForTimeout(80); await page.waitForFunction(() => { const v = window.space; return !v.fly && !v.frame && !document.querySelector(".opc-3d-stage.is-fading"); }, null, { timeout: 9000 }); };
	const at = () => page.evaluate(() => ({ here: window.space.here, focus: window.space.focus, draws: window.space.draws }));
	/** A point of the screen where a tap would reach what `test` looks for. */
	const point = (kind, want) => page.evaluate(([kind, want]) => {
		const v = window.space;
		const r = document.querySelector(".opc-3d-stage").getBoundingClientRect();
		const site = v.inside.sites.get(v.here);
		const box = v.inside.rooms.get(v.here);
		const onFloor = (e, dir) => {
			if (dir.y <= 0) return false;
			const t = (site.floor - e.y) / dir.y;
			const [x, z] = [e.x + dir.x * t, e.z + dir.z * t];
			return x > box.min.x + 5 && x < box.max.x - 5 && z > box.min.z + 5 && z < box.max.z - 5;
		};
		const hits = [];
		for (let y = r.top + 60; y < r.bottom - 10; y += 8) for (let x = r.left + 8; x < r.right - 200; x += 8) {
			const { e, dir } = v.ray(x, y);
			const got = kind === "door" ? v.doorHit(e, dir) : kind === "card" ? v.at(x, y) : !v.at(x, y) && !v.doorHit(e, dir) && onFloor(e, dir) ? want : null;
			if (got === want) hits.push([x, y]);
		}
		return hits.length ? hits[Math.floor(hits.length / 2)] : null;
	}, [kind, want]);
	const tap = async (kind, want) => {
		const p = await point(kind, want);
		if (!p) throw new Error(`no ${kind} ${want} on the screen`);
		await page.mouse.click(p[0], p[1]);
		await rest();
	};
	const loci = () => page.evaluate(() => JSON.stringify([...window.space.inside.loci]));
	let things = null;
	for (const o of [{ furnishedAs: "doors" }, { furnishedAs: "library" }, { furnishedAs: "library", condensed: true }, { furnishedAs: "building" }, { furnishedAs: "building", condensed: true, theme: "medieval" }, { furnishedAs: "doors", condensed: true, theme: "future" }]) {
		const name = JSON.stringify(o);
		await open(o);
		await rest();
		if ((await at()).here !== "R") return `${name}: not in the first room`;
		things ??= await loci();
		if ((await loci()) !== things) return `${name}: the cards have other objects`;
		// Up to a card, and through its door.
		await page.evaluate(() => window.space.focusOn("k1", false));
		await rest();
		const door = await page.evaluate(() => window.space.inside.sites.get("R").doors.find((d) => d.id === "k1")?.side);
		if (door === undefined) return `${name}: no door to k1`;
		await page.evaluate(() => { const v = window.space; const s = v.inside; const p = v.doorOf("k1"); const r = s.sites.get("R"); const c = v.options().cardWidth; const t = s.doorways.get("k1").dirs[0] * Math.PI / 2; const e = { x: p.x - Math.sin(t) * 1.9 * c, y: r.floor - 0.8 * c, z: p.z - Math.cos(t) * 1.9 * c }; const yaw = t + Math.PI; v.cam = { yaw, pitch: 0, dist: c, target: { x: e.x - Math.sin(yaw) * c, y: e.y, z: e.z - Math.cos(yaw) * c } }; v.focus = null; v.draw(); });
		await rest();
		await tap("door", "k1");
		let now = await at();
		if (now.here !== "k1") return `${name}: the door led to ${now.here}`;
		// The floor, then a card, then back to the door.
		const eye = () => page.evaluate(() => { const v = window.space; const { e } = v.ray(1, 1); return [e.x, e.z]; });
		const e0 = await eye();
		await tap("floor", "x");
		const e1 = await eye();
		if (Math.hypot(e1[0] - e0[0], e1[1] - e0[1]) < 5) return `${name}: a tap on the floor did not walk`;
		if ((await at()).here !== "k1") return `${name}: a tap on the floor left the room`;
		await page.evaluate(() => window.space.enterRoom("k1", false));
		await rest();
		const front = await page.evaluate(() => { const v = window.space; return v.order?.length, [...v.inside.roomOf].filter(([id, r]) => r === "k1" && /^k1-\d$/.test(id)).map(([id]) => id); });
		let card = null;
		for (const id of front) if (await point("card", id)) { card = id; break; }
		if (!card) return `${name}: no card of the room in sight on entering it`;
		await tap("card", card);
		now = await at();
		if (now.focus !== card || now.here !== "k1") return `${name}: tapping ${card}: ${JSON.stringify(now)}`;
		const d0 = (await at()).draws;
		await page.waitForTimeout(350);
		if ((await at()).draws !== d0) return `${name}: draws while idle`;
		if (!(await page.$(".opc-3d-nav"))) await page.click(".opc-3d-nav-toggle");
		await page.click(".opc-3d-nav-mother");
		await rest();
		now = await at();
		if (now.here !== "R") return `${name}: the way back led to ${now.here}`;
	}
	await open({ furnishedAs: "building" });
	await rest();
	// Presenting follows the doors through the whole map.
	await page.click(".opc-3d-present");
	await rest();
	const rooms = new Set();
	for (let i = 0; i < 12; i++) {
		await page.click(".opc-3d-present-next");
		await rest();
		const n = await at();
		rooms.add(n.here);
		const ok = await page.evaluate(() => { const v = window.space; return v.inside.roomOf.get(v.focus) === v.here; });
		if (!ok) return `presenting: ${n.focus} shown from room ${n.here}`;
	}
	if (rooms.size < 2) return "presenting never left the first room";
	return "";
}
