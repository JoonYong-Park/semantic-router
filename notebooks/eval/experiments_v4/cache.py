"""실험용 캐시: E5 임베딩과 mmBERT logits를 한 번만 계산해 저장한다.

    python /eval/cache.py <jsonl 또는 json 파일>... --out /eval/cache_xxx.pt [--mmbert]
각 파일의 문장(question 또는 text)을 임베딩한다.
"""

import argparse
import json
from pathlib import Path

import torch

from app.routing import complexity as C


def read(path: str) -> list[dict]:
    p = Path(path)
    if p.suffix == ".jsonl":
        return [json.loads(l) for l in p.read_text(encoding="utf-8").splitlines() if l.strip()]
    return json.loads(p.read_text(encoding="utf-8"))["items"]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+")
    ap.add_argument("--out", required=True)
    ap.add_argument("--mmbert", action="store_true")
    a = ap.parse_args()

    from transformers import AutoModel, AutoTokenizer
    C._tokenizer = AutoTokenizer.from_pretrained(C.MODEL_NAME)
    C._model = AutoModel.from_pretrained(C.MODEL_NAME)
    C._model.eval()

    out = {}
    for f in a.files:
        rows = read(f)
        texts = [r.get("question") or r.get("text") for r in rows]
        emb = torch.cat([C._embed(texts[i : i + 32]) for i in range(0, len(texts), 32)])
        out[Path(f).name] = {"rows": rows, "emb": emb}
        print("embedded", f, emb.shape, flush=True)

    if a.mmbert:
        from transformers import AutoModelForSequenceClassification
        name = "llm-semantic-router/mmbert32k-intent-classifier-merged"
        model = AutoModelForSequenceClassification.from_pretrained(name).eval()
        toks = {"default": AutoTokenizer.from_pretrained(name)}
        try:
            toks["fixed"] = AutoTokenizer.from_pretrained(name, fix_mistral_regex=True)
        except Exception as e:  # 옵션이 없는 버전 대비
            print("fix_mistral_regex 실패:", e)
        out["mmbert_id2label"] = model.config.id2label
        for f in a.files:
            rows = out[Path(f).name]["rows"]
            texts = [r.get("question") or r.get("text") for r in rows]
            for tname, tok in toks.items():
                logits = []
                for t in texts:
                    enc = tok(t, return_tensors="pt", truncation=True, max_length=512)
                    with torch.no_grad():
                        logits.append(model(**enc).logits[0])
                out[Path(f).name][f"mmbert_{tname}"] = torch.stack(logits)
            sample = texts[0]
            for tname, tok in toks.items():
                print(tname, tok.tokenize(sample)[:20], flush=True)
            print("mmbert done", f, flush=True)

    torch.save(out, a.out)
    print("saved", a.out)


if __name__ == "__main__":
    main()
