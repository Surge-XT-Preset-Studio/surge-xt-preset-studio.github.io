class TinyProcessor extends AudioWorkletProcessor {
  process(_inputs, outputs) {
    for (const channel of outputs[0] || []) channel.fill(0);
    return true;
  }
}
registerProcessor("tiny-preview-processor", TinyProcessor);
