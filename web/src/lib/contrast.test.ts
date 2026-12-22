import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * F-27: the colour pairs the design system relies on keep WCAG 2.2 AA contrast, read straight from
 * globals.css so a token edit that breaks one fails here. Text needs 4.5:1 (1.4.3), and the outline
 * of a control, the focus ring and a meaningful icon need 3:1 (1.4.11, 2.4.13). Pairs on frosted
 * glass are checked on the opaque colour the glass falls back to; the rest is covered by the axe
 * scans in e2e/accessibility.spec.ts.
 */
const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8").replace(/\r\n/g, "\n");

type Rgb = [number, number, number];
type Tokens = Record<string, string>;

/** The declarations of the first top-level rule whose selector line is exactly `selector`. */
function block(selector: string): Tokens {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`No ${selector} block in globals.css`);
  const end = css.indexOf("\n}", start);
  const tokens: Tokens = {};
  for (const m of css.slice(start, end).matchAll(/^\s+(--[\w-]+):\s*([^;]+);/gm)) {
    tokens[m[1]] = m[2].trim();
  }
  return tokens;
}

function parse(value: string, over: Rgb): Rgb {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const rgb = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*(?:\/\s*([\d.]+))?\s*\)$/.exec(value);
  if (rgb) {
    const alpha = rgb[4] === undefined ? 1 : Number(rgb[4]);
    return [1, 2, 3].map((i) =>
      Math.round(Number(rgb[i]) * alpha + over[i - 1] * (1 - alpha))
    ) as Rgb;
  }
  throw new Error(`Can't read the colour "${value}"`);
}

const luminance = ([r, g, b]: Rgb) => {
  const [lr, lg, lb] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
};

const ratio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

for (const scheme of ["light", "dark"] as const) {
  describe(`${scheme} tokens`, () => {
    const tokens = scheme === "light" ? lightTokens() : block(".dark");
    const color = (name: string, over: Rgb = [255, 255, 255]) => {
      const value = tokens[`--${name}`];
      if (!value) throw new Error(`--${name} is not defined in the ${scheme} block`);
      return parse(value, over);
    };
    const surface = (name: string) => color(name);

    const text: [string, string, string?][] = [
      ["foreground", "background"],
      ["foreground", "card"],
      ["foreground", "popover"],
      ["foreground", "background-secondary"],
      ["muted-foreground", "background"],
      ["muted-foreground", "card"],
      ["muted-foreground", "popover"],
      ["muted-foreground", "background-secondary"],
      ["muted-foreground", "secondary"],
      ["muted-foreground", "input"], // placeholder text
      ["secondary-foreground", "secondary"],
      ["primary-foreground", "primary"],
      ["link", "background"],
      ["link", "card"],
      ["link", "popover"],
      ["success", "card"],
      ["warning", "card"],
      ["destructive", "card"],
      ["info", "card"],
      ["success", "success-soft"],
      ["warning", "warning-soft"],
      ["destructive", "destructive-soft"],
      ["info", "info-soft"],
      ["electric", "electric-soft"],
    ];
    it.each(text)("%s on %s is at least 4.5:1", (fg, bg) => {
      const base = surface("card");
      const back = color(bg, base);
      expect(ratio(color(fg, back), back)).toBeGreaterThanOrEqual(4.5);
    });

    const nonText: [string, string][] = [
      ["control-border", "card"],
      ["control-border", "background"],
      ["control-border", "input"],
      ["control-border", "popover"],
      ["ring", "background"],
      ["ring", "card"],
      ["ring", "popover"],
      ["primary", "background"], // a primary button's edge against the page
    ];
    it.each(nonText)("%s against %s is at least 3:1", (fg, bg) => {
      expect(ratio(color(fg), color(bg))).toBeGreaterThanOrEqual(3);
    });

    it("keeps the decorative hairline borders out of the 3:1 rule on purpose", () => {
      // `--border` and `--border-strong` only separate regions; no control relies on them alone.
      expect(tokens["--control-border"]).not.toBe(tokens["--border-strong"]);
    });
  });
}

function lightTokens(): Tokens {
  return block(":root,\n.light");
}
