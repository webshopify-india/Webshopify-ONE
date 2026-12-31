/** The microphone, open only between `open` and `stop` (ADR-047). */
export class Mic {
  private readonly pieces: Float32Array[] = [];
  private stream: MediaStream | null = null;
  private sound: AudioContext | null = null;
  private over = false;

  /** Throws where there is no microphone, or Windows does not let the counter use it. */
  async open(): Promise<void> {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      // The key was let go before the microphone was there.
      if (this.over) return this.shut();
      this.sound = new AudioContext({ sampleRate: 16_000 });
      await this.sound.audioWorklet.addModule('mic.js');
      if (this.over) return this.shut();
      const node = new AudioWorkletNode(this.sound, 'mic', { numberOfOutputs: 0 });
      node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => void (this.over || this.pieces.push(data));
      this.sound.createMediaStreamSource(this.stream).connect(node);
    } catch (error) {
      this.shut();
      throw error;
    }
  }

  stop(): Float32Array {
    this.over = true;
    this.shut();
    const all = new Float32Array(this.pieces.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of this.pieces) {
      all.set(p, at);
      at += p.length;
    }
    return all;
  }

  private shut(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.sound?.close().catch(() => undefined);
    this.sound = null;
  }
}
