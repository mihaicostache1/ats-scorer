/**
 * What the synthetic fairness check (L-24) actually varied, in one place so the Fairness page and
 * the scoring page make the same claim. Anything not named here was held equal across groups on
 * purpose, so the check says nothing about it.
 */

/** The identity signals written into the synthetic CVs, as a phrase. */
export const TESTED_SIGNALS =
  "names, pronouns, graduation years, personal details, a gendered title and an affinity-group line";

/** The groups and language the check covered. */
export const TESTED_GROUPS = "two genders and two age bands, in English";

/** Held equal across groups in the check, so its result says nothing about their effect. */
export const HELD_EQUAL = "career gaps, schools, employers, languages, hobbies and location";
