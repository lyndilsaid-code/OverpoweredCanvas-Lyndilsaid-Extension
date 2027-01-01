// Reads synthetic handwriting with the app's own reader, in the app's page (over adb), on an emulator with network.
import { execSync } from "node:child_process";
const sh = (c) => execSync(c, { encoding: "utf8" });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let socket = "";
for (let i = 0; i < 30 && !socket; i++) {
	socket = sh("adb shell cat /proc/net/unix").match(/webview_devtools_remote_\d+/)?.[0] ?? "";
	if (!socket) await wait(1000);
}
if (!socket) throw new Error("the page cannot be reached");
sh(`adb forward tcp:9333 localabstract:${socket}`);
const target = (await (await fetch("http://localhost:9333/json")).json()).find((t) => t.url.includes("index.html"));
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
let n = 0;
const run = (expression) =>
	new Promise((ok, no) => {
		const id = ++n;
		ws.addEventListener("message", (e) => {
			const m = JSON.parse(e.data);
			if (m.id === id) (m.result?.exceptionDetails ? no(new Error(JSON.stringify(m.result.exceptionDetails))) : ok(m.result?.result?.value));
		});
		ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
	});

// Letters as a hand would draw them: x-height 50 to 100, the line's base at 100.
const arc = (cx, cy, rx, ry, from, to) => Array.from({ length: 15 }, (_v, i) => {
	const a = ((from + ((to - from) * i) / 14) * Math.PI) / 180;
	return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
});
const line = (...p) => p.slice(1).flatMap((b, i) => Array.from({ length: 8 }, (_v, k) => [p[i][0] + ((b[0] - p[i][0]) * k) / 7, p[i][1] + ((b[1] - p[i][1]) * k) / 7]));
const LETTERS = {
	c: [44, [arc(22, 75, 20, 25, -40, -320)]],
	i: [16, [line([8, 50], [8, 100]), line([8, 30], [9, 33])]],
	a: [52, [[...arc(23, 75, 21, 25, -30, -390), ...line([44, 52], [44, 100])]]],
	o: [50, [arc(23, 75, 21, 25, -90, -450)]],
	r: [34, [[...line([6, 50], [6, 100], [6, 66]), ...arc(20, 66, 14, 16, -180, -50)]]],
	t: [34, [line([14, 15], [14, 90], [22, 100], [30, 96]), line([2, 50], [28, 50])]],
	e: [48, [[...line([4, 74], [42, 74]), ...arc(23, 75, 20, 25, -5, -315)]]],
	l: [16, [line([8, 5], [8, 100])]],
	n: [48, [[...line([6, 50], [6, 100], [6, 66]), ...arc(22, 68, 16, 18, -180, 0), ...line([38, 68], [38, 100])]]],
};
const write = (text) => {
	const strokes = [];
	let x = 0;
	for (const ch of text) {
		if (ch === " ") {
			x += 45;
			continue;
		}
		const [w, parts] = LETTERS[ch];
		for (const p of parts) strokes.push(p.flatMap(([a, b]) => [a + x, b]));
		x += w + 6;
	}
	return { strokes, width: x, height: 105 };
};
const ask = (what, ...args) =>
	run(`new Promise((ok) => { const old = appHost.inkRead; appHost.inkRead = (id, text, error) => id === "t" ? (appHost.inkRead = old, ok([text, error])) : old(id, text, error); Native.${what}("t", ${args.map((a) => JSON.stringify(a)).join(", ")}); })`);
let bad = 0;
for (const lang of ["it", "en"]) {
	const before = await ask("readerReady", lang);
	const t0 = Date.now();
	const got = await ask("readerPrepare", lang);
	console.log("READ:", lang, "ready before", before, "download", got, `${Date.now() - t0} ms, ready after`, await ask("readerReady", lang));
	for (const text of lang === "it" ? ["ciao", "cetriolo", "ora aorta"] : ["cat", "ocean air"]) {
		const t = Date.now();
		const said = await ask("readerRead", lang, JSON.stringify(write(text)), "");
		console.log("READ:", lang, JSON.stringify(text), "->", said, `${Date.now() - t} ms`);
		if (said[1]) bad++;
	}
}
ws.close();
process.exit(bad ? 1 : 0);
