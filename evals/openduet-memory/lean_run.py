"""Lean core: turn-level units, SQLite FTS5 (BM25) + local embeddings, RRF fusion, date-tagged, neighbor expansion.
No LLM call on write."""
import json, re, sqlite3, sys, time
import numpy as np
from fastembed import TextEmbedding
from common import load, parse_date

MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
data_path, out_path = sys.argv[1], sys.argv[2]
limit = int(sys.argv[3]) if len(sys.argv) > 3 else 10**9
TOP, BUDGET, PIECE = 14, 8000, 700
emb = TextEmbedding(MODEL)

def fts_query(q):
    words = [w for w in re.findall(r"\w+", q.lower()) if len(w) > 2]
    return " OR ".join(f'"{w}"' for w in words) or '""'

def run(q):
    units = []
    for s in q["sessions"]:
        k = 0
        for t in s["turns"]:
            txt = t["content"]
            # split long turns into pieces instead of truncating; keep the first sentence of the turn as a header
            pieces = [txt[j:j + PIECE] for j in range(0, len(txt), PIECE)] or [""]
            for n, piece in enumerate(pieces):
                units.append({"sid": s["id"], "date": s["date"], "k": k, "role": t["role"],
                              "text": piece if n == 0 else "(cont.) " + piece})
                k += 1
    t0 = time.time()
    db = sqlite3.connect(":memory:")
    db.execute("create virtual table u using fts5(text)")
    db.executemany("insert into u(rowid, text) values (?, ?)", [(i, u["text"]) for i, u in enumerate(units)])
    vecs = np.array(list(emb.embed([u["text"] for u in units])), dtype=np.float32)
    vecs /= np.linalg.norm(vecs, axis=1, keepdims=True) + 1e-9
    t1 = time.time()
    bm = [r[0] for r in db.execute("select rowid from u where u match ? order by rank limit 50", (fts_query(q["question"]),))]
    qv = np.array(list(emb.embed([q["question"]]))[0], dtype=np.float32); qv /= np.linalg.norm(qv) + 1e-9
    dense = list(np.argsort(-vecs @ qv)[:50])
    score = {}
    for lst in (bm, dense):
        for r, i in enumerate(lst):
            score[int(i)] = score.get(int(i), 0) + 1 / (60 + r)
    # prefer user turns slightly: facts about the user live there
    for i in score:
        if units[i]["role"] == "user":
            score[i] *= 1.15
    picked = sorted(score, key=lambda i: -score[i])[:TOP]
    # expand with the adjacent turn for context, then order chronologically
    keep = set()
    for i in picked:
        keep.add(i)
        for j in (i - 1, i + 1):
            if 0 <= j < len(units) and units[j]["sid"] == units[i]["sid"]:
                keep.add(j)
    rank = {i: n for n, i in enumerate(picked)}
    by_rank = sorted(keep, key=lambda i: min(rank.get(i, 99), rank.get(i - 1, 99) + .5, rank.get(i + 1, 99) + .5))
    chosen, used = [], 0
    for i in by_rank:
        line = f"[{units[i]['date']}] {units[i]['role']}: {units[i]['text']}"
        if used + len(line) > BUDGET:
            continue
        chosen.append(i); used += len(line)
    out = [f"[{units[i]['date']}] {units[i]['role']}: {units[i]['text']}"
           for i in sorted(chosen, key=lambda i: (parse_date(units[i]["date"]), units[i]["k"]))]
    t2 = time.time()
    return "\n".join(out), round(t1 - t0, 2), round((t2 - t1) * 1000)

qs = load(data_path)[:limit]
res = {}
for i, q in enumerate(qs):
    ctx, ing, rec = run(q)
    res[q["question_id"]] = {"context": ctx, "ingest_s": ing, "recall_ms": rec}
    print(f"{i+1}/{len(qs)} {q['question_id']} ingest {ing}s recall {rec}ms", flush=True)
json.dump(res, open(out_path, "w"), ensure_ascii=False, indent=1)
