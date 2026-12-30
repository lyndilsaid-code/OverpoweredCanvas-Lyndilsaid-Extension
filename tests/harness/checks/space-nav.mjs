export const id = "space-nav";
export const bug = "3D view: branches to a window and whole rooms went missing; going to the mother or first child, tapping the floor, going back, and the one mode button";

export async function run(page) {
	const node = (id, x, y) => ({ id, type: "text", text: `card ${id}`, x, y, width: 260, height: 80 });
	const spec = [node("R", 0, 0)];
	const edges = [];
	const link = (a, b) => edges.push({ id: `${a}-${b}`, fromNode: a, toNode: b, fromSide: "right", toSide: "left" });
	for (let i = 0; i < 6; i++) {
		spec.push(node(`k${i}`, 500, i * 300));
		link("R", `k${i}`);
		for (let j = 0; j < 3; j++) {
			spec.push(node(`k${i}${j}`, 1000, i * 300 + j * 100));
			link(`k${i}`, `k${i}${j}`);
		}
	}
	const open = (o) => page.evaluate(([s, e, o]) => window.openSpace(s, e, null, o), [spec, edges, { reading: false, ...o }]);
	const rest = () => page.waitForFunction(() => !window.space.fly && !window.space.frame && !window.space.anim, null, { timeout: 8000 });
	const click = async (s) => {
		await page.evaluate((s) => document.querySelector(s).click(), s);
		await rest();
	};
	const focus = () => page.evaluate(() => window.space.focus);

	await open({ mode: "city" });
	// What stands before the card is left out only over the card.
	const seen = await page.evaluate(() => {
		const v = window.space;
		const out = [];
		const draw = v.gl.draw.bind(v.gl);
		let last = null;
		v.gl.draw = (cam, view, ...more) => ((last = view), draw(cam, view, ...more));
		for (const id of ["k0", "k1", "k2", "k3", "k4", "k5"]) {
			v.focusOn(id, false);
			v.draw();
			if (last.cut > 0 && !last.hole) out.push(`${id}: branches are cut all over the view`);
			for (let a = 0; a < 8; a++) {
				v.cam = { ...v.cam, yaw: v.cam.yaw + Math.PI / 4 };
				v.draw();
				// A room is only gone if the eye looks through it.
				const me = v.house.rooms.get("R");
				const e = { x: v.cam.target.x + v.cam.dist * Math.sin(v.cam.yaw), z: v.cam.target.z + v.cam.dist * Math.cos(v.cam.yaw) };
				const inside = e.x > me.min.x && e.x < me.max.x && e.z > me.min.z && e.z < me.max.z;
				if (inside && v.gone.size) out.push(`${id}: ${v.gone.size} rooms gone while standing in the room`);
			}
		}
		v.gl.draw = draw;
		return out;
	});
	if (seen.length) return seen[0];

	// The arrows under the card, and the way back.
	await page.evaluate(() => window.space.focusOn("k1", false));
	await page.evaluate(() => window.space.draw());
	const arrow = await page.evaluate(() => {
		const a = document.querySelector(".opc-3d-arrow-child").getBoundingClientRect();
		const c = window.space.screenOf("k1");
		return { on: a.width > 30, near: Math.abs(a.left + a.width / 2 - c.x) < c.w && a.top > c.y };
	});
	if (!arrow.on || !arrow.near) return "no arrows under the card";
	await click(".opc-3d-arrow-child");
	if ((await focus()) !== "k10") return `the arrow to the first child led to ${await focus()}`;
	await click(".opc-3d-arrow-mother");
	if ((await focus()) !== "k1") return `the arrow to the mother led to ${await focus()}`;
	await click(".opc-3d-nav-back");
	if ((await focus()) !== "k10") return "back does not go the way you came";
	await click(".opc-3d-nav-on");
	if ((await focus()) !== "k1") return "forward again does not go on";

	// The floor of a furnished room on its island: the eye goes there and looks at the card.
	await open({ mode: "furnished", furnishedAs: "islands" });
	await page.evaluate(() => (window.space.focusOn("k1", false), window.space.draw()));
	await rest();
	const spot = await page.evaluate(() => {
		const v = window.space;
		const r = v.stage.getBoundingClientRect();
		for (let y = r.bottom - 150; y > r.top + r.height / 2; y -= 20) for (let x = r.left + 60; x < r.right - 60; x += 60) {
			if (v.at(x, y) || !document.elementFromPoint(x, y)?.closest(".opc-3d-stage")) continue;
			// Over the island of a building that is not left out.
			const { e, dir } = v.ray(x, y);
			const on = [...v.house.rooms.values()].some((m) => { const t = (m.max.y - e.y) / dir.y; const [px, pz] = [e.x + dir.x * t, e.z + dir.z * t]; return t > 0 && !v.gone.has(m.id) && px > m.min.x && px < m.max.x && pz > m.min.z && pz < m.max.z; });
			if (on) return { x, y };
		}
		return null;
	});
	if (!spot) return "no floor in view";
	const was = await page.evaluate(() => ({ ...window.space.cam }));
	await page.mouse.click(spot.x, spot.y);
	await rest();
	const now = await page.evaluate(() => {
		const v = window.space;
		return { cam: v.cam, seen: !!v.focus && Math.hypot(v.pos.get(v.focus).x - v.cam.target.x, v.pos.get(v.focus).z - v.cam.target.z) < 1 };
	});
	if (Math.abs(now.cam.dist - was.dist) + Math.abs(now.cam.yaw - was.yaw) * 100 < 5) return "a tap on the floor does not move you";
	if (!now.seen) return "after a tap on the floor you do not look at a card";

	// The pad goes and comes; the mode list opens from one button.
	await page.click(".opc-3d-nav-toggle");
	if (await page.evaluate(() => !!document.querySelector(".opc-3d-nav"))) return "the pad does not go away";
	await page.click(".opc-3d-nav-toggle");
	if (await page.evaluate(() => !document.querySelector(".opc-3d-nav"))) return "the pad does not come back";
	await page.click(".opc-3d-mode");
	const box = await page.evaluate(() => document.querySelector(".opc-3d-to-map").getBoundingClientRect().toJSON());
	if (box.width < 60 || box.left < 0 || box.right > 1200) return "the list of modes does not open whole";
	await page.click(".opc-3d-to-map");
	if ((await page.evaluate(() => window.went?.[0])) !== "map") return "the list of modes does not open the one chosen";
	await open({ mode: "map" });
	await page.click(".opc-3d-variant-close");
	await rest();
	if ((await page.evaluate(() => window.space.options().layout)) !== "close") return "the variants of the map do not work";

	// The hand: one finger moves the view, and a tap goes to a card, both with the same tilt.
	await open({ mode: "map", slide: true });
	await rest();
	const hold = await page.evaluate(() => { const v = window.space; v.cam = { ...v.cam, yaw: 0.5, pitch: 0.4 }; v.stale = true; v.draw(); const p = v.screenOf("k2"); return { x: p.x, y: p.y }; });
	await page.mouse.move(hold.x, hold.y);
	await page.mouse.down();
	await page.mouse.move(hold.x - 90, hold.y + 40, { steps: 5 });
	await page.mouse.up();
	await rest();
	const slid = await page.evaluate(() => { const p = window.space.screenOf("k2"); return { yaw: window.space.cam.yaw, pitch: window.space.cam.pitch, x: p.x }; });
	if (slid.yaw !== 0.5 || slid.pitch !== 0.4 || Math.abs(slid.x - hold.x) < 40) return `with the hand on, a drag should move the view and keep its tilt: ${JSON.stringify(slid)}`;

	// Rooms: the same pad and arrows.
	await page.evaluate(([s, e]) => window.space.destroy() ?? (window.space = window.openRooms(s, e)), [spec, edges]);
	await page.evaluate(() => window.space.walkTo("k0"));
	await rest();
	await click(".opc-3d-arrow-child");
	if ((await page.evaluate(() => `${window.space.roomId} ${window.space.near}`)) !== "k0 k00") return "rooms: the arrow does not lead to the first child";
	await click(".opc-3d-nav-back");
	if ((await page.evaluate(() => `${window.space.roomId} ${window.space.near}`)) !== "R k0") return "rooms: back does not go the way you came";
	await page.evaluate(() => window.space.walkPath([{ me: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0.5 }]));
	await rest();
	const from = await page.evaluate(() => ({ ...window.space.me }));
	await page.evaluate(() => {
		const v = window.space;
		const r = v.stage.getBoundingClientRect();
		v.stepTo(r.left + 200, r.bottom - 10);
	});
	await rest();
	const to = await page.evaluate(() => ({ ...window.space.me }));
	if (Math.hypot(to.x - from.x, to.z - from.z) < 20) return "rooms: a tap on the floor does not move you";
	return "";
}
