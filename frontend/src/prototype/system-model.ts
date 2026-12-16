// Prototype only: a sketch of the commands the LLM would emit to describe data and lifecycles,
// next to the existing node/edge commands. The LLM states facts; gaps are derived here, so the
// same model always produces the same questions and the model cannot invent a problem.

/** said: the speaker said it. inferred: the model filled a default. open: known to be undecided. */
export type Status = "said" | "inferred" | "open";
type Meta = { status?: Status; utt?: string };

export type Cmd = Meta & (
  | { type: "add_entity"; entity: string; name: string }
  | { type: "add_field"; entity: string; field: string; role: "key" | "ref" | "value"; ref?: string; setBy?: string }
  | { type: "relate_entities"; from: string; to: string; cardinality: "1:1" | "1:N" | "N:M"; label: string }
  // Where a copy of the entity lives. nodeId is an existing architecture node.
  | { type: "place_entity"; entity: string; nodeId: string; as: "truth" | "copy" | "transit" | "derived" }
  // Same shape as set_node_attribute: ttl, retention, delivery (at_most_once | at_least_once | exactly_once), dedupeBy.
  | { type: "set_placement_attribute"; entity: string; nodeId: string; key: string; value: string }
  // Which component does what to the entity, and in which store. Edges that carry it are derived from this.
  | { type: "set_access"; entity: string; nodeId: string; op: "create" | "read" | "update" | "delete"; at: string }
  | { type: "add_state"; entity: string; state: string; initial?: boolean }
  // effects: what the transition does in each store, e.g. [{ at: "pg", op: "delete" }].
  | { type: "add_transition"; entity: string; from: string; to: string; on: string; effects?: { at: string; op: "create" | "update" | "delete" }[] }
  // A question the speaker raised and left open, kept as a first-class gap.
  | { type: "add_question"; about: string; question: string }
);

/** about: an entity id, "entity.field", "entity:state", or a node id. entity: whose gap it is. */
export interface Gap { rule: string; entity: string; about: string; message: string }

export function build(cmds: Cmd[]) {
  const entities = new Map<string, { name: string; status: Status }>();
  const fields: Extract<Cmd, { type: "add_field" }>[] = [];
  const rels: Extract<Cmd, { type: "relate_entities" }>[] = [];
  const places = new Map<string, { entity: string; nodeId: string; as: string; attrs: Record<string, string>; attrStatus: Record<string, Status>; status: Status }>();
  const access: Extract<Cmd, { type: "set_access" }>[] = [];
  const states = new Map<string, { entity: string; state: string; initial: boolean }>();
  // Upserted by entity, from, and to, as the server does, so restating a transition corrects it.
  const transitions = new Map<string, Extract<Cmd, { type: "add_transition" }>>();
  const questions: Extract<Cmd, { type: "add_question" }>[] = [];
  for (const c of cmds) {
    const status = c.status ?? "said";
    switch (c.type) {
      case "add_entity": entities.set(c.entity, { name: c.name, status }); break;
      case "add_field": fields.push(c); break;
      case "relate_entities": rels.push(c); break;
      case "place_entity": places.set(`${c.entity}@${c.nodeId}`, { entity: c.entity, nodeId: c.nodeId, as: c.as, attrs: {}, attrStatus: {}, status }); break;
      case "set_placement_attribute": { const p = places.get(`${c.entity}@${c.nodeId}`); if (p) { p.attrs[c.key] = c.value; p.attrStatus[c.key] = status; } break; }
      case "set_access": access.push(c); break;
      case "add_state": states.set(`${c.entity}:${c.state}`, { entity: c.entity, state: c.state, initial: !!c.initial }); break;
      case "add_transition": transitions.set(`${c.entity}:${c.from}>${c.to}`, c); break;
      case "add_question": questions.push(c); break;
    }
  }
  return { entities, fields, rels, places: [...places.values()], access, states: [...states.values()], transitions: [...transitions.values()], questions };
}
export type Model = ReturnType<typeof build>;

/** Edges that carry an entity: a component accessing it in another node. Feeds the "follow" lens. */
export const carried = (m: Model, entity: string) =>
  m.access.filter((a) => a.entity === entity && a.nodeId !== a.at).map((a) => ({ from: a.nodeId, to: a.at, op: a.op }));

export function lint(m: Model, name: (nodeId: string) => string = (id) => id): Gap[] {
  const gaps: Gap[] = [];
  const en = (e: string) => m.entities.get(e)?.name.toLowerCase() ?? e;
  const placesOf = (e: string) => m.places.filter((p) => p.entity === e);

  // A reference to an entity that is stored nowhere: the design depends on data it never keeps.
  for (const f of m.fields) if (f.role === "ref" && f.ref && placesOf(f.ref).length === 0)
    gaps.push({ rule: "ref_to_unstored", entity: f.entity, about: f.ref, message: `${en(f.entity)}.${f.field} points to ${en(f.ref)}, but no store keeps ${en(f.ref)}s.` });

  // A field nobody sets.
  for (const f of m.fields) if (f.role !== "ref" && !f.setBy)
    gaps.push({ rule: "field_without_setter", entity: f.entity, about: `${f.entity}.${f.field}`, message: `nothing sets ${en(f.entity)}.${f.field}.` });

  // A lifecycle state no transition reaches.
  for (const s of m.states) if (!s.initial && !m.transitions.some((t) => t.entity === s.entity && t.to === s.state))
    gaps.push({ rule: "unreachable_state", entity: s.entity, about: `${s.entity}:${s.state}`, message: `nothing moves a ${en(s.entity)} into "${s.state}". what happens on ${s.state === "deleted" ? "delete" : s.state}?` });

  // A transition that changes the truth but leaves a copy untouched.
  for (const t of m.transitions) for (const eff of t.effects ?? []) {
    if (eff.op === "create") continue;
    const truth = placesOf(t.entity).find((p) => p.nodeId === eff.at && p.as === "truth");
    if (!truth) continue;
    for (const copy of placesOf(t.entity).filter((p) => p.as === "copy"))
      if (!t.effects!.some((e) => e.at === copy.nodeId))
        gaps.push({ rule: "stale_copy", entity: t.entity, about: copy.nodeId, message: `"${t.on}" changes ${name(eff.at)} but not the copy in ${name(copy.nodeId)}${copy.attrs.ttl ? `, so it lives on for up to ${copy.attrs.ttl}` : ""}.` });
  }

  // At-least-once delivery into a store with no dedupe key: replays count twice.
  for (const p of m.places) if (p.as === "transit" && p.attrs.delivery === "at_least_once") {
    const sink = placesOf(p.entity).find((q) => q.as === "truth");
    if (sink && !sink.attrs.dedupeBy)
      gaps.push({ rule: "duplicates_on_replay", entity: p.entity, about: sink.nodeId, message: `${name(p.nodeId)} delivers ${en(p.entity)}s at least once and ${name(sink.nodeId)} has no dedupe key. a replay counts them twice.` });
    if (!p.attrs.retention)
      gaps.push({ rule: "transit_without_retention", entity: p.entity, about: p.nodeId, message: `how long does ${name(p.nodeId)} keep ${en(p.entity)}s? that is your replay window.` });
  }

  for (const q of m.questions) gaps.push({ rule: "open_question", entity: q.about.split(/[.:]/)[0]!, about: q.about, message: q.question });
  return gaps;
}
