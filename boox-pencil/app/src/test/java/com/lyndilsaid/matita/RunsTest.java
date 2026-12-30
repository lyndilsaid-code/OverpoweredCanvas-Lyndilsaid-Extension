package com.lyndilsaid.matita;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;

public class RunsTest {
	private static final int W = 300;
	private static final int H = 200;

	/** The lines sent while a stroke grows give exactly the page the app shows afterwards. */
	@Test
	public void linesGiveTheSamePictureAsThePage() {
		PencilEngine e = new PencilEngine(W, H, 9, new Paper(0.5f, 1));
		int[] page = new int[W * H];
		int[] panel = new int[W * H];
		Arrays.fill(page, PencilEngine.PAPER);
		Arrays.fill(panel, PencilEngine.PAPER);
		Runs runs = new Runs();
		int most = 0;
		e.begin(new PencilSettings());
		for (int i = 0; i <= 60; i++) {
			Area a = i < 60 ? e.add(20 + i * 4, 100 + (float) Math.sin(i / 6f) * 60, i / 60f, i > 40 ? 1 : 0, 0.5f) : e.end();
			if (a.isEmpty()) continue;
			int w = a.right - a.left;
			int h = a.bottom - a.top;
			int[] now = new int[w * h];
			int[] before = new int[w * h];
			e.render(a.left, a.top, a.right, a.bottom, now);
			for (int y = 0; y < h; y++) System.arraycopy(page, (a.top + y) * W + a.left, before, y * w, w);
			runs.clear();
			runs.add(before, now, w, h, a.left, a.top);
			most = Math.max(most, runs.count);
			for (int y = 0; y < h; y++) System.arraycopy(now, y * w, page, (a.top + y) * W + a.left, w);
			for (int k = 0; k < runs.count; k++) {
				int[] l = runs.lines;
				for (int y = l[k * 4 + 1]; y <= l[k * 4 + 3]; y++) {
					for (int x = l[k * 4]; x <= l[k * 4 + 2]; x++) panel[y * W + x] = PencilEngine.INK;
				}
			}
		}
		System.out.println("most lines for one pen report: " + most);
		assertTrue(most > 0);
		assertArrayEquals(page, panel);
	}
}
