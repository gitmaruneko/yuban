"""Public evidence only. No Google authorization, report ID or sheet inputs."""
import argparse
import json
import re
from pathlib import Path

if __package__:
    from .report_admin import verify
else:
    from report_admin import verify


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--pr", type=int, required=True)
    parser.add_argument("--run", type=int, required=True)
    parser.add_argument("--head", required=True)
    parser.add_argument("--resource", required=True)
    args = parser.parse_args(argv)
    try:
        path = Path(__file__).resolve().parents[1] / "website/data/sample-resources.json"
        catalog = json.loads(path.read_text(encoding="utf-8"))
        if (min(args.pr, args.run) < 1 or not re.fullmatch("[0-9a-f]{40}", args.head)
                or not any(item["id"] == args.resource for item in catalog)):
            return 1
        merge = verify(args.pr, args.run, args.resource, args.head)
    except Exception:
        return 1
    print(merge)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
