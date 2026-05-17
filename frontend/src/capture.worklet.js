/* global AudioWorkletProcessor, registerProcessor — worklet runs in AudioWorkletGlobalScope */
// Posts mono float chunks from the rendering thread; main thread resamples to 24 kHz.
class CaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const ch0 = inputs[0]?.[0];
    if (ch0 && ch0.length > 0) {
      const copy = new Float32Array(ch0.length);
      copy.set(ch0);
      this.port.postMessage(copy.buffer, [copy.buffer]);
    }
    return true;
  }
}

registerProcessor("aseedo-capture", CaptureProcessor);
