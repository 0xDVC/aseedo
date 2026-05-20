export interface ClarificationCandidate {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
}

export interface ClarificationPrompt {
  readonly ref: string;
  readonly correlationId: string;
  readonly candidates: readonly ClarificationCandidate[];
}
