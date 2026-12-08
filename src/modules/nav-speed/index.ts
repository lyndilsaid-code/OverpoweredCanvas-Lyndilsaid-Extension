import { Menu, Setting, setTooltip } from "obsidian";
import { defineModule } from "../../core/module";
import { mergeWithDefaults } from "../../settings/settings";
import { clampSpeed, DEFAULT_SPEED, MAX_SPEED, MIN_SPEED, SPEEDS, speedLabel } from "./gain";
import { attachSpeed, navSpeed, navSpeedHost } from "./layer";

interface NavSpeedSettings {
	/** How much faster the wheel, the trackpad and the fingers zoom and pan (1 = as usual). */
	speed: number;
	/** Zoom speed of its own (pinch, Ctrl+wheel, zoom buttons); 0 = the same as `speed`. */
	zoomSpeed: number;
}

const DEFAULTS: NavSpeedSettings = { speed: DEFAULT_SPEED, zoomSpeed: 0 };

/**
 * Navigation speed: one setting for how fast zooming, panning and scrolling go everywhere (the
 * board, the grid and its panes, the infinite map, the column view, the reader). A chip on each
 * bar shows the speed; a tap on it picks another one.
 */
export const navSpeedModule = defineModule<NavSpeedSettings>({
	id: "nav-speed",
	name: "navSpeed.name",
	description: "navSpeed.desc",
	group: "navigation",
	defaultEnabled: true,
	defaultSettings: DEFAULTS,
	sanitizeSettings: (raw, defaults) => {
		const s = mergeWithDefaults(raw, defaults);
		return { speed: clampSpeed(s.speed), zoomSpeed: s.zoomSpeed === 0 ? 0 : clampSpeed(s.zoomSpeed) };
	},

	enable(ctx) {
		const chips = new Set<HTMLElement>();
		const setSpeed = (speed: number) => void ctx.updateSettings({ speed: clampSpeed(speed) });

		const speedMenu = (at: { x: number; y: number }) => {
			const menu = new Menu();
			for (const k of SPEEDS)
				menu.addItem((item) =>
					item
						.setTitle(k === 1 ? ctx.t("navSpeed.normal", { speed: speedLabel(k) }) : speedLabel(k))
						.setChecked(Math.abs(ctx.settings.speed - k) < 0.001)
						.onClick(() => setSpeed(k)),
				);
			menu.showAtPosition(at);
		};

		const paint = (chip: HTMLElement) => {
			chip.setText(speedLabel(ctx.settings.speed));
			chip.toggleClass("is-active", ctx.settings.speed !== 1);
		};

		const mountChip = (parent: HTMLElement, cls = "clickable-icon") => {
			const chip = parent.createEl("button", { cls: `${cls} opc-speed-chip`, attr: { "aria-label": ctx.t("navSpeed.chip") } });
			setTooltip(chip, ctx.t("navSpeed.chip"));
			paint(chip);
			chip.addEventListener("pointerdown", (e) => e.stopPropagation());
			chip.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				const r = chip.getBoundingClientRect();
				speedMenu({ x: r.left, y: r.bottom });
			});
			chips.add(chip);
			return chip;
		};

		const apply = () => {
			navSpeed.k = ctx.settings.speed;
			navSpeed.z = ctx.settings.zoomSpeed || ctx.settings.speed;
			for (const chip of [...chips]) {
				if (!chip.isConnected) chips.delete(chip);
				else paint(chip);
			}
		};
		apply();
		ctx.onSettingsChange(apply);

		navSpeedHost.mountChip = mountChip;
		navSpeedHost.attach = attachSpeed;
		ctx.register(() => {
			navSpeed.k = 1;
			navSpeed.z = 1;
			navSpeedHost.mountChip = null;
			navSpeedHost.attach = null;
			for (const chip of chips) chip.remove();
			chips.clear();
		});

		const step = (dir: 1 | -1) => {
			const now = ctx.settings.speed;
			const next = dir > 0 ? SPEEDS.find((k) => k > now + 0.001) : [...SPEEDS].reverse().find((k) => k < now - 0.001);
			if (next !== undefined) setSpeed(next);
		};
		ctx.addCommand({ id: "faster", name: ctx.t("navSpeed.faster"), icon: "chevrons-up", callback: () => step(1) });
		ctx.addCommand({ id: "slower", name: ctx.t("navSpeed.slower"), icon: "chevrons-down", callback: () => step(-1) });

		// Registered last: it runs at once for the boards already open.
		ctx.onCanvas((canvas) => {
			const detach = attachSpeed(canvas.wrapperEl);
			const group = canvas.canvasControlsEl.createDiv({ cls: "canvas-control-group mod-raised opc-speed-control" });
			mountChip(group, "canvas-control-item");
			return () => {
				detach();
				group.remove();
			};
		});
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("navSpeed.speed.name"))
			.setDesc(ctx.t("navSpeed.speed.desc"))
			.addSlider((s) =>
				s
					.setLimits(MIN_SPEED, MAX_SPEED, 0.25)
					.setValue(ctx.settings.speed)
					.setDynamicTooltip()
					.onChange((v) => ctx.updateSettings({ speed: clampSpeed(v) })),
			);
		new Setting(el)
			.setName(ctx.t("navSpeed.zoomSpeed.name"))
			.setDesc(ctx.t("navSpeed.zoomSpeed.desc"))
			.addDropdown((d) => {
				d.addOption("0", ctx.t("navSpeed.zoomSpeed.same"));
				for (const k of [0.5, 1, 1.5, 2, 3, 4, 6, 8]) d.addOption(String(k), speedLabel(k));
				d.setValue(String(ctx.settings.zoomSpeed)).onChange((v) => ctx.updateSettings({ zoomSpeed: Number(v) }));
			});
	},
});
