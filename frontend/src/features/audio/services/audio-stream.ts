import captureWorkletHref from "./capture.worklet.js?url";

const SAMPLE_RATE = 24000;

export interface AudioStreamer {
  readonly close: () => Promise<void>;
}

export async function createAudioStreamer(
  context: AudioContext,
  media: MediaStream,
  onChunk: (audioBase64: string) => void
): Promise<AudioStreamer> {
  // Browsers start AudioContext suspended unless resumed (often after async work
  // following a click, e.g. await getUserMedia). Silent input → no transcript.
  if (context.state === "suspended") {
    await context.resume();
  }

  await context.audioWorklet.addModule(captureWorkletHref);

  const source = context.createMediaStreamSource(media);
  const processor = new AudioWorkletNode(context, "aseedo-capture", {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    channelCount: 1,
    channelCountMode: "explicit"
  });

  let carry: Float32Array<ArrayBufferLike> = new Float32Array(0);

  processor.port.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
    const input = new Float32Array(ev.data);
    const resampled = resample(input, context.sampleRate, SAMPLE_RATE, carry);
    carry = resampled.carry;
    if (resampled.samples.length > 0) {
      onChunk(pcm16ToBase64(resampled.samples));
    }
  };

  const silent = context.createGain();
  silent.gain.value = 0;
  source.connect(processor);
  processor.connect(silent);
  silent.connect(context.destination);

  return {
    close: async () => {
      processor.port.onmessage = null;
      processor.disconnect();
      silent.disconnect();
      source.disconnect();
      await context.close();
    }
  };
}

interface ResampleResult {
  readonly samples: Float32Array;
  readonly carry: Float32Array<ArrayBufferLike>;
}

function resample(
  input: Float32Array,
  fromRate: number,
  toRate: number,
  carry: Float32Array<ArrayBufferLike>
): ResampleResult {
  const merged = new Float32Array(carry.length + input.length);
  merged.set(carry);
  merged.set(input, carry.length);

  const ratio = fromRate / toRate;
  const outputLength = Math.floor((merged.length - 1) / ratio);
  const output = new Float32Array(outputLength);

  for (let index = 0; index < outputLength; index += 1) {
    const sourceIndex = index * ratio;
    const left = Math.floor(sourceIndex);
    const right = Math.min(left + 1, merged.length - 1);
    const weight = sourceIndex - left;
    const a = merged[left] ?? 0;
    const b = merged[right] ?? 0;
    output[index] = a * (1 - weight) + b * weight;
  }

  const consumed = Math.floor(outputLength * ratio);
  const tail = merged.subarray(consumed);
  return { samples: output, carry: new Float32Array(tail) };
}

function pcm16ToBase64(samples: Float32Array): string {
  const pcm = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]!));
    pcm[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  const u8 = new Uint8Array(pcm.buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < u8.length; i += chunkSize) {
    const sub = u8.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, sub as unknown as number[]);
  }
  return btoa(binary);
}
