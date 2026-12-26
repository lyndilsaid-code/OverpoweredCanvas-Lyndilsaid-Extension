/** Real touches (Chromium makes the pointer events, scrolls and cancels itself, as on a tablet). */
export async function touch(page) {
	const cdp = await page.context().newCDPSession(page);
	const send = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
	const drag = async (from, to, { hold = 0, steps = 14, rest = 60 } = {}) => {
		await send("touchStart", from.x, from.y);
		if (hold) await page.waitForTimeout(hold);
		for (let k = 1; k <= steps; k++) {
			await send("touchMove", from.x + ((to.x - from.x) * k) / steps, from.y + ((to.y - from.y) * k) / steps);
			await page.waitForTimeout(16);
		}
		await page.waitForTimeout(rest);
		await send("touchEnd");
	};
	const tap = async (p) => {
		await send("touchStart", p.x, p.y);
		await page.waitForTimeout(40);
		await send("touchEnd");
	};
	return { send, drag, tap };
}
