/** How the infinite map looks, in one panel opened from its bar: families' colors and borders, areas round them, each generation's size. */
import type { ModuleContext } from "../../core/module";
import { optionsPanel } from "../../ui/options-panel";
import { TABLE_PALETTES, type TablePalette } from "./indent-table";
import { LOOK_LIMITS, type MapLook } from "./look";

type T = ModuleContext<object>["t"];
type Key = Parameters<T>[0];

export interface LookPanelHost {
	t: T;
	look(): MapLook;
	set(patch: Partial<MapLook>): void;
	/** The first five generations' sizes against their mothers' (0–1). */
	levels(): number[];
	/** Null: sizes can't be changed here (a read-only board, the grid's sizes). */
	setLevels: ((levels: number[] | undefined) => void) | null;
	/** The other ways to size branches (a menu). */
	more(): void;
	close(): void;
}

export function renderLookPanel(el: HTMLElement, host: LookPanelHost): void {
	const { t } = host;
	const o = host.look();
	const k = (key: string) => t(`infiniteMap.look.${key}` as Key);
	const panel = optionsPanel(el, { title: k("name"), closeLabel: k("close"), close: () => host.close() });
	const choices = <K extends keyof MapLook>(key: K, items: [MapLook[K], string][]) =>
		panel.choices(items.map(([v, icon]) => ({ id: `${key}-${String(v)}`, icon, label: k(`${key}.${String(v)}`), on: o[key] === v, run: () => host.set({ [key]: v }) })));
	const slider = (id: keyof typeof LOOK_LIMITS, unit: string, zero?: string) =>
		panel.slider({ id, label: k(id), min: LOOK_LIMITS[id][0], max: LOOK_LIMITS[id][1], step: 1, value: o[id], show: (v) => (v === 0 && zero ? zero : `${v}${unit}`), change: (v) => host.set({ [id]: v }) });

	panel.title(k("paint"), k("paint.info"));
	choices("paint", [["none", "ban"], ["mother", "git-fork"], ["branch", "network"], ["level", "layers"], ["tag", "tag"]]);
	if (o.paint !== "none") {
		choices("on", [["border", "square"], ["back", "paint-bucket"], ["both", "square-square"]]);
		const row = el.createDiv({ cls: "opc-imap-table-palettes" });
		for (const name of Object.keys(TABLE_PALETTES) as TablePalette[]) {
			const b = row.createEl("button", { cls: "opc-zg-choice", attr: { "data-choice": `palette-${name}`, "aria-label": t(`infiniteMap.table.palette.${name}` as Key), "aria-pressed": String(o.palette === name) } });
			b.toggleClass("is-active", o.palette === name);
			for (const c of TABLE_PALETTES[name]) b.createSpan().style.backgroundColor = c;
			panel.press(b, () => host.set({ palette: name }));
		}
		if (o.on !== "border") slider("strength", "%");
		panel.choices([
			{ id: "wires", icon: "spline", label: k("wires"), on: o.wires, run: () => host.set({ wires: !o.wires }) },
			{ id: "keep", icon: "lock", label: k("keep"), on: o.keep, run: () => host.set({ keep: !o.keep }) },
		]);
	}

	panel.title(k("dash"));
	choices("dash", [["own", "ban"], ["mother", "git-fork"], ["dashed", "square-dashed"], ["dotted", "grip"]]);
	slider("width", " px", k("width.own"));

	panel.title(k("area"), k("area.info"));
	choices("area", [["none", "ban"], ["line", "square-dashed"], ["back", "paint-bucket"], ["both", "square-square"]]);
	if (o.area !== "none") {
		slider("areaPad", " px");
		if (o.area !== "line") slider("areaStrength", "%");
	}

	const set = host.setLevels;
	if (set) {
		panel.title(k("levels"), k("levels.info"));
		const now = host.levels();
		now.forEach((v, i) =>
			panel.slider({
				id: `level-${i + 1}`,
				label: i === now.length - 1 ? k("level.deeper") : t("infiniteMap.look.level", { n: i + 1 }),
				min: 10,
				max: 100,
				step: 5,
				value: Math.round(v * 100),
				show: (p) => `${p}%`,
				change: (p) => set(now.map((x, j) => (j === i ? p / 100 : x))),
			}),
		);
		panel.choices([
			{ id: "levels-same", icon: "equal", label: k("levels.same"), on: now.every((v) => v >= 0.999), run: () => set(undefined) },
			{ id: "levels-more", icon: "wand-sparkles", label: k("levels.more"), on: false, run: () => host.more() },
		]);
	}
	panel.done();
}
