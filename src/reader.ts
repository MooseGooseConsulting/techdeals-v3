// One capture in, one reading out. The reading arrives as a call to submit_reading, whose
// input schema is the contract and whose result is the validation feedback. maxSteps 1 is a
// single structured call; maxSteps N lets the model fix what the validator reports. The
// request is the same for every model: plain OpenAI-style chat completions with tools, no
// temperature and no response_format, because some routes drop them.
import { readingJsonSchema, type Reading } from "./contract.ts";
import { instructions } from "./prompt.ts";
import { haystack, validate } from "./validate.ts";

export type Capture = {
  id: string;
  source: string;
  url: string | null;
  fetched_at: string | null;
  payload_format: string | null;
  payload: string;
};

export type Endpoint = { baseUrl: string; apiKey: string; timeoutMs: number };

export type Submission = { step: number; args: unknown; errors: string[] };

export type Row = {
  capture_id: string;
  model: string;
  max_steps: number;
  steps: number;
  accepted: boolean;
  reading: Reading | null;
  submissions: Submission[];
  failure: string | null;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | null;
  latency_ms: number;
};

type ToolCall = { id: string; function: { name: string; arguments: string } };
type Message = Record<string, unknown>;

const tools = [
  {
    type: "function",
    function: {
      name: "submit_reading",
      description: "Submit your reading of the capture. Returns ok, or the problems to fix.",
      parameters: readingJsonSchema,
    },
  },
];

function userMessage(c: Capture): string {
  return [
    `source: ${c.source}`,
    `url: ${c.url ?? "not captured"}`,
    `fetched_at: ${c.fetched_at ?? "not captured"}`,
    `payload_format: ${c.payload_format ?? "unknown"}`,
    "payload:",
    c.payload,
  ].join("\n");
}

export async function read(capture: Capture, model: string, maxSteps: number, endpoint: Endpoint): Promise<Row> {
  const started = Date.now();
  const hay = haystack(capture.payload);
  const messages: Message[] = [
    { role: "system", content: instructions },
    { role: "user", content: userMessage(capture) },
  ];
  const row: Row = {
    capture_id: capture.id,
    model,
    max_steps: maxSteps,
    steps: 0,
    accepted: false,
    reading: null,
    submissions: [],
    failure: null,
    input_tokens: 0,
    output_tokens: 0,
    cost_usd: null,
    latency_ms: 0,
  };

  try {
    while (row.steps < maxSteps) {
      row.steps += 1;
      const res = await fetch(`${endpoint.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${endpoint.apiKey}` },
        body: JSON.stringify({ model, messages, tools, tool_choice: "required" }),
        signal: AbortSignal.timeout(endpoint.timeoutMs),
      });
      if (!res.ok) {
        row.failure = `http_${res.status}: ${(await res.text()).slice(0, 500)}`;
        break;
      }
      const cost = Number(res.headers.get("x-litellm-response-cost"));
      if (res.headers.has("x-litellm-response-cost") && Number.isFinite(cost)) row.cost_usd = (row.cost_usd ?? 0) + cost;
      const body = (await res.json()) as {
        choices?: { finish_reason?: string; message?: { content?: string | null; tool_calls?: ToolCall[] } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      row.input_tokens += body.usage?.prompt_tokens ?? 0;
      row.output_tokens += body.usage?.completion_tokens ?? 0;

      const message = body.choices?.[0]?.message;
      const calls = (message?.tool_calls ?? []).filter((c) => c.function.name === "submit_reading");
      if (calls.length === 0) {
        row.failure = `no_submission (finish_reason ${body.choices?.[0]?.finish_reason ?? "unknown"})`;
        break;
      }
      const call = calls[0];
      let args: unknown;
      let errors: string[];
      try {
        args = JSON.parse(call.function.arguments);
        const v = validate(args, hay);
        errors = v.ok ? [] : v.errors;
        if (v.ok) row.reading = v.reading;
      } catch {
        args = call.function.arguments;
        errors = ["the arguments are not valid JSON"];
      }
      row.submissions.push({ step: row.steps, args, errors });
      if (errors.length === 0) {
        row.accepted = true;
        break;
      }
      messages.push({ role: "assistant", content: message?.content ?? null, tool_calls: message?.tool_calls });
      for (const c of message?.tool_calls ?? []) {
        const content = c.id === call.id ? { ok: false, problems: errors } : { ok: false, problems: ["only one submit_reading call is read per turn"] };
        messages.push({ role: "tool", tool_call_id: c.id, content: JSON.stringify(content) });
      }
    }
    if (!row.accepted && row.failure === null) row.failure = "not_accepted_within_max_steps";
  } catch (e) {
    row.failure = `${(e as Error).name}: ${(e as Error).message}`.slice(0, 500);
  }
  row.latency_ms = Date.now() - started;
  return row;
}
