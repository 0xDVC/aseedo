// Package graph holds the in-memory architecture graph,
// a command batch processor with undo/redo,
// and JSON types for graph:update (domain graph for the Excalidraw client).
package graph

import (
	"strings"
	"time"
)

// NodeType identifies the architectural kind of a node.
type NodeType string

// EdgeType identifies the architectural relationship between two nodes.
type EdgeType string

const (
	NodeSystem       NodeType = "system"
	NodeService      NodeType = "service"
	NodeComponent    NodeType = "component"
	NodeDatabase     NodeType = "database"
	NodeExternal     NodeType = "external"
	NodeClient       NodeType = "client"
	NodeQueue        NodeType = "queue"
	NodeCache        NodeType = "cache"
	NodeLoadBalancer NodeType = "load_balancer"
	NodeGateway      NodeType = "gateway"
	NodeStorage      NodeType = "storage"
	NodeWorker       NodeType = "worker"
)

const (
	EdgeDependsOn    EdgeType = "depends_on"
	EdgeCalls        EdgeType = "calls"
	EdgeStoresIn     EdgeType = "stores_in"
	EdgePublishes    EdgeType = "publishes"
	EdgeConsumes     EdgeType = "consumes"
	EdgeReadsFrom    EdgeType = "reads_from"
	EdgeRoutesTo     EdgeType = "routes_to"
	EdgeSubscribesTo EdgeType = "subscribes_to"
	EdgeTriggers     EdgeType = "triggers"
)

// Node is a single architecture graph vertex.
type Node struct {
	ID         string            `json:"id"`
	Name       string            `json:"name"`
	Type       NodeType          `json:"type"`
	ParentID   string            `json:"parentId,omitempty"`
	Attributes map[string]string `json:"attributes,omitempty"`
	CreatedAt  time.Time         `json:"createdAt"`
}

// Edge is a typed architecture graph relationship.
type Edge struct {
	ID         string            `json:"id"`
	From       string            `json:"from"`
	To         string            `json:"to"`
	Type       EdgeType          `json:"type"`
	Label      string            `json:"label,omitempty"`
	Attributes map[string]string `json:"attributes,omitempty"`
}

// Graph stores nodes and edges in memory.
type Graph struct {
	Nodes map[string]Node `json:"nodes"`
	Edges map[string]Edge `json:"edges"`
}

// New returns an empty architecture graph.
func New() Graph {
	return Graph{
		Nodes: make(map[string]Node),
		Edges: make(map[string]Edge),
	}
}

// Clone returns an independent graph with duplicated node and edge maps.
func (g Graph) Clone() Graph {
	next := New()
	for id, node := range g.Nodes {
		next.Nodes[id] = node
	}
	for id, edge := range g.Edges {
		next.Edges[id] = edge
	}
	return next
}

// ValidNodeType reports whether t is part of the architecture ontology.
func ValidNodeType(t NodeType) bool {
	switch t {
	case NodeSystem, NodeService, NodeComponent, NodeDatabase, NodeExternal, NodeClient,
		NodeQueue, NodeCache, NodeLoadBalancer, NodeGateway, NodeStorage, NodeWorker:
		return true
	}
	return false
}

// CanonicalNodeType maps LLM or shorthand strings to a valid NodeType; unknown → component.
func CanonicalNodeType(nt NodeType) NodeType {
	if ValidNodeType(nt) {
		return nt
	}
	s := strings.ToLower(strings.TrimSpace(string(nt)))
	switch s {
	case "frontend", "ui", "spa", "browser", "web", "webapp", "web_app", "desktop_app":
		return NodeClient
	case "microservice", "svc", "api":
		return NodeService
	case "app", "module", "lib", "library":
		return NodeComponent
	case "postgres", "pg", "mysql", "mongo", "sql", "rds", "dynamodb", "cockroachdb":
		return NodeDatabase
	case "third_party", "saas", "stripe", "twilio", "sendgrid":
		return NodeExternal
	case "kafka", "rabbitmq", "sqs", "pubsub", "nats", "message_broker", "topic", "mq":
		return NodeQueue
	case "redis", "memcached", "cache", "cdn", "varnish":
		return NodeCache
	case "lb", "alb", "nlb", "elb", "nginx", "haproxy", "load_balancer", "reverse_proxy":
		return NodeLoadBalancer
	case "gateway", "api_gateway", "bff", "firewall", "waf", "ingress":
		return NodeGateway
	case "s3", "gcs", "blob", "minio", "storage", "object_store":
		return NodeStorage
	case "worker", "cron", "scheduler", "job", "consumer", "processor", "daemon":
		return NodeWorker
	default:
		return NodeComponent
	}
}

// ValidEdgeType reports whether t is part of the architecture ontology.
func ValidEdgeType(t EdgeType) bool {
	switch t {
	case EdgeDependsOn, EdgeCalls, EdgeStoresIn, EdgePublishes, EdgeConsumes,
		EdgeReadsFrom, EdgeRoutesTo, EdgeSubscribesTo, EdgeTriggers:
		return true
	}
	return false
}
