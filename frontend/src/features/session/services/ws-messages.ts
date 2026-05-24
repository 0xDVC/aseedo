import type { CostSummary } from "../../../shared/cost/types";
import { parseCostSummary } from "../../../shared/cost/parse-cost-summary";
import type { DomainGraph } from "../../../shared/domain/domain-graph";
import type { ClarificationCandidate } from "../../clarification/types";

type ParseOk<TValue> = { readonly ok: true; readonly value: TValue };
type ParseErr = { readonly ok: false };

export type ParseResult<TValue> = ParseOk<TValue> | ParseErr;

export type WsMessage =
  | { readonly type: "graph:update"; readonly graph: DomainGraph | undefined }
  | { readonly type: "mode"; readonly mode: string }
  | { readonly type: "agent:status"; readonly status: string }
  | { readonly type: "settings"; readonly settings: unknown }
  | { readonly type: "cost"; readonly cost: CostSummary }
  | {
      readonly type: "config";
      readonly wsPath: string | undefined;
      readonly sessionId: number | undefined;
      readonly transcriptionEngine: string | undefined;
      readonly audioCaptureSidecarAvailable: boolean | undefined;
      readonly recommendedCaptureMode: string | undefined;
      readonly recommendedLoopbackDevice: string | undefined;
      readonly recommendedSidecarDevice: string | undefined;
      readonly sidecarCaptureDevices: readonly string[] | undefined;
    }
  | { readonly type: "error"; readonly message: string }
  | { readonly type: "transcript:partial"; readonly text: string | undefined }
  | { readonly type: "transcript:committed"; readonly text: string | undefined }
  | {
      readonly type: "graph:ambiguous";
      readonly ref: string;
      readonly correlationId: string;
      readonly candidates: readonly ClarificationCandidate[];
    };

export function parseWsMessage(input: unknown): ParseResult<WsMessage> {
  const parsed = parseJson(input);
  if (!parsed.ok || !isRecord(parsed.value) || typeof parsed.value.type !== "string") {
    return { ok: false };
  }
  switch (parsed.value.type) {
    case "graph:update":
      if (!("graph" in parsed.value)) {
        return { ok: true, value: { type: "graph:update", graph: undefined } };
      }
      if (!isDomainGraph(parsed.value.graph)) {
        console.error("graph:update failed client validation (isDomainGraph). Payload:", parsed.value.graph);
        return { ok: false };
      }
      return { ok: true, value: { type: "graph:update", graph: parsed.value.graph } };
    case "agent:status":
      return typeof parsed.value.status === "string"
        ? { ok: true, value: { type: "agent:status", status: parsed.value.status } }
        : { ok: false };
    case "error":
      return typeof parsed.value.message === "string"
        ? { ok: true, value: { type: "error", message: parsed.value.message } }
        : { ok: false };
    case "config":
      return {
        ok: true,
        value: {
          type: "config",
          wsPath: typeof parsed.value.wsPath === "string" ? parsed.value.wsPath : undefined,
          sessionId:
            typeof parsed.value.sessionId === "number" && Number.isFinite(parsed.value.sessionId)
              ? Math.trunc(parsed.value.sessionId)
              : undefined,
          transcriptionEngine:
            typeof parsed.value.transcriptionEngine === "string" ? parsed.value.transcriptionEngine : undefined,
          audioCaptureSidecarAvailable:
            parsed.value.audioCaptureSidecarAvailable === true ? true : undefined,
          recommendedCaptureMode:
            typeof parsed.value.recommendedCaptureMode === "string"
              ? parsed.value.recommendedCaptureMode
              : undefined,
          recommendedLoopbackDevice:
            typeof parsed.value.recommendedLoopbackDevice === "string"
              ? parsed.value.recommendedLoopbackDevice
              : undefined,
          recommendedSidecarDevice:
            typeof parsed.value.recommendedSidecarDevice === "string"
              ? parsed.value.recommendedSidecarDevice
              : undefined,
          sidecarCaptureDevices: Array.isArray(parsed.value.sidecarCaptureDevices)
            ? parsed.value.sidecarCaptureDevices.filter((d): d is string => typeof d === "string")
            : undefined
        }
      };
    case "transcript:partial":
      return {
        ok: true,
        value: {
          type: "transcript:partial",
          text: typeof parsed.value.text === "string" ? parsed.value.text : undefined
        }
      };
    case "transcript:committed":
      return {
        ok: true,
        value: {
          type: "transcript:committed",
          text: typeof parsed.value.text === "string" ? parsed.value.text : undefined
        }
      };
    case "settings":
      return { ok: true, value: { type: "settings", settings: parsed.value.settings } };
    case "mode":
      return typeof parsed.value.mode === "string"
        ? { ok: true, value: { type: "mode", mode: parsed.value.mode } }
        : { ok: false };
    case "cost":
      return { ok: true, value: { type: "cost", cost: parseCostSummary(parsed.value.cost) } };
    case "graph:ambiguous": {
      if (typeof parsed.value.ref !== "string" || typeof parsed.value.correlationId !== "string") {
        return { ok: false };
      }
      const raw = parsed.value.candidates;
      if (!Array.isArray(raw)) {
        return { ok: false };
      }
      const candidates: ClarificationCandidate[] = [];
      for (const item of raw) {
        if (!isRecord(item) || typeof item.id !== "string") continue;
        candidates.push({
          id: item.id,
          name: typeof item.name === "string" ? item.name : item.id,
          kind: typeof item.kind === "string" ? item.kind : "component"
        });
      }
      if (candidates.length === 0) {
        return { ok: false };
      }
      return {
        ok: true,
        value: {
          type: "graph:ambiguous",
          ref: parsed.value.ref,
          correlationId: parsed.value.correlationId,
          candidates
        }
      };
    }
  }
  return { ok: false };
}

function parseJson(input: unknown): ParseResult<unknown> {
  if (typeof input !== "string") {
    return { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(input) };
  } catch {
    return { ok: false };
  }
}

function isDomainGraphContext(value: unknown): boolean {
  if (!isRecord(value) || typeof value.name !== "string" || value.name.trim() === "") {
    return false;
  }
  if (value.domain !== undefined && typeof value.domain !== "string") return false;
  if (value.description !== undefined && typeof value.description !== "string") return false;
  return true;
}

function isDomainGraph(value: unknown): value is DomainGraph {
  if (!isRecord(value) || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) {
    return false;
  }
  if (value.context !== undefined && !isDomainGraphContext(value.context)) {
    return false;
  }
  for (const n of value.nodes) {
    if (!isRecord(n) || typeof n.id !== "string") return false;
    const pos = n.position;
    if (!isRecord(pos) || typeof pos.x !== "number" || typeof pos.y !== "number") return false;
    const nType = n.type;
    if (nType !== undefined && typeof nType !== "string") return false;
    const parentId = n.parentId;
    if (parentId !== undefined && typeof parentId !== "string") return false;
    const data = n.data;
    if (!isRecord(data)) return false;
    const label = data.label;
    const nodeType = data.nodeType;
    if (label !== undefined && typeof label !== "string") return false;
    if (nodeType !== undefined && typeof nodeType !== "string") return false;
  }
  for (const e of value.edges) {
    if (!isRecord(e) || typeof e.id !== "string") return false;
    if (typeof e.source !== "string" || typeof e.target !== "string") return false;
    const label = e.label;
    if (label !== undefined && typeof label !== "string") return false;
    const edgeData = e.data;
    if (edgeData !== undefined) {
      if (!isRecord(edgeData)) return false;
      const edgeType = edgeData.edgeType;
      if (edgeType !== undefined && typeof edgeType !== "string") return false;
    }
  }
  return true;
}

export function logIfRejectedGraphUpdate(raw: unknown): void {
  if (typeof raw !== "string") return;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return;
  }
  if (!isRecord(v) || v.type !== "graph:update" || !("graph" in v) || v.graph == null) return;
  if (!isDomainGraph(v.graph)) {
    console.error("[aseedo] graph:update rejected: graph failed isDomainGraph check");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
