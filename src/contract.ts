// The reading: what a model says about one capture. This is the output contract.
// Every field is required and nullable where the capture may not state it, so "not stated"
// is always an explicit null and never a default. There are no confidences and no ids:
// the capture id, the fetch time and every key belong to the harness.
import { createHash } from "node:crypto";
import { z } from "zod";

const Content = z.object({
  description: z.string().describe("One thing the buyer receives, in the capture's own terms."),
  quantity: z.number().int().positive().nullable().describe("Stated count of this thing. Null when the count is not stated; never default to 1."),
});

const OtherPrice = z.object({
  label: z.string().describe("What this amount is, as the capture labels it: list price, shipping, buyer's premium, minimum bid."),
  amount: z.number(),
});

const Price = z.object({
  amount: z.number().nullable().describe("The amount as displayed. Never calculated: no division, no totals. Null when no single amount is stated."),
  currency: z.string().nullable().describe("Currency as stated in the capture. Null when not stated; a bare $ does not state one."),
  kind: z.enum(["ask", "auction_bid", "starting_from", "sold", "unclear"]).describe("ask: a price to buy now. auction_bid: a current or minimum bid. starting_from: the lowest of several option prices shown as the headline. sold: a completed sale."),
  covers: z.enum(["one_unit", "whole_lot", "unclear"]).describe("Whether the amount buys one unit or everything listed in contents."),
  evidence: z.string().describe("Short verbatim quote from the capture that contains the amount, or the text showing no amount is stated."),
  other_prices: z.array(OtherPrice).describe("Other amounts shown for this offer. Empty when there are none."),
});

const Offer = z.object({
  item: z.string().describe("What is being sold, as one plain phrase built only from what the capture states."),
  contents: z.array(Content).describe("Everything the price covers. A single item is one entry. A configured system lists its stated components."),
  option: z.string().nullable().describe("The variant or configuration option this offer is, when the listing has options at different prices. Null otherwise."),
  condition: z.string().nullable().describe("Condition as stated. Null when not stated."),
  price: Price,
  availability: z.enum(["available", "unavailable", "unclear"]),
  quantity_available: z.number().int().nonnegative().nullable().describe("Stated stock count. This is not a lot size. Null when not stated."),
  evidence: z.array(z.string()).min(1).describe("Short verbatim quotes from the capture that support what the item is."),
});

export const Reading = z.object({
  kind: z.enum(["offer", "not_an_offer"]).describe("not_an_offer: a wanted post, a dead page, a category page, a reference table."),
  not_an_offer_reason: z.string().nullable().describe("Why this is not an offer. Null when kind is offer."),
  offers: z.array(Offer).describe("One entry per separately priced thing. Empty when kind is not_an_offer."),
  conflicts: z.array(z.string()).describe("Places where the capture contradicts itself, such as title against spec table. Keep what the capture says; do not correct it. Empty when there are none."),
});
export type Reading = z.infer<typeof Reading>;

export const readingJsonSchema = z.toJSONSchema(Reading, { target: "draft-7" });

export const contractHash = createHash("sha256").update(JSON.stringify(readingJsonSchema)).digest("hex").slice(0, 12);
