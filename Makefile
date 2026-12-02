PYTHON ?= python

.PHONY: seed backfill-embeddings rescore
seed:
	@echo "Generating synthetic data (if not already present)..."
	cd ml/synthetic && python -m venv .venv
	cd ml/synthetic && (.venv/Scripts/pip install -r requirements.txt || .venv/bin/pip install -r requirements.txt)
	cd ml/synthetic && (.venv/Scripts/python generate.py --jobs 20 || .venv/bin/python generate.py --jobs 20)
	@echo "Seeding database..."
	cd api && python -m scripts.seed

backfill-embeddings:
	cd api && $(PYTHON) -m scripts.backfill_embeddings

rescore:
	cd api && $(PYTHON) -m scripts.rescore
