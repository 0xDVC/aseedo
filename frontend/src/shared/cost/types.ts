export interface CostTokens {
  readonly input: number;
  readonly cached: number;
  readonly output: number;
  readonly reasoning: number;
}

export interface CostEntry {
  readonly provider: string;
  readonly model: string;
  readonly tokens: CostTokens;
  readonly seconds: number;
  readonly cost: number;
  readonly priced: boolean;
  readonly reason: string;
}

export interface PipelineStats {
  readonly sttCommits: number;
  readonly skippedTrivial: number;
  readonly agentTurns: number;
}

export interface CostSummary {
  readonly agent: CostEntry;
  readonly transcription: CostEntry;
  readonly pipeline: PipelineStats;
}

export const emptyPipelineStats: PipelineStats = {
  sttCommits: 0,
  skippedTrivial: 0,
  agentTurns: 0
};

export const emptyCostSummary: CostSummary = {
  agent: {
    provider: "",
    model: "",
    tokens: { input: 0, cached: 0, output: 0, reasoning: 0 },
    seconds: 0,
    cost: 0,
    priced: false,
    reason: ""
  },
  transcription: {
    provider: "",
    model: "",
    tokens: { input: 0, cached: 0, output: 0, reasoning: 0 },
    seconds: 0,
    cost: 0,
    priced: false,
    reason: "idle"
  },
  pipeline: emptyPipelineStats
};
