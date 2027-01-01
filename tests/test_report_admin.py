import copy
import io
import json
import unittest
from contextlib import redirect_stdout, redirect_stderr
from unittest.mock import Mock, patch
from uuid import uuid4

from tools import report_admin as admin

HEAD = "1" * 40
MERGE = "2" * 40


def report(state="待修正", reason="private instruction"):
    return [str(uuid4()), "", "resource-demo", "Demo", "https://example.org",
            "連結失效", reason, state, "private note"]


class FakeSheet:
    def __init__(self):
        self.rows = [report(), report("待處理", "other")]
        self.writes = []
        self.on_read = None

    def read(self):
        snapshot = copy.deepcopy([admin.HEADERS, *self.rows])
        if self.on_read:
            self.on_read()
            self.on_read = None
        return snapshot

    def write(self, number, cells):
        self.writes.append(number)
        self.rows[number - 2][7:] = cells


class QueueTests(unittest.TestCase):
    def setUp(self):
        self.sheet = FakeSheet()
        self.row = self.sheet.rows[0]
        self.catalog = [{"id": "resource-demo", "title": "Demo", "url": self.row[4]}]

    def cli(self, *args, success=True):
        out = io.StringIO()
        with patch.object(admin, "Sheet", return_value=self.sheet), \
                patch.object(admin.Path, "read_text", return_value=json.dumps(self.catalog)), \
                redirect_stdout(out), redirect_stderr(out):
            code = admin.main(args)
        self.assertEqual(code, 0 if success else 1)
        for private in ("private", self.row[0], self.row[4]):
            self.assertNotIn(private, out.getvalue())
        return json.loads(out.getvalue()) if success else None

    def change(self, action, *args, success=True):
        return self.cli(action, "--revision", admin.revision(self.row), "--apply", *args, success=success)

    def test_selection(self):
        self.sheet.rows.extend([report("已修正", "old"), report("無需處理", "noop"),
                                report(reason="測試"), report(reason="重複"), report()])
        self.assertEqual(len(self.cli("list")), 1)
        with patch.dict(admin.os.environ, YUBAN_REPORT_ID=self.sheet.rows[1][0]):
            self.assertEqual(self.cli("list", "--by-id"), [])
        self.sheet.rows.pop()
        self.sheet.rows.append(self.row.copy())
        self.assertEqual(self.cli("list"), [])
        self.assertFalse(self.sheet.writes)

    def test_missing_id_survives_url_move_and_manual_state_change_stops_work(self):
        self.row[2] = ""
        self.change("claim")
        self.catalog[0]["url"] = "https://example.org/new"
        info, = self.cli("list", "--resume")
        self.assertEqual(info["resource"], "resource-demo")
        self.assertFalse(info["matches"])
        self.sheet.on_read = lambda: self.row.__setitem__(7, "無需處理")
        self.change("fail", "--reason", "tests", success=False)
        self.assertEqual(self.row[7], "無需處理")
        self.assertEqual(len(self.sheet.writes), 1)

    def test_missing_access_is_redacted(self):
        out = io.StringIO()
        with patch.object(admin, "Sheet", side_effect=PermissionError("private")), redirect_stderr(out):
            self.assertEqual(admin.main(["list"]), 1)
        self.assertNotIn("private", out.getvalue())

    def test_sort_and_conflict(self):
        rev = self.cli("list")[0]["revision"]
        self.cli("claim", "--revision", rev)
        self.assertFalse(self.sheet.writes)
        self.sheet.on_read = self.sheet.rows.reverse
        self.change("claim")
        self.assertEqual(self.sheet.writes, [3])
        self.assertEqual(self.cli("list"), [])
        self.cli("claim", "--apply", "--revision", rev, success=False)
        self.sheet.on_read = lambda: self.row.__setitem__(8, "human edit")
        self.change("fail", "--reason", "ci", success=False)
        self.assertEqual(self.row[8], "human edit")
        self.assertEqual(self.sheet.writes, [3])

    def test_recovery_and_deployment(self):
        self.change("claim")
        self.change("pr", "--pr", "9", "--sha", HEAD)
        self.assertEqual(self.cli("list", "--resume")[0]["history"], ["9"])
        args = ("--pr", "9", "--run", "33", "--deploy-authorized", "--browser-verified")
        self.change("done", "--pr", "9", success=False)
        with patch.object(admin, "verify", side_effect=ValueError("private")):
            self.change("done", *args, success=False)
        for reason in ("ci", "pages", "live"):
            self.change("fail", "--reason", reason)
            self.change("fail", "--reason", reason)
            self.assertEqual(self.row[8].count("fail " + reason), 1)
            self.assertEqual(self.row[7], "處理中")
        with patch.object(admin, "verify", return_value=MERGE) as check:
            self.change("done", *args)
            check.assert_called_once_with(9, 33, "resource-demo", HEAD)
        self.assertTrue(self.row[8].startswith("private note"))
        self.assertIn(MERGE, self.row[8])
        self.assertEqual(self.row[7], "已修正")
        self.assertFalse(self.cli("list", "--resume"))

    def test_unconfirmed_write_stops_without_retry(self):
        with patch.object(self.sheet, "write") as no_effect:
            self.change("claim", success=False)
            no_effect.assert_called_once()
        self.assertEqual(self.row[7], "待修正")

    def test_exact_proof(self):
        ci = dict(id=22, head_sha=HEAD, head_branch="fix", head_repository=dict(full_name=admin.REPO),
                  pull_requests=[], conclusion="success")
        pages = dict(path=".github/workflows/deploy-pages.yml", event="push", head_branch="main",
                     head_sha=MERGE, conclusion="success")
        live = [dict(id="resource-demo", title="new")]
        data = {
            "pulls/9": dict(merge_commit_sha=MERGE, merged=True, base=dict(ref="main"),
                            head=dict(sha=HEAD, ref="fix"), changed_files=1),
            "pulls/9/files": [dict(status="modified", filename="website/" + admin.CATALOG)],
            "head_sha=" + HEAD: dict(workflow_runs=[ci]),
            "actions/runs/33": pages, "commits/main": dict(sha=MERGE),
            "commits/" + MERGE: dict(parents=[dict(sha="base")]),
            "base/website/" + admin.CATALOG: self.catalog,
            MERGE + "/website/" + admin.CATALOG: copy.deepcopy(live),
            "?commit=" + MERGE: live,
        }

        def get(url):
            return json.dumps(next(value for key, value in data.items() if url.endswith(key)))

        def verify():
            return admin.verify(9, 33, "resource-demo", HEAD, get)

        self.assertEqual(verify(), MERGE)
        for obj, key, value in [(ci, "conclusion", "failure"), (pages, "conclusion", "failure"),
                                (pages, "head_sha", HEAD), (live[0], "title", "stale")]:
            with patch.dict(obj, {key: value}), self.assertRaises(ValueError):
                verify()

class TransportTests(unittest.TestCase):
    def test_missing_target_stops_before_google_auth_discovery(self):
        with patch.dict(admin.os.environ, {}, clear=True), patch("builtins.__import__") as imports:
            with self.assertRaises(KeyError):
                admin.Sheet(False)
            imports.assert_not_called()

    def test_only_report_status_and_note_are_sent_as_literal_values(self):
        sheet = object.__new__(admin.Sheet)
        sheet.base = "https://example.invalid/values/"
        sheet.session = Mock()
        sheet.session.get.return_value.json.return_value = {"values": [admin.HEADERS]}
        self.assertEqual(admin.records(sheet), [])
        sheet.session.put.return_value.json.return_value = {"updatedRows": 1}
        cells = ["處理中", "+literal"]
        sheet.write(12, cells)
        sheet.session.put.assert_called_once_with(
            sheet.base + admin.quote("'問題回報'!H12:I12"),
            params={"valueInputOption": "RAW"}, json={"values": [cells]}, timeout=20)


class PublicProofTests(unittest.TestCase):
    def test_public_command_shares_verifier_without_google(self):
        from tools import verify_report
        catalog = json.loads((admin.ROOT / "website" / admin.CATALOG).read_text(encoding="utf-8"))
        resource = catalog[0]["id"]
        args = ["--pr", "9", "--run", "33", "--head", HEAD, "--resource", resource]
        output = io.StringIO()
        with patch.object(admin, "Sheet") as sheet, redirect_stdout(output):
            with patch.object(verify_report, "verify", return_value=MERGE) as check:
                self.assertEqual(verify_report.main(args), 0)
                check.assert_called_once_with(9, 33, resource, HEAD)
            with patch.object(verify_report, "verify", side_effect=ValueError("insufficient evidence")):
                self.assertEqual(verify_report.main(args), 1)
            sheet.assert_not_called()
        self.assertEqual(output.getvalue().strip(), MERGE)
