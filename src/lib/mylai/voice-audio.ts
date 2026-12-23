/** Fixed 16 kHz mono PCM WAV, accepted by the desktop worker; never a network upload. */
export const MAX_VOICE_SECONDS = 120;
export function encodeVoiceWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 192000 ||
      !samples.length || samples.length > sampleRate * MAX_VOICE_SECONDS) throw new Error("voice-invalid-audio");
  const count = Math.floor(samples.length * 16000 / sampleRate);
  const buffer = new ArrayBuffer(44 + count * 2);
  const view = new DataView(buffer);
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, "RIFF"); view.setUint32(4, buffer.byteLength - 8, true); text(8, "WAVE");
  text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, count * 2, true);
  for (let i = 0; i < count; i++) {
    const at = i * sampleRate / 16000;
    const base = Math.floor(at);
    const a = samples[base] ?? 0;
    const b = samples[Math.min(base + 1, samples.length - 1)] ?? a;
    const value = Math.max(-1, Math.min(1, a + (b - a) * (at - base)));
    view.setInt16(44 + i * 2, value < 0 ? value * 32768 : value * 32767, true);
  }
  return buffer;
}

export interface VoiceCapture { stop(): Promise<ArrayBuffer>; cancel(): void }
/** Capture starts only after an explicit click. Tracks stop before transcription. */
export async function startVoiceCapture(onLimit: () => void): Promise<VoiceCapture> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true }, video: false });
  let context: AudioContext | null = null;
  try {
    context = new AudioContext();
    await context.resume();
    const source = context.createMediaStreamSource(stream);
    // The desktop Chromium supports ScriptProcessor; no external script or worklet is loaded.
    const processor = context.createScriptProcessor(4096, 1, 1);
    const chunks: Float32Array[] = [];
    const rate = context.sampleRate;
    let length = 0;
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      processor.onaudioprocess = null;
      processor.disconnect(); source.disconnect();
      stream.getTracks().forEach((track) => track.stop());
      void context?.close();
    };
    const timer = setTimeout(onLimit, MAX_VOICE_SECONDS * 1000);
    processor.onaudioprocess = (event) => {
      const data = event.inputBuffer.getChannelData(0);
      const available = Math.max(0, rate * MAX_VOICE_SECONDS - length);
      if (available) { const chunk = data.slice(0, available); chunks.push(chunk); length += chunk.length; }
      if (length >= rate * MAX_VOICE_SECONDS) { processor.onaudioprocess = null; onLimit(); }
    };
    source.connect(processor); processor.connect(context.destination);
    return {
      stop: async () => {
        cleanup();
        const samples = new Float32Array(length);
        let offset = 0;
        for (const chunk of chunks) { samples.set(chunk, offset); offset += chunk.length; }
        chunks.length = 0;
        return encodeVoiceWav(samples, rate);
      },
      cancel: () => { cleanup(); chunks.length = 0; },
    };
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    void context?.close();
    throw error;
  }
}