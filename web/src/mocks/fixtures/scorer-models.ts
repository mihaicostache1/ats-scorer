import type { components } from "@/api/generated/schema";
import card from "./model-card.json";

export type MockScorerModel = components["schemas"]["ScorerModelResponse"];

/** The L-27 model card, the same file `GET /scorer-models/evaluation` serves. */
export const MOCK_MODEL_CARD = card;

/** The bundled hybrid (the version the card was evaluated on) and the TF-IDF baseline. */
export const MOCK_SCORER_MODELS: Omit<MockScorerModel, "active">[] = [
  {
    version: card.model.model_version,
    type: "hybrid",
    config_hash: "c754da5b".repeat(8),
  },
  {
    version: "tfidf-skills-0.1.0",
    type: "tfidf",
    config_hash: "9f8e7d6c".repeat(8),
  },
];

/** Applications rescored after a switch, so the dialog's result reads like the real one. */
export const MOCK_RESCORE_JOBS = 5;
