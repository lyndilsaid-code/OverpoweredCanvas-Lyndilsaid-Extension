/**
 * Schema mode: the outline as Markdown. Headings become `#` lines, everything else nested bullets
 * under the heading above it. A card's text is written as it is in the card (links, embeds and
 * marks untouched): its lines after the first go on, indented, under its bullet.
 *
 * Headings past H6 (`deep`):
 * - "callout": a collapsible callout `> [!h7]+ Title` holding what is under it (styled as a
 *   heading by the heading styles; folds like one);
 * - "bold": a bold list item, its content nested under it (plain Markdown; lists fold too);
 * - "h6": written as H6.
 */
import type { SchemaItem } from "./model";

export type DeepHeadings = "callout" | "bold" | "h6";

export function outlineToMarkdown(items: readonly SchemaItem[], textOf: (item: SchemaItem) => string = (i) => i.text, deep: DeepHeadings = "callout"): string {
	const out: string[] = [];
	/** Lines go out with a prefix (the "> " of the callouts they are in). */
	const emit = (prefix: string, line: string) => out.push(line ? `${prefix}${line}` : prefix.trimEnd());
	const blank = (prefix: string) => {
		const last = out[out.length - 1];
		if (out.length && last !== prefix.trimEnd() && last !== "") emit(prefix, "");
	};
	const bullet = (item: SchemaItem, depth: number, prefix: string, bold = false) => {
		const pad = "\t".repeat(depth);
		const [first = "", ...rest] = textOf(item).split("\n");
		emit(prefix, `${pad}- ${bold ? `**${first}**` : first}`);
		for (const line of rest) emit(prefix, `${pad}  ${line}`);
		for (const c of item.children) write(c, depth + 1, prefix);
	};
	const heading = (item: SchemaItem, prefix: string) => {
		const level = Math.max(1, item.heading!);
		const text = textOf(item).replace(/\s*\n\s*/g, " ");
		if (level > 6 && deep === "callout") {
			blank(prefix);
			emit(prefix, `> [!h${Math.min(9, level)}]+ ${text}`);
			const inner = `${prefix}> `;
			for (const c of item.children) write(c, 0, inner);
			emit(prefix, "");
			return;
		}
		if (level > 6 && deep === "bold") {
			bullet(item, 0, prefix, true);
			return;
		}
		blank(prefix);
		emit(prefix, `${"#".repeat(Math.min(6, level))} ${text}`);
		emit(prefix, "");
		for (const c of item.children) write(c, 0, prefix);
	};
	const write = (item: SchemaItem, depth: number, prefix: string) => {
		if (item.heading !== undefined && depth === 0) heading(item, prefix);
		else bullet(item, depth, prefix);
	};
	for (const item of items) write(item, 0, "");
	while (out.length && out[out.length - 1] === "") out.pop();
	return `${out.join("\n")}\n`;
}
