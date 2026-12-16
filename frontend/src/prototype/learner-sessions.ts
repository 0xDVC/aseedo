// Prototype only: four past whiteboard sessions by one learner, as the LLM would have emitted them.
// Nothing here says which concepts came up; learner-memory.ts finds that by replaying the turns
// through the same gap rules the server runs.
import type { Session } from "./learner-memory";

export const SESSIONS: Session[] = [
  {
    id: "shortener", date: "Oct 21", title: "url shortener",
    nodes: { pg: "Postgres", redis: "Redis", api: "the create API" },
    turns: [
      {
        said: "A link is a short code and a long URL. Postgres keeps them, and Redis keeps a copy for a day.",
        commands: [
          { type: "add_entity", entity: "link", name: "Link" },
          { type: "add_field", entity: "link", field: "code", role: "key", setBy: "api" },
          { type: "add_field", entity: "link", field: "long_url", role: "value", setBy: "api" },
          { type: "place_entity", entity: "link", nodeId: "pg", as: "truth" },
          { type: "place_entity", entity: "link", nodeId: "redis", as: "copy" },
          { type: "set_placement_attribute", entity: "link", nodeId: "redis", key: "ttl", value: "24h" },
          { type: "add_state", entity: "link", state: "created", initial: true },
          { type: "add_state", entity: "link", state: "cached" },
          { type: "add_transition", entity: "link", from: "created", to: "cached", on: "first redirect", effects: [{ at: "redis", op: "create" }] }
        ]
      },
      {
        said: "Owners can delete a link, which removes the Postgres row.",
        commands: [
          { type: "add_state", entity: "link", state: "deleted" },
          { type: "add_transition", entity: "link", from: "created", to: "deleted", on: "owner deletes it", effects: [{ at: "pg", op: "delete" }] }
        ]
      },
      {
        said: "Wait, redirects would still find it in Redis for a day. Deleting has to drop the Redis key too.",
        commands: [
          { type: "add_transition", entity: "link", from: "created", to: "deleted", on: "owner deletes it", effects: [{ at: "pg", op: "delete" }, { at: "redis", op: "delete" }] }
        ]
      }
    ]
  },
  {
    id: "chat", date: "Nov 9", title: "chat app",
    nodes: { pg: "Postgres", redis: "Redis", ws: "the socket server" },
    turns: [
      {
        said: "Messages go to Postgres, and each room's last fifty sit in Redis. A message belongs to a room.",
        commands: [
          { type: "add_entity", entity: "message", name: "Message" },
          { type: "add_field", entity: "message", field: "id", role: "key", setBy: "ws" },
          { type: "add_field", entity: "message", field: "body", role: "value", setBy: "ws" },
          { type: "add_entity", entity: "room", name: "Room" },
          { type: "add_field", entity: "message", field: "room_id", role: "ref", ref: "room" },
          { type: "place_entity", entity: "message", nodeId: "pg", as: "truth" },
          { type: "place_entity", entity: "message", nodeId: "redis", as: "copy" },
          { type: "add_state", entity: "message", state: "sent", initial: true }
        ]
      },
      {
        said: "Rooms are just rows in Postgres too, with a name and members.",
        commands: [{ type: "place_entity", entity: "room", nodeId: "pg", as: "truth" }]
      },
      {
        said: "People can edit a message, and that updates the row.",
        commands: [
          { type: "add_state", entity: "message", state: "edited" },
          { type: "add_transition", entity: "message", from: "sent", to: "edited", on: "sender edits it", effects: [{ at: "pg", op: "update" }] }
        ]
      }
    ]
  },
  {
    id: "payments", date: "Dec 2", title: "payment webhooks",
    nodes: { stripe: "Stripe", queue: "SQS", worker: "the worker", ledger: "the ledger", redis: "Redis" },
    turns: [
      {
        said: "Stripe posts payment events, we put them on SQS for four days, and a worker writes them to the ledger. SQS redelivers if the worker doesn't ack.",
        commands: [
          { type: "add_entity", entity: "payment", name: "Payment" },
          { type: "add_field", entity: "payment", field: "event_id", role: "key", setBy: "stripe" },
          { type: "add_field", entity: "payment", field: "amount", role: "value", setBy: "stripe" },
          { type: "place_entity", entity: "payment", nodeId: "queue", as: "transit" },
          { type: "set_placement_attribute", entity: "payment", nodeId: "queue", key: "delivery", value: "at_least_once" },
          { type: "set_placement_attribute", entity: "payment", nodeId: "queue", key: "retention", value: "4d" },
          { type: "place_entity", entity: "payment", nodeId: "ledger", as: "truth" }
        ]
      },
      {
        said: "The account page reads payments from Redis. A refund marks the payment refunded in the ledger.",
        commands: [
          { type: "place_entity", entity: "payment", nodeId: "redis", as: "copy" },
          { type: "set_placement_attribute", entity: "payment", nodeId: "redis", key: "ttl", value: "1h" },
          { type: "add_state", entity: "payment", state: "received", initial: true },
          { type: "add_state", entity: "payment", state: "refunded" },
          { type: "add_transition", entity: "payment", from: "received", to: "refunded", on: "refund webhook", effects: [{ at: "ledger", op: "update" }] }
        ]
      }
    ]
  },
  {
    id: "notify", date: "Dec 14", title: "notifications",
    nodes: { api: "the API", kafka: "Kafka", sender: "the sender", db: "Postgres", cache: "Redis" },
    turns: [
      {
        said: "Events land in Kafka, kept a week, and the sender writes each notification to Postgres before pushing it.",
        commands: [
          { type: "add_entity", entity: "notification", name: "Notification" },
          { type: "add_field", entity: "notification", field: "id", role: "key", setBy: "api" },
          { type: "add_field", entity: "notification", field: "text", role: "value", setBy: "api" },
          { type: "place_entity", entity: "notification", nodeId: "kafka", as: "transit" },
          { type: "set_placement_attribute", entity: "notification", nodeId: "kafka", key: "delivery", value: "at_least_once" },
          { type: "set_placement_attribute", entity: "notification", nodeId: "kafka", key: "retention", value: "7d" },
          { type: "place_entity", entity: "notification", nodeId: "db", as: "truth" }
        ]
      },
      {
        said: "Kafka can hand the sender the same event twice, so it upserts by notification id.",
        commands: [{ type: "set_placement_attribute", entity: "notification", nodeId: "db", key: "dedupeBy", value: "id" }]
      },
      {
        said: "Unread ones are cached in Redis for the badge. Opening one marks it read in Postgres.",
        commands: [
          { type: "place_entity", entity: "notification", nodeId: "cache", as: "copy" },
          { type: "add_state", entity: "notification", state: "unread", initial: true },
          { type: "add_state", entity: "notification", state: "read" },
          { type: "add_transition", entity: "notification", from: "unread", to: "read", on: "user opens it", effects: [{ at: "db", op: "update" }] }
        ]
      }
    ]
  }
];
