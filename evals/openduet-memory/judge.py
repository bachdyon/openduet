"""Same reader and judge (Haiku via claude CLI) for every system. Context capped to the same budget."""
import json, subprocess, sys, os
from concurrent.futures import ThreadPoolExecutor
from common import load, session_text

data_path, ctx_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
key = sys.argv[4] if len(sys.argv) > 4 else None  # sub-key for dict contexts (cognee)
CAP = int(os.environ.get("CAP", "8000"))
CWD = os.environ.get("JUDGE_CWD", "/tmp")
FLAGS = ["--model", "claude-haiku-5-5", "--tools", "", "--strict-mcp-config", "--setting-sources", "",
         "--no-session-persistence"]

JUDGE_MODEL = os.environ.get("JUDGE_MODEL", "claude-sonnet-5-5")

def ask(system, prompt, model="claude-haiku-5-5"):
    flags = list(FLAGS); flags[1] = model
    r = subprocess.run(["claude", "-p", *flags, "--system-prompt", system], input=prompt,
                       capture_output=True, text=True, cwd=CWD, timeout=300)
    return r.stdout.strip()

READER = ("Today is the 'Current date' given in the prompt; ignore any other notion of today's date. "
          "Excerpts may carry dates; when facts conflict, trust the one with the most recent date. "
          "Connect related excerpts: the same item, person or project may be described in different words. "
          "Text that the assistant quoted from third-party content (READMEs, issues, web pages) is not the user's view. "
          "You answer questions about a user's past conversations with an assistant, using only the memory "
          "excerpts given. Be concise. If the question asks for a suggestion or recommendation, give one tailored to the "
          "user's preferences and history found in the excerpts. For counts or totals, combine every relevant excerpt. "
          "Only if the excerpts truly lack the needed facts, say you don't know.")
JUDGE = ("You grade answers. Reply with exactly 'yes' or 'no': does the response contain the correct answer? "
         "Judge the substance, not the wording or the opening word. Equivalent wording counts. Extra caveats are fine if the answer is still given. For counts and dates it must match (temporal answers may be off by one day). "
         "If the gold answer describes a preference rubric, judge whether the response satisfies it. "
         "If the gold answer reflects an update, the response must give the updated value. "
         "If the gold answer says there is no information (e.g. 'Không có thông tin'), then a response saying the "
         "information is not available / it does not know IS correct, and any concrete guess is wrong. "
         "If the gold answer starts with 'Rubric:', judge whether the response follows that rubric.")

qs = {q["question_id"]: q for q in load(data_path)}
if ctx_path == "ORACLE":
    ctxs = {qid: {"context": "\n\n".join(session_text(s) for s in q["sessions"] if s["evidence"])} for qid, q in qs.items()}
    cap = 10**9
else:
    ctxs = json.load(open(ctx_path)); cap = CAP

def one(qid):
    q = qs[qid]; c = ctxs[qid]["context"]
    if key: c = c.get(key, "")
    c = c[:cap]
    ans = ask(READER, f"Current date: {q['question_date']}\n\nMemory excerpts:\n{c}\n\nQuestion: {q['question']}")
    verdict = ask(JUDGE, model=JUDGE_MODEL, prompt=f"Question: {q['question']}\nGold answer: {q['answer']}\nResponse: {ans}")
    return qid, {"type": q["question_type"], "answer": ans, "gold": q["answer"],
                 "correct": verdict.lower().startswith("yes"), "ctx_chars": len(c)}

ids = [i for i in qs if i in ctxs]
with ThreadPoolExecutor(6) as ex:
    res = dict(ex.map(one, ids))
json.dump(res, open(out_path, "w"), ensure_ascii=False, indent=1)
n = len(res); k = sum(r["correct"] for r in res.values())
print(f"{os.path.basename(out_path)}: {k}/{n} = {100*k/n:.0f}%")
