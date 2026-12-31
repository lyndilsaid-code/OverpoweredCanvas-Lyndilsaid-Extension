import { TFile, type App } from "obsidian";
import { placeLink } from "./links";
import type { ReaderSettings } from "./settings";

/** What a highlight is outside its book: its link (after its picture, when it is an area). */
export function highlightLink(app: App, s: Readonly<ReaderSettings>, file: TFile, h: { anchor: string; text: string; color: string | null; image?: string }): string {
	const link = placeLink(app.metadataCache.fileToLinktext(file, "", false), h.anchor, h.text, h.color, { icon: s.icon, position: s.position, withColor: s.withColor });
	const image = h.image ? app.vault.getAbstractFileByPath(h.image) : null;
	return image instanceof TFile ? `![[${app.metadataCache.fileToLinktext(image, "", false)}]] ${link}` : link;
}
