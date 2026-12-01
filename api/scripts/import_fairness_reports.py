"""Import the ML lead's synthetic L-24 JSON reports for an organization."""

import argparse
import hashlib
import json
import uuid
from datetime import date
from pathlib import Path
from typing import Any

from ats_scoring.schema import load_fairness_report_schema
from jsonschema import Draft202012Validator, ValidationError
from sqlalchemy.dialects.postgresql import insert

from app.db.session import SessionLocal
from app.models.fairness_report import FairnessReport
from app.models.organization import Organization


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--org-id", required=True, type=uuid.UUID, help="Destination organization ID"
    )
    parser.add_argument("reports", nargs="+", type=Path, help="L-24 synthetic report JSON files")
    args = parser.parse_args(argv)

    validator = Draft202012Validator(
        load_fairness_report_schema(), format_checker=Draft202012Validator.FORMAT_CHECKER
    )
    rows = []
    for path in args.reports:
        try:
            report: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
            validator.validate(report)
            canonical = json.dumps(report, sort_keys=True, separators=(",", ":"), allow_nan=False)
        except ValidationError as exc:
            parser.error(f"{path}: {exc.json_path} failed L-24 {exc.validator} validation")
        except (OSError, ValueError) as exc:
            parser.error(f"{path}: {exc}")
        rows.append(
            {
                "org_id": args.org_id,
                "report": report,
                "model_version": report["model_version"],
                "report_date": date.fromisoformat(report["date"]),
                "source_sha256": hashlib.sha256(canonical.encode()).hexdigest(),
            }
        )

    with SessionLocal.begin() as db:
        if db.get(Organization, args.org_id) is None:
            parser.error(f"Organization {args.org_id} does not exist")
        statement = (
            insert(FairnessReport)
            .values(rows)
            .on_conflict_do_nothing(constraint="uq_fairness_reports_org_source")
            .returning(FairnessReport.id)
        )
        inserted = len(db.scalars(statement).all())

    print(
        f"Imported {inserted} report(s) for {args.org_id}. "
        f"Skipped {len(rows) - inserted} duplicate(s)."
    )


if __name__ == "__main__":
    main()
