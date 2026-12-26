import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { encodeVoiceWav } from "@/lib/mylai/voice-audio";

const require = createRequire(import.meta.url);
const { validateAudio, LocalVoice } = require("../../electron/lib/voice.cjs");
const wav = () => encodeVoiceWav(new Float32Array(48000).fill(0.25), 48000);

describe("local voice audio", () => {
  it("encodes mono 16 kHz PCM accepted by the desktop without adding metadata", () => {
    const buffer = wav();
    const view = new DataView(buffer);
    expect(buffer.byteLength).toBe(32044);
    expect(view.getInt16(44, true)).toBe(8191);
    expect(validateAudio(buffer).length).toBe(32044);
  });
  it("rejects recordings longer than two minutes and malformed desktop input", () => {
    expect(() => encodeVoiceWav(new Float32Array(16000 * 121), 16000)).toThrow("voice-invalid-audio");
    expect(() => validateAudio(new ArrayBuffer(20))).toThrow("voice-invalid-audio");
    const bad = wav(); new DataView(bad).setUint32(24, 44100, true);
    expect(() => validateAudio(bad)).toThrow("voice-invalid-audio");
  });
  it("uses offline mode and deletes the temporary recording on success and failure", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mylai-voice-test-"));
    try {
      const voice = new LocalVoice({ dir, script: "worker.py", getPython: async () => null });
      mkdirSync(join(dir, "model")); mkdirSync(dirname(voice.executable()), { recursive: true }); // venv/bin, or venv\\Scripts on Windows
      writeFileSync(join(dir, "ready.json"), "{}"); writeFileSync(join(dir, "model", "model.bin"), "model");
      writeFileSync(voice.executable(), "python");
      voice.run = async (_cmd: string, args: string[], offline: boolean) => {
        expect(offline).toBe(true);
        expect(args).toContain("transcribe");
        expect(existsSync(join(dir, "recording.wav"))).toBe(true);
        return JSON.stringify({ text: "Testo locale", language: "it" });
      };
      expect((await voice.transcribe(wav())).text).toBe("Testo locale");
      expect(existsSync(join(dir, "recording.wav"))).toBe(false);
      voice.run = async () => { throw new Error("failed"); };
      await expect(voice.transcribe(wav())).rejects.toThrow("failed");
      expect(existsSync(join(dir, "recording.wav"))).toBe(false);
      expect(voice.status().busy).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("does not download a model implicitly during transcription", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mylai-voice-missing-"));
    try {
      const voice = new LocalVoice({ dir, script: "worker.py", getPython: () => { throw new Error("must not run"); } });
      await expect(voice.transcribe(wav())).rejects.toThrow("voice-model-missing");
      expect(existsSync(join(dir, "recording.wav"))).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("cancels the real local worker process", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mylai-voice-cancel-"));
    try {
      const voice = new LocalVoice({ dir, script: "worker.py", getPython: async () => null });
      const running = voice.run(process.execPath, ["-e", "setInterval(() => {}, 1000)"], true);
      expect(voice.child).not.toBeNull();
      voice.cancel();
      await expect(running).rejects.toThrow("voice-cancelled");
      expect(voice.child).toBeNull();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});