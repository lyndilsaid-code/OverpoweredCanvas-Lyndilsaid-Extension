/**
 * Schema mode: the outline as Markdown. Headings become `#` lines (levels past 6 stay at 6 for
 * now), everything else nested bullets under the heading above it. A card's text is written as it
 * is in the card (links, embeds and marks untouched): its lines after the first go on, indented,
 * under its bullet.
 */
import type { SchemaItem } from "./model";

export function outlineToMarkdown(items: readonly SchemaItem[], textOf: (item: SchemaItem) => string = (i) => i.text): string {
	const out: string[] = [];
	const bullet = (item: SchemaItem, depth: number) => {
		const pad = "\t".repeat(depth);
		const [first = "", ...rest] = textOf(item).split("\n");
		out.push(`${pad}- ${first}`);
		for (const line of rest) out.push(`${pad}  ${line}`);
		for (const c of item.children) write(c, depth + 1);
	};
	const heading = (item: SchemaItem) => {
		if (out.length && out[out.length - 1] !== "") out.push("");
		const text = textOf(item).replace(/\s*\n\s*/g, " ");
		out.push(`${"#".repeat(Math.min(6, Math.max(1, item.heading!)))} ${text}`);
		out.push("");
		for (const c of item.children) write(c, 0);
	};
	const write = (item: SchemaItem, depth: number) => {
		if (item.heading !== undefined && depth === 0) heading(item);
		else bullet(item, depth);
	};
	for (const item of items) write(item, 0);
	while (out.length && out[out.length - 1] === "") out.pop();
	return `${out.join("\n")}\n`;
}
