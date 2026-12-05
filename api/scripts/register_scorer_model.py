"""Register an inactive hybrid model for an organization."""

import argparse

from ats_scoring.config import load_config
from sqlalchemy import select
from yaml import YAMLError

from app.db.session import SessionLocal
from app.models.organization import Organization
from app.services.scorer_models import register_hybrid


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--org", required=True, help="Organization slug")
    parser.add_argument("--config", help="Hybrid weights.yaml path. Defaults to the bundled file.")
    args = parser.parse_args(argv)
    try:
        config = load_config(args.config)
        with SessionLocal.begin() as db:
            org_id = db.scalar(select(Organization.id).where(Organization.slug == args.org))
            if org_id is None:
                parser.error("Organization not found.")
            version = register_hybrid(db, org_id, config).version
    except (OSError, ValueError, YAMLError) as exc:
        parser.error(str(exc))
    print(f"Registered {version} for {args.org}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
