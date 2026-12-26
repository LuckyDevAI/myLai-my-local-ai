# myLai training service

The optional service that does **real** training for myLai's Train page (LoRA / QLoRA with
Unsloth where available, otherwise transformers + peft). Without it, myLai runs a simulation.

## On this computer

```bash
pip install -r requirements.txt     # optional, faster: pip install unsloth
python server.py                    # listens on http://127.0.0.1:8090
```

At start the service shows its **key**. In myLai → Train → "Training service", keep
`http://127.0.0.1:8090` and paste the key in "Service key", then save it.

## Who may call the service

A training job uses your GPU, your disk and your Hugging Face token, so the service answers only
callers it can recognise. All three checks are on by default.

| Check | Default | Refusal |
| --- | --- | --- |
| **Key.** Every route except `OPTIONS` and `/health` needs `Authorization: Bearer <key>` (compared in constant time). | always required | `401` |
| **Host.** The `Host` header must name this computer: `127.0.0.1`, `localhost` or `[::1]`. This stops a web page that points its own domain at your computer (DNS rebinding). | this computer only | `403` |
| **Origin.** A request sent by a web page carries an `Origin` header. It is refused unless that exact origin was allowed. No CORS header is sent otherwise. | no origin allowed | `403` |

### The key

- Set it yourself with the `MYLAI_TRAINER_KEY` environment variable (at least 16 characters, no
  spaces); it is then not printed.
- Otherwise the service reads it from the key file, `~/.mylai/trainer.key` (change it with
  `--key-file`). When the file does not exist the service generates a random key, saves it there
  and shows it at start. On Linux and macOS the file is readable only by you (mode `0600`, folder
  `0700`); on Windows it sits in your user profile and is protected by the profile's permissions.
- To change the key, delete the file (or set a new `MYLAI_TRAINER_KEY`) and start again.
- The key is never written to the request log or to the job files. It is not accepted in the
  address (`?key=`), only in the header.

In the myLai desktop app the key is encrypted with the operating system's keychain, like the
Hugging Face token; the interface cannot read it back. myLai sends the key and the token only to
`https://` addresses or to this same computer, never over plain `http://` to another machine.

### Options

| Option | Meaning |
| --- | --- |
| `--host`, `--port` | Where to listen. Default `127.0.0.1:8090`: this computer only. |
| `--jobs DIR` | Folder for job files and adapters. |
| `--key-file FILE` | File holding the key. Default `~/.mylai/trainer.key`. |
| `--allow-host NAME` | Extra host name or address that clients use to reach the service. Repeatable. |
| `--allow-origin ORIGIN` | Exact web origin allowed to call the service, for example `https://app.example.com`. Repeatable. `*` is refused. |

The myLai desktop app needs neither `--allow-origin` nor CORS: its requests are not sent by a web
page. `--allow-origin` is only for using the service from myLai's interface opened in a browser.

## On a server (VPS)

```bash
MYLAI_TRAINER_KEY="$(openssl rand -hex 32)" \
python server.py --host 127.0.0.1 --port 8090 --jobs /srv/mylai-jobs --allow-host trainer.example.com
```

Put it behind HTTPS (a reverse proxy such as Caddy or nginx that forwards to `127.0.0.1:8090`
and keeps the `Host` header), and add the public name with `--allow-host`. Without HTTPS the key
would cross the network in clear text, and myLai refuses to send it.

## Contract

Every call below needs `Authorization: Bearer <key>`.

| Call | Body / result |
| --- | --- |
| `POST /train` | `{ "config": {...}, "samples": [...] }` → `{ "id": "..." }`. Hugging Face token in the `X-HF-Token` header. |
| `GET /train/{id}` | `{ step, steps, loss, val_loss, sps, eta, tokens, vram, elapsed, state }`, state: `running`, `done`, `stopped`, `error` |
| `POST /train/{id}/stop` | Terminates the training process and returns the status (`stopped`) |
| `POST /compare` | `{ "job": "<id of a finished job>", "questions": ["..."], "max_tokens": 256 }` → `{ "id": "..." }`. 1 to 20 questions, each up to 4,000 characters; `max_tokens` 1 to 1,024. |
| `GET /compare/{id}` | `{ state, done, total, device, results: [{ question, base, tuned }] }`, state: `running`, `done`, `stopped`, `error` |
| `POST /compare/{id}/stop` | Terminates the comparison process and returns the status with the answers so far |
| `DELETE /train/{id}` | Erases everything the job left: examples, logs, checkpoints, its comparisons and the adapter → `{ id, deleted: true, adapter_kept: false }` |
| `DELETE /train/{id}/data` | The same, but keeps the adapter (with `config.json` and `progress.json`, which hold no text of the examples) → `adapter_kept: true`, or `false` when the job had left none |
| `DELETE /compare/{id}` | Erases one comparison: its questions, its answers and its log |
| `GET /health` | `{ "ok": true }`, without a key. It reveals nothing else. |

Errors: `401` key missing or wrong, `403` Host or Origin not allowed, `404` unknown job,
`400` / `413` bad or too large body, `409` for a comparison asked while a training or another
comparison is running, for a job that left no adapter (stopped or failed), or for a deletion
asked while that job or one of its comparisons is still running (stop it first).

## What stays on disk, and how to erase it

The examples sent with `POST /train` are saved **in clear text** in `<jobs>/<id>/samples.jsonl`,
beside the logs, the checkpoints, the adapter and, for each comparison, its questions and
answers. They stay there until they are deleted: from myLai (Train → "Delete the data from the
service", which asks whether to keep the adapter) or with the `DELETE` routes above, which also
work after a restart of the service. Deleting removes the files; it does not overwrite the disk.
A kept adapter can still reproduce sentences of the examples it was trained on.

The jobs folder and everything in it are created for the current user only (`0700` folders,
`0600` files); the service closes a jobs folder that was open to others, and refuses to start
when the folder is a link or belongs to another user (the default is inside the system's
temporary folder, which other users can write to). On Windows these modes do not apply: the
folder is protected by the permissions of the place you choose with `--jobs`. With the service
on another computer, the examples travel to it and whoever runs it can read them.

Each job runs in its own process, so Stop really ends the work and frees the GPU. The adapter
is saved in `<jobs>/<id>/adapter`. The token is passed to that process through its environment
and is never written to disk or logs. The worker trains causal language models; embedding
models are not supported yet.

## Before and after (`/compare`)

myLai's guided path asks the same questions to the base model and to the trained one. The
engine myLai runs models with (colibri 2.4.0) has no documented way to load an adapter trained
here: its command line and its server have no adapter option, and the loader inside its binary
expects its own format (`colibri-lora-v1`, `o_proj` only, tied to colibri's own model files)
with no converter in the release. So the comparison is done by this service.

`compare_worker.py` runs in its own process: it loads the job's base model once, attaches the
adapter saved in `<jobs>/<id>/adapter`, and answers every question twice, with the adapter
switched off and switched on. Same prompt format as training, no sampling: the only difference
between the two answers is the adapter. `device` in the result says where it ran (`cuda`, `mps`
or `cpu`). It works without a GPU for small models, slowly. A finished job can be compared
after the service restarts, as long as its folder is still there.

Choosing the questions is the caller's job: myLai sends only questions that were not in the
training samples.

Test: `python tests/test_server.py` (key, Host, Origin, stop, secrets never stored or logged,
the same for `/compare` and the `DELETE` routes, private folders, with stand-in workers: no GPU needed).

## Changes in 0.2.0

- New `/compare` routes, behind the same key, Host and Origin checks.
- New `DELETE` routes for a job's data, with or without the adapter, and for one comparison,
  behind the same checks; job folders and files are private to the user.
- Training fix: the loss now ignores only padding. Before, every token equal to the pad token
  was ignored, and many models pad with their end-of-turn token: they never learned to stop and
  repeated themselves until the length limit.

## Changes in 0.1.1

Earlier versions answered any caller: no key, `Access-Control-Allow-Origin: *`, no Host check,
so any web page open on the same computer could start or stop jobs. If you run the 0.1.0
service, replace `server.py` with this one. `--allow-origin` no longer defaults to `*`, and
`/health` no longer reports the number of jobs.
