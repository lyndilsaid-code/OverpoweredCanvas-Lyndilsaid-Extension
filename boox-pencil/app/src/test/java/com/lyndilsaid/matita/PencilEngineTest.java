package com.lyndilsaid.matita;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;

import org.junit.Test;

public class PencilEngineTest {
	private static final int W = 500;
	private static final int H = 400;

	private static PencilEngine engine() {
		return new PencilEngine(W, H, 9, new Paper(0.5f, 1));
	}

	private static int[] page(PencilEngine e) {
		int[] out = new int[W * H];
		e.render(0, 0, W, H, out);
		return out;
	}

	private static Area whole() {
		Area a = new Area();
		a.add(0, 0, W, H);
		return a;
	}

	private static Stroke scribble(long seed, PencilSettings s) {
		Random r = new Random(seed);
		Stroke k = new Stroke(s, false);
		float x = 250;
		float y = 200;
		for (int i = 0; i < 150; i++) {
			x += (r.nextFloat() - 0.5f) * 40;
			y += (r.nextFloat() - 0.5f) * 40;
			k.add(x, y, r.nextFloat(), r.nextFloat() * 1.3f, r.nextFloat() * 6 - 3);
		}
		return k;
	}

	/** Under the pen, after the pen lifts and drawn again: the same pixels each time. */
	@Test
	public void liveStrokeIsTheFinalOne() {
		for (boolean mono : new boolean[] { true, false }) {
			PencilEngine live = engine();
			live.setMono(mono);
			int[] screen = page(live);
			List<Stroke> strokes = new ArrayList<>();
			for (int n = 0; n < 6; n++) {
				Stroke s = scribble(n, new PencilSettings());
				strokes.add(s);
				live.begin(s.settings);
				for (int i = 0; i < s.size(); i++) {
					copy(live, live.add(s.get(i, 0), s.get(i, 1), s.get(i, 2), s.get(i, 3), s.get(i, 4)), screen);
				}
				int[] beforeLift = page(live);
				// Only the reported areas were painted, and that was enough.
				assertArrayEquals(beforeLift, screen);
				Area last = live.end();
				int[] afterLift = page(live);
				for (int i = 0; i < beforeLift.length; i++) {
					int x = i % W;
					int y = i / W;
					boolean inLast = x >= last.left && x < last.right && y >= last.top && y < last.bottom;
					assertTrue(inLast || beforeLift[i] == afterLift[i]);
					// The last half step may add ink, never take it away.
					assertTrue((afterLift[i] & 0xFF) <= (beforeLift[i] & 0xFF));
				}
				copy(live, last, screen);
			}
			PencilEngine again = engine();
			again.setMono(mono);
			for (Stroke s : strokes) again.draw(s);
			assertArrayEquals(screen, page(again));
		}
	}

	private static void copy(PencilEngine e, Area a, int[] screen) {
		if (a.isEmpty()) return;
		int w = a.right - a.left;
		int[] part = new int[w * (a.bottom - a.top)];
		e.render(a.left, a.top, a.right, a.bottom, part);
		for (int y = a.top; y < a.bottom; y++) {
			System.arraycopy(part, (y - a.top) * w, screen, y * W + a.left, w);
		}
	}

	private static int blackness(float pressure, PencilSettings s) {
		PencilEngine e = engine();
		Stroke k = new Stroke(s, false);
		for (int i = 0; i < 50; i++) k.add(50 + i * 8, 200, pressure, 0, 0);
		e.draw(k);
		int n = 0;
		for (int c : page(e)) if (c == PencilEngine.INK) n++;
		return n;
	}

	@Test
	public void pressureDarkensAsMuchAsTheSettingSays() {
		PencilSettings s = new PencilSettings();
		s.pressureSize = 0;
		s.pressureDark = 1;
		int light = blackness(0.2f, s);
		int middle = blackness(0.5f, s);
		int heavy = blackness(1, s);
		assertTrue(light > 0 && light * 1.5 < middle && middle * 1.3 < heavy);
		s.pressureDark = 0;
		assertTrue(blackness(0.2f, s) == blackness(1, s));
	}

	/** Black points between x 150 and 250 of a line drawn `passes` times, without lifting the pen or with. */
	private static int passes(int passes, boolean lift, float step) {
		PencilEngine e = engine();
		Stroke k = new Stroke(new PencilSettings(), false);
		for (int n = 0; n < passes; n++) {
			if (lift && n > 0) {
				e.draw(k);
				k = new Stroke(new PencilSettings(), false);
			}
			for (float x = 0; x <= 300; x += step) k.add(50 + (n % 2 == 0 ? x : 300 - x), 200, 0.4f, 0, 0);
		}
		e.draw(k);
		int n = 0;
		int[] out = page(e);
		for (int y = 0; y < H; y++) for (int x = 150; x < 250; x++) if (out[y * W + x] == PencilEngine.INK) n++;
		return n;
	}

	/** Going back over a line darkens it as much as lifting the pen and drawing it again. */
	@Test
	public void goingBackOverTheLineDarkensIt() {
		int one = passes(1, false, 6);
		int two = passes(2, false, 6);
		int three = passes(3, false, 6);
		assertTrue(one * 1.2 < two && two < three);
		assertTrue(Math.abs(two - passes(2, true, 6)) <= two * 0.03);
	}

	/** Only coming back darkens: not going slowly, nor a hand that trembles on the spot. */
	@Test
	public void goingSlowlyDoesNotDarken() {
		int fast = passes(1, false, 10);
		assertTrue(Math.abs(fast - passes(1, false, 0.5f)) <= fast * 0.03);
		PencilEngine e = engine();
		Stroke k = new Stroke(new PencilSettings(), false);
		k.add(200, 200, 0.4f, 0, 0);
		e.draw(k);
		int still = 0;
		for (int c : page(e)) if (c == PencilEngine.INK) still++;
		for (int i = 0; i < 200; i++) k.add(200 + (i % 2) * 0.6f, 200, 0.4f, 0, 0);
		PencilEngine t = engine();
		t.draw(k);
		int trembling = 0;
		for (int c : page(t)) if (c == PencilEngine.INK) trembling++;
		assertTrue(still + " " + trembling, trembling <= still * 1.3 + 4);
	}

	/** The page's picture of a stroke, made elsewhere and smaller, has the very points drawn live. */
	@Test
	public void theSameStrokeElsewhereHasTheSameGrain() {
		Stroke s = scribble(3, new PencilSettings());
		PencilEngine live = engine();
		int ox = Math.round(s.get(0, 0));
		int oy = Math.round(s.get(0, 1));
		live.anchor(ox, oy);
		live.draw(s);
		int[] a = page(live);
		Stroke moved = new Stroke(new PencilSettings(), false);
		for (int i = 0; i < s.size(); i++) moved.add(s.get(i, 0) + 128, s.get(i, 1) + 64, s.get(i, 2), s.get(i, 3), s.get(i, 4));
		PencilEngine other = new PencilEngine(W + 256, H + 128, 9, new Paper(0.5f, 1));
		other.anchor(ox + 128, oy + 64);
		other.draw(moved);
		int[] b = new int[W * H];
		other.render(128, 64, 128 + W, 64 + H, b);
		int different = 0;
		for (int i = 0; i < a.length; i++) if (a[i] != b[i]) different++;
		assertTrue("" + different, different <= 20);
		live.clear(whole());
		for (int c : page(live)) assertTrue(c == PencilEngine.PAPER);
	}

	@Test
	public void drawsOffThePageWithoutFailing() {
		PencilEngine e = engine();
		Stroke k = new Stroke(new PencilSettings(), false);
		k.add(-50, -50, 1, 1.2f, 0);
		k.add(600, 500, 1, 1.2f, 2);
		k.add(600, 500, 1, 1.2f, 2);
		e.draw(k);
	}
}
