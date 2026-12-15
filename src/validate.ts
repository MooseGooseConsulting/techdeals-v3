// Mechanical checks on a submitted reading. These enforce the contract and the rule that a
// reading comes only from the capture. They know nothing about listings: no heuristics about
// what a plausible price or quantity is.
import { Reading } from "./contract.ts";

export type Validation = { ok: true; reading: Reading } | { ok: false; errors: string[] };

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

// The text a quote may come from: the raw payload, plus every decoded string and number
// when the payload is JSON, so a quote need not reproduce JSON escaping.
export function haystack(payload: string): string {
  const parts = [payload];
  try {
    const walk = (v: unknown): void => {
      if (typeof v === "string" || typeof v === "number") parts.push(String(v));
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    walk(JSON.parse(payload));
  } catch {
    // Not JSON: the raw text is the whole haystack.
  }
  return squash(parts.join("\n"));
}

function numbersIn(text: string): Set<number> {
  const found = new Set<number>();
  for (const m of text.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const n = Number(m[0].replace(/,/g, ""));
    if (Number.isFinite(n)) found.add(n);
  }
  return found;
}

export function validate(args: unknown, hay: string): Validation {
  const parsed = Reading.safeParse(args);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) };
  }
  const r = parsed.data;
  const errors: string[] = [];
  const numbers = numbersIn(hay);
  const quoted = (path: string, quote: string) => {
    if (!hay.includes(squash(quote))) errors.push(`${path}: this quote does not appear in the capture; copy it exactly`);
  };
  const displayed = (path: string, amount: number) => {
    if (!numbers.has(amount)) errors.push(`${path}: ${amount} is not displayed in the capture; report amounts as displayed`);
  };

  if (r.kind === "offer" && r.offers.length === 0) errors.push("offers: kind is offer but no offer is given");
  if (r.kind === "not_an_offer" && r.offers.length > 0) errors.push("offers: kind is not_an_offer but offers are given");
  if (r.kind === "not_an_offer" && r.not_an_offer_reason === null) errors.push("not_an_offer_reason: required when kind is not_an_offer");

  r.offers.forEach((o, i) => {
    o.evidence.forEach((q, j) => quoted(`offers.${i}.evidence.${j}`, q));
    quoted(`offers.${i}.price.evidence`, o.price.evidence);
    if (o.price.amount !== null) displayed(`offers.${i}.price.amount`, o.price.amount);
    o.price.other_prices.forEach((p, j) => displayed(`offers.${i}.price.other_prices.${j}.amount`, p.amount));
  });

  return errors.length ? { ok: false, errors } : { ok: true, reading: r };
}
