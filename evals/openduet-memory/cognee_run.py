"""Cognee in LLM-free mode (GLiNER extraction, local fastembed); context-only recall."""
import asyncio, json, sys, time, os
from common import load, session_text
import cognee
from cognee import SearchType

data_path, out_path, root = sys.argv[1], sys.argv[2], sys.argv[3]
limit = int(sys.argv[4]) if len(sys.argv) > 4 else 10**9
cognee.config.system_root_directory(os.path.join(root, "system"))
cognee.config.data_root_directory(os.path.join(root, "data"))

def fmt(res):
    parts = []
    for r in res if isinstance(res, list) else [res]:
        parts.append(r if isinstance(r, str) else json.dumps(getattr(r, "__dict__", str(r)), default=str, ensure_ascii=False))
    return "\n".join(parts)

async def main():
    qs = load(data_path)[:limit]
    try:
        out = json.load(open(out_path))
    except FileNotFoundError:
        out = {}
    for i, q in enumerate(qs):
        if q["question_id"] in out:
            continue
        ds = "q_" + q["question_id"]
        t0 = time.time()
        await cognee.remember([session_text(s) for s in q["sessions"]], dataset_name=ds,
                              extractor="gliner_demo", self_improvement=False)
        t1 = time.time()
        ctx = {}
        for name, st in (("graph", SearchType.GRAPH_COMPLETION), ("chunks", SearchType.CHUNKS)):
            try:
                ctx[name] = fmt(await cognee.recall(q["question"], query_type=st, datasets=[ds],
                                                   only_context=True, top_k=10, auto_route=False))
            except Exception as e:
                ctx[name] = f"ERROR {type(e).__name__}: {e}"
        t2 = time.time()
        out[q["question_id"]] = {"context": ctx, "ingest_s": round(t1 - t0, 1), "recall_ms": round((t2 - t1) * 500)}
        json.dump(out, open(out_path, "w"), ensure_ascii=False, indent=1)
        print(f"{i+1}/{len(qs)} {q['question_id']} ingest {t1-t0:.0f}s recall {(t2-t1)*500:.0f}ms", flush=True)

asyncio.run(main())
