/** Mermaid `flowchart TD` / Graphviz `rankdir=TB`. */
export type LayoutDirection = "TB" | "LR";

/** How we treat graph shape when placing nodes. */
export type LayoutStrategy = "hierarchical" | "cyclic" | "role-rank";

export interface DomainGraphLayoutMeta {
  readonly layoutDirection?: LayoutDirection;
  readonly layoutStrategy?: LayoutStrategy;
}

export interface LayoutPreferences {
  readonly direction: LayoutDirection;
  readonly strategy: LayoutStrategy;
}

export interface DomainNodeData {
  readonly label: string | undefined;
  readonly nodeType: string | undefined;
}

export interface DomainNode {
  readonly id: string;
  readonly type: string | undefined;
  readonly position: { readonly x: number; readonly y: number };
  readonly parentId: string | undefined;
  readonly data: DomainNodeData;
}

export interface DomainEdgeData {
  readonly edgeType: string | undefined;
}

export interface DomainEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly label: string | undefined;
  readonly data: DomainEdgeData | undefined;
}

/** Session design frame from set_context (server graph.Context). */
export interface DomainGraphContext {
  readonly name: string;
  readonly domain?: string;
  readonly description?: string;
}

export interface DomainGraph {
  readonly context?: DomainGraphContext;
  readonly nodes: readonly DomainNode[];
  readonly edges: readonly DomainEdge[];
  readonly meta?: DomainGraphLayoutMeta;
}
