// Read a file of captures with one model and write one JSON line per capture.
//   node src/run.ts --captures captures/x.jsonl --model <name> --max-steps 3 --out runs/x.jsonl
// Re-running with the same --out skips captures already written, so a stopped run resumes.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { contractHash } from "./contract.ts";
import { promptHash } from "./prompt.ts";
import { read, type Capture, type Endpoint } from "./reader.ts";

const { values } = parseArgs({
  options: {
    captures: { type: "string" },
    model: { type: "string" },
    out: { type: "string" },
    "max-steps": { type: "string", default: "3" },
    concurrency: { type: "string", default: "4" },
    "timeout-seconds": { type: "string", default: "300" },
  },
});
if (!values.captures || !values.model || !values.out) {
  console.error("usage: node src/run.ts --captures <file.jsonl> --model <name> --out <file.jsonl> [--max-steps 3] [--concurrency 4] [--timeout-seconds 300]");
  process.exit(2);
}
const baseUrl = process.env.READER_BASE_URL;
const apiKey = process.env.READER_API_KEY;
if (!baseUrl || !apiKey) {
  console.error("READER_BASE_URL and READER_API_KEY must be set (an OpenAI-compatible endpoint and its key).");
  process.exit(2);
}
const endpoint: Endpoint = { baseUrl: baseUrl.replace(/\/$/, ""), apiKey, timeoutMs: Number(values["timeout-seconds"]) * 1000 };
const maxSteps = Number(values["max-steps"]);
const model = values.model;
const out = values.out;

const lines = (path: string) => readFileSync(path, "utf8").split("\n").filter((l) => l.trim());
const captures = lines(values.captures).map((l) => JSON.parse(l) as Capture);
mkdirSync(dirname(out), { recursive: true });
const done = new Set(existsSync(out) ? lines(out).map((l) => JSON.parse(l).capture_id as string) : []);
const todo = captures.filter((c) => !done.has(c.id));
console.error(`${model} max_steps=${maxSteps} prompt=${promptHash} contract=${contractHash}: ${todo.length} to read, ${done.size} already done`);

let next = 0;
const tally = { accepted: 0, failed: 0, input: 0, output: 0, cost: 0 };
async function worker(): Promise<void> {
  while (next < todo.length) {
    const capture = todo[next++];
    const row = await read(capture, model, maxSteps, endpoint);
    appendFileSync(out, JSON.stringify({ ...row, prompt: promptHash, contract: contractHash, at: new Date().toISOString() }) + "\n");
    row.accepted ? tally.accepted++ : tally.failed++;
    tally.input += row.input_tokens;
    tally.output += row.output_tokens;
    tally.cost += row.cost_usd ?? 0;
    console.error(`${row.accepted ? "ok  " : "FAIL"} ${capture.id} ${capture.source} steps=${row.steps} ${row.latency_ms}ms${row.failure ? " " + row.failure : ""}`);
  }
}
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
console.error(`accepted ${tally.accepted}, not accepted ${tally.failed}, tokens in ${tally.input} out ${tally.output}, cost reported $${tally.cost.toFixed(4)}`);
