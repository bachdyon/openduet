"""Tier 2: one LLM pass per session -> dated, self-contained facts (what openduet's heartbeat would write at task end)."""
import json, subprocess, sys, os
from concurrent.futures import ThreadPoolExecutor
from common import load, session_text

data_path, out_path = sys.argv[1], sys.argv[2]
CWD = os.environ.get("JUDGE_CWD", "/tmp")
SYS = ("Extract durable memory from one conversation. Output one fact per line, no bullets numbering needed. "
       "Each fact must be self-contained and start with the session date in brackets. Capture: facts about the user "
       "(possessions, events, people, places, numbers, quantities, purchases, plans, preferences, opinions), any value "
       "that CHANGED (write 'now X (previously Y)'), and specific facts the assistant gave (names, lists, numbers, "
       "recommendations). Keep exact numbers and names. Skip generic chit-chat. Max 25 lines.")
try:
    out = json.load(open(out_path))
except FileNotFoundError:
    out = {}
jobs = {s["id"]: s for q in load(data_path) for s in q["sessions"] if s["id"] not in out}

def one(s):
    txt = session_text(s)[:60000]
    r = subprocess.run(["claude", "-p", "--model", "claude-haiku-5-5", "--tools", "", "--strict-mcp-config",
                        "--setting-sources", "", "--no-session-persistence", "--system-prompt", SYS],
                       input=txt, capture_output=True, text=True, cwd=CWD, timeout=300)
    return s["id"], [l.strip("-• ").strip() for l in r.stdout.splitlines() if l.strip()]

with ThreadPoolExecutor(6) as ex:
    for n, (sid, facts) in enumerate(ex.map(one, jobs.values())):
        out[sid] = facts
        if n % 20 == 0:
            json.dump(out, open(out_path, "w"), ensure_ascii=False)
            print(n, "/", len(jobs), flush=True)
json.dump(out, open(out_path, "w"), ensure_ascii=False)
print("done", len(out))
