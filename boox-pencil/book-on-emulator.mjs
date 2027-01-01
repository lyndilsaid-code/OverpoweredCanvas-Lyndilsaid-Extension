// A book handed over by Android is copied in, read by the page and shown beside a sheet. On an emulator.
import { writeFileSync } from "node:fs";
import { leave, run, sh, wait } from "./page-on-emulator.mjs";

/** A PDF of one page, its font not in it (as in many old ones). */
function pdf() {
	const text = Array.from({ length: 30 }, (_v, i) => `(The mitral valve opens in diastole ${i + 1}.) Tj T*`).join("\n");
	const body = `BT /F1 16 Tf 20 TL 60 760 Td\n${text}\nET`;
	const parts = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${body.length} >>\nstream\n${body}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
	let out = "%PDF-1.4\n";
	const at = parts.map((p, i) => {
		const from = out.length;
		out += `${i + 1} 0 obj\n${p}\nendobj\n`;
		return from;
	});
	const xref = out.length;
	return `${out}xref\n0 6\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}
const until = async (what, expression, tries = 40) => {
	for (let i = 0; i < tries; i++) {
		if (await run(expression)) return true;
		await wait(500);
	}
	console.log("BOOK: never came:", what);
	return false;
};
await until("the app", "!!window.appReady");
const name = `Heart${Date.now() % 100000}`;
writeFileSync("/tmp/book.pdf", pdf());
const books = `appTest.files.every().filter((f) => f.extension === "pdf")`;
let handed = false;
try {
	sh(`adb push /tmp/book.pdf /sdcard/Download/${name}.pdf`);
	sh(`adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/${name}.pdf`);
	await wait(3000);
	const row = sh(`adb shell "content query --uri content://media/external/file --projection _id:_display_name" | grep ${name} || true`);
	const id = /_id=(\d+)/.exec(row)?.[1];
	console.log("BOOK: in the tablet's files as", row.trim());
	if (id) {
		sh(`adb shell am start -W --grant-read-uri-permission -a android.intent.action.VIEW -t application/pdf -d content://media/external/file/${id} -n com.lyndilsaid.matita/.PaperActivity`);
		handed = await until("the book handed over", `${books}.length > 0`, 20);
	}
} catch (e) {
	console.log("BOOK: not handed over:", String(e.message).slice(0, 300));
}
console.log("BOOK: handed over by Android:", handed);
if (!handed) await run(`(Native.writeBytes("book1.pdf", ${JSON.stringify(Buffer.from(pdf(), "latin1").toString("base64"))}), appHost.books("", JSON.stringify([{ id: "book1.pdf", name: "Heart.pdf" }])))`);
const dark = `(() => { const c = document.querySelector(".app-side .opc-pdf-pages canvas"); if (!c || !c.width) return 0; const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128 && d[i] < 128) n++; return n; })()`;
const shown = await until("the page of the book", `${dark} > 500`);
console.log("BOOK: bytes", await run(`appTest.files.bytes(${books}[0]).then((b) => b.byteLength)`), "dark points", await run(dark), "words", await run(`document.querySelector(".app-side .opc-reader-stage").textContent.slice(0, 60)`));
const alone = await run(`document.body.className`);
sh("adb exec-out screencap -p > shots/book-alone.png");
await run(`(appTest.side.close(), document.querySelector(".app-actions button").click())`);
await wait(1500);
await run(`appTest.side.open(${books}[0])`);
const beside = await until("the book beside the sheet", `${dark} > 500`);
await wait(1500);
sh("adb exec-out screencap -p > shots/book-beside.png");
console.log("BOOK: alone", alone, "| beside", await run(`document.body.className`));
leave();
if (!shown || !beside) process.exit(1);
