// Runs things in the app's own page on an emulator, over adb.
import { execSync } from "node:child_process";
export const sh = (c) => execSync(c, { encoding: "utf8" });
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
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
export const run = (expression) =>
	new Promise((ok, no) => {
		const id = ++n;
		ws.addEventListener("message", (e) => {
			const m = JSON.parse(e.data);
			if (m.id === id) (m.result?.exceptionDetails ? no(new Error(JSON.stringify(m.result.exceptionDetails))) : ok(m.result?.result?.value));
		});
		ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
	});
export const leave = () => ws.close();
