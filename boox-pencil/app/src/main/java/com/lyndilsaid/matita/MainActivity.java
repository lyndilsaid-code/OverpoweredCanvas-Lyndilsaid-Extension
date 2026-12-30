package com.lyndilsaid.matita;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.Locale;

public final class MainActivity extends Activity {
	private PageView page;
	private FrameLayout over;
	private TextView modeButton;
	private TextView screenButton;
	private TextView message;
	private PencilSettings pencil = new PencilSettings();
	private float roughness = 0.5f;
	private int grain = 1;
	private boolean mono;
	private int screen;
	/** What the person saw in the boxes of the automatic test, from box 2. */
	private final int[] seen = new int[Texts.SCREENS.length - OnyxInk.BOXES];
	private boolean asked;
	private float dp;

	@Override
	protected void onCreate(Bundle state) {
		super.onCreate(state);
		dp = getResources().getDisplayMetrics().density;
		// The automatic check starts the Boox part on an emulator too, to see that it fails quietly.
		mono = OnyxInk.isBoox() || getIntent().getBooleanExtra("boox", false);
		page = new PageView(this, mono);

		LinearLayout bar = new LinearLayout(this);
		bar.setBackgroundColor(Color.WHITE);
		bar.setBaselineAligned(false);
		modeButton = button(Texts.MODES[0], () -> {
			page.setMode((page.mode() + 1) % Texts.MODES.length, screen);
			names();
		});
		screenButton = button(Texts.SCREENS[screen], () -> {
			// H, I and J hang on a Note Air 2: the boxes of the automatic test took their place.
			do screen = (screen + 1) % Texts.SCREENS.length;
			while (screen >= OnyxInk.LINES && screen < OnyxInk.LINES + 3);
			page.setMode(page.mode(), screen);
			names();
		});
		if (page.isBoox()) {
			bar.addView(modeButton, cell());
			bar.addView(screenButton, cell());
			bar.addView(button(Texts.AUTO, this::openTest), cell());
		}
		bar.addView(button(Texts.PENCIL, this::openPencil), cell());
		bar.addView(button(Texts.UNDO, () -> withPage(page::undo)), cell());
		bar.addView(button(Texts.REDRAW, () -> withPage(() -> page.redraw(this::redrawn))), cell());
		bar.addView(button(Texts.CLEAR, () -> withPage(page::clear)), cell());
		bar.addView(button(Texts.INFO, this::openInfo), cell());

		message = new TextView(this);
		message.setTextColor(Color.BLACK);
		message.setTextSize(14);
		message.setPadding(px(12), px(2), px(12), px(4));
		message.setSingleLine(true);

		FrameLayout desk = new FrameLayout(this);
		desk.addView(page, new FrameLayout.LayoutParams(-1, -1));
		over = new FrameLayout(this);
		over.setVisibility(View.GONE);
		desk.addView(over, new FrameLayout.LayoutParams(-1, -1));

		View line = new View(this);
		line.setBackgroundColor(Color.BLACK);

		LinearLayout all = new LinearLayout(this);
		all.setOrientation(LinearLayout.VERTICAL);
		all.setBackgroundColor(Color.WHITE);
		all.addView(bar, new LinearLayout.LayoutParams(-1, -2));
		all.addView(message, new LinearLayout.LayoutParams(-1, -2));
		all.addView(line, new LinearLayout.LayoutParams(-1, px(1)));
		all.addView(desk, new LinearLayout.LayoutParams(-1, 0, 1));
		all.setOnApplyWindowInsetsListener((v, insets) -> {
			v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
					insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
			return insets.consumeSystemWindowInsets();
		});
		setContentView(all);

		page.setPaper(new Paper(roughness, grain), mono);
		page.whenReady(() -> {
			if (over.getVisibility() != View.VISIBLE) page.setMode(page.mode(), screen);
		});
	}

	@Override
	protected void onPause() {
		page.pause();
		super.onPause();
	}

	@Override
	protected void onResume() {
		super.onResume();
		if (over.getVisibility() != View.VISIBLE && !page.isTesting()) page.resume();
	}

	@Override
	protected void onDestroy() {
		page.release();
		super.onDestroy();
	}

	/** Runs a page action with the panel free to show it, then gives the pen back. */
	private void withPage(Runnable action) {
		message.setText("");
		page.pause();
		action.run();
		page.resume();
	}

	private void redrawn(int different) {
		if (page.mode() == PageView.BOOX) message.setText(Texts.REDRAWN);
		else if (different == 0) message.setText(Texts.SAME);
		else message.setText(String.format(Locale.ITALIAN, Texts.DIFFERENT, different));
	}

	private void names() {
		modeButton.setText(Texts.MODES[page.mode()]);
		screenButton.setText(Texts.SCREENS[screen]);
		screenButton.setVisibility(page.mode() == PageView.OURS ? View.VISIBLE : View.INVISIBLE);
		message.setText("");
	}

	// ---- the pencil's panel

	private interface Get {
		float value();
	}

	private interface Set {
		void value(float v);
	}

	private void openPencil() {
		LinearLayout list = panel();
		ImageView sample = new ImageView(this);
		sample.setScaleType(ImageView.ScaleType.FIT_XY);
		list.addView(sample, new LinearLayout.LayoutParams(-1, px(110)));
		Runnable changed = () -> {
			page.setPencil(pencil);
			page.setPaper(new Paper(roughness, grain), mono);
			sample(sample);
		};
		row(list, Texts.SIZE, 0.1f, 0.3f, 6f, true, () -> pencil.sizeMm, v -> pencil.sizeMm = v, changed);
		row(list, Texts.PRESSURE_DARK, 0.1f, 0, 1, false, () -> pencil.pressureDark, v -> pencil.pressureDark = v, changed);
		row(list, Texts.MAX_DARK, 0.1f, 0.1f, 1, false, () -> pencil.maxDark, v -> pencil.maxDark = v, changed);
		row(list, Texts.PRESSURE_SIZE, 0.1f, 0, 1, false, () -> pencil.pressureSize, v -> pencil.pressureSize = v, changed);
		row(list, Texts.TILT, 0.1f, 0, 1, false, () -> pencil.tilt, v -> pencil.tilt = v, changed);
		row(list, Texts.SOFTNESS, 0.1f, 0, 1, false, () -> pencil.softness, v -> pencil.softness = v, changed);
		row(list, Texts.ROUGHNESS, 0.1f, 0, 1, false, () -> roughness, v -> roughness = v, changed);
		row(list, Texts.GRAIN, 1, 1, 6, false, () -> grain, v -> grain = Math.round(v), changed);

		LinearLayout look = new LinearLayout(this);
		look.setGravity(Gravity.CENTER_VERTICAL);
		look.addView(label(Texts.LOOK), new LinearLayout.LayoutParams(0, -2, 1));
		TextView[] lookButton = new TextView[1];
		lookButton[0] = button(mono ? Texts.POINTS_ON : Texts.POINTS_OFF, () -> {
			mono = !mono;
			lookButton[0].setText(mono ? Texts.POINTS_ON : Texts.POINTS_OFF);
			changed.run();
		});
		look.addView(lookButton[0], new LinearLayout.LayoutParams(px(230), px(48)));
		list.addView(look);

		LinearLayout end = new LinearLayout(this);
		end.addView(button(Texts.RESET, () -> {
			pencil = new PencilSettings();
			roughness = 0.5f;
			grain = 1;
			mono = page.isBoox();
			changed.run();
			closePanel();
			openPencil();
		}), cell());
		end.addView(button(Texts.CLOSE, this::closePanel), cell());
		list.addView(end);
		sample.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
			if (r - l != or - ol) v.post(() -> sample(sample));
		});
	}

	/** A stroke from no pressure to full, upright above and tilted below. */
	private void sample(ImageView view) {
		int w = view.getWidth();
		int h = view.getHeight();
		if (w <= 0 || h <= 0) return;
		PencilEngine e = new PencilEngine(w, h, page.pxPerMm(), new Paper(roughness, grain));
		e.setMono(mono);
		for (int k = 0; k < 2; k++) {
			Stroke s = new Stroke(pencil, false);
			for (int i = 0; i <= 100; i++) {
				float u = i / 100f;
				float y = h * (k == 0 ? 0.25f : 0.68f) + (float) Math.sin(u * 12) * h * 0.08f;
				s.add(w * (0.05f + 0.88f * u), y, u, k == 0 ? 0 : 1.1f, 1.2f);
			}
			e.draw(s);
		}
		int[] out = new int[w * h];
		e.render(0, 0, w, h, out);
		view.setImageBitmap(Bitmap.createBitmap(out, w, h, Bitmap.Config.ARGB_8888));
	}

	private void row(LinearLayout list, String name, float step, float min, float max, boolean mm, Get get, Set set, Runnable changed) {
		LinearLayout row = new LinearLayout(this);
		row.setGravity(Gravity.CENTER_VERTICAL);
		TextView value = label("");
		value.setGravity(Gravity.CENTER);
		Runnable show = () -> {
			float v = get.value();
			value.setText(mm ? String.format(Locale.ITALIAN, "%.1f mm", v)
					: String.valueOf(Math.round(step < 1 ? v * 10 : v)));
		};
		row.addView(label(name), new LinearLayout.LayoutParams(0, -2, 1));
		row.addView(button("−", () -> {
			set.value(Math.max(min, stepped(get.value(), step, -1, mm)));
			show.run();
			changed.run();
		}), new LinearLayout.LayoutParams(px(64), px(48)));
		row.addView(value, new LinearLayout.LayoutParams(px(90), -2));
		row.addView(button("+", () -> {
			set.value(Math.min(max, stepped(get.value(), step, 1, mm)));
			show.run();
			changed.run();
		}), new LinearLayout.LayoutParams(px(64), px(48)));
		show.run();
		list.addView(row);
	}

	/** Whole steps (no 0.7999); thick pencils grow faster. */
	private static float stepped(float v, float step, int way, boolean mm) {
		float s = mm && (v > 2 || v == 2 && way > 0) ? 0.5f : step;
		return Math.round((v + way * s) * 10) / 10f;
	}

	// ---- the automatic test

	private void openTest() {
		LinearLayout list = panel();
		list.addView(label(Texts.AUTO_HOW));
		list.addView(button(Texts.START, this::startTest), new LinearLayout.LayoutParams(-1, px(56)));
		list.addView(button(Texts.CLOSE, this::closePanel), new LinearLayout.LayoutParams(px(160), px(48)));
	}

	private void startTest() {
		over.setVisibility(View.GONE);
		over.removeAllViews();
		page.autoTest(this::askTest);
	}

	private void askTest() {
		asked = true;
		LinearLayout list = panel();
		list.addView(label(Texts.AUTO_ASK));
		for (int i = 0; i < seen.length; i++) {
			int n = i;
			LinearLayout row = new LinearLayout(this);
			row.setGravity(Gravity.CENTER_VERTICAL);
			row.addView(label(String.valueOf(i + 2)), new LinearLayout.LayoutParams(px(36), -2));
			TextView[] answer = new TextView[1];
			answer[0] = button(Texts.SEEN[seen[n]], () -> {
				seen[n] = (seen[n] + 1) % Texts.SEEN.length;
				answer[0].setText(Texts.SEEN[seen[n]]);
			});
			row.addView(answer[0], cell());
			row.addView(button(Texts.TRY, () -> {
				screen = OnyxInk.BOXES + n;
				over.setVisibility(View.GONE);
				over.removeAllViews();
				page.setMode(PageView.OURS, screen);
				names();
			}), cell());
			list.addView(row);
		}
		list.addView(button(Texts.SHARE, this::shareLog), new LinearLayout.LayoutParams(-1, px(48)));
		list.addView(button(Texts.AGAIN, this::openTest), new LinearLayout.LayoutParams(-1, px(48)));
		list.addView(button(Texts.CLOSE, this::closePanel), new LinearLayout.LayoutParams(px(160), px(48)));
	}

	private void shareLog() {
		NoteFiles.share(this, "log-matita.txt",
				(info() + (page.isBoox() ? "\nCOMANDI DEL BOOX\n" + OnyxInk.doors() : "")).getBytes(java.nio.charset.StandardCharsets.UTF_8),
				"text/plain");
	}

	// ---- Info

	private void openInfo() {
		LinearLayout list = panel();
		list.addView(button(Texts.SHARE, this::shareLog), new LinearLayout.LayoutParams(-1, px(48)));
		if (asked) list.addView(button("Risposte alla prova automatica", this::askTest), new LinearLayout.LayoutParams(-1, px(48)));
		TextView text = label(info());
		text.setTextSize(17);
		text.setLineSpacing(0, 1.3f);
		text.setTextIsSelectable(true);
		list.addView(text);
		list.addView(button(Texts.CLOSE, this::closePanel), new LinearLayout.LayoutParams(px(160), px(48)));
	}

	private String info() {
		StringBuilder b = new StringBuilder();
		b.append(page.device()).append('\n');
		b.append("App ").append(version()).append(", ").append(Texts.MODES[page.mode()]);
		if (page.isBoox() && page.mode() == PageView.OURS) b.append(", ").append(Texts.SCREENS[screen]);
		b.append('\n');
		b.append("Punti ricevuti dalla penna: ").append(page.points).append('\n');
		b.append("Pressione massima sentita: ").append(Math.round(page.maxPressure * 100)).append("%\n");
		b.append("Inclinazione massima sentita: ").append(Math.round(Math.toDegrees(page.maxTilt))).append("°\n");
		b.append("Tempi dell'app in ms (penna, attesa, disegno, invio): ");
		for (int i = 0; i < 4; i++) b.append(i == 0 ? "" : ", ").append(page.time(i) < 0 ? "-" : page.time(i));
		b.append('\n');
		if (page.isBoox()) {
			b.append("Tratti letti dal Boox: ").append(page.strokesFromBoox).append('\n');
			if (!page.onyx().layer().isEmpty()) b.append("Disegno sul livello del Boox: ").append(page.onyx().layer()).append('\n');
			String error = page.onyx().error();
			b.append("Errori: ").append(error.isEmpty() ? "nessuno\n" : "\n" + error);
		}
		b.append(page.log());
		if (asked) {
			b.append("\nPROVA AUTOMATICA, visto dalla persona\n");
			for (int i = 0; i < seen.length; i++) b.append("Riquadro ").append(i + 2).append(": ").append(Texts.SEEN[seen[i]]).append('\n');
		}
		return b.toString();
	}

	private String version() {
		try {
			return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
		} catch (Exception e) {
			return "?";
		}
	}

	// ---- pieces

	private LinearLayout panel() {
		message.setText("");
		page.pause();
		over.removeAllViews();
		// A tap beside the panel closes it.
		over.setOnClickListener(v -> closePanel());
		LinearLayout list = new LinearLayout(this);
		list.setOrientation(LinearLayout.VERTICAL);
		list.setPadding(px(16), px(12), px(16), px(16));
		list.setClickable(true);
		ScrollView scroll = new ScrollView(this);
		scroll.setBackground(box());
		scroll.addView(list);
		int width = Math.min(px(560), getResources().getDisplayMetrics().widthPixels - px(16));
		over.addView(scroll, new FrameLayout.LayoutParams(width, -2, Gravity.TOP | Gravity.CENTER_HORIZONTAL));
		over.setVisibility(View.VISIBLE);
		return list;
	}

	private void closePanel() {
		over.setVisibility(View.GONE);
		over.removeAllViews();
		page.resume();
	}

	@Override
	public void onBackPressed() {
		if (over.getVisibility() == View.VISIBLE) closePanel();
		else super.onBackPressed();
	}

	private TextView label(String text) {
		TextView t = new TextView(this);
		t.setText(text);
		t.setTextColor(Color.BLACK);
		t.setTextSize(16);
		t.setPadding(px(4), px(8), px(4), px(8));
		return t;
	}

	private TextView button(String text, Runnable action) {
		TextView t = label(text);
		t.setTextSize(14);
		t.setGravity(Gravity.CENTER);
		t.setMaxLines(2);
		t.setBackground(box());
		t.setOnClickListener(v -> action.run());
		return t;
	}

	private LinearLayout.LayoutParams cell() {
		LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, px(48), 1);
		p.setMargins(px(3), px(4), px(3), px(4));
		return p;
	}

	private GradientDrawable box() {
		GradientDrawable d = new GradientDrawable();
		d.setColor(Color.WHITE);
		d.setStroke(Math.max(1, px(1)), Color.BLACK);
		d.setCornerRadius(px(6));
		return d;
	}

	private int px(float v) {
		return Math.round(v * dp);
	}
}
