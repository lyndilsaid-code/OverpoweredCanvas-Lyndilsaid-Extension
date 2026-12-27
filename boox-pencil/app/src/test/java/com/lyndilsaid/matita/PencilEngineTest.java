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
