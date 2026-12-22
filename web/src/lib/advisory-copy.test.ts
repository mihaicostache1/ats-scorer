import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";

/**
 * F-29, copy review: a score here is advisory decision support (docs/ml/score-explanation.md). No
 * word on screen may read as a pass/fail result, a probability or a cut-off. This reads every
 * string a person can see (JSX text and string literals) in the app's source and fails on wording
 * that does.
 *
 * Saying what a score is *not* is allowed and wanted: "not a chance of passing screening".
 */

const ROOT = join(process.cwd(), "src");
const SKIPPED_DIRS = new Set(["generated", "mocks", "labeling"]);

/** Wording that implies an outcome or a probability. Each has the reason it is not allowed. */
const BANNED: { pattern: RegExp; why: string }[] = [
  {
    pattern:
      /\b(pass|passes|passed|passing)\b.{0,30}\b(screen|screening|threshold|cut-?off|bar)\b/i,
    why: "reads as a pass/fail result",
  },
  { pattern: /^\s*pass(ed)?\s*$/i, why: "a bare Pass label reads as a result" },
  { pattern: /\bprobabilit/i, why: "a score is not a probability" },
  {
    pattern: /\blikelihood\b|\blikely to (be hired|succeed|pass|fit)\b/i,
    why: "implies a probability",
  },
  { pattern: /\b(a |the )?chance of\b/i, why: "implies a probability" },
  {
    pattern: /\b\d+\s*%\s*(chance|likely|probability|match|fit|sure|certain)/i,
    why: "a percentage on a score reads as a probability",
  },
  {
    pattern: /\bminimum (match|fit)\b|\bmatch threshold\b|\bpass mark\b|\bcut-?off\b/i,
    why: "a cut-off turns a score into a verdict",
  },
  {
    pattern: /\bscore (above|over|exceeds?|below|under|of at least) \d+/i,
    why: "acts on a score as if it were a threshold",
  },
  {
    pattern:
      /\bauto-?(reject|decline|screen|filter)\w*|\bautomatically (reject|screen out|decline|disqualify|filter)/i,
    why: "a score must never act on a candidate",
  },
  { pattern: /\b(un|dis|not )qualified\b|\bdisqualif/i, why: "a verdict on a person" },
  {
    pattern: /\b(best|ideal|perfect) (candidate|fit|match|hire)\b/i,
    why: "an endorsement the score can't make",
  },
  {
    pattern:
      /\brecommended? (candidates?|hires?|applicants?)\b|\bwe recommend (hiring|this candidate)/i,
    why: "the system ranks and explains; people decide",
  },
];

/** Sentences that name a banned idea only to deny it. */
const DENIALS = [
  /\bnot a chance of passing screening\b/i,
  /\bis not a probability\b/i,
  /\bsets no pass mark\b/i,
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) &&
      !/\.(test|d)\.tsx?$|test-utils|\.dev\./.test(entry.name)
      ? [path]
      : [];
  });
}

/** Every string a person might read in a file, with its line. */
function visibleStrings(file: string): { line: number; text: string }[] {
  const source = readFileSync(file, "utf8");
  const kind = file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const found: { line: number; text: string }[] = [];
  const add = (node: ts.Node, text: string) => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (clean)
      found.push({ line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: clean });
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) add(node, node.getText());
    else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      // Not import paths or class names: copy has spaces or ends in a full stop.
      if (!ts.isImportDeclaration(node.parent) && /\s|\.$/.test(node.text)) add(node, node.text);
    } else if (ts.isTemplateExpression(node)) add(node, node.getText().slice(1, -1));
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** The banned wording a piece of copy contains, after setting aside sentences that deny it. */
export function offences(text: string): string[] {
  if (DENIALS.some((denial) => denial.test(text))) {
    text = DENIALS.reduce((rest, denial) => rest.replace(new RegExp(denial, "gi"), ""), text);
  }
  return BANNED.filter(({ pattern }) => pattern.test(text)).map(({ why }) => why);
}

describe("advisory copy", () => {
  it("catches wording that reads as a verdict or a probability", () => {
    for (const bad of [
      "Passed screening",
      "Pass",
      "There is a 90% chance this candidate fits",
      "Candidates with a score above 80 are shortlisted",
      "Minimum Match Threshold",
      "Automatically rejects weak matches",
      "This candidate is not qualified",
      "The best candidate for this job",
      "Probability of a hire",
    ]) {
      expect(offences(bad), bad).not.toEqual([]);
    }
  });

  it("lets copy deny a verdict, and use everyday words", () => {
    for (const fine of [
      "This score is advisory: it is not a chance of passing screening.",
      "Qualifications",
      "Required qualifications not met",
      "A low score never hides, rejects or contacts a candidate.",
      "Strong match",
      "Check the CV before deciding.",
      "Failed",
    ]) {
      expect(offences(fine), fine).toEqual([]);
    }
  });

  it("keeps the whole app free of it", () => {
    const problems: string[] = [];
    for (const file of sourceFiles(ROOT)) {
      for (const { line, text } of visibleStrings(file)) {
        for (const why of offences(text)) {
          problems.push(
            `${relative(ROOT, file).replace(/\\/g, "/")}:${line} (${why}): ${text.slice(0, 90)}`
          );
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
