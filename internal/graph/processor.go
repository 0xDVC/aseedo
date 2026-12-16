package graph

import (
	"errors"
	"fmt"
	"log"
	"sort"
	"strings"
	"sync"
	"time"
)

// CommandType identifies a graph mutation.
type CommandType string

const (
	CommandAddNode          CommandType = "add_node"
	CommandAddEdge          CommandType = "add_edge"
	CommandDecomposeNode    CommandType = "decompose_node"
	CommandDeleteNode       CommandType = "delete_node"
	CommandDeleteEdge       CommandType = "delete_edge"
	CommandRenameNode       CommandType = "rename_node"
	CommandClearGraph       CommandType = "clear_graph"
	CommandSetNodeType      CommandType = "set_node_type"
	CommandSetNodeAttribute CommandType = "set_node_attribute"
	CommandSetEdgeAttribute CommandType = "set_edge_attribute"
	CommandSetContext       CommandType = "set_context"
)

// Command is one mutation in a batch.
// ID, when non-empty, marks the command as idempotent:
// duplicate IDs in seen are skipped
// and survive across batches until replay resets seen.
type Command struct {
	ID       string      `json:"id,omitempty"`
	Type     CommandType `json:"type"`
	NodeID   string      `json:"nodeId,omitempty"`
	EdgeID   string      `json:"edgeId,omitempty"`
	Name     string      `json:"name,omitempty"`
	NewName  string      `json:"newName,omitempty"`
	NodeType NodeType    `json:"nodeType,omitempty"`
	EdgeType EdgeType    `json:"edgeType,omitempty"`
	From     string      `json:"from,omitempty"`
	To       string      `json:"to,omitempty"`
	Key      string      `json:"key,omitempty"`
	Value    string      `json:"value,omitempty"`
	Parent   string      `json:"parent,omitempty"`
	Children []Command   `json:"children,omitempty"`
	Label    string      `json:"label,omitempty"`
	// set_context fields.
	Domain      string `json:"domain,omitempty"`
	Description string `json:"description,omitempty"`
	// Data model fields (see data.go). From/To, NodeID, Key/Value, Name, and Label are reused.
	Entity      string   `json:"entity,omitempty"`
	Field       string   `json:"field,omitempty"`
	Role        string   `json:"role,omitempty"`
	Ref         string   `json:"ref,omitempty"`
	SetBy       string   `json:"setBy,omitempty"`
	Cardinality string   `json:"cardinality,omitempty"`
	As          string   `json:"as,omitempty"`
	Op          string   `json:"op,omitempty"`
	At          string   `json:"at,omitempty"`
	State       string   `json:"state,omitempty"`
	Initial     bool     `json:"initial,omitempty"`
	On          string   `json:"on,omitempty"`
	Effects     []Effect `json:"effects,omitempty"`
	About       string   `json:"about,omitempty"`
	Question    string   `json:"question,omitempty"`
	Status      string   `json:"status,omitempty"`
}

// BatchResult is returned after a successful command batch.
type BatchResult struct {
	Graph FlowGraph `json:"graph"`
}

// Processor applies validated command batches to a Graph.
// It is safe for concurrent use.
// Undo/redo replay from a clone of the initial graph.
// command log stores applied batches only.
type Processor struct {
	mu      sync.Mutex
	initial Graph
	graph   Graph
	log     [][]Command
	redo    [][]Command
	// seen records command IDs already applied (idempotency and replay correctness).
	seen map[string]bool
	now  func() time.Time
}

// NewProcessor returns a processor initialized from a deep copy of initial.
// used as the undo baseline.
func NewProcessor(initial Graph) *Processor {
	return &Processor{
		initial: initial.Clone(),
		graph:   initial.Clone(),
		seen:    make(map[string]bool),
		now:     time.Now,
	}
}

// Graph returns a snapshot of the current graph.
func (p *Processor) Graph() Graph {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.graph.Clone()
}

// ApplyBatch runs all commands on a clone.
// it commits to p.graph and p.log only if every command succeeds.
func (p *Processor) ApplyBatch(commands []Command) (BatchResult, error) {
	p.mu.Lock()
	defer p.mu.Unlock()

	next, applied, seen, err := p.applyTo(p.graph.Clone(), commands, p.seen)
	if err != nil {
		return BatchResult{}, err
	}
	p.graph = next
	p.seen = seen
	if len(applied) > 0 {
		p.log = append(p.log, cloneCommands(applied))
		p.redo = nil
	}
	return BatchResult{Graph: p.graph.ToFlowGraph()}, nil
}

// Undo drops the last log entry
// after a successful replay of the prior entries.
// if replay fails, state is unchanged.
func (p *Processor) Undo() (BatchResult, error) {
	p.mu.Lock()
	defer p.mu.Unlock()

	if len(p.log) == 0 {
		return BatchResult{Graph: p.graph.ToFlowGraph()}, nil
	}
	last := p.log[len(p.log)-1]
	log := cloneLog(p.log[:len(p.log)-1])
	graph, seen, err := p.replay(log)
	if err != nil {
		return BatchResult{}, err
	}
	p.graph = graph
	p.seen = seen
	p.log = log
	p.redo = append(p.redo, last)
	return BatchResult{Graph: p.graph.ToFlowGraph()}, nil
}

// Redo appends the last redo batch
// to the log and replays from initial.
// on error, log and redo stacks are unchanged.
func (p *Processor) Redo() (BatchResult, error) {
	p.mu.Lock()
	defer p.mu.Unlock()

	if len(p.redo) == 0 {
		return BatchResult{Graph: p.graph.ToFlowGraph()}, nil
	}
	last := p.redo[len(p.redo)-1]
	log := append(cloneLog(p.log), cloneCommands(last))
	graph, seen, err := p.replay(log)
	if err != nil {
		return BatchResult{}, err
	}
	p.graph = graph
	p.seen = seen
	p.log = log
	p.redo = p.redo[:len(p.redo)-1]
	return BatchResult{Graph: p.graph.ToFlowGraph()}, nil
}

// replay builds graph state
// by applying log batches in order,
// starting from p.initial.
func (p *Processor) replay(log [][]Command) (Graph, map[string]bool, error) {
	next := p.initial.Clone()
	seen := make(map[string]bool)
	for _, batch := range log {
		var err error
		next, _, seen, err = p.applyTo(next, batch, seen)
		if err != nil {
			return Graph{}, nil, err
		}
	}
	return next, seen, nil
}

// applyTo applies commands to g in order.
// baseSeen seeds idempotency.
// returned seen includes new IDs from this batch.
func (p *Processor) applyTo(g Graph, commands []Command, baseSeen map[string]bool) (Graph, []Command, map[string]bool, error) {
	applied := make([]Command, 0, len(commands))
	seen := make(map[string]bool, len(baseSeen)+len(commands))
	for id, ok := range baseSeen {
		seen[id] = ok
	}
	for _, cmd := range commands {
		if cmd.Type == CommandClearGraph {
			if cmd.ID != "" && seen[cmd.ID] {
				continue
			}
			g = New()
			seen = make(map[string]bool)
			if cmd.ID != "" {
				seen[cmd.ID] = true
			}
			applied = append(applied, cmd)
			continue
		}
		if cmd.ID != "" && seen[cmd.ID] {
			continue
		}
		if err := applyCommand(&g, cmd, p.now()); err != nil {
			return Graph{}, nil, nil, err
		}
		if cmd.ID != "" {
			seen[cmd.ID] = true
		}
		applied = append(applied, cmd)
	}
	return g, applied, seen, nil
}

func applyCommand(g *Graph, cmd Command, now time.Time) error {
	if isDataCommand(cmd.Type) {
		return applyDataCommand(g, cmd)
	}
	switch cmd.Type {
	case CommandAddNode:
		return addNode(g, cmd, now)
	case CommandAddEdge:
		return addEdge(g, cmd)
	case CommandDecomposeNode:
		return decomposeNode(g, cmd, now)
	case CommandDeleteNode:
		return deleteNode(g, cmd)
	case CommandDeleteEdge:
		return deleteEdge(g, cmd)
	case CommandRenameNode:
		return renameNode(g, cmd)
	case CommandClearGraph:
		return errors.New("clear_graph must be handled in applyTo")
	case CommandSetNodeType:
		return setNodeType(g, cmd)
	case CommandSetNodeAttribute:
		return setNodeAttribute(g, cmd)
	case CommandSetEdgeAttribute:
		return setEdgeAttribute(g, cmd)
	case CommandSetContext:
		return setContext(g, cmd)
	default:
		return fmt.Errorf("unknown command type %q", cmd.Type)
	}
}

func addNode(g *Graph, cmd Command, now time.Time) error {
	if strings.TrimSpace(cmd.NodeID) == "" {
		return errors.New("add_node requires nodeId")
	}
	if strings.TrimSpace(cmd.Name) == "" {
		return errors.New("add_node requires name")
	}
	nt := CanonicalNodeType(cmd.NodeType)
	if _, ok := g.Nodes[cmd.NodeID]; ok {
		return fmt.Errorf("node %q already exists", cmd.NodeID)
	}
	if cmd.Parent != "" {
		if _, ok := g.Nodes[cmd.Parent]; !ok {
			return fmt.Errorf("parent node %q not found", cmd.Parent)
		}
	}
	g.Nodes[cmd.NodeID] = Node{
		ID:        cmd.NodeID,
		Name:      ShortNodeName(cmd.Name),
		Type:      nt,
		ParentID:  cmd.Parent,
		CreatedAt: now,
	}
	return nil
}

func addEdge(g *Graph, cmd Command) error {
	if strings.TrimSpace(cmd.EdgeID) == "" {
		return errors.New("add_edge requires edgeId")
	}
	if !ValidEdgeType(cmd.EdgeType) {
		return fmt.Errorf("invalid edge type %q", cmd.EdgeType)
	}
	if _, ok := g.Edges[cmd.EdgeID]; ok {
		return fmt.Errorf("edge %q already exists", cmd.EdgeID)
	}
	from, err := resolveNode(*g, cmd.From)
	if err != nil {
		return fmt.Errorf("resolve from: %w", err)
	}
	to := from
	if strings.TrimSpace(cmd.From) != strings.TrimSpace(cmd.To) {
		to, err = resolveNode(*g, cmd.To)
		if err != nil {
			return fmt.Errorf("resolve to: %w", err)
		}
	}
	if from.ID == to.ID {
		return fmt.Errorf("edge %q: self-loop not allowed (from and to both %q)", cmd.EdgeID, from.ID)
	}
	// Cycle warning: log but do not block (architecture can have intentional cycles).
	if g.CreatesCycle(from.ID, to.ID) {
		log.Printf("graph: warning: edge %q (%s → %s) creates a cycle", cmd.EdgeID, from.Name, to.Name)
	}
	g.Edges[cmd.EdgeID] = Edge{
		ID:    cmd.EdgeID,
		From:  from.ID,
		To:    to.ID,
		Type:  cmd.EdgeType,
		Label: cmd.Label,
	}
	return nil
}

func decomposeNode(g *Graph, cmd Command, now time.Time) error {
	parent, err := resolveNode(*g, cmd.Parent)
	if err != nil {
		return fmt.Errorf("resolve parent: %w", err)
	}
	if len(cmd.Children) == 0 {
		return errors.New("decompose_node requires children")
	}
	for i := range cmd.Children {
		// Local copy: addNode needs Type/Parent set without mutating the
		// stored batch / replay payload (slice elements must stay unchanged).
		child := cmd.Children[i]
		child.Type = CommandAddNode
		child.Parent = parent.ID
		if err := addNode(g, child, now); err != nil {
			return err
		}
		// One nanosecond between siblings so CreatedAt
		// ordering stays distinct under batch-apply using the same clock.
		now = now.Add(time.Nanosecond)
	}
	return nil
}

func deleteNode(g *Graph, cmd Command) error {
	node, err := resolveNode(*g, firstNonEmpty(cmd.NodeID, cmd.Name))
	if err != nil {
		return err
	}
	delete(g.Nodes, node.ID)
	dropNodeFromData(g, node.ID)
	for id, edge := range g.Edges {
		if edge.From == node.ID || edge.To == node.ID {
			delete(g.Edges, id)
		}
	}
	for id, child := range g.Nodes {
		if child.ParentID == node.ID {
			child.ParentID = ""
			g.Nodes[id] = child
		}
	}
	return nil
}

func deleteEdge(g *Graph, cmd Command) error {
	if strings.TrimSpace(cmd.EdgeID) == "" {
		return errors.New("delete_edge requires edgeId")
	}
	if _, ok := g.Edges[cmd.EdgeID]; !ok {
		return fmt.Errorf("edge %q not found", cmd.EdgeID)
	}
	delete(g.Edges, cmd.EdgeID)
	return nil
}

func renameNode(g *Graph, cmd Command) error {
	if strings.TrimSpace(cmd.NewName) == "" {
		return errors.New("rename_node requires newName")
	}
	node, err := resolveNode(*g, firstNonEmpty(cmd.NodeID, cmd.Name))
	if err != nil {
		return err
	}
	node.Name = ShortNodeName(cmd.NewName)
	g.Nodes[node.ID] = node
	return nil
}

func setNodeType(g *Graph, cmd Command) error {
	if strings.TrimSpace(string(cmd.NodeType)) == "" {
		return errors.New("set_node_type requires nodeType")
	}
	node, err := resolveNode(*g, firstNonEmpty(cmd.NodeID, cmd.Name))
	if err != nil {
		return err
	}
	nt := CanonicalNodeType(cmd.NodeType)
	node.Type = nt
	g.Nodes[node.ID] = node
	return nil
}

// resolveNode finds a node by ID, else by exact display name,
// else by a single case-insensitive name match.
// multiple case-insensitive matches resolve to the newest
// CreatedAt if strictly newer than the runner-up; otherwise ambiguous.
func resolveNode(g Graph, ref string) (Node, error) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return Node{}, errors.New("node reference is empty")
	}
	if node, ok := g.Nodes[ref]; ok {
		return node, nil
	}

	var exact []Node
	var ci []Node
	for _, node := range g.Nodes {
		if node.Name == ref {
			exact = append(exact, node)
		} else if strings.EqualFold(node.Name, ref) {
			ci = append(ci, node)
		}
	}
	if len(exact) == 1 {
		return exact[0], nil
	}
	if len(exact) > 1 {
		return Node{}, &AmbiguousRefError{Ref: ref, Candidates: append([]Node(nil), exact...)}
	}

	if len(ci) == 1 {
		return ci[0], nil
	}
	if len(ci) > 1 {
		sort.Slice(ci, func(i, j int) bool { return ci[i].CreatedAt.After(ci[j].CreatedAt) })
		if ci[0].CreatedAt.After(ci[1].CreatedAt) {
			return ci[0], nil
		}
		return Node{}, &AmbiguousRefError{Ref: ref, Candidates: append([]Node(nil), ci...)}
	}
	return Node{}, fmt.Errorf("node reference %q not found", ref)
}

// CloneCommands returns a deep copy of a command batch.
func CloneCommands(commands []Command) []Command {
	return cloneCommands(commands)
}

func cloneCommands(commands []Command) []Command {
	out := make([]Command, len(commands))
	copy(out, commands)
	for i := range out {
		if len(out[i].Children) > 0 {
			out[i].Children = cloneCommands(out[i].Children)
		}
		if len(out[i].Effects) > 0 {
			out[i].Effects = append([]Effect(nil), out[i].Effects...)
		}
	}
	return out
}

func cloneLog(log [][]Command) [][]Command {
	out := make([][]Command, len(log))
	for i := range log {
		out[i] = cloneCommands(log[i])
	}
	return out
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}

func setNodeAttribute(g *Graph, cmd Command) error {
	if strings.TrimSpace(cmd.Key) == "" {
		return errors.New("set_node_attribute requires key")
	}
	node, err := resolveNode(*g, firstNonEmpty(cmd.NodeID, cmd.Name))
	if err != nil {
		return err
	}
	if node.Attributes == nil {
		node.Attributes = make(map[string]string)
	}
	if cmd.Value == "" {
		delete(node.Attributes, cmd.Key)
	} else {
		node.Attributes[cmd.Key] = cmd.Value
	}
	g.Nodes[node.ID] = node
	return nil
}

func setEdgeAttribute(g *Graph, cmd Command) error {
	if strings.TrimSpace(cmd.EdgeID) == "" {
		return errors.New("set_edge_attribute requires edgeId")
	}
	if strings.TrimSpace(cmd.Key) == "" {
		return errors.New("set_edge_attribute requires key")
	}
	edge, ok := g.Edges[cmd.EdgeID]
	if !ok {
		return fmt.Errorf("edge %q not found", cmd.EdgeID)
	}
	if edge.Attributes == nil {
		edge.Attributes = make(map[string]string)
	}
	if cmd.Value == "" {
		delete(edge.Attributes, cmd.Key)
	} else {
		edge.Attributes[cmd.Key] = cmd.Value
	}
	g.Edges[cmd.EdgeID] = edge
	return nil
}

func setContext(g *Graph, cmd Command) error {
	if strings.TrimSpace(cmd.Name) == "" {
		return errors.New("set_context requires name")
	}
	g.Context = &Context{
		Name:        cmd.Name,
		Domain:      cmd.Domain,
		Description: cmd.Description,
	}
	return nil
}
