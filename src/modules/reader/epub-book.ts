/**
 * An EPUB book (Lyndilsaid Extension): its package (manifest, spine, metadata), its table of
 * contents (EPUB 3 nav or EPUB 2 NCX), its chapters as documents and its pictures and styles as
 * blob URLs. Everything is read from the ZIP in memory; nothing is written.
 */
import { ZipArchive } from "./zip";

export interface ManifestItem {
	id: string;
	/** Path inside the ZIP. */
	path: string;
	type: string;
	properties: string;
}

export interface SpineItem {
	item: ManifestItem;
	/** The CFI steps to it ("/6/14"). */
	cfi: string;
}

export interface TocEntry {
	label: string;
	/** Spine index and the id of the place in it (if any). */
	spine: number;
	fragment: string;
	depth: number;
}

export interface Chapter {
	doc: Document;
	/** The body's step in its document (CFI): 4 after a head. */
	bodyStep: number;
	/** The chapter's styles, scoped later by the reader. */
	css: string[];
}

/** "OEBPS/text/ch1.xhtml" + "../images/a b.png#x" → "OEBPS/images/a b.png". */
export function resolvePath(base: string, href: string): string {
	const clean = href.split("#")[0]!.split("?")[0]!;
	let decoded = clean;
	try {
		decoded = decodeURIComponent(clean);
	} catch {
		// Keep it as written.
	}
	if (decoded.startsWith("/")) return decoded.slice(1);
	const parts = base.split("/").slice(0, -1);
	for (const seg of decoded.split("/")) {
		if (seg === "..") parts.pop();
		else if (seg && seg !== ".") parts.push(seg);
	}
	return parts.join("/");
}

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", webp: "image/webp", css: "text/css", ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2" };

function parseXml(text: string, type: DOMParserSupportedType): Document {
	return new DOMParser().parseFromString(text, type);
}

const byLocal = (root: ParentNode, name: string) => Array.from(root.querySelectorAll("*")).filter((e) => e.localName === name);

export class EpubBook {
	title = "";
	author = "";
	readonly manifest = new Map<string, ManifestItem>();
	readonly spine: SpineItem[] = [];
	toc: TocEntry[] = [];
	coverPath: string | null = null;
	private readonly urls = new Map<string, string>();

	private constructor(private readonly zip: ZipArchive) {}

	static async open(data: ArrayBuffer): Promise<EpubBook> {
		const book = new EpubBook(new ZipArchive(new Uint8Array(data)));
		await book.load();
		return book;
	}

	private async load(): Promise<void> {
		const container = await this.zip.text("META-INF/container.xml");
		if (!container) throw new Error("No META-INF/container.xml");
		const rootfile = byLocal(parseXml(container, "application/xml"), "rootfile")[0]?.getAttribute("full-path");
		if (!rootfile) throw new Error("No rootfile");
		const opfText = await this.zip.text(rootfile);
		if (!opfText) throw new Error(`Missing ${rootfile}`);
		const opf = parseXml(opfText, "application/xml");
		const pkg = opf.documentElement;
		this.title = byLocal(opf, "title")[0]?.textContent?.trim() ?? "";
		this.author = byLocal(opf, "creator")[0]?.textContent?.trim() ?? "";
		for (const el of byLocal(opf, "item")) {
			const id = el.getAttribute("id") ?? "";
			this.manifest.set(id, { id, path: resolvePath(rootfile, el.getAttribute("href") ?? ""), type: el.getAttribute("media-type") ?? "", properties: el.getAttribute("properties") ?? "" });
		}
		const spineEl = byLocal(opf, "spine")[0];
		if (spineEl) {
			const pkgKids = Array.from(pkg.children);
			const spineStep = 2 * pkgKids.indexOf(spineEl) + 2;
			Array.from(spineEl.children).forEach((ref, i) => {
				const item = this.manifest.get(ref.getAttribute("idref") ?? "");
				if (item) this.spine.push({ item, cfi: `/${spineStep}/${2 * i + 2}` });
			});
		}
		// The cover: EPUB 3 "cover-image", else EPUB 2 <meta name="cover">.
		const coverItem = [...this.manifest.values()].find((m) => /\bcover-image\b/.test(m.properties)) ?? this.manifest.get(byLocal(opf, "meta").find((m) => m.getAttribute("name") === "cover")?.getAttribute("content") ?? "");
		this.coverPath = coverItem && coverItem.type.startsWith("image/") ? coverItem.path : null;
		this.toc = await this.readToc(spineEl?.getAttribute("toc") ?? "");
	}

	private spineIndexOf(path: string): number {
		return this.spine.findIndex((s) => s.item.path === path);
	}

	private async readToc(ncxId: string): Promise<TocEntry[]> {
		const nav = [...this.manifest.values()].find((m) => /\bnav\b/.test(m.properties));
		if (nav) {
			const text = await this.zip.text(nav.path);
			if (text) {
				const doc = parseXml(text, "application/xhtml+xml");
				const navs = byLocal(doc, "nav");
				const toc = navs.find((n) => /\btoc\b/.test(n.getAttribute("epub:type") ?? n.getAttributeNS("http://www.idpf.org/2007/ops", "type") ?? "")) ?? navs[0];
				const out: TocEntry[] = [];
				const walk = (ol: Element, depth: number) => {
					for (const li of Array.from(ol.children).filter((c) => c.localName === "li")) {
						const a = Array.from(li.children).find((c) => c.localName === "a" || c.localName === "span");
						const href = a?.getAttribute("href");
						if (a && href) {
							const path = resolvePath(nav.path, href);
							out.push({ label: a.textContent?.trim() ?? "", spine: this.spineIndexOf(path), fragment: href.split("#")[1] ?? "", depth });
						}
						const sub = Array.from(li.children).find((c) => c.localName === "ol");
						if (sub) walk(sub, depth + 1);
					}
				};
				const ol = toc ? Array.from(toc.children).find((c) => c.localName === "ol") : null;
				if (ol) walk(ol, 0);
				if (out.length) return out.filter((e) => e.spine >= 0);
			}
		}
		const ncx = this.manifest.get(ncxId) ?? [...this.manifest.values()].find((m) => m.type === "application/x-dtbncx+xml");
		if (!ncx) return [];
		const text = await this.zip.text(ncx.path);
		if (!text) return [];
		const doc = parseXml(text, "application/xml");
		const out: TocEntry[] = [];
		const walk = (parent: Element, depth: number) => {
			for (const point of Array.from(parent.children).filter((c) => c.localName === "navPoint")) {
				const label = byLocal(point, "text")[0]?.textContent?.trim() ?? "";
				const src = Array.from(point.children).find((c) => c.localName === "content")?.getAttribute("src") ?? "";
				if (src) out.push({ label, spine: this.spineIndexOf(resolvePath(ncx.path, src)), fragment: src.split("#")[1] ?? "", depth });
				walk(point, depth + 1);
			}
		};
		const map = byLocal(doc, "navMap")[0];
		if (map) walk(map, 0);
		return out.filter((e) => e.spine >= 0);
	}

	/** The bytes of a file of the book. */
	bytes(path: string): Promise<Uint8Array | null> {
		return this.zip.read(path);
	}

	/** A blob URL for a file of the book (pictures, fonts); the same one each time. */
	async url(path: string): Promise<string | null> {
		const known = this.urls.get(path);
		if (known) return known;
		const bytes = await this.zip.read(path);
		if (!bytes) return null;
		const ext = path.split(".").pop()?.toLowerCase() ?? "";
		const type = [...this.manifest.values()].find((m) => m.path === path)?.type || MIME[ext] || "application/octet-stream";
		const url = URL.createObjectURL(new Blob([bytes as unknown as ArrayBuffer], { type }));
		this.urls.set(path, url);
		return url;
	}

	/** A style sheet with its url(…) pointing at the book's files. */
	private async styleText(css: string, base: string): Promise<string> {
		const refs = [...css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)];
		let out = css;
		for (const m of refs) {
			const href = m[2]!;
			if (/^(data|https?|blob):/i.test(href)) continue;
			const url = await this.url(resolvePath(base, href));
			if (url) out = out.split(m[0]).join(`url("${url}")`);
		}
		return out;
	}

	async chapter(index: number): Promise<Chapter | null> {
		const entry = this.spine[index];
		if (!entry) return null;
		const path = entry.item.path;
		const text = await this.zip.text(path);
		if (text === null) return null;
		let doc = parseXml(text, "application/xhtml+xml");
		if (doc.getElementsByTagName("parsererror").length) doc = parseXml(text, "text/html");
		const html = doc.documentElement;
		const body = Array.from(html.children).find((c) => c.localName === "body");
		const bodyStep = body ? 2 * Array.from(html.children).indexOf(body) + 2 : 4;
		const css: string[] = [];
		for (const el of Array.from(doc.querySelectorAll("link, style"))) {
			if (el.localName === "style") css.push(await this.styleText(el.textContent ?? "", path));
			else if (/stylesheet/i.test(el.getAttribute("rel") ?? "")) {
				const sheet = resolvePath(path, el.getAttribute("href") ?? "");
				const t = await this.zip.text(sheet);
				if (t) css.push(await this.styleText(t, sheet));
			}
		}
		// Pictures from the book (attributes only: the chapter's structure stays as it is, for CFIs).
		for (const img of Array.from(doc.querySelectorAll("img"))) {
			const src = img.getAttribute("src");
			if (src && !/^(data|https?|blob):/i.test(src)) {
				const url = await this.url(resolvePath(path, src));
				if (url) img.setAttribute("src", url);
				// The picture's file in the book (to keep a copy of it in the vault).
				img.setAttribute("data-opc-src", resolvePath(path, src));
			}
		}
		for (const img of byLocal(doc, "image")) {
			const href = img.getAttribute("xlink:href") ?? img.getAttributeNS("http://www.w3.org/1999/xlink", "href") ?? img.getAttribute("href");
			if (href && !/^(data|https?|blob):/i.test(href)) {
				const url = await this.url(resolvePath(path, href));
				if (url) {
					img.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", url);
					img.setAttribute("href", url);
					img.setAttribute("data-opc-src", resolvePath(path, href));
				}
			}
		}
		return { doc, bodyStep, css };
	}

	/** The spine index of a link inside the book ("ch2.xhtml#sec"), from chapter `from`. */
	linkTarget(from: number, href: string): { spine: number; fragment: string } | null {
		const base = this.spine[from]?.item.path ?? "";
		const path = href.startsWith("#") ? base : resolvePath(base, href);
		const spine = this.spineIndexOf(path);
		return spine < 0 ? null : { spine, fragment: href.split("#")[1] ?? "" };
	}

	close(): void {
		for (const url of this.urls.values()) URL.revokeObjectURL(url);
		this.urls.clear();
	}
}
