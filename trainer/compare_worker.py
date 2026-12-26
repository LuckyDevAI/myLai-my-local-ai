#!/usr/bin/env python3
"""myLai comparison worker: the same questions to the base model and to the trained one.

Started by server.py in its own process: compare_worker.py <job folder> <comparison folder>.
Loads the job's base model ONCE, attaches the LoRA adapter the job saved in <job>/adapter and
answers every question twice: with the adapter switched off (the base model) and switched on
(the trained model). Same prompt format as training, same settings, no sampling, so the only
difference between the two answers is the adapter. Writes progress.json after every question.
"""
import json
import os
import sys


def write_progress(folder, **fields):
    path = os.path.join(folder, "progress.json")
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as handle:
        json.dump(fields, handle, ensure_ascii=False)
    os.replace(tmp, path)


def main(job_dir, compare_dir):
    with open(os.path.join(job_dir, "config.json"), encoding="utf-8") as handle:
        cfg = json.load(handle)
    with open(os.path.join(compare_dir, "request.json"), encoding="utf-8") as handle:
        request = json.load(handle)
    questions = [str(q) for q in request["questions"]]
    max_tokens = int(request.get("max_tokens") or 256)
    adapter_dir = os.path.join(job_dir, "adapter")
    token = os.environ.get("HF_TOKEN") or None
    write_progress(compare_dir, state="loading", results=[])

    import torch
    from peft import PeftModel
    from transformers import AutoModelForCausalLM, AutoTokenizer

    cuda = torch.cuda.is_available()
    mps = not cuda and getattr(torch.backends, "mps", None) is not None and torch.backends.mps.is_available()
    device = "cuda" if cuda else "mps" if mps else "cpu"
    tokenizer = AutoTokenizer.from_pretrained(adapter_dir)
    kwargs = {"token": token}
    if cuda:
        kwargs["device_map"] = "auto"
        if cfg.get("method") == "qlora":
            from transformers import BitsAndBytesConfig
            kwargs["quantization_config"] = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_compute_dtype=torch.float16)
        else:
            kwargs["torch_dtype"] = torch.float16
    model = AutoModelForCausalLM.from_pretrained(cfg["base_model"], **kwargs)
    if not cuda:
        model.to(device)
    model = PeftModel.from_pretrained(model, adapter_dir)
    model.eval()
    if tokenizer.pad_token_id is None:
        tokenizer.pad_token = tokenizer.eos_token
    ctx = int(cfg.get("ctx") or 2048)

    def answer(question):
        # The prompt is built exactly as train_worker.sample_text builds the question part.
        if getattr(tokenizer, "chat_template", None):
            text = tokenizer.apply_chat_template([{"role": "user", "content": question}], tokenize=False, add_generation_prompt=True)
        else:
            text = question + "\n\n"
        inputs = tokenizer(text, return_tensors="pt", truncation=True, max_length=ctx).to(model.device)
        with torch.no_grad():
            out = model.generate(**inputs, max_new_tokens=max_tokens, do_sample=False, pad_token_id=tokenizer.pad_token_id)
        return tokenizer.decode(out[0][inputs["input_ids"].shape[1]:], skip_special_tokens=True).strip()

    results = []
    for question in questions:
        with model.disable_adapter():
            base = answer(question)
        tuned = answer(question)
        results.append({"question": question, "base": base, "tuned": tuned})
        write_progress(compare_dir, state="running", device=device, results=results)
    write_progress(compare_dir, state="done", device=device, results=results)


if __name__ == "__main__":
    folder = sys.argv[2]
    try:
        main(sys.argv[1], folder)
    except SystemExit as error:
        write_progress(folder, state="error", error=str(error), results=[])
        raise
    except Exception as error:           # report the reason to the app, then fail
        write_progress(folder, state="error", error="%s: %s" % (type(error).__name__, str(error)[:400]), results=[])
        raise
