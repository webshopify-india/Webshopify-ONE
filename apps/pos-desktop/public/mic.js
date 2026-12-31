// Hands on what the microphone hears, piece by piece, while a name is being said (ADR-047).
registerProcessor('mic', class extends AudioWorkletProcessor {
  process([input]) {
    if (input[0]) this.port.postMessage(input[0].slice());
    return true;
  }
});
