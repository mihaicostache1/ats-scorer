"""The scorer released as v1.0 (L-34) stays frozen.

v1.0 ships one scorer version. The test fails when anything that makes up the `model_version`
changes: the scorer code's version, the weights and other settings, the embedding model, or the
skill and title vocabularies. That is on purpose. To change the scorer after v1.0, release a new
version: bump `scorer_version` as needed, rerun the evaluation and the fairness check, update the
model card (docs/ml/model-card.md) and CHANGELOG.md, and then change FROZEN_MODEL_VERSION below
in the same PR.
"""

from ats_scoring import MODEL_VERSION

FROZEN_MODEL_VERSION = "hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952"


def test_model_version_is_the_one_released_as_v1() -> None:
    assert MODEL_VERSION == FROZEN_MODEL_VERSION, (
        f"The scorer is {MODEL_VERSION}, but v1.0 froze {FROZEN_MODEL_VERSION}. A scorer change "
        "needs a new release: see this file's docstring."
    )
