"""Ingest each question's sessions into its own Hindsight bank, then recall for the question."""
import json, sys, time, logging
from common import load, parse_date, session_text
from hindsight import HindsightServer, HindsightClient

data_path, out_path, limit = sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 10**9
qs = load(data_path)[:limit]
try:
    out = json.load(open(out_path))
except FileNotFoundError:
    out = {}
srv = HindsightServer(llm_provider="claude-code", llm_model="claude-haiku-5-5", log_level="warning")
srv.start(timeout=600)
try:
    c = HindsightClient(base_url=srv.url)
    for i, q in enumerate(qs):
        if q["question_id"] in out:
            continue
        bank = "q_" + q["question_id"]
        t0 = time.time()
        items = [{"content": session_text(s), "timestamp": parse_date(s["date"]).isoformat(),
                  "document_id": s["id"]} for s in q["sessions"]]
        for j in range(0, len(items), 10):
            c.retain_batch(bank_id=bank, items=items[j:j + 10])
        t1 = time.time()
        r = c.recall(bank_id=bank, query=q["question"], max_tokens=2000,
                     query_timestamp=parse_date(q["question_date"]).isoformat())
        t2 = time.time()
        ctx = "\n".join(f"- [{getattr(x,'occurred_start',None) or getattr(x,'mentioned_at','')}] {x.text}" for x in r.results)
        out[q["question_id"]] = {"context": ctx, "ingest_s": round(t1 - t0, 1), "recall_ms": round((t2 - t1) * 1000)}
        json.dump(out, open(out_path, "w"), ensure_ascii=False, indent=1)
        print(f"{i+1}/{len(qs)} {q['question_id']} ingest {t1-t0:.0f}s recall {1000*(t2-t1):.0f}ms facts {len(r.results)}", flush=True)
finally:
    srv.stop()
