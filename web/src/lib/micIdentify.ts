import type { IdentifiedSong, IdentifyBackend, IdentifyState } from "./apiTypes";

/**
 * Identify song by listening through the device's microphone inside the app (FastMusike on Windows and iPhone; the
 * Android app does it natively, with its Quick Settings tile). Records a few seconds, turns them into 16 kHz mono
 * samples and hands them to `ask`, which gets Shazam's answer: through the local server on Windows, directly through
 * the native HTTP client on the iPhone. Asks after 4, 8 and 12 seconds with everything heard so far, like the phone.
 */

const RATE = 16000;
const ASK_AT = [4, 8, 12];

type Ask = (pcm: Int16Array) => Promise<Omit<IdentifiedSong, "at"> | null>;

/**
 * 16 kHz from whatever rate the device records at (48 or 44.1 kHz on phones; Safari ignores a requested rate):
 * each output sample is the average of the input it covers, which also keeps the high frequencies from folding
 * back into the range Shazam listens to.
 */
function downsample(input: Float32Array, from: number): Float32Array {
  if (from === RATE) return input;
  const ratio = from / RATE;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let k = start; k < end; k++) sum += input[k]!;
    out[i] = end > start ? sum / (end - start) : 0;
  }
  return out;
}

export function makeMicIdentify(ask: Ask): IdentifyBackend {
  const listeners: ((state: IdentifyState, match?: IdentifiedSong) => void)[] = [];
  const found: IdentifiedSong[] = [];
  let run = 0;
  let stop: () => void = () => {};
  const emit = (state: IdentifyState, match?: IdentifiedSong) => listeners.forEach((fn) => fn(state, match));

  return {
    async start() {
      stop();
      const id = ++run;
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          // The song as the microphone hears it: no voice processing, which would cut the music.
          audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
      } catch (e) {
        throw Object.assign(new Error((e as Error).message), {
          code: (e as DOMException).name === "NotAllowedError" ? "permission" : "error",
        });
      }
      const AudioCtx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const pcm = new Int16Array(RATE * ASK_AT[ASK_AT.length - 1]!);
      let length = 0;
      proc.onaudioprocess = (e) => {
        const input = downsample(e.inputBuffer.getChannelData(0), ctx.sampleRate);
        for (let i = 0; i < input.length && length < pcm.length; i++) pcm[length++] = Math.max(-1, Math.min(1, input[i]!)) * 32767;
      };
      source.connect(proc);
      proc.connect(ctx.destination);
      // Safari starts audio contexts suspended until something resumes them.
      void ctx.resume().catch(() => {});
      stop = () => {
        proc.onaudioprocess = null;
        source.disconnect();
        proc.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close().catch(() => {});
        stop = () => {};
      };
      emit("listening");

      for (const seconds of ASK_AT) {
        while (id === run && length < seconds * RATE) await new Promise((r) => setTimeout(r, 100));
        if (id !== run) return;
        emit("trying");
        try {
          const match = await ask(pcm.slice(0, length));
          if (id !== run) return;
          if (match) {
            const song: IdentifiedSong = { ...match, at: Date.now() };
            found.push(song);
            stop();
            emit("matched", song);
            return;
          }
          emit("listening");
        } catch {
          if (id !== run) return;
          stop();
          emit("error");
          return;
        }
      }
      stop();
      emit("nomatch");
    },
    async cancel() {
      run++;
      stop();
      emit("cancelled");
    },
    async pending() {
      return found.splice(0);
    },
    onState(fn) {
      listeners.push(fn);
    },
    onAction() {
      // Nothing outside the app on these platforms: no notifications or cards to act from.
    },
  };
}
