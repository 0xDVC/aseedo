// Prototype only: each gap rule is a concept a learner meets. The board asks the question;
// it never states the fix, so the learner does the thinking.
export interface Concept { rule: string; name: string; question: string }

export const CONCEPTS: Concept[] = [
  { rule: "stale_copy", name: "cache invalidation", question: "when the source of truth changes, what tells each copy?" },
  { rule: "duplicates_on_replay", name: "idempotency", question: "if the same message arrives twice, what stops it counting twice?" },
  { rule: "transit_without_retention", name: "replay window", question: "if a consumer is down for a day, what is still there when it comes back?" },
  { rule: "ref_to_unstored", name: "data ownership", question: "who keeps the thing this field points to?" },
  { rule: "unreachable_state", name: "complete lifecycles", question: "what actually moves it into each state?" },
  { rule: "field_without_setter", name: "data provenance", question: "who writes this field, and when?" }
];
export const CONCEPT = Object.fromEntries(CONCEPTS.map((c) => [c.rule, c])) as Record<string, Concept>;
