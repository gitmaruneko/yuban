"""Private YuBan report queue. Never print private cell values or API exceptions."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import sys
from urllib.parse import quote
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
HEADERS = "回報 ID|提交時間|資源 ID|名稱|網址|問題類型|補充說明|處理狀態|管理者備註".split("|")
TAB = "'問題回報'!"
REPO = "gitmaruneko/yuban"
FAILURES = ("source", "risk", "tests", "push", "ci", "merge", "pages", "live", "access")
CATALOG = "data/sample-resources.json"


def require(condition):
    if not condition:
        raise ValueError("Unsafe operation")


class Sheet:
    def __init__(self, write):
        # Transport retries can otherwise log the private request URL.
        logging.disable(logging.CRITICAL)
        import google.auth
        from google.auth.transport.requests import AuthorizedSession

        scope = "https://www.googleapis.com/auth/spreadsheets"
        credentials, _ = google.auth.default(scopes=[scope if write else scope + ".readonly"])
        self.session = AuthorizedSession(credentials)
        key = os.environ["YUBAN_REPORT_SHEET"]
        require(re.fullmatch(r"[\w-]+", key))
        self.base = "https://sheets.googleapis.com/v4/spreadsheets/" + key + "/values/"

    def read(self):
        response = self.session.get(self.base + quote(TAB + "A:I"),
                                    params={"valueRenderOption": "FORMULA"}, timeout=20)
        response.raise_for_status()
        return response.json()["values"]

    def write(self, number, cells):
        response = self.session.put(self.base + quote(f"{TAB}H{number}:I{number}"),
                                    params={"valueInputOption": "RAW"},
                                    json={"values": [cells]}, timeout=20)
        response.raise_for_status()
        require(response.json()["updatedRows"] == 1)


def revision(row):
    return hashlib.sha256(json.dumps(row).encode()).hexdigest()


def records(sheet):
    header, *rows = sheet.read()
    require(header == HEADERS)
    return [row + [""] * (9 - len(row)) for row in rows]


def candidates(rows, catalog, resume=False, requested=None):
    ids = Counter(row[0] for row in rows)
    def key(row):
        return (row[4], row[5], str(row[6]).strip().casefold())

    # A closed or in-progress twin takes precedence regardless of sort order.
    seen = {key(r) for r in rows if r[7] in ("已修正", "無需處理") or
            (not resume and r[7] == "處理中")}
    for row in rows:
        rid, _, resource, title, url, kind, reason, state, note = row
        if (not re.fullmatch(r"[0-9a-fA-F-]{36}", rid) or ids[rid] != 1
                or not all(isinstance(value, str) for value in row)
                or kind not in ("連結失效", "內容錯誤", "分類不符", "其他")
                or re.search(r"測試|重複|(?:^|[^a-z])(?:test|duplicate)(?:$|[^a-z])", " ".join(row[3:7] + [note]), re.I)
                or note.startswith("=")):
            continue
        if not resource and resume:
            claims = re.findall(r"^\[YuBan [^\]]+\] claim ([a-zA-Z0-9_-]+)$", note, re.M)
            if claims:
                resource = claims[-1]
        if not resource:
            matches = [key for key, item in catalog.items() if item["url"] == url]
            if len(matches) != 1:
                continue
            resource = matches[0]
        if resource not in catalog:
            continue
        signature = key(row)
        if state not in ("待修正", "處理中") or signature in seen:
            continue
        seen.add(signature)
        if state != ("處理中" if resume else "待修正") or (requested and requested != rid):
            continue
        # Only catalog-derived identifiers and fixed vocabulary may reach stdout.
        item = catalog[resource]
        yield row, dict(resource=resource, kind=kind, revision=revision(row),
                        matches=(title == item["title"] and url == item["url"]),
                        history=re.findall(r"^\[YuBan [^\]]+\] (?:pr|done) #(\d{1,9}) ", note, re.M))


def fetch(url):
    with urlopen(url, timeout=20) as response:
        require(response.geturl() == url and response.status == 200)
        return response.read()


def verify(pr, run, resource, expected_head, get=fetch):
    def github(path):
        return json.loads(get(f"https://api.github.com/repos/{REPO}/" + path))

    pull = github(f"pulls/{pr}")
    sha = pull["merge_commit_sha"]
    require(pull["merged"] and pull["base"]["ref"] == "main" and re.fullmatch("[a-f0-9]{40}", sha))
    head = pull["head"]["sha"]
    require(head == expected_head)
    checks = github(f"actions/workflows/pr-checks.yml/runs?event=pull_request&head_sha={head}")
    runs = [r for r in checks["workflow_runs"] if r["head_sha"] == head and
            r["head_branch"] == pull["head"]["ref"] and r["head_repository"]["full_name"] == REPO
            and (not r["pull_requests"] or any(p["number"] == pr for p in r["pull_requests"]))]
    require(runs and max(runs, key=lambda r: r["id"])["conclusion"] == "success")
    pages = github(f"actions/runs/{run}")
    require(pages["path"] == ".github/workflows/deploy-pages.yml" and pages["event"] == "push"
            and pages["head_branch"] == "main" and pages["head_sha"] == sha
            and pages["conclusion"] == "success" and github("commits/main")["sha"] == sha)
    # Automatic closure is limited to catalog-only fixes.
    files = github(f"pulls/{pr}/files")
    require(len(files) == pull["changed_files"] and all(f["status"] == "modified" for f in files)
            and {f["filename"] for f in files} <= {"website/" + CATALOG, "docs/resource_total.xlsx",
                                                   "tools/import_resources.py", "tests/test_import_resources.py"})
    def index(commit):
        return json.loads(get(f"https://raw.githubusercontent.com/{REPO}/{commit}/website/{CATALOG}"))

    before = index(github(f"commits/{sha}")["parents"][0]["sha"])
    after = index(sha)
    require([x["id"] for x in before] == [x["id"] for x in after])
    require(any(x["id"] == resource and x != y for x, y in zip(after, before)))
    live = get(f"https://yubanstudio.com/{CATALOG}?commit={sha}")
    require(json.loads(live) == after)
    return sha


def process(args, sheet, catalog):
    requested = os.environ["YUBAN_REPORT_ID"] if args.by_id else None
    require(not args.by_id or requested)
    resume = args.resume if args.action == "list" else args.action != "claim"
    selected = list(candidates(records(sheet), catalog, resume, requested))
    if args.action == "list":
        require(not args.apply)
        return [info for _, info in selected]
    (row, info), = [(r, i) for r, i in selected if i["revision"] == args.revision]
    action = args.action
    state = "處理中"
    if action == "claim":
        require(info["matches"])
        action += " " + info["resource"]
    elif action == "fail":
        require(args.reason in FAILURES)
        action += " " + args.reason
    elif action in ("pr", "done"):
        require(args.pr and args.pr > 0)
        if action == "pr":
            require(re.fullmatch("[a-f0-9]{40}", args.sha or ""))
            action += f" #{args.pr} {args.sha}"
        else:
            require(args.deploy_authorized and args.browser_verified and args.run and args.run > 0
                    and info["history"][-1:] == [str(args.pr)])
            heads = re.findall(r"^\[YuBan [^\]]+\] pr #\d+ ([a-f0-9]{40})$", row[8], re.M)
            sha = verify(args.pr, args.run, info["resource"], heads[-1])
            action += f" #{args.pr} {sha} Pages {args.run} yubanstudio.com verified"
            state = "已修正"
    if args.action != "claim" and row[8].split("] ")[-1] == action:
        return {"target": state, "revision": revision(row)}
    if not args.apply:
        return {"dry_run": True, "target": state}
    stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    note = row[8] + ("\n" if row[8] else "") + f"[YuBan {stamp}] {action}"
    require(len(note) <= 50000)
    # Re-resolve immediately before writing, including after slow deployment checks.
    current = records(sheet)
    (number,) = [i for i, candidate in enumerate(current, 2) if candidate[0] == row[0]]
    require(current[number - 2] == row)
    updated = row[:7] + [state, note]
    sheet.write(number, updated[7:])
    require([r for r in records(sheet) if r[0] == row[0]] == [updated])
    return {"target": state, "revision": revision(updated)}


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["list", "claim", "pr", "fail", "done"])
    for option in ("apply", "by-id", "resume", "deploy-authorized", "browser-verified"):
        parser.add_argument("--" + option, action="store_true")
    for option in ("revision", "sha", "reason"):
        parser.add_argument("--" + option)
    for option in ("pr", "run"):
        parser.add_argument("--" + option, type=int)
    args = parser.parse_args(argv)
    try:
        catalog = json.loads((ROOT / "website" / CATALOG).read_text(encoding="utf-8"))
        result = process(args, Sheet(args.apply), {x["id"]: x for x in catalog})
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except Exception:
        print("Stopped: check access, selection, revision and evidence. Re-read before retry.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
