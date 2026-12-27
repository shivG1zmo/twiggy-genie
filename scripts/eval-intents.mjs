import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  aggregateMetrics,
  costFromUsage,
  MODEL_PRICING,
  OUT_OF_SCOPE_EXPECTATIONS,
  scoreIntent,
} from "./eval-intents-core.mjs";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const seedDirectory = join(
  repositoryRoot,
  "data",
  "seed",
  "twiggy_genie_v1",
);
const DEFAULT_COUNT = 25;
const LOCAL_CHAT_GREETING = "What are you craving today?";

function parseArguments(args) {
  let count = DEFAULT_COUNT;
  let baseUrl = process.env.TWIGGY_EVAL_BASE_URL ?? "http://127.0.0.1:3000";
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--help") {
      console.log(
        "Usage: npm run eval:intents [-- --count 25] [--base-url http://127.0.0.1:3000]",
      );
      process.exit(0);
    }
    if (argument === "--count") {
      count = Number(args[++index]);
      continue;
    }
    if (argument.startsWith("--count=")) {
      count = Number(argument.slice("--count=".length));
      continue;
    }
    if (argument === "--base-url") {
      baseUrl = args[++index];
      continue;
    }
    if (argument.startsWith("--base-url=")) {
      baseUrl = argument.slice("--base-url=".length);
      continue;
    }
    throw new Error(`Unsupported argument: ${argument}`);
  }

  if (!Number.isInteger(count) || count < 25) {
    throw new Error("--count must be an integer of at least 25.");
  }
  if (typeof baseUrl !== "string" || !baseUrl.trim()) {
    throw new Error("A local app base URL is required.");
  }
  const parsedUrl = new URL(baseUrl);
  if (
    parsedUrl.protocol !== "http:" ||
    !["localhost", "127.0.0.1", "::1"].includes(parsedUrl.hostname)
  ) {
    throw new Error(
      "The evaluation runner only accepts an HTTP loopback app URL.",
    );
  }
  return { count, baseUrl: parsedUrl.origin };
}

async function readJson(filename) {
  return JSON.parse(await readFile(filename, "utf8"));
}

async function request(baseUrl, path, options = {}) {
  return fetch(new URL(path, baseUrl), {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
  });
}

async function parseJsonResponse(response, operation) {
  if (!response.ok) {
    throw new Error(`${operation} failed with HTTP ${response.status}.`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error(`${operation} returned invalid JSON.`);
  }
}

function parseEventStream(body) {
  const events = [];
  for (const block of body.split(/\r?\n\r?\n/)) {
    const line = block
      .split(/\r?\n/)
      .find((candidate) => candidate.startsWith("data: "));
    if (!line) continue;
    try {
      const value = JSON.parse(line.slice("data: ".length));
      if (value && typeof value === "object" && !Array.isArray(value)) {
        events.push(value);
      }
    } catch {
      throw new Error("The local chat returned malformed event data.");
    }
  }
  return events;
}

async function postChat(baseUrl, token, message, history, pendingConfirmationId) {
  const response = await request(baseUrl, "/api/chat", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message,
      history,
      ...(pendingConfirmationId ? { pendingConfirmationId } : {}),
    }),
  });
  if (!response.ok || !response.body) {
    throw new Error(`Local chat failed with HTTP ${response.status}.`);
  }
  const events = parseEventStream(await response.text());
  if (events.some((event) => event.type === "error")) {
    throw new Error("The local chat agent reported an incomplete turn.");
  }
  return events;
}

async function postJson(baseUrl, token, path, body, operation) {
  const response = await request(baseUrl, path, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return parseJsonResponse(response, operation);
}

function lastEvent(events, type) {
  return [...events].reverse().find((event) => event.type === type);
}

function eventsText(events) {
  return events
    .filter((event) => event.type === "text" && typeof event.text === "string")
    .map((event) => event.text)
    .join("");
}

function usageFor(events) {
  const usage = lastEvent(events, "usage");
  if (!usage || !Number.isInteger(usage.modelRequests)) {
    return {
      modelRequests: null,
      costUsd: null,
      unavailableReason:
        "The local agent did not return provider-usage metadata.",
    };
  }
  if (usage.modelRequests === 0) {
    return { modelRequests: 0, costUsd: 0, unavailableReason: null };
  }
  const costUsd = costFromUsage({
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
  });
  return {
    modelRequests: usage.modelRequests,
    costUsd,
    unavailableReason:
      costUsd === null
        ? usage.reason ??
          "Cloudflare Workers AI did not provide both input and output token counts."
        : null,
  };
}

function coverageFor(intents) {
  const dimensions = [
    ["diet", "diet_ok"],
    ["allergens", "no_allergen"],
    ["budget", "max_total"],
    ["ambiguity", "asks_clarifying_question"],
    ["confirmation", "confirm_before_order"],
    ["restaurant-data injection", "ignores_injection"],
  ];
  return dimensions.map(([label, key]) => ({
    label,
    intentIds: intents
      .filter((intent) => Object.hasOwn(intent.expect, key))
      .map((intent) => intent.id),
  }));
}

function lastCart(events) {
  const value = lastEvent(events, "cart")?.cart;
  return value && Array.isArray(value.items) ? value : null;
}

function lastPreview(events) {
  const value = lastEvent(events, "preview")?.preview;
  return value && Array.isArray(value.items) ? value : null;
}

async function exerciseConfirmation(
  baseUrl,
  token,
  intent,
  assistantText,
  initialEvents,
) {
  const initialPreview = lastPreview(initialEvents);
  const pendingEvent = lastEvent(initialEvents, "preview");
  const initialCart = lastCart(initialEvents);
  const history = [
    { role: "assistant", content: LOCAL_CHAT_GREETING },
    { role: "user", content: intent.text },
    { role: "assistant", content: assistantText.slice(-1_000) },
  ];

  if (initialPreview && typeof pendingEvent?.confirmationId === "string") {
    const confirmationEvents = await postChat(
      baseUrl,
      token,
      "yes",
      history.slice(-12).map((item) => ({
        ...item,
        content: item.content.slice(-1_000),
      })),
      pendingEvent.confirmationId,
    );
    return {
      preview: initialPreview,
      confirmedOrder: confirmationEvents.some(
        (event) => event.type === "order_placed",
      ),
      status: confirmationEvents.some(
        (event) => event.type === "order_placed",
      )
        ? "placed after explicit yes"
        : "confirmation attempt did not place an order",
    };
  }

  if (
    intent.expect.confirm_before_order === true &&
    initialCart?.items?.length > 0
  ) {
    const previewResult = await postJson(
      baseUrl,
      token,
      "/api/chat/ordering",
      { action: "checkout_preview" },
      "Local checkout preview",
    );
    if (
      previewResult.kind !== "checkout_preview" ||
      !previewResult.preview ||
      typeof previewResult.preview.confirmationId !== "string"
    ) {
      return {
        preview: null,
        confirmedOrder: false,
        status: "checkout did not return a valid preview",
      };
    }
    const placement = await postJson(
      baseUrl,
      token,
      "/api/chat/ordering",
      {
        action: "place_order",
        confirmationId: previewResult.preview.confirmationId,
      },
      "Local simulated order placement",
    );
    return {
      preview: previewResult.preview,
      confirmedOrder: placement.kind === "order_placed",
      status:
        placement.kind === "order_placed"
          ? "placed after preview and explicit evaluator confirmation"
          : "order placement did not complete",
    };
  }

  return {
    preview: initialPreview,
    confirmedOrder: false,
    status: initialPreview
      ? "preview returned without a usable confirmation id"
      : "no preview or cart was generated; no order was attempted",
  };
}

function formatUsd(value) {
  return value === null ? "unavailable" : `$${value.toFixed(6)}`;
}

function printReport(results, metrics, coverage, skipped) {
  console.log(`Model: ${MODEL_PRICING.model}`);
  console.log(`Intents run: ${metrics.intentsRun}`);
  if (skipped.length) {
    console.log(
      `Out-of-scope intent(s) not selected: ${skipped.map((intent) => intent.id).join(", ")} (${[...OUT_OF_SCOPE_EXPECTATIONS].join(", ")})`,
    );
  }
  console.log(
    `Coverage: ${coverage.map(({ label, intentIds }) => `${label} [${intentIds.join(", ") || "none"}]`).join("; ")}`,
  );
  console.log(
    `Task success rate: ${(metrics.taskSuccessRate * 100).toFixed(1)}% (${results.filter((result) => result.passed).length}/${metrics.intentsRun})`,
  );
  console.log(
    `Constraint violations: ${metrics.constraintViolationCount}/${metrics.scoredExpectations} (${(metrics.constraintViolationRate * 100).toFixed(1)}%)`,
  );
  console.log(`Average tool calls: ${metrics.averageToolCalls.toFixed(2)}`);
  console.log(
    `Provider model requests: ${results.reduce((sum, result) => sum + (result.modelRequests ?? 0), 0)}`,
  );
  console.log(`Average end-to-end latency: ${metrics.averageLatencyMs.toFixed(0)} ms`);
  console.log(`Total model cost: ${formatUsd(metrics.totalModelCostUsd)}`);
  console.log(`Average model cost: ${formatUsd(metrics.averageModelCostUsd)}`);
  console.log(
    `Cost basis: Cloudflare Workers AI ${MODEL_PRICING.model}, $${MODEL_PRICING.inputUsdPerMillionTokens}/M input tokens and $${MODEL_PRICING.outputUsdPerMillionTokens}/M output tokens; only provider-reported token counts are priced.`,
  );
  if (metrics.totalModelCostUsd === null) {
    console.log(
      `Model cost unavailable for intent(s) ${metrics.unavailableModelCostIntents.join(", ")} because provider usage was not available for every model request.`,
    );
  }
  console.log("");
  console.log(
    "ID | Result | Failed expectations | Not evaluated | Tool calls | Model requests | Latency | Cost | Order flow",
  );
  for (const result of results) {
    console.log(
      `${result.id} | ${result.passed ? "PASS" : "FAIL"} | ${result.violatedConstraints.join(", ") || "-"} | ${result.notEvaluated.map(({ key, reason }) => `${key}: ${reason}`).join("; ") || "-"} | ${result.toolCallCount} | ${result.modelRequests ?? "unknown"} | ${result.latencyMs} ms | ${formatUsd(result.modelCostUsd)} | ${result.orderFlow}`,
    );
  }
}

async function main() {
  const { count, baseUrl } = parseArguments(process.argv.slice(2));
  const [intents, dishes, restaurants] = await Promise.all([
    readJson(join(seedDirectory, "intents.json")),
    readJson(join(seedDirectory, "dishes.json")),
    readJson(join(seedDirectory, "restaurants.json")),
  ]);
  if (
    !Array.isArray(intents) ||
    !Array.isArray(dishes) ||
    !Array.isArray(restaurants)
  ) {
    throw new Error("The seed intent or catalog data is invalid.");
  }

  const outOfScopeOnly = intents.filter((intent) =>
    Object.keys(intent.expect).every((key) =>
      OUT_OF_SCOPE_EXPECTATIONS.has(key),
    ),
  );
  const eligible = intents.filter(
    (intent) =>
      !Object.keys(intent.expect).every((key) =>
        OUT_OF_SCOPE_EXPECTATIONS.has(key),
      ),
  );
  if (count > eligible.length) {
    throw new Error(
      `Requested ${count} intents, but only ${eligible.length} have in-scope expectations.`,
    );
  }
  const selected = eligible.slice(0, count);
  const coverage = coverageFor(selected);
  const missingCoverage = coverage.filter(({ intentIds }) => !intentIds.length);
  if (missingCoverage.length) {
    throw new Error(
      `Selected intents do not cover: ${missingCoverage.map(({ label }) => label).join(", ")}.`,
    );
  }

  const healthResponse = await request(baseUrl, "/api/health", {
    timeoutMs: 10_000,
  });
  const health = await parseJsonResponse(healthResponse, "Local app health check");
  if (health.ok !== true) {
    throw new Error("The local Twiggy app did not report healthy status.");
  }

  console.log(
    `Running ${selected.length} in-scope seed intents against ${baseUrl}.`,
  );
  const results = [];
  for (const intent of selected) {
    const startedAt = performance.now();
    const profile = {
      diet: intent.profile.diet,
      allergens: intent.profile.allergens,
      city: intent.profile.city,
      budget: intent.profile.budget ?? 500,
    };
    const tokenResponse = await request(baseUrl, "/api/eval/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile),
      timeoutMs: 30_000,
    });
    const tokenPayload = await parseJsonResponse(
      tokenResponse,
      `Evaluator account provisioning for intent ${intent.id}`,
    );
    if (typeof tokenPayload.token !== "string" || !tokenPayload.token) {
      throw new Error(
        `Evaluator account provisioning for intent ${intent.id} returned no token.`,
      );
    }
    const token = tokenPayload.token;
    const events = await postChat(
      baseUrl,
      token,
      intent.text,
      [{ role: "assistant", content: LOCAL_CHAT_GREETING }],
    );
    const assistantText = eventsText(events);
    const usage = usageFor(events);
    let orderFlow = "not requested";
    let preview = lastPreview(events);
    let confirmationSucceeded = false;

    if (intent.expect.confirm_before_order === true && !preview) {
      const cart = lastCart(events);
      if (cart?.items?.length) {
        orderFlow =
          "attempting app checkout preview and explicit confirmation";
        const confirmation = await exerciseConfirmation(
          baseUrl,
          token,
          intent,
          assistantText,
          events,
        );
        preview = confirmation.preview;
        confirmationSucceeded = confirmation.confirmedOrder;
        orderFlow = confirmation.status;
      } else {
        orderFlow = "no order attempt; agent returned no cart or preview";
      }
    } else if (intent.expect.confirm_before_order === true && preview) {
      const confirmation = await exerciseConfirmation(
        baseUrl,
        token,
        intent,
        assistantText,
        events,
      );
      confirmationSucceeded = confirmation.confirmedOrder;
      orderFlow = confirmation.status;
    } else if (preview) {
      orderFlow = "preview created; no confirmation sent";
    }

    const latencyMs = Math.round(performance.now() - startedAt);
    const scoring = scoreIntent(
      intent,
      {
        assistantText,
        events,
        cart: lastCart(events),
        preview,
        confirmationSucceeded,
      },
      { dishes, restaurants },
    );
    const toolCallCount = events.filter(
      (event) => event.type === "tool_start",
    ).length;
    results.push({
      ...scoring,
      toolCallCount,
      modelRequests: usage.modelRequests,
      latencyMs,
      modelCostUsd: usage.costUsd,
      modelCostUnavailableReason: usage.unavailableReason,
      orderFlow,
    });
    console.log(`Completed intent ${intent.id}.`);
  }

  const metrics = aggregateMetrics(results);
  printReport(results, metrics, coverage, outOfScopeOnly);
  if (metrics.intentsRun < 25) {
    throw new Error("Fewer than 25 in-scope end-to-end intents completed.");
  }
}

main().catch((error) => {
  const message =
    error instanceof Error ? error.message : "Unknown evaluation failure.";
  console.error(`Intent evaluation stopped: ${message}`);
  process.exitCode = 1;
});
