/**
 * A panel of options beside a view (zoom grid, 3D view): a title with ×, then titled groups of
 * choices (one under another, each with its icon) and sliders. Built again after each change; the
 * scroll place is kept. Styles: presentation/styles.css (opc-zg-panel…).
 */
import { setIcon } from "obsidian";

export interface PanelChoice {
	id: string;
	icon: string;
	label: string;
	on: boolean;
	run(): void;
}
export interface PanelSlider {
	id: string;
	label: string;
	min: number;
	max: number;
	step: number;
	value: number;
	show(v: number): string;
	change(v: number): void;
}

export function optionsPanel(el: HTMLElement, head: { title: string; closeLabel: string; close(): void }) {
	const top = el.scrollTop;
	el.empty();
	const press = (b: HTMLElement, run: () => void) => {
		b.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			run();
		});
	};
	const bar = el.createDiv({ cls: "opc-zg-panel-head" });
	bar.createSpan({ text: head.title });
	const x = bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": head.closeLabel } });
	setIcon(x, "x");
	press(x, () => head.close());
	return {
		press,
		title(text: string, info?: string) {
			el.createDiv({ cls: "opc-zg-panel-title", text });
			if (info) el.createDiv({ cls: "opc-zg-panel-info", text: info });
		},
		choices(items: PanelChoice[]) {
			const box = el.createDiv({ cls: "opc-zg-panel-choices" });
			for (const it of items) {
				const b = box.createEl("button", { cls: "opc-zg-choice", attr: { "data-choice": it.id, "aria-pressed": String(it.on) } });
				b.toggleClass("is-active", it.on);
				setIcon(b.createSpan({ cls: "opc-zg-choice-icon" }), it.icon);
				b.createSpan({ text: it.label });
				press(b, () => it.run());
			}
		},
		slider(s: PanelSlider) {
			const row = el.createDiv({ cls: "opc-zg-panel-slider" });
			const name = row.createDiv({ cls: "opc-zg-panel-label" });
			name.createSpan({ text: s.label });
			const val = name.createSpan({ cls: "opc-zg-panel-value", text: s.show(s.value) });
			const input = row.createEl("input", { type: "range", attr: { "data-choice": s.id, min: String(s.min), max: String(s.max), step: String(s.step), "aria-label": s.label } });
			input.value = String(s.value);
			input.addEventListener("input", () => val.setText(s.show(Number(input.value))));
			input.addEventListener("change", () => s.change(Number(input.value)));
		},
		/** All rows are in: back to where it was scrolled. */
		done() {
			el.scrollTop = top;
		},
	};
}
