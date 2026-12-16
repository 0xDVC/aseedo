// Prototype only: the URL shortener's data, as the LLM would emit it utterance by utterance.
// Node ids (link, pg, redis, kafka, worker, ch, alias, create, redirect) are the existing architecture nodes.
import type { Cmd } from "./system-model";

export const TURNS: { said: string; commands: Cmd[] }[] = [
  {
    said: "So the core thing is a link: a short code, the long URL, who made it, and when.",
    commands: [
      { type: "add_entity", entity: "link", name: "Link" },
      { type: "add_field", entity: "link", field: "code", role: "key", setBy: "alias" },
      { type: "add_field", entity: "link", field: "long_url", role: "value", setBy: "create" },
      { type: "add_entity", entity: "owner", name: "Owner", status: "open" },
      { type: "add_field", entity: "link", field: "owner_id", role: "ref", ref: "owner" },
      { type: "add_field", entity: "link", field: "created_at", role: "value", setBy: "pg", status: "inferred" },
      { type: "relate_entities", from: "owner", to: "link", cardinality: "1:N", label: "creates" }
    ]
  },
  {
    said: "Links live in Postgres, and we keep a copy in Redis for a day so redirects are fast.",
    commands: [
      { type: "place_entity", entity: "link", nodeId: "pg", as: "truth" },
      { type: "place_entity", entity: "link", nodeId: "redis", as: "copy" },
      { type: "set_placement_attribute", entity: "link", nodeId: "redis", key: "ttl", value: "24h" },
      { type: "set_access", entity: "link", nodeId: "link", op: "create", at: "pg" },
      { type: "set_access", entity: "link", nodeId: "link", op: "read", at: "redis" },
      { type: "set_access", entity: "link", nodeId: "link", op: "read", at: "pg" }
    ]
  },
  {
    said: "A link gets created, cached on its first redirect, and falls out of the cache after a day. People can delete them too.",
    commands: [
      { type: "add_state", entity: "link", state: "created", initial: true },
      { type: "add_state", entity: "link", state: "cached" },
      { type: "add_state", entity: "link", state: "evicted" },
      { type: "add_state", entity: "link", state: "deleted" },
      { type: "add_transition", entity: "link", from: "created", to: "cached", on: "first redirect", effects: [{ at: "redis", op: "create" }] },
      { type: "add_transition", entity: "link", from: "cached", to: "evicted", on: "after 24h", effects: [{ at: "redis", op: "delete" }] },
      { type: "add_transition", entity: "link", from: "evicted", to: "cached", on: "next redirect", effects: [{ at: "redis", op: "create" }] }
    ]
  },
  {
    said: "Every redirect fires a click into Kafka, the worker batches them every five seconds into ClickHouse, and marketing reads the counts.",
    commands: [
      { type: "add_entity", entity: "click", name: "Click" },
      { type: "add_field", entity: "click", field: "code", role: "ref", ref: "link" },
      { type: "add_field", entity: "click", field: "at", role: "value", setBy: "redirect" },
      { type: "add_field", entity: "click", field: "country", role: "value", setBy: "worker" },
      { type: "relate_entities", from: "link", to: "click", cardinality: "1:N", label: "followed by" },
      { type: "place_entity", entity: "click", nodeId: "kafka", as: "transit" },
      // Kafka consumers get at-least-once by default; the speaker didn't say, so it's marked inferred.
      { type: "set_placement_attribute", entity: "click", nodeId: "kafka", key: "delivery", value: "at_least_once", status: "inferred" },
      { type: "place_entity", entity: "click", nodeId: "ch", as: "truth" },
      { type: "set_access", entity: "click", nodeId: "link", op: "create", at: "kafka" },
      { type: "set_access", entity: "click", nodeId: "worker", op: "read", at: "kafka" },
      { type: "set_access", entity: "click", nodeId: "worker", op: "create", at: "ch" },
      { type: "set_access", entity: "click", nodeId: "marketers", op: "read", at: "ch" },
      { type: "add_state", entity: "click", state: "clicked", initial: true },
      { type: "add_state", entity: "click", state: "queued" },
      { type: "add_state", entity: "click", state: "counted" },
      { type: "add_transition", entity: "click", from: "clicked", to: "queued", on: "redirect publishes", effects: [{ at: "kafka", op: "create" }] },
      { type: "add_transition", entity: "click", from: "queued", to: "counted", on: "batch every 5s", effects: [{ at: "ch", op: "create" }] }
    ]
  }
];

/** A later turn: the speaker answers the delete question. Fixing one gap exposes the next. */
export const DELETE_TURN: { said: string; commands: Cmd[] } = {
  said: "Deleting a link just removes the row from Postgres.",
  commands: [
    { type: "set_access", entity: "link", nodeId: "link", op: "delete", at: "pg" },
    { type: "add_transition", entity: "link", from: "created", to: "deleted", on: "owner deletes it", effects: [{ at: "pg", op: "delete" }] }
  ]
};
