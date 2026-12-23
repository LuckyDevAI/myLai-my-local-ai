"""Local-only speech recognition. Setup downloads weights; transcribe never downloads."""
import argparse
import json
import os
import wave
from pathlib import Path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["install", "transcribe"])
    parser.add_argument("--model", required=True)
    parser.add_argument("--audio")
    args = parser.parse_args()
    if args.action == "transcribe":
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["TRANSFORMERS_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["DO_NOT_TRACK"] = "1"
    from faster_whisper import WhisperModel

    model_dir = Path(args.model)
    if args.action == "install":
        from faster_whisper.utils import download_model
        download_model("base", output_dir=str(model_dir))
        # Validate all assets before marking the installation ready.
        WhisperModel(str(model_dir), device="cpu", compute_type="int8", local_files_only=True)
        print(json.dumps({"ready": True}))
        return
    if not args.audio:
        raise ValueError("audio-required")
    model = WhisperModel(str(model_dir), device="cpu", compute_type="int8", local_files_only=True,
                         cpu_threads=min(4, os.cpu_count() or 1))
    # Read our fixed PCM WAV directly, avoiding platform-dependent FFmpeg/PyAV decoding.
    import numpy as np
    with wave.open(args.audio, "rb") as recording:
        if recording.getnchannels() != 1 or recording.getsampwidth() != 2 or recording.getframerate() != 16000:
            raise ValueError("voice-invalid-audio")
        audio = np.frombuffer(recording.readframes(recording.getnframes()), dtype="<i2").astype(np.float32) / 32768.0
    segments, info = model.transcribe(audio, beam_size=1, vad_filter=True,
                                     condition_on_previous_text=False)
    print(json.dumps({"text": " ".join(s.text.strip() for s in segments).strip(),
                      "language": info.language}, ensure_ascii=False))


if __name__ == "__main__":
    main()