"""Lean3: combine what helps.
- Raw turn pieces stay the source of truth (no LLM needed to write them).
- Optional fact keys (tier-2 episode facts) point back to their session ("index by facts, return raw").
- Optional query plan: one LLM call at read time turns the question into several search queries.
- Hybrid BM25 + dense per query, RRF over all queries, then a local multilingual cross-encoder reranks.
- Context: top facts, then raw excerpts with neighbors, chronological, within the same budget.
Flags (env): PLAN=1 FACTS=1 RERANK=1.
Usage: python lean3_run.py data.json episodes.json out.json [plans.json]
"""
import json, os, re, sqlite3, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from fastembed import TextEmbedding
from fastembed.rerank.cross_encoder import TextCrossEncoder
from common import load, parse_date

data_path, ep_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
plan_path = sys.argv[4] if len(sys.argv) > 4 else out_path + ".plans.json"
PLAN, FACTS, RERANK = (os.environ.get(k, "1") == "1" for k in ("PLAN", "FACTS", "RERANK"))
BUDGET, FACT_BUDGET, PIECE = 8000, 2500, 700
CWD = os.environ.get("JUDGE_CWD", "/tmp")
emb = TextEmbedding("sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2")
rr = TextCrossEncoder("BAAI/bge-reranker-v2-m3-int8") if RERANK else None
eps = json.load(open(ep_path)) if FACTS else {}
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")

PLAN_SYS = ("You plan searches over a user's chat history with an assistant. Given a question, output JSON only: "
            '{"queries": [...]} with 3 to 5 short search queries that together find every fact needed. '
            "Split multi-part or comparison questions into one query per item. Name concrete entities, synonyms, "
            "and both the user's and the assistant's likely wording. Keep the question's language and add an English "
            "variant if the question is not English. No dates arithmetic, just what to search for.")

def plan(q):
    r = subprocess.run(["claude", "-p", "--model", "claude-haiku-5-5", "--tools", "", "--strict-mcp-config",
                        "--setting-sources", "", "--no-session-persistence", "--system-prompt", PLAN_SYS],
                       input=q["question"], capture_output=True, text=True, cwd=CWD, timeout=300)
    m = re.search(r"\{.*\}", r.stdout, re.S)
    try:
        return q["question_id"], [s for s in json.loads(m.group(0))["queries"] if isinstance(s, str)][:5]
    except Exception:
        return q["question_id"], []

def fts_query(q):
    return " OR ".join(f'"{w}"' for w in re.findall(r"\w+", q.lower()) if len(w) > 2) or '""'

def vec(texts):
    v = np.array(list(emb.embed(texts)), dtype=np.float32)
    return v / (np.linalg.norm(v, axis=1, keepdims=True) + 1e-9)

class Index:
    def __init__(self, texts):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("create virtual table u using fts5(text)")
        self.db.executemany("insert into u(rowid, text) values (?, ?)", list(enumerate(texts)))
        self.v = vec(texts) if texts else np.zeros((0, 384), np.float32)

    def search(self, queries, qvs, k=50):
        sc = {}
        for q, qv in zip(queries, qvs):
            bm = [r[0] for r in self.db.execute("select rowid from u where u match ? order by rank limit ?", (fts_query(q), k))]
            dense = list(np.argsort(-self.v @ qv)[:k]) if len(self.v) else []
            for lst in (bm, dense):
                for r, i in enumerate(lst):
                    sc[int(i)] = sc.get(int(i), 0) + 1 / (60 + r)
        return sc

def rerank(query, texts):
    if not rr or not texts:
        return list(range(len(texts)))
    s = list(rr.rerank(query, [t[:1200] for t in texts]))
    return sorted(range(len(texts)), key=lambda i: -s[i])

def run(q, extra):
    t0 = time.time()
    pieces, facts = [], []
    for s in q["sessions"]:
        k = 0
        for t in s["turns"]:
            c = t["content"]
            for j in range(0, max(len(c), 1), PIECE):
                pieces.append({"sid": s["id"], "date": s["date"], "k": k, "role": t["role"],
                               "text": c[j:j + PIECE] if j == 0 else "(cont.) " + c[j:j + PIECE]}); k += 1
        for f in eps.get(s["id"], []):
            facts.append({"sid": s["id"], "date": s["date"], "text": EMAIL.sub("[email]", f)})
    pidx, fidx = Index([p["text"] for p in pieces]), Index([f["text"] for f in facts])
    t1 = time.time()
    queries = [q["question"]] + extra
    qvs = vec(queries)
    psc = pidx.search(queries, qvs)
    fsc = fidx.search(queries, qvs) if facts else {}
    # facts vote for their session: pull the best pieces of strongly matched sessions into the candidate pool
    sess = {}
    for i, v in sorted(fsc.items(), key=lambda x: -x[1])[:20]:
        sess[facts[i]["sid"]] = sess.get(facts[i]["sid"], 0) + v
    cand = sorted(psc, key=lambda i: -psc[i])[:60]
    for sid in sorted(sess, key=lambda s: -sess[s])[:6]:
        idx = [i for i, p in enumerate(pieces) if p["sid"] == sid]
        best = sorted(idx, key=lambda i: -float(pidx.v[i] @ qvs[0]))[:3]
        cand += [i for i in best if i not in cand]
    rq = q["question"]
    porder = [cand[i] for i in rerank(rq, [pieces[i]["text"] for i in cand])]
    fcand = sorted(fsc, key=lambda i: -fsc[i])[:40]
    forder = [fcand[i] for i in rerank(rq, [facts[i]["text"] for i in fcand])]
    out, used = [], 0
    fchosen = []
    for i in forder:
        line = f"{facts[i]['text']}"
        if used + len(line) > FACT_BUDGET: continue
        fchosen.append(i); used += len(line) + 1
    if fchosen:
        out.append("Key facts:")
        out += [facts[i]["text"] for i in sorted(fchosen, key=lambda i: parse_date(facts[i]["date"]))]
        out.append("\nRaw excerpts:")
    chosen = []
    for i in porder[:16]:
        for j in (i, i - 1, i + 1):
            if 0 <= j < len(pieces) and pieces[j]["sid"] == pieces[i]["sid"] and j not in chosen:
                line = f"[{pieces[j]['date']}] {pieces[j]['role']}: {pieces[j]['text']}"
                if used + len(line) > BUDGET: continue
                chosen.append(j); used += len(line) + 1
    out += [f"[{pieces[j]['date']}] {pieces[j]['role']}: {pieces[j]['text']}"
            for j in sorted(chosen, key=lambda j: (parse_date(pieces[j]["date"]), pieces[j]["sid"], pieces[j]["k"]))]
    t2 = time.time()
    return "\n".join(out), round(t1 - t0, 2), round((t2 - t1) * 1000)

qs = load(data_path)
plans = {}
if PLAN:
    try:
        plans = json.load(open(plan_path))
    except FileNotFoundError:
        pass
    todo = [q for q in qs if q["question_id"] not in plans]
    with ThreadPoolExecutor(6) as ex:
        plans.update(dict(ex.map(plan, todo)))
    json.dump(plans, open(plan_path, "w"), ensure_ascii=False, indent=1)
res = {}
for n, q in enumerate(qs):
    ctx, ing, rec = run(q, plans.get(q["question_id"], []) if PLAN else [])
    res[q["question_id"]] = {"context": ctx, "ingest_s": ing, "recall_ms": rec}
    print(f"{n+1}/{len(qs)} {q['question_id']} index {ing}s recall {rec}ms", flush=True)
json.dump(res, open(out_path, "w"), ensure_ascii=False, indent=1)
