/**
 * The font list (Lyndilsaid Extension): every font family the system has, to give cards any of
 * them. On a computer the system can list its fonts; where it can't (iPad), the common families
 * of every system are tried and those that are there are offered. A name typed in the search can
 * be used as it is, for a font the list missed.
 */
import { SuggestModal, type App } from "obsidian";
import { FONT_FAMILY } from "../../data/schema";
import type { I18nKey } from "../../i18n";

/** Common families of Windows, macOS, iPadOS, Android and Linux, tried where the system can't list its fonts. */
const CANDIDATES = [
	// Windows
	"Arial", "Arial Black", "Bahnschrift", "Calibri", "Cambria", "Candara", "Comic Sans MS", "Consolas", "Constantia", "Corbel", "Courier New", "Ebrima", "Franklin Gothic Medium", "Gabriola", "Gadugi", "Georgia", "Impact", "Ink Free", "Javanese Text", "Leelawadee UI", "Lucida Console", "Lucida Sans Unicode", "Malgun Gothic", "Microsoft Himalaya", "Microsoft JhengHei", "Microsoft Sans Serif", "Microsoft YaHei", "MV Boli", "Myanmar Text", "Nirmala UI", "Palatino Linotype", "Segoe Print", "Segoe Script", "Segoe UI", "Segoe UI Historic", "SimSun", "Sitka Text", "Sylfaen", "Tahoma", "Times New Roman", "Trebuchet MS", "Verdana", "Yu Gothic",
	// Apple (macOS, iPadOS)
	"Academy Engraved LET", "American Typewriter", "Andale Mono", "Apple Chancery", "Apple SD Gothic Neo", "Arial Hebrew", "Arial Rounded MT Bold", "Avenir", "Avenir Next", "Avenir Next Condensed", "Baskerville", "Big Caslon", "Bodoni 72", "Bodoni 72 Oldstyle", "Bodoni 72 Smallcaps", "Bradley Hand", "Brush Script MT", "Chalkboard", "Chalkboard SE", "Chalkduster", "Charter", "Cochin", "Copperplate", "Courier", "Didot", "DIN Alternate", "DIN Condensed", "Euphemia UCAS", "Futura", "Geneva", "Gill Sans", "Helvetica", "Helvetica Neue", "Herculanum", "Hiragino Sans", "Hoefler Text", "Iowan Old Style", "Kailasa", "Kefa", "Kohinoor Devanagari", "Lucida Grande", "Luminari", "Marker Felt", "Menlo", "Monaco", "Noteworthy", "Optima", "Palatino", "Papyrus", "Party LET", "PingFang SC", "Rockwell", "Savoye LET", "Skia", "Snell Roundhand", "SF Pro", "SF Mono", "Symbol", "Thonburi", "Times", "Trattatello", "Zapfino",
	// Android, Linux and others
	"Roboto", "Roboto Slab", "Roboto Mono", "Noto Sans", "Noto Serif", "Noto Sans Mono", "Open Sans", "Droid Sans", "Droid Serif", "Ubuntu", "Ubuntu Mono", "Cantarell", "DejaVu Sans", "DejaVu Serif", "DejaVu Sans Mono", "Liberation Sans", "Liberation Serif", "Liberation Mono", "Fira Sans", "Fira Code", "Source Sans Pro", "Source Serif Pro", "Source Code Pro", "Inter", "Lato", "Montserrat", "Comic Neue", "JetBrains Mono", "Cascadia Code",
];

/** The row that imports fonts. */
const IMPORT = "\u0001import";

const SAMPLE = "mmmmmmmmmmlliWWQ@#ãç 0123456789";
const BASES = ["monospace", "serif", "sans-serif"] as const;

/** Whether the system has this family: text in it measures unlike every generic fallback. */
export function hasFont(doc: Document, family: string): boolean {
	const ctx = doc.createElement("canvas").getContext("2d");
	if (!ctx) return false;
	const width = (font: string) => {
		ctx.font = font;
		return ctx.measureText(SAMPLE).width;
	};
	return BASES.some((base) => Math.abs(width(`72px "${family}", ${base}`) - width(`72px ${base}`)) > 0.5);
}

interface LocalFont {
	family: string;
}

/** The families the system has, sorted by name. */
export async function systemFonts(doc: Document): Promise<string[]> {
	const out = new Set<string>();
	const query = (doc.defaultView as unknown as { queryLocalFonts?: () => Promise<LocalFont[]> } | null)?.queryLocalFonts;
	if (query) {
		try {
			// A permission prompt left unanswered must not hold the list back.
			const timeout = new Promise<LocalFont[]>((resolve) => doc.defaultView?.setTimeout(() => resolve([]), 2000));
			for (const f of await Promise.race([query.call(doc.defaultView), timeout])) if (FONT_FAMILY.test(f.family)) out.add(f.family);
		} catch {
			// Not allowed here: the families tried one by one below.
		}
	}
	for (const name of CANDIDATES) if (!out.has(name) && hasFont(doc, name)) out.add(name);
	return [...out].sort((a, b) => a.localeCompare(b));
}

/** The family as a CSS value: the family, then the canvas's own text font for letters it lacks. */
export function familyCss(family: string): string {
	return `"${family}", var(--font-text, sans-serif)`;
}

/** A searchable list of the system's fonts, each shown in itself; a typed name can be used too. */
export class FontPickerModal extends SuggestModal<string> {
	private fonts: string[] = [];

	constructor(
		app: App,
		private readonly t: (key: I18nKey, vars?: Record<string, string | number>) => string,
		private readonly current: string | undefined,
		private readonly choose: (family: string) => void,
		/** Fonts imported into the fonts folder, and the way to import more (first row of the list). */
		private readonly imported: { families: () => string[]; add: () => void } | null = null,
	) {
		super(app);
		this.setPlaceholder(t("textAlign.font.search"));
		this.limit = 400;
	}

	override onOpen(): void {
		super.onOpen();
		void systemFonts(this.containerEl.doc).then((fonts) => {
			const own = this.imported?.families() ?? [];
			this.fonts = [...new Set([...own, ...fonts])].sort((a, b) => a.localeCompare(b));
			// Show the list now that it is known.
			this.inputEl.dispatchEvent(new Event("input"));
		});
	}

	getSuggestions(query: string): string[] {
		const q = query.trim().toLowerCase();
		const found = q ? this.fonts.filter((f) => f.toLowerCase().includes(q)) : this.fonts;
		const typed = query.trim();
		// A name the list doesn't have: offered as typed, first.
		if (typed && FONT_FAMILY.test(typed) && !this.fonts.some((f) => f.toLowerCase() === q)) return [`\u0000${typed}`, ...found];
		// Without a search: importing fonts comes first.
		return this.imported && !typed ? [IMPORT, ...found] : found;
	}

	renderSuggestion(value: string, el: HTMLElement): void {
		if (value === IMPORT) {
			el.createDiv({ cls: "opc-font-row opc-font-import", text: this.t("textAlign.fonts.import") });
			return;
		}
		const own = this.imported?.families().includes(value);
		const typed = value.startsWith("\u0000");
		const family = typed ? value.slice(1) : value;
		const row = el.createDiv({ cls: "opc-font-row", text: typed ? this.t("textAlign.font.use", { name: family }) : family });
		row.style.fontFamily = familyCss(family);
		if (!typed && family === this.current) el.addClass("is-selected-font");
		if (own) el.createDiv({ cls: "opc-font-note", text: this.t("textAlign.fonts.own") });
	}

	onChooseSuggestion(value: string): void {
		if (value === IMPORT) return this.imported?.add();
		this.choose(value.startsWith("\u0000") ? value.slice(1) : value);
	}
}
