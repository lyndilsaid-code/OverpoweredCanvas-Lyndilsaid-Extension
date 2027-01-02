package com.lyndilsaid.matita;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class SamplesTest {
	private static final int[] BOX = { 0, 0, 220, 60 };

	private static List<float[]> waves() {
		List<float[]> s = new ArrayList<>();
		for (int i = 0; i <= 40; i++) s.add(new float[] { 10 + i * 5, (float) (30 + 15 * Math.sin(i * Math.PI / 4)), 0.3f, 10, 20 });
		return s;
	}

	private static int[] ink(List<float[]> s, float height) {
		int[] px = new int[BOX[2] * BOX[3]];
		for (float[] p : Samples.dense(s, 0.5f)) px[Math.round(30 + (p[1] - 30) * height) * BOX[2] + Math.round(p[0])] = 255;
		return px;
	}

	@Test
	public void denseKeepsEverySample() {
		List<float[]> s = waves(), d = Samples.dense(s, 1.5f);
		assertTrue(d.containsAll(s));
		for (int i = 1; i < d.size(); i++) assertTrue(Math.hypot(d.get(i)[0] - d.get(i - 1)[0], d.get(i)[1] - d.get(i - 1)[1]) < 2.5);
		for (float[] p : d) assertTrue(p[1] > 13 && p[1] < 47);
	}

	@Test
	public void flattenedWavesAreFound() {
		assertEquals(0, Samples.astray(waves(), ink(waves(), 1), BOX, 3), 0.001);
		assertTrue(Samples.astray(waves(), ink(waves(), 0.3f), BOX, 3) > 0.3);
	}
}
