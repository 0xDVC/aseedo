import { emptyCostSummary, emptyPipelineStats, type CostEntry, type CostSummary, type CostTokens, type PipelineStats } from "./types";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function readTokens(v: unknown): CostTokens {
  if (!isRecord(v)) {
    return { input: 0, cached: 0, output: 0, reasoning: 0 };
  }
  return {
    input: typeof v.input === "number" && v.input >= 0 ? v.input : 0,
    cached: typeof v.cached === "number" && v.cached >= 0 ? v.cached : 0,
    output: typeof v.output === "number" && v.output >= 0 ? v.output : 0,
    reasoning: typeof v.reasoning === "number" && v.reasoning >= 0 ? v.reasoning : 0
  };
}

function readEntry(v: unknown, fallback: CostEntry): CostEntry {
  if (!isRecord(v)) {
    return fallback;
  }
  return {
    provider: typeof v.provider === "string" ? v.provider : fallback.provider,
    model: typeof v.model === "string" ? v.model : fallback.model,
    tokens: readTokens(v.tokens),
    seconds: typeof v.seconds === "number" && v.seconds >= 0 ? v.seconds : 0,
    cost: typeof v.cost === "number" && v.cost >= 0 ? v.cost : 0,
    priced: v.priced === true,
    reason: typeof v.reason === "string" ? v.reason : fallback.reason
  };
}

function readPipeline(v: unknown): PipelineStats {
  if (!isRecord(v)) {
    return emptyPipelineStats;
  }
  return {
    sttCommits: typeof v.sttCommits === "number" && v.sttCommits >= 0 ? v.sttCommits : 0,
    skippedTrivial:
      typeof v.skippedTrivial === "number" && v.skippedTrivial >= 0 ? v.skippedTrivial : 0,
    agentTurns: typeof v.agentTurns === "number" && v.agentTurns >= 0 ? v.agentTurns : 0
  };
}

/** Parse WebSocket `cost` payload; returns empty summary when shape is invalid. */
export function parseCostSummary(raw: unknown): CostSummary {
  if (!isRecord(raw)) {
    return emptyCostSummary;
  }
  return {
    agent: readEntry(raw.agent, emptyCostSummary.agent),
    transcription: readEntry(raw.transcription, emptyCostSummary.transcription),
    pipeline: readPipeline(raw.pipeline)
  };
}

/** Billable-style total for display (input + output + reasoning). */
export function agentTokenTotal(tok: CostTokens): number {
  return tok.input + tok.output + tok.reasoning;
}
