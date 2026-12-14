"""Lean core + tier-2 episode facts: hybrid search over facts and raw turn pieces, facts first, same 8000-char budget."""
import json, re, sqlite3, sys, time
import numpy as np
from fastembed import TextEmbedding
from common import load, parse_date

data_path, ep_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
emb = TextEmbedding("sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2")
eps = json.load(open(ep_path))
BUDGET, PIECE, FACT_BUDGET = 8000, 700, 4500

def fts_query(q):
    return " OR ".join(f'"{w}"' for w in re.findall(r"\w+", q.lower()) if len(w) > 2) or '""'

def search(texts, q, qv, k):
    db = sqlite3.connect(":memory:")
    db.execute("create virtual table u using fts5(text)")
    db.executemany("insert into u(rowid, text) values (?, ?)", list(enumerate(texts)))
    v = np.array(list(emb.embed(texts)), dtype=np.float32); v /= np.linalg.norm(v, axis=1, keepdims=True) + 1e-9
    bm = [r[0] for r in db.execute("select rowid from u where u match ? order by rank limit 60", (fts_query(q),))]
    dense = list(np.argsort(-v @ qv)[:60])
    sc = {}
    for lst in (bm, dense):
        for r, i in enumerate(lst):
            sc[int(i)] = sc.get(int(i), 0) + 1 / (60 + r)
    return sorted(sc, key=lambda i: -sc[i])[:k]

res = {}
for q in load(data_path):
    t0 = time.time()
    facts, turns = [], []
    for s in q["sessions"]:
        for f in eps.get(s["id"], []):
            facts.append((parse_date(s["date"]), f))
        k = 0
        for t in s["turns"]:
            for j in range(0, max(len(t["content"]), 1), PIECE):
                turns.append((parse_date(s["date"]), s["date"], k, t["role"], t["content"][j:j + PIECE])); k += 1
    qv = np.array(list(emb.embed([q["question"]]))[0], dtype=np.float32); qv /= np.linalg.norm(qv) + 1e-9
    ftexts = [f for _, f in facts]
    fi = search(ftexts, q["question"], qv, 30)
    ents = set()
    for i in fi[:6]:
        ents |= {w for w in re.findall(r"[\w.-]*[-_.][\w.-]+|[A-Z][\w-]{2,}", ftexts[i]) if len(w) > 2}
    if ents:
        hop = " ".join(sorted(ents))
        hv = np.array(list(emb.embed([hop]))[0], dtype=np.float32); hv /= np.linalg.norm(hv) + 1e-9
        fi = fi + [i for i in search(ftexts, hop, hv, 10) if i not in fi]
    ti = search([t[4] for t in turns], q["question"], qv, 14)
    out, used, chosen = [], 0, []
    for i in fi:
        if used + len(facts[i][1]) > FACT_BUDGET: continue
        chosen.append(i); used += len(facts[i][1])
    out = [facts[i][1] for i in sorted(chosen, key=lambda i: facts[i][0])]
    out.append("--- raw excerpts ---")
    tchosen = []
    for i in ti:
        line = f"[{turns[i][1]}] {turns[i][3]}: {turns[i][4]}"
        if used + len(line) > BUDGET: continue
        tchosen.append((turns[i][0], turns[i][2], line)); used += len(line)
    out += [l for *_, l in sorted(tchosen)]
    res[q["question_id"]] = {"context": "\n".join(out), "ingest_s": 0, "recall_ms": round((time.time() - t0) * 1000)}
json.dump(res, open(out_path, "w"), ensure_ascii=False, indent=1)
print("ok", len(res))
