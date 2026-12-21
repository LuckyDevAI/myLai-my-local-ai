# myLai training service

The optional service that does **real** training for myLai's Train page (LoRA / QLoRA with
Unsloth where available, otherwise transformers + peft). Without it, myLai runs a simulation.

## On this computer

```bash
pip install -r requirements.txt     # optional, faster: pip install unsloth
python server.py                    # listens on http://127.0.0.1:8090
```

In myLai → Train → "Training service", keep `http://127.0.0.1:8090`.

## On a server (VPS)

```bash
python server.py --host 0.0.0.0 --port 8090 --jobs /srv/mylai-jobs
```

Put it behind HTTPS (a reverse proxy such as Caddy or nginx) and restrict who can reach it:
the service itself has no login. myLai sends the Hugging Face token only to `https://`
addresses or to this same computer, never over plain `http://` to another machine.

## Contract

| Call | Body / result |
| --- | --- |
| `POST /train` | `{ "config": {...}, "samples": [...] }` → `{ "id": "..." }`. Token in the `X-HF-Token` header. |
| `GET /train/{id}` | `{ step, steps, loss, val_loss, sps, eta, tokens, vram, elapsed, state }`, state: `running`, `done`, `stopped`, `error` |
| `POST /train/{id}/stop` | Terminates the training process and returns the status (`stopped`) |

Each job runs in its own process, so Stop really ends the work and frees the GPU. The adapter
is saved in `<jobs>/<id>/adapter`. The token is passed to that process through its environment
and is never written to disk or logs. The worker trains causal language models; embedding
models are not supported yet.

Test: `python tests/test_server.py`.
