PYTHON ?= python

.PHONY: seed seed-applications backfill-embeddings rescore
seed:
	@echo "Generating synthetic data (if not already present)..."
	cd ml/synthetic && python -m venv .venv
	cd ml/synthetic && (.venv/Scripts/pip install -r requirements.txt || .venv/bin/pip install -r requirements.txt)
	cd ml/synthetic && (.venv/Scripts/python generate.py --jobs 20 || .venv/bin/python generate.py --jobs 20)
	@echo "Seeding database..."
	cd api && python -m scripts.seed

# Candidates, CVs and scored applications for the demo org (after `make seed`, with Docker up).
# Runs in the api container, which has the dependencies; the script and data are copied in so a
# rebuild is not needed after editing them.
seed-applications:
	docker cp ml/synthetic/output/. ats-api:/tmp/synthetic
	docker cp api/scripts/seed_applications.py ats-api:/app/api/scripts/seed_applications.py
	docker exec ats-api python -m scripts.seed_applications --data /tmp/synthetic

backfill-embeddings:
	cd api && $(PYTHON) -m scripts.backfill_embeddings

rescore:
	cd api && $(PYTHON) -m scripts.rescore
