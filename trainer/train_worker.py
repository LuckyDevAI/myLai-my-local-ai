#!/usr/bin/env python3
"""myLai training worker: one LoRA / QLoRA run, started by server.py in its own process.

Reads config.json and samples.jsonl from the job folder, trains with Unsloth when it is
installed and supports this machine, otherwise with transformers + peft, writes progress.json
after every step and saves the adapter in <job>/adapter.

Supports causal language models. Embedding models are not handled by this worker.
"""
import json
import os
import sys
import time


def write_progress(job_dir, **fields):
    path = os.path.join(job_dir, "progress.json")
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as handle:
        json.dump(fields, handle)
    os.replace(tmp, path)


def sample_text(sample, tokenizer):
    if "text" in sample:
        return str(sample["text"]) + (tokenizer.eos_token or "")
    prompt, completion = str(sample.get("prompt", "")), str(sample.get("completion", ""))
    if getattr(tokenizer, "chat_template", None):
        return tokenizer.apply_chat_template(
            [{"role": "user", "content": prompt}, {"role": "assistant", "content": completion}], tokenize=False)
    return prompt + "\n\n" + completion + (tokenizer.eos_token or "")


def main(job_dir):
    with open(os.path.join(job_dir, "config.json"), encoding="utf-8") as handle:
        cfg = json.load(handle)
    with open(os.path.join(job_dir, "samples.jsonl"), encoding="utf-8") as handle:
        samples = [json.loads(line) for line in handle if line.strip()]
    if cfg.get("task") != "CAUSAL_LM":
        raise SystemExit("this worker trains causal language models only (task %r)" % cfg.get("task"))
    token = os.environ.get("HF_TOKEN") or None
    base = cfg["base_model"]
    ctx = int(cfg.get("ctx") or 2048)
    qlora = cfg.get("method") == "qlora"
    write_progress(job_dir, state="loading", step=0, steps=int(cfg.get("steps") or 0))

    import torch
    try:
        from unsloth import FastLanguageModel      # must be imported before transformers
        use_unsloth = True
    except Exception:                              # not installed, or no supported GPU here
        use_unsloth = False
    from datasets import Dataset
    from transformers import Trainer, TrainerCallback, TrainingArguments

    targets = cfg.get("target_modules") or ["q_proj", "k_proj", "v_proj", "o_proj"]
    if use_unsloth:
        model, tokenizer = FastLanguageModel.from_pretrained(model_name=base, max_seq_length=ctx, load_in_4bit=qlora, token=token)
        model = FastLanguageModel.get_peft_model(
            model, r=int(cfg.get("r", 16)), target_modules=targets, lora_alpha=int(cfg.get("alpha", 16)),
            lora_dropout=float(cfg.get("dropout", 0.0)), bias="none",
            use_gradient_checkpointing="unsloth" if cfg.get("gradCkpt", True) else False)
    else:
        from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
        from transformers import AutoModelForCausalLM, AutoTokenizer
        tokenizer = AutoTokenizer.from_pretrained(base, token=token)
        kwargs = {"token": token}
        if qlora and torch.cuda.is_available():
            from transformers import BitsAndBytesConfig
            kwargs["quantization_config"] = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_compute_dtype=torch.float16)
            kwargs["device_map"] = "auto"
        model = AutoModelForCausalLM.from_pretrained(base, **kwargs)
        if "quantization_config" in kwargs:
            model = prepare_model_for_kbit_training(model)
        if cfg.get("gradCkpt", True):
            model.gradient_checkpointing_enable()
        model = get_peft_model(model, LoraConfig(
            r=int(cfg.get("r", 16)), lora_alpha=int(cfg.get("alpha", 16)), lora_dropout=float(cfg.get("dropout", 0.0)),
            target_modules=targets, bias="none", task_type="CAUSAL_LM"))
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    texts = [sample_text(s, tokenizer) for s in samples]
    split = float(cfg.get("split", 0.9))
    cut = max(1, int(len(texts) * split))
    do_eval = bool(cfg.get("evalSplit", True)) and cut < len(texts)
    tokenize = lambda batch: tokenizer(batch["text"], truncation=True, max_length=ctx)
    train_ds = Dataset.from_dict({"text": texts[:cut]}).map(tokenize, batched=True, remove_columns=["text"])
    eval_ds = Dataset.from_dict({"text": texts[cut:]}).map(tokenize, batched=True, remove_columns=["text"]) if do_eval else None

    batch = int(cfg.get("batch") or 4)
    use_epochs = bool(cfg.get("useEpochs"))
    max_steps = -1 if use_epochs else int(cfg.get("steps") or 30)
    cuda = torch.cuda.is_available()
    bf16 = cuda and not cfg.get("fp16", True) and torch.cuda.is_bf16_supported()
    optim = cfg.get("optimizer") or "adamw_torch"
    if "8bit" in optim and not cuda:
        optim = "adamw_torch"
    out_dir = os.path.join(job_dir, "checkpoints")
    args = TrainingArguments(
        output_dir=out_dir, per_device_train_batch_size=batch, per_device_eval_batch_size=batch,
        max_steps=max_steps, num_train_epochs=float(cfg.get("epochs") or 1) if use_epochs else 1.0,
        learning_rate=float(cfg.get("lr") or 2e-4), warmup_steps=int(cfg.get("warmup") or 0),
        lr_scheduler_type=cfg.get("scheduler") or "cosine", optim=optim,
        fp16=cuda and not bf16, bf16=bf16, logging_steps=1, save_strategy="no", report_to="none",
        eval_strategy="steps" if do_eval else "no", eval_steps=max(1, (max_steps if max_steps > 0 else 50) // 5))

    state = {"loss": None, "val_loss": None, "started": time.time()}

    class Progress(TrainerCallback):
        def on_log(self, _args, trainer_state, control, logs=None, **kwargs):
            logs = logs or {}
            if "loss" in logs:
                state["loss"] = float(logs["loss"])
            if "eval_loss" in logs:
                state["val_loss"] = float(logs["eval_loss"])
            elapsed = max(1e-6, time.time() - state["started"])
            step = int(trainer_state.global_step)
            write_progress(
                job_dir, state="running", step=step, steps=int(trainer_state.max_steps or 0),
                loss=state["loss"], val_loss=state["val_loss"], sps=round(step * batch / elapsed, 2),
                tokens=step * batch * ctx,
                vram=round(torch.cuda.max_memory_allocated() / 1e9, 2) if cuda else 0)

    def collate(features):
        # Labels are the inputs, ignored only where the batch is padding (attention mask 0).
        # The stock collator ignores every token equal to the pad token: many models pad with
        # their end-of-turn token, so they would never learn to stop.
        padded = tokenizer.pad(features, return_tensors="pt")
        labels = padded["input_ids"].clone()
        labels[padded["attention_mask"] == 0] = -100
        padded["labels"] = labels
        return padded

    trainer = Trainer(model=model, args=args, train_dataset=train_ds, eval_dataset=eval_ds,
                      data_collator=collate, callbacks=[Progress()])
    trainer.train()
    adapter_dir = os.path.join(job_dir, "adapter")
    model.save_pretrained(adapter_dir)
    tokenizer.save_pretrained(adapter_dir)
    step = int(trainer.state.global_step)
    write_progress(job_dir, state="done", step=step, steps=step, loss=state["loss"], val_loss=state["val_loss"],
                   tokens=step * batch * ctx, vram=round(torch.cuda.max_memory_allocated() / 1e9, 2) if cuda else 0,
                   output=adapter_dir)


if __name__ == "__main__":
    job = sys.argv[1]
    try:
        main(job)
    except SystemExit as error:
        write_progress(job, state="error", error=str(error))
        raise
    except Exception as error:           # report the reason to the app, then fail
        write_progress(job, state="error", error="%s: %s" % (type(error).__name__, str(error)[:400]))
        raise
