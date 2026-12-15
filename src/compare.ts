// Compare two runs field by field, in code. The first run is the reference.
//   node src/compare.ts runs/reference.jsonl runs/candidate.jsonl
// Every capture in the reference counts in the denominator, including ones the candidate
// failed. Offers are paired by option and amount, never by position, so a model that lists
// the same offers in a different order still matches.
import { readFileSync } from "node:fs";
import type { Reading } from "./contract.ts";
import type { Row } from "./reader.ts";

type Offer = Reading["offers"][number];

const [refPath, candPath] = process.argv.slice(2);
if (!refPath || !candPath) {
  console.error("usage: node src/compare.ts <reference.jsonl> <candidate.jsonl>");
  process.exit(2);
}
const load = (path: string) =>
  new Map(readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as Row).map((r) => [r.capture_id, r]));
const ref = load(refPath);
const cand = load(candPath);

const offerKey = (o: Offer) => `${(o.option ?? "").toLowerCase().trim()}|${o.price.amount ?? "none"}`;
const totalUnits = (o: Offer) => (o.contents.some((c) => c.quantity === null) ? null : o.contents.reduce((n, c) => n + (c.quantity ?? 0), 0));
const fields: [string, (o: Offer) => unknown][] = [
  ["price.currency", (o) => o.price.currency],
  ["price.kind", (o) => o.price.kind],
  ["price.covers", (o) => o.price.covers],
  ["availability", (o) => o.availability],
  ["quantity_available", (o) => o.quantity_available],
  ["contents.count", (o) => o.contents.length],
  ["contents.total_units", totalUnits],
];

const counts = { captures: 0, reference_unusable: 0, candidate_failed: 0, kind_differs: 0, offers_differ: 0, field_differs: 0, agree: 0 };
const fieldMisses = new Map<string, number>();
const details: string[] = [];

for (const [id, r] of ref) {
  counts.captures++;
  if (!r.reading) {
    counts.reference_unusable++;
    continue;
  }
  const c = cand.get(id);
  if (!c?.reading) {
    counts.candidate_failed++;
    details.push(`${id}: candidate has no accepted reading (${c?.failure ?? "not run"})`);
    continue;
  }
  if (r.reading.kind !== c.reading.kind) {
    counts.kind_differs++;
    details.push(`${id}: kind ${r.reading.kind} vs ${c.reading.kind}`);
    continue;
  }
  const candOffers = new Map(c.reading.offers.map((o) => [offerKey(o), o]));
  const refKeys = r.reading.offers.map(offerKey);
  const unmatched = refKeys.filter((k) => !candOffers.has(k));
  if (unmatched.length > 0 || refKeys.length !== c.reading.offers.length) {
    counts.offers_differ++;
    details.push(`${id}: offers differ. reference [${refKeys.join("; ")}] candidate [${[...candOffers.keys()].join("; ")}]`);
    continue;
  }
  const misses: string[] = [];
  for (const o of r.reading.offers) {
    const other = candOffers.get(offerKey(o))!;
    for (const [name, get] of fields) {
      if (get(o) !== get(other)) {
        misses.push(`${name}: ${JSON.stringify(get(o))} vs ${JSON.stringify(get(other))}`);
        fieldMisses.set(name, (fieldMisses.get(name) ?? 0) + 1);
      }
    }
  }
  if (misses.length > 0) {
    counts.field_differs++;
    details.push(`${id}: ${misses.join(", ")}`);
  } else {
    counts.agree++;
  }
}

console.log(JSON.stringify({ reference: refPath, candidate: candPath, ...counts, field_misses: Object.fromEntries(fieldMisses) }, null, 2));
console.log(details.join("\n"));
