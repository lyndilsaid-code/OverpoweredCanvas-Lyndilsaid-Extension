import { describe, expect, it, vi } from "vitest";
import { TFile } from "obsidian";
import { Books } from "./books";

/** A vault in memory: two books and their highlight files. */
function vault(saved: Record<string, unknown> = {}) {
	const files = new Map<string, TFile>();
	const texts = new Map<string, string>();
	const file = (path: string) => {
		const f = files.get(path) ?? Object.assign(Object.create(TFile.prototype) as TFile, { path });
		files.set(path, f);
		return f;
	};
	for (const b of ["a.pdf", "b.pdf"]) file(b);
	for (const [p, v] of Object.entries(saved)) texts.set(file(`${p}.highlights.json`).path, JSON.stringify(v));
	const app = {
		vault: {
			getAbstractFileByPath: (p: string) => files.get(p) ?? null,
			getFiles: () => [...files.values()],
			read: async (f: TFile) => texts.get(f.path) ?? "",
			cachedRead: async (f: TFile) => texts.get(f.path) ?? "",
			create: async (p: string, t: string) => void texts.set(file(p).path, t),
			modify: async (f: TFile, t: string) => void texts.set(f.path, t),
		},
	};
	vi.stubGlobal("window", globalThis);
	const list = (b: string) => (JSON.parse(texts.get(`${b}.highlights.json`) ?? '{"highlights":[]}') as { highlights: { id: string; kind?: string; book?: string; parent?: string; text: string }[] }).highlights;
	return { app, file, list, files };
}
const hl = (id: string, page: number) => ({ id, anchor: `page=${page}&selection=1,0,1,9`, color: "#fff", text: id, at: 1 });
const wait = () => new Promise((r) => setTimeout(r, 30));

describe("arrows between books", () => {
	const saved = { "a.pdf": { highlights: [hl("A", 1)] }, "b.pdf": { highlights: [hl("B", 2)] } };

	it("shares one store per book and keeps both halves, open or not", async () => {
		const v = vault(saved);
		const books = new Books(v.app as never);
		const a = await books.use(v.file("a.pdf"));
		expect(await books.use(v.file("a.pdf"))).toBe(a);
		const g = a.addGuest({ book: "b.pdf", anchor: hl("B", 2).anchor, text: "B", color: "#fff" });
		a.setParent(g.id, "A");
		await wait();
		const guest = v.list("b.pdf").find((h) => h.kind === "guest");
		expect(guest).toMatchObject({ book: "a.pdf", text: "A" });
		expect(v.list("b.pdf").find((h) => h.id === "B")?.parent).toBe(guest!.id);
		a.setParent(g.id, null);
		await wait();
		for (const b of ["a.pdf", "b.pdf"]) expect(v.list(b).filter((h) => h.kind || h.parent)).toEqual([]);
	});

	it("does not take away an arrow the other book does not know yet", async () => {
		const half = { highlights: [hl("B", 2), { ...hl("g", 1), kind: "guest", book: "a.pdf" }] };
		(half.highlights[0] as { parent?: string }).parent = "g";
		const v = vault({ ...saved, "b.pdf": half });
		const books = new Books(v.app as never);
		const a = await books.use(v.file("a.pdf"));
		a.update("A", { color: "#000" });
		await wait();
		expect(v.list("b.pdf").find((h) => h.id === "B")?.parent).toBe("g");
	});

	it("follows a book that gets another name", async () => {
		const v = vault({ ...saved, "b.pdf": { highlights: [{ ...hl("B", 2), parent: "g" }, { ...hl("g", 1), kind: "guest", book: "a.pdf" }] } });
		const f = v.file("a.pdf");
		v.files.delete("a.pdf");
		(f as { path: string }).path = "new.pdf";
		v.files.set("new.pdf", f);
		await new Books(v.app as never).renamed("a.pdf", f);
		await wait();
		expect(v.list("b.pdf").find((h) => h.id === "g")?.book).toBe("new.pdf");
	});
});
