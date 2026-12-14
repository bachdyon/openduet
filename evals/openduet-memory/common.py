import json, re
from datetime import datetime

def parse_date(s):
    return datetime.strptime(re.sub(r"\s*\(\w+\)\s*", " ", s).strip(), "%Y/%m/%d %H:%M")

def session_text(sess):
    lines = [f"[Session {sess['id']} on {sess['date']}]"]
    for t in sess["turns"]:
        lines.append(f"{t['role']}: {t['content']}")
    return "\n".join(lines)

def load(path):
    return json.load(open(path))
