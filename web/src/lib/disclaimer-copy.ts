/**
 * F-32: the disclaimer, worded once. It appears under the sign-in, registration and invitation
 * forms, in the footer of the public site and in a slim footer of the signed-in app, so those
 * places can never say different things.
 *
 * What it must make clear: a score is advisory decision support, a person decides, and nothing
 * here is an automated pass/fail result. It says what the system does not do in plain words and
 * never gives a score a meaning of its own (lib/advisory-copy.test.ts checks every string).
 */

/** Heading of the note under the forms. */
export const ADVISORY_TITLE = "Advisory decision support";

/** The full statement, for the forms and the public footer. */
export const ADVISORY_STATEMENT =
  "ATS Scorer ranks candidates and explains each score. It does not make hiring decisions: a person reads every CV and decides, and no score rejects, hides or contacts anyone.";

/** The same in one line, for the footer of the signed-in app. */
export const ADVISORY_LINE =
  "Scores are advisory decision support. People decide: no score rejects, hides or contacts anyone.";

/** Only where the data is synthetic (lib/demo-data.ts). */
export const DEMO_STATEMENT =
  "This is a demo. Every candidate, CV and score is synthetic, so don't upload a real person's CV.";

/** The short form of the same, for the footer of the signed-in app (the banner has the rest). */
export const DEMO_LINE = "Demo data: synthetic candidates only.";
