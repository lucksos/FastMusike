/*
 * Shazam audio fingerprint, ported to Java from SongRec (https://github.com/marin-m/SongRec,
 * songrec/src/core/fingerprinting/algorithm.rs and signature_format.rs).
 * SongRec: Copyright (C) the SongRec authors. Licensed under the GNU General Public License v3.0 or later;
 * this file is distributed under the same license (see NOTICE.md at the repository root).
 */
package app.musike.android.shazam;

import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.CRC32;

/**
 * Turns 16 kHz mono audio into the "signature" Shazam's servers match: the strongest spectral peaks over time,
 * in four frequency bands. Only these peaks are sent, never the audio. Same math as SongRec (2048-point FFT every
 * 128 samples, Hanning window, peak spreading in time and frequency).
 */
public final class ShazamSignature {

    public static final int SAMPLE_RATE = 16000;

    private static final float[] HANNING = new float[2048];
    private static final int[] TIME_NEIGHBORS = { -53, -45, 165, 172, 179, 186, 193, 200, 214, 221, 228, 235, 242, 249 };
    private static final int[] FREQ_NEIGHBORS = { -10, -7, -4, -3, 1, 2, 5, 8 };

    static {
        // numpy.hanning(2050)[1:-1], as SongRec's table.
        for (int n = 0; n < 2048; n++) HANNING[n] = (float) (0.5 - 0.5 * Math.cos(2 * Math.PI * (n + 1) / 2049.0));
    }

    private static final class Peak {
        final int pass;
        final int magnitude;
        final int bin;

        Peak(int pass, int magnitude, int bin) {
            this.pass = pass;
            this.magnitude = magnitude;
            this.bin = bin;
        }
    }

    private final short[] ring = new short[2048];
    private int ringIndex;
    private final float[][] fftOutputs = new float[256][1025];
    private int fftIndex;
    private final float[][] spreadOutputs = new float[256][1025];
    private int spreadIndex;
    private int spreadDone;
    @SuppressWarnings("unchecked")
    private final List<Peak>[] bands = new List[] { new ArrayList<>(), new ArrayList<>(), new ArrayList<>(), new ArrayList<>() };

    private final double[] re = new double[2048];
    private final double[] im = new double[2048];

    private ShazamSignature() {}

    /** The signature of these samples (16 kHz mono), as the data URI Shazam expects. */
    public static String dataUri(short[] samples) {
        ShazamSignature g = new ShazamSignature();
        short[] chunk = new short[128];
        for (int offset = 0; offset + 128 <= samples.length; offset += 128) {
            System.arraycopy(samples, offset, chunk, 0, 128);
            g.doFft(chunk);
            g.doPeakSpreading();
            g.spreadDone++;
            if (g.spreadDone >= 46) g.doPeakRecognition();
        }
        byte[] binary = g.encode(samples.length);
        return "data:audio/vnd.shazam.sig;base64," + Base64.encodeToString(binary, Base64.NO_WRAP);
    }

    private void doFft(short[] chunk) {
        System.arraycopy(chunk, 0, ring, ringIndex, 128);
        ringIndex = (ringIndex + 128) & 2047;
        for (int i = 0; i < 2048; i++) {
            re[i] = (float) (ring[(i + ringIndex) & 2047] * HANNING[i]);
            im[i] = 0;
        }
        fft(re, im);
        float[] out = fftOutputs[fftIndex];
        for (int i = 0; i < 1025; i++) {
            float r = (float) re[i];
            float m = (float) im[i];
            out[i] = Math.max((r * r + m * m) / (float) (1 << 17), 0.0000000001f);
        }
        fftIndex = (fftIndex + 1) & 255;
    }

    private void doPeakSpreading() {
        float[] fresh = fftOutputs[(fftIndex - 1) & 255];
        float[] spread = spreadOutputs[spreadIndex];
        System.arraycopy(fresh, 0, spread, 0, 1025);
        // Frequency-domain spreading.
        for (int p = 0; p <= 1022; p++) spread[p] = Math.max(spread[p], Math.max(spread[p + 1], spread[p + 2]));
        // Time-domain spreading into the earlier frames.
        float[] copy = spread.clone();
        for (int p = 0; p <= 1024; p++) {
            for (int back : new int[] { 1, 3, 6 }) {
                float[] former = spreadOutputs[(spreadIndex - back) & 255];
                former[p] = Math.max(former[p], copy[p]);
            }
        }
        spreadIndex = (spreadIndex + 1) & 255;
    }

    private static float mag(float v) {
        return (float) Math.max(Math.log(v), 1.0 / 64.0) * 1477.3f + 6144.0f;
    }

    private void doPeakRecognition() {
        float[] fft46 = fftOutputs[(fftIndex - 46) & 255];
        float[] spread49 = spreadOutputs[(spreadIndex - 49) & 255];
        for (int bin = 10; bin <= 1014; bin++) {
            if (!(fft46[bin] >= 1.0f / 64.0f && fft46[bin] >= spread49[bin - 1])) continue;
            float maxNeighbor = 0;
            for (int off : FREQ_NEIGHBORS) maxNeighbor = Math.max(maxNeighbor, spread49[bin + off]);
            if (!(fft46[bin] > maxNeighbor)) continue;
            float maxOther = maxNeighbor;
            for (int off : TIME_NEIGHBORS) maxOther = Math.max(maxOther, spreadOutputs[(spreadIndex + off) & 255][bin - 1]);
            if (!(fft46[bin] > maxOther)) continue;

            int pass = spreadDone - 46;
            float magnitude = mag(fft46[bin]);
            float before = mag(fft46[bin - 1]);
            float after = mag(fft46[bin + 1]);
            float variation1 = magnitude * 2 - before - after;
            float variation2 = (after - before) * 32 / variation1;
            int corrected = (bin * 64 + (int) variation2) & 0xFFFF;
            float hz = corrected * (16000.0f / 2.0f / 1024.0f / 64.0f);
            int band;
            int f = (int) hz;
            if (f >= 250 && f <= 519) band = 0;
            else if (f >= 520 && f <= 1449) band = 1;
            else if (f >= 1450 && f <= 3499) band = 2;
            else if (f >= 3500 && f <= 5500) band = 3;
            else continue;
            int m = (int) Math.max(0, Math.min(65535, magnitude));
            bands[band].add(new Peak(pass, m, corrected));
        }
    }

    private byte[] encode(int numberSamples) {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        for (int band = 0; band < 4; band++) {
            List<Peak> peaks = bands[band];
            if (peaks.isEmpty()) continue;
            ByteArrayOutputStream pb = new ByteArrayOutputStream();
            int pass = 0;
            for (Peak p : peaks) {
                if (p.pass - pass >= 255) {
                    pb.write(0xff);
                    writeInt(pb, p.pass);
                    pass = p.pass;
                }
                pb.write(p.pass - pass);
                writeShort(pb, p.magnitude);
                writeShort(pb, p.bin);
                pass = p.pass;
            }
            byte[] bytes = pb.toByteArray();
            writeInt(body, 0x60030040 + band);
            writeInt(body, bytes.length);
            body.write(bytes, 0, bytes.length);
            for (int i = 0; i < (4 - bytes.length % 4) % 4; i++) body.write(0);
        }
        byte[] peaksPart = body.toByteArray();
        int total = 48 + 8 + peaksPart.length;
        ByteBuffer buf = ByteBuffer.allocate(total).order(ByteOrder.LITTLE_ENDIAN);
        buf.putInt(0xcafe2580);
        buf.putInt(0); // crc32, below
        buf.putInt(total - 48);
        buf.putInt(0x94119c00);
        buf.putInt(0).putInt(0).putInt(0);
        buf.putInt(3 << 27); // 16000 Hz
        buf.putInt(0).putInt(0);
        buf.putInt(numberSamples + (int) (SAMPLE_RATE * 0.24f));
        buf.putInt((15 << 19) + 0x40000);
        buf.putInt(0x40000000);
        buf.putInt(total - 48);
        buf.put(peaksPart);
        byte[] out = buf.array();
        CRC32 crc = new CRC32();
        crc.update(out, 8, out.length - 8);
        ByteBuffer.wrap(out, 4, 4).order(ByteOrder.LITTLE_ENDIAN).putInt((int) crc.getValue());
        return out;
    }

    private static void writeInt(ByteArrayOutputStream s, int v) {
        s.write(v & 0xff);
        s.write((v >>> 8) & 0xff);
        s.write((v >>> 16) & 0xff);
        s.write((v >>> 24) & 0xff);
    }

    private static void writeShort(ByteArrayOutputStream s, int v) {
        s.write(v & 0xff);
        s.write((v >>> 8) & 0xff);
    }

    private static final double[] COS = new double[1024];
    private static final double[] SIN = new double[1024];

    static {
        for (int k = 0; k < 1024; k++) {
            COS[k] = Math.cos(-2 * Math.PI * k / 2048);
            SIN[k] = Math.sin(-2 * Math.PI * k / 2048);
        }
    }

    /** In-place radix-2 FFT (n = 2048), with precomputed twiddle factors. */
    private static void fft(double[] re, double[] im) {
        int n = re.length;
        for (int i = 1, j = 0; i < n; i++) {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) {
                double t = re[i];
                re[i] = re[j];
                re[j] = t;
                t = im[i];
                im[i] = im[j];
                im[j] = t;
            }
        }
        for (int len = 2; len <= n; len <<= 1) {
            int half = len >> 1;
            int step = n / len;
            for (int i = 0; i < n; i += len) {
                for (int k = 0; k < half; k++) {
                    double cRe = COS[k * step];
                    double cIm = SIN[k * step];
                    int a = i + k;
                    int b = a + half;
                    double tRe = re[b] * cRe - im[b] * cIm;
                    double tIm = re[b] * cIm + im[b] * cRe;
                    re[b] = re[a] - tRe;
                    im[b] = im[a] - tIm;
                    re[a] += tRe;
                    im[a] += tIm;
                }
            }
        }
    }
}
