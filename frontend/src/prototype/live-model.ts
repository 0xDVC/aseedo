// Prototype only: turns the server's graph:update (graph.data + graph.warnings from internal/graph/data.go)
// into the same Model and Gap shapes the board draws, so the live board and the scripted one share all
// rendering. The server owns the facts and the gap rules; nothing is derived here.
import type { Gap, Model, Status } from "./system-model";

interface ServerData {
  entities?: { id: string; name: string; status: Status; fields?: { name: string; role: string; ref?: string; setBy?: string; status: Status }[] }[];
  relations?: { from: string; to: string; cardinality: string; label?: string; status: Status }[];
  placements?: { entity: string; node: string; as: string; attributes?: Record<string, string>; attributeStatus?: Record<string, Status>; status: Status }[];
  access?: { entity: string; node: string; op: string; at: string; status: Status }[];
  states?: { entity: string; name: string; initial?: boolean }[];
  transitions?: { entity: string; from: string; to: string; on: string; effects?: { at: string; op: string }[] }[];
  questions?: { about: string; text: string }[];
}
export interface ServerGraph {
  nodes: { id: string; parentId?: string; data: { label?: string; nodeType?: string } }[];
  edges: { id: string; source: string; target: string; label?: string; data?: { edgeType?: string } }[];
  data?: ServerData;
  warnings?: { rule: string; entity?: string; about?: string; message: string }[];
}

type Op = "create" | "read" | "update" | "delete";

export function fromServer(g: ServerGraph): { m: Model; gaps: Gap[] } {
  const d = g.data ?? {};
  const m: Model = {
    entities: new Map((d.entities ?? []).map((e) => [e.id, { name: e.name, status: e.status }])),
    fields: (d.entities ?? []).flatMap((e) => (e.fields ?? []).map((f) => ({
      type: "add_field" as const, entity: e.id, field: f.name, role: f.role as "key" | "ref" | "value", ref: f.ref, setBy: f.setBy, status: f.status
    }))),
    rels: (d.relations ?? []).map((r) => ({
      type: "relate_entities" as const, from: r.from, to: r.to, cardinality: r.cardinality as "1:1" | "1:N" | "N:M", label: r.label ?? "", status: r.status
    })),
    places: (d.placements ?? []).map((p) => ({
      entity: p.entity, nodeId: p.node, as: p.as, attrs: p.attributes ?? {}, attrStatus: p.attributeStatus ?? {}, status: p.status
    })),
    access: (d.access ?? []).map((a) => ({ type: "set_access" as const, entity: a.entity, nodeId: a.node, op: a.op as Op, at: a.at, status: a.status })),
    states: (d.states ?? []).map((s) => ({ entity: s.entity, state: s.name, initial: !!s.initial })),
    transitions: (d.transitions ?? []).map((t) => ({
      type: "add_transition" as const, entity: t.entity, from: t.from, to: t.to, on: t.on,
      effects: (t.effects ?? []).map((e) => ({ at: e.at, op: e.op as "create" | "update" | "delete" }))
    })),
    questions: (d.questions ?? []).map((q) => ({ type: "add_question" as const, about: q.about, question: q.text }))
  };
  // Structural lints (orphans, cycles) carry no entity; the data board shows only data gaps.
  const gaps = (g.warnings ?? []).filter((w) => w.entity).map((w) => ({ rule: w.rule, entity: w.entity!, about: w.about ?? "", message: w.message }));
  return { m, gaps };
}
