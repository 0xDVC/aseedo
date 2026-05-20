import { computeGraphLayout } from "./graph-layout";
import type { DomainGraph, DomainNode, DomainEdge } from "../domain/domain-graph";

// Simple self-contained test runner
function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function runTests() {
  console.log("Running graph layout and nesting tests...");

  // Mock domain graph with nested structures
  // parent (PaymentService) -> children (PaymentProcessor, StripeCoordinator)
  // sibling (ApiGateway) -> edge to StripeCoordinator (inter-subgraph edge)
  const nodes: DomainNode[] = [
    {
      id: "api-gateway",
      type: "service",
      position: { x: 0, y: 0 },
      parentId: undefined,
      data: { label: "API Gateway", nodeType: "gateway" }
    },
    {
      id: "payment-service",
      type: "service",
      position: { x: 0, y: 0 },
      parentId: undefined,
      data: { label: "Payment Service", nodeType: "service" }
    },
    {
      id: "payment-processor",
      type: "service",
      position: { x: 0, y: 0 },
      parentId: "payment-service",
      data: { label: "Payment Processor", nodeType: "component" }
    },
    {
      id: "stripe-coordinator",
      type: "service",
      position: { x: 0, y: 0 },
      parentId: "payment-service",
      data: { label: "Stripe Coordinator", nodeType: "component" }
    }
  ];

  const edges: DomainEdge[] = [
    {
      id: "e1",
      source: "api-gateway",
      target: "stripe-coordinator",
      label: "Process payment",
      data: { edgeType: "calls" }
    }
  ];

  const graph: DomainGraph = {
    nodes,
    edges
  };

  const MIN_NODE_W = 200;
  const MIN_NODE_H = 88;

  // Initial dummy sizes map
  const sizes = new Map<string, { w: number; h: number }>([
    ["api-gateway", { w: MIN_NODE_W, h: MIN_NODE_H }],
    ["payment-service", { w: MIN_NODE_W, h: MIN_NODE_H }],
    ["payment-processor", { w: MIN_NODE_W, h: MIN_NODE_H }],
    ["stripe-coordinator", { w: MIN_NODE_W, h: MIN_NODE_H }]
  ]);

  // Execute hierarchical layout
  const result = computeGraphLayout(graph, sizes);

  console.log("Positions generated:");
  for (const [id, pos] of result.positions) {
    const sz = sizes.get(id);
    console.log(` - ${id}: pos=(${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}) size=(${sz?.w}x${sz?.h})`);
  }

  // --- ASSERTION 1: Subgraph Sizing Calculation ---
  // The parent container (payment-service) should have expanded to enclose its children
  // children are payment-processor and stripe-coordinator
  const parentSize = sizes.get("payment-service");
  assert(parentSize !== undefined, "Parent size should be defined");
  
  // padding = 24 (left) + 24 (right) = 48
  // header padding = 48 (top) + 24 (bottom) = 72
  // Children bounding box must be at least as wide as MIN_NODE_W and tall as MIN_NODE_H
  assert(
    parentSize!.w >= MIN_NODE_W + 48,
    `Parent width should expand with horizontal padding (got ${parentSize!.w})`
  );
  assert(
    parentSize!.h >= MIN_NODE_H + 72,
    `Parent height should expand with vertical padding/header (got ${parentSize!.h})`
  );
  console.log("✔ Sizing calculation assertion passed.");

  // --- ASSERTION 2: Coordinate Propagation & Nesting ---
  const parentPos = result.positions.get("payment-service")!;
  const child1Pos = result.positions.get("payment-processor")!;
  const child2Pos = result.positions.get("stripe-coordinator")!;
  
  // Children must be positioned within the parent container bounding box plus padding
  // parentPos.x + paddingLeft <= childPos.x <= parentPos.x + parentSize.w - paddingRight - childSize.w
  const paddingLeft = 24;
  const paddingTop = 48;
  
  assert(
    child1Pos.x >= parentPos.x + paddingLeft,
    `Child 1 X (${child1Pos.x}) should be inside parent container X (${parentPos.x}) + padding (${paddingLeft})`
  );
  assert(
    child1Pos.y >= parentPos.y + paddingTop,
    `Child 1 Y (${child1Pos.y}) should be inside parent container Y (${parentPos.y}) + header padding (${paddingTop})`
  );
  assert(
    child2Pos.x >= parentPos.x + paddingLeft,
    `Child 2 X (${child2Pos.x}) should be inside parent container X (${parentPos.x}) + padding (${paddingLeft})`
  );
  assert(
    child2Pos.y >= parentPos.y + paddingTop,
    `Child 2 Y (${child2Pos.y}) should be inside parent container Y (${parentPos.y}) + header padding (${paddingTop})`
  );
  console.log("✔ Coordinate propagation & nesting assertions passed.");

  // --- ASSERTION 3: Edge Lifting & Top-level Layout ---
  // The edge `api-gateway` -> `stripe-coordinator` is lifted to `api-gateway` -> `payment-service`
  // This virtual edge makes `api-gateway` and `payment-service` lay out relative to each other.
  // In our layout result, both nodes should be laid out cleanly (not stacked).
  const gatewayPos = result.positions.get("api-gateway")!;
  assert(
    gatewayPos.x !== parentPos.x || gatewayPos.y !== parentPos.y,
    "Top-level root nodes should not be stacked at the same position"
  );
  console.log("✔ Edge lifting layout assertion passed.");

  console.log("All graph layout nesting tests passed successfully!");
}

runTests();
