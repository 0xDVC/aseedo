package graph

import (
	"errors"
	"fmt"
	"sort"
	"strings"
)

// The data model describes what the system keeps, where each copy lives, which component
// touches it, and how it changes over time. The LLM only states these facts; LintData
// derives the gaps, so the same design always raises the same questions.

// Status records where a fact came from.
type Status string

const (
	// StatusSaid: the speaker said it.
	StatusSaid Status = "said"
	// StatusInferred: the model filled in a well-known default the speaker left out.
	StatusInferred Status = "inferred"
	// StatusOpen: known to exist but undecided.
	StatusOpen Status = "open"
)

const (
	CommandAddEntity             CommandType = "add_entity"
	CommandDeleteEntity          CommandType = "delete_entity"
	CommandAddField              CommandType = "add_field"
	CommandRelateEntities        CommandType = "relate_entities"
	CommandPlaceEntity           CommandType = "place_entity"
	CommandSetPlacementAttribute CommandType = "set_placement_attribute"
	CommandSetAccess             CommandType = "set_access"
	CommandAddState              CommandType = "add_state"
	CommandAddTransition         CommandType = "add_transition"
	CommandAddQuestion           CommandType = "add_question"
)

// DataModel holds the entities and everything known about them.
type DataModel struct {
	Entities    []Entity     `json:"entities"`
	Relations   []Relation   `json:"relations,omitempty"`
	Placements  []Placement  `json:"placements,omitempty"`
	Access      []Access     `json:"access,omitempty"`
	States      []State      `json:"states,omitempty"`
	Transitions []Transition `json:"transitions,omitempty"`
	Questions   []Question   `json:"questions,omitempty"`
}

// Entity is a thing the system keeps, such as a Link or an Order.
type Entity struct {
	ID     string  `json:"id"`
	Name   string  `json:"name"`
	Status Status  `json:"status"`
	Fields []Field `json:"fields,omitempty"`
}

// Field is one field of an entity. Role is key, ref (to another entity), or value.
// SetBy is the node that sets it.
type Field struct {
	Name   string `json:"name"`
	Role   string `json:"role"`
	Ref    string `json:"ref,omitempty"`
	SetBy  string `json:"setBy,omitempty"`
	Status Status `json:"status"`
}

// Relation links two entities with a cardinality such as 1:N.
type Relation struct {
	From        string `json:"from"`
	To          string `json:"to"`
	Cardinality string `json:"cardinality"`
	Label       string `json:"label,omitempty"`
	Status      Status `json:"status"`
}

// Placement says an entity lives in a node: as the source of truth, a copy, data in transit, or derived data.
// Attributes hold ttl, retention, delivery (at_most_once, at_least_once, exactly_once), and dedupeBy.
type Placement struct {
	Entity          string            `json:"entity"`
	Node            string            `json:"node"`
	As              string            `json:"as"`
	Attributes      map[string]string `json:"attributes,omitempty"`
	AttributeStatus map[string]Status `json:"attributeStatus,omitempty"`
	Status          Status            `json:"status"`
}

// Access says a node creates, reads, updates, or deletes an entity in the node At.
type Access struct {
	Entity string `json:"entity"`
	Node   string `json:"node"`
	Op     string `json:"op"`
	At     string `json:"at"`
	Status Status `json:"status"`
}

// State is one lifecycle state of an entity.
type State struct {
	Entity  string `json:"entity"`
	Name    string `json:"name"`
	Initial bool   `json:"initial,omitempty"`
	Status  Status `json:"status"`
}

// Transition moves an entity between states. Effects say what it does in each store.
type Transition struct {
	Entity  string   `json:"entity"`
	From    string   `json:"from"`
	To      string   `json:"to"`
	On      string   `json:"on"`
	Effects []Effect `json:"effects,omitempty"`
	Status  Status   `json:"status"`
}

// Effect is one store change made by a transition.
type Effect struct {
	At string `json:"at"`
	Op string `json:"op"`
}

// Question is something the speaker raised and left open.
type Question struct {
	About string `json:"about"`
	Text  string `json:"text"`
}

func (d *DataModel) clone() *DataModel {
	if d == nil {
		return nil
	}
	out := &DataModel{
		Entities:    make([]Entity, len(d.Entities)),
		Relations:   append([]Relation(nil), d.Relations...),
		Placements:  make([]Placement, len(d.Placements)),
		Access:      append([]Access(nil), d.Access...),
		States:      append([]State(nil), d.States...),
		Transitions: make([]Transition, len(d.Transitions)),
		Questions:   append([]Question(nil), d.Questions...),
	}
	for i, e := range d.Entities {
		e.Fields = append([]Field(nil), e.Fields...)
		out.Entities[i] = e
	}
	for i, p := range d.Placements {
		p.Attributes = cloneStringMap(p.Attributes)
		if p.AttributeStatus != nil {
			s := make(map[string]Status, len(p.AttributeStatus))
			for k, v := range p.AttributeStatus {
				s[k] = v
			}
			p.AttributeStatus = s
		}
		out.Placements[i] = p
	}
	for i, t := range d.Transitions {
		t.Effects = append([]Effect(nil), t.Effects...)
		out.Transitions[i] = t
	}
	return out
}

func cloneStringMap(m map[string]string) map[string]string {
	if m == nil {
		return nil
	}
	out := make(map[string]string, len(m))
	for k, v := range m {
		out[k] = v
	}
	return out
}

func (g *Graph) data() *DataModel {
	if g.Data == nil {
		g.Data = &DataModel{}
	}
	return g.Data
}

func (d *DataModel) entityIndex(id string) int {
	for i, e := range d.Entities {
		if e.ID == id {
			return i
		}
	}
	return -1
}

// resolveEntity finds an entity by id, else by a case-insensitive name.
func resolveEntity(g Graph, ref string) (string, error) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return "", errors.New("entity reference is empty")
	}
	if g.Data != nil {
		for _, e := range g.Data.Entities {
			if e.ID == ref {
				return e.ID, nil
			}
		}
		for _, e := range g.Data.Entities {
			if strings.EqualFold(e.Name, ref) || strings.EqualFold(e.ID, ref) {
				return e.ID, nil
			}
		}
	}
	return "", fmt.Errorf("entity %q not found; add_entity first", ref)
}

func statusOf(s string) (Status, error) {
	switch Status(s) {
	case "":
		return StatusSaid, nil
	case StatusSaid, StatusInferred, StatusOpen:
		return Status(s), nil
	}
	return "", fmt.Errorf("invalid status %q (said, inferred, open)", s)
}

func validOp(op string) bool {
	switch op {
	case "create", "read", "update", "delete":
		return true
	}
	return false
}

func applyDataCommand(g *Graph, cmd Command) error {
	status, err := statusOf(cmd.Status)
	if err != nil {
		return err
	}
	switch cmd.Type {
	case CommandAddEntity:
		return addEntity(g, cmd, status)
	case CommandDeleteEntity:
		return deleteEntity(g, cmd)
	case CommandAddField:
		return addField(g, cmd, status)
	case CommandRelateEntities:
		return relateEntities(g, cmd, status)
	case CommandPlaceEntity:
		return placeEntity(g, cmd, status)
	case CommandSetPlacementAttribute:
		return setPlacementAttribute(g, cmd, status)
	case CommandSetAccess:
		return setAccess(g, cmd, status)
	case CommandAddState:
		return addState(g, cmd, status)
	case CommandAddTransition:
		return addTransition(g, cmd, status)
	case CommandAddQuestion:
		return addQuestion(g, cmd)
	}
	return fmt.Errorf("unknown command type %q", cmd.Type)
}

func isDataCommand(t CommandType) bool {
	switch t {
	case CommandAddEntity, CommandDeleteEntity, CommandAddField, CommandRelateEntities, CommandPlaceEntity,
		CommandSetPlacementAttribute, CommandSetAccess, CommandAddState, CommandAddTransition, CommandAddQuestion:
		return true
	}
	return false
}

// Data commands are upserts: restating a fact updates it instead of failing the batch.

func addEntity(g *Graph, cmd Command, status Status) error {
	id := strings.TrimSpace(cmd.Entity)
	if id == "" {
		return errors.New("add_entity requires entity")
	}
	name := strings.TrimSpace(cmd.Name)
	if name == "" {
		name = id
	}
	d := g.data()
	if i := d.entityIndex(id); i >= 0 {
		d.Entities[i].Name = name
		d.Entities[i].Status = status
		return nil
	}
	d.Entities = append(d.Entities, Entity{ID: id, Name: name, Status: status})
	return nil
}

func deleteEntity(g *Graph, cmd Command) error {
	id, err := resolveEntity(*g, cmd.Entity)
	if err != nil {
		return err
	}
	d := g.data()
	d.Entities = filter(d.Entities, func(e Entity) bool { return e.ID != id })
	for i := range d.Entities {
		for j := range d.Entities[i].Fields {
			if d.Entities[i].Fields[j].Ref == id {
				d.Entities[i].Fields[j].Ref = ""
			}
		}
	}
	d.Relations = filter(d.Relations, func(r Relation) bool { return r.From != id && r.To != id })
	d.Placements = filter(d.Placements, func(p Placement) bool { return p.Entity != id })
	d.Access = filter(d.Access, func(a Access) bool { return a.Entity != id })
	d.States = filter(d.States, func(s State) bool { return s.Entity != id })
	d.Transitions = filter(d.Transitions, func(t Transition) bool { return t.Entity != id })
	return nil
}

func addField(g *Graph, cmd Command, status Status) error {
	id, err := resolveEntity(*g, cmd.Entity)
	if err != nil {
		return err
	}
	name := strings.TrimSpace(cmd.Field)
	if name == "" {
		return errors.New("add_field requires field")
	}
	f := Field{Name: name, Role: cmd.Role, Status: status}
	switch f.Role {
	case "key", "value":
	case "ref":
		// A reference names an entity that may not be described yet: keep it as an open entity.
		ref, err := resolveEntity(*g, cmd.Ref)
		if err != nil {
			ref = strings.TrimSpace(cmd.Ref)
			if ref == "" {
				return errors.New("add_field with role ref requires ref")
			}
			g.data().Entities = append(g.data().Entities, Entity{ID: ref, Name: ref, Status: StatusOpen})
		}
		f.Ref = ref
	default:
		return fmt.Errorf("invalid field role %q (key, ref, value)", cmd.Role)
	}
	if strings.TrimSpace(cmd.SetBy) != "" {
		n, err := resolveNode(*g, cmd.SetBy)
		if err != nil {
			return fmt.Errorf("resolve setBy: %w", err)
		}
		f.SetBy = n.ID
	}
	e := &g.data().Entities[g.data().entityIndex(id)]
	for i := range e.Fields {
		if e.Fields[i].Name == name {
			e.Fields[i] = f
			return nil
		}
	}
	e.Fields = append(e.Fields, f)
	return nil
}

func relateEntities(g *Graph, cmd Command, status Status) error {
	from, err := resolveEntity(*g, cmd.From)
	if err != nil {
		return err
	}
	to, err := resolveEntity(*g, cmd.To)
	if err != nil {
		return err
	}
	switch cmd.Cardinality {
	case "1:1", "1:N", "N:1", "N:M":
	default:
		return fmt.Errorf("invalid cardinality %q (1:1, 1:N, N:1, N:M)", cmd.Cardinality)
	}
	r := Relation{From: from, To: to, Cardinality: cmd.Cardinality, Label: cmd.Label, Status: status}
	d := g.data()
	for i := range d.Relations {
		if d.Relations[i].From == from && d.Relations[i].To == to {
			d.Relations[i] = r
			return nil
		}
	}
	d.Relations = append(d.Relations, r)
	return nil
}

func placeEntity(g *Graph, cmd Command, status Status) error {
	id, err := resolveEntity(*g, cmd.Entity)
	if err != nil {
		return err
	}
	n, err := resolveNode(*g, cmd.NodeID)
	if err != nil {
		return err
	}
	switch cmd.As {
	case "truth", "copy", "transit", "derived":
	default:
		return fmt.Errorf("invalid placement %q (truth, copy, transit, derived)", cmd.As)
	}
	d := g.data()
	for i := range d.Placements {
		if d.Placements[i].Entity == id && d.Placements[i].Node == n.ID {
			d.Placements[i].As = cmd.As
			d.Placements[i].Status = status
			return nil
		}
	}
	d.Placements = append(d.Placements, Placement{Entity: id, Node: n.ID, As: cmd.As, Status: status})
	return nil
}

func setPlacementAttribute(g *Graph, cmd Command, status Status) error {
	id, err := resolveEntity(*g, cmd.Entity)
	if err != nil {
		return err
	}
	n, err := resolveNode(*g, cmd.NodeID)
	if err != nil {
		return err
	}
	if strings.TrimSpace(cmd.Key) == "" {
		return errors.New("set_placement_attribute requires key")
	}
	d := g.data()
	for i := range d.Placements {
		p := &d.Placements[i]
		if p.Entity != id || p.Node != n.ID {
			continue
		}
		if cmd.Value == "" {
			delete(p.Attributes, cmd.Key)
			delete(p.AttributeStatus, cmd.Key)
			return nil
		}
		if p.Attributes == nil {
			p.Attributes = make(map[string]string)
			p.AttributeStatus = make(map[string]Status)
		}
		p.Attributes[cmd.Key] = cmd.Value
		p.AttributeStatus[cmd.Key] = status
		return nil
	}
	return fmt.Errorf("%s is not placed in %s; place_entity first", id, n.ID)
}

func setAccess(g *Graph, cmd Command, status Status) error {
	id, err := resolveEntity(*g, cmd.Entity)
	if err != nil {
		return err
	}
	n, err := resolveNode(*g, cmd.NodeID)
	if err != nil {
		return err
	}
	at, err := resolveNode(*g, cmd.At)
	if err != nil {
		return fmt.Errorf("resolve at: %w", err)
	}
	if !validOp(cmd.Op) {
		return fmt.Errorf("invalid op %q (create, read, update, delete)", cmd.Op)
	}
	a := Access{Entity: id, Node: n.ID, Op: cmd.Op, At: at.ID, Status: status}
	d := g.data()
	for i := range d.Access {
		if d.Access[i].Entity == id && d.Access[i].Node == n.ID && d.Access[i].Op == cmd.Op && d.Access[i].At == at.ID {
			d.Access[i] = a
			return nil
		}
	}
	d.Access = append(d.Access, a)
	return nil
}

func upsertState(d *DataModel, s State) {
	for i := range d.States {
		if d.States[i].Entity == s.Entity && d.States[i].Name == s.Name {
			s.Initial = s.Initial || d.States[i].Initial
			d.States[i] = s
			return
		}
	}
	d.States = append(d.States, s)
}

func addState(g *Graph, cmd Command, status Status) error {
	id, err := resolveEntity(*g, cmd.Entity)
	if err != nil {
		return err
	}
	name := strings.TrimSpace(cmd.State)
	if name == "" {
		return errors.New("add_state requires state")
	}
	upsertState(g.data(), State{Entity: id, Name: name, Initial: cmd.Initial, Status: status})
	return nil
}

func hasState(d *DataModel, entity, name string) bool {
	for _, s := range d.States {
		if s.Entity == entity && s.Name == name {
			return true
		}
	}
	return false
}

func addTransition(g *Graph, cmd Command, status Status) error {
	id, err := resolveEntity(*g, cmd.Entity)
	if err != nil {
		return err
	}
	from, to := strings.TrimSpace(cmd.From), strings.TrimSpace(cmd.To)
	if from == "" || to == "" {
		return errors.New("add_transition requires from and to states")
	}
	effects := make([]Effect, 0, len(cmd.Effects))
	for _, e := range cmd.Effects {
		n, err := resolveNode(*g, e.At)
		if err != nil {
			return fmt.Errorf("resolve effect at: %w", err)
		}
		if !validOp(e.Op) {
			return fmt.Errorf("invalid effect op %q", e.Op)
		}
		effects = append(effects, Effect{At: n.ID, Op: e.Op})
	}
	d := g.data()
	// Naming a state in a transition is enough to add it.
	for _, s := range []string{from, to} {
		if !hasState(d, id, s) {
			d.States = append(d.States, State{Entity: id, Name: s, Status: status})
		}
	}
	t := Transition{Entity: id, From: from, To: to, On: strings.TrimSpace(cmd.On), Effects: effects, Status: status}
	for i := range d.Transitions {
		if d.Transitions[i].Entity == id && d.Transitions[i].From == from && d.Transitions[i].To == to {
			d.Transitions[i] = t
			return nil
		}
	}
	d.Transitions = append(d.Transitions, t)
	return nil
}

func addQuestion(g *Graph, cmd Command) error {
	about, text := strings.TrimSpace(cmd.About), strings.TrimSpace(cmd.Question)
	if about == "" || text == "" {
		return errors.New("add_question requires about and question")
	}
	d := g.data()
	for _, q := range d.Questions {
		if q.About == about && q.Text == text {
			return nil
		}
	}
	d.Questions = append(d.Questions, Question{About: about, Text: text})
	return nil
}

// dropNodeFromData removes facts that point at a deleted node.
func dropNodeFromData(g *Graph, nodeID string) {
	if g.Data == nil {
		return
	}
	d := g.Data
	d.Placements = filter(d.Placements, func(p Placement) bool { return p.Node != nodeID })
	d.Access = filter(d.Access, func(a Access) bool { return a.Node != nodeID && a.At != nodeID })
	for i := range d.Entities {
		for j := range d.Entities[i].Fields {
			if d.Entities[i].Fields[j].SetBy == nodeID {
				d.Entities[i].Fields[j].SetBy = ""
			}
		}
	}
	for i := range d.Transitions {
		d.Transitions[i].Effects = filter(d.Transitions[i].Effects, func(e Effect) bool { return e.At != nodeID })
	}
}

func filter[T any](xs []T, keep func(T) bool) []T {
	out := xs[:0]
	for _, x := range xs {
		if keep(x) {
			out = append(out, x)
		}
	}
	return out
}

// ---------- gaps ----------

// LintData derives gaps from the data model. Each warning names its entity and
// what it is about: an entity id, "entity.field", "entity:state", or a node id.
func lintData(g Graph) []Warning {
	d := g.Data
	if d == nil {
		return nil
	}
	nodeName := func(id string) string {
		if n, ok := g.Nodes[id]; ok {
			return n.Name
		}
		return id
	}
	entityName := func(id string) string {
		if i := d.entityIndex(id); i >= 0 {
			return strings.ToLower(d.Entities[i].Name)
		}
		return id
	}
	placesOf := func(entity string) []Placement {
		var out []Placement
		for _, p := range d.Placements {
			if p.Entity == entity {
				out = append(out, p)
			}
		}
		return out
	}
	warn := func(rule, entity, about, msg string) Warning {
		return Warning{Severity: SeverityWarning, Rule: rule, Entity: entity, About: about, Message: msg}
	}

	var ws []Warning
	for _, e := range d.Entities {
		for _, f := range e.Fields {
			if f.Role == "ref" && f.Ref != "" && len(placesOf(f.Ref)) == 0 {
				ws = append(ws, warn("ref_to_unstored", e.ID, f.Ref,
					fmt.Sprintf("%s.%s points to %s, but no store keeps %ss.", entityName(e.ID), f.Name, entityName(f.Ref), entityName(f.Ref))))
			}
			if f.Role != "ref" && f.SetBy == "" {
				ws = append(ws, warn("field_without_setter", e.ID, e.ID+"."+f.Name,
					fmt.Sprintf("nothing sets %s.%s.", entityName(e.ID), f.Name)))
			}
		}
	}
	for _, s := range d.States {
		if s.Initial {
			continue
		}
		reached := false
		for _, t := range d.Transitions {
			if t.Entity == s.Entity && t.To == s.Name {
				reached = true
				break
			}
		}
		if !reached {
			ws = append(ws, warn("unreachable_state", s.Entity, s.Entity+":"+s.Name,
				fmt.Sprintf("nothing moves a %s into %q.", entityName(s.Entity), s.Name)))
		}
	}
	for _, t := range d.Transitions {
		for _, eff := range t.Effects {
			if eff.Op == "create" {
				continue
			}
			changesTruth := false
			for _, p := range placesOf(t.Entity) {
				if p.Node == eff.At && p.As == "truth" {
					changesTruth = true
				}
			}
			if !changesTruth {
				continue
			}
			for _, c := range placesOf(t.Entity) {
				if c.As != "copy" || touches(t.Effects, c.Node) {
					continue
				}
				msg := fmt.Sprintf("%q changes %s but not the copy in %s", t.On, nodeName(eff.At), nodeName(c.Node))
				if ttl := c.Attributes["ttl"]; ttl != "" {
					msg += ", so it lives on for up to " + ttl
				}
				ws = append(ws, warn("stale_copy", t.Entity, c.Node, msg+"."))
			}
		}
	}
	for _, p := range d.Placements {
		if p.As != "transit" {
			continue
		}
		if p.Attributes["delivery"] == "at_least_once" {
			for _, sink := range placesOf(p.Entity) {
				if sink.As == "truth" && sink.Attributes["dedupeBy"] == "" {
					ws = append(ws, warn("duplicates_on_replay", p.Entity, sink.Node,
						fmt.Sprintf("%s delivers %ss at least once and %s has no dedupe key. a replay counts them twice.",
							nodeName(p.Node), entityName(p.Entity), nodeName(sink.Node))))
				}
			}
		}
		if p.Attributes["retention"] == "" {
			ws = append(ws, warn("transit_without_retention", p.Entity, p.Node,
				fmt.Sprintf("how long does %s keep %ss? that is your replay window.", nodeName(p.Node), entityName(p.Entity))))
		}
	}
	for _, q := range d.Questions {
		entity := strings.FieldsFunc(q.About, func(r rune) bool { return r == '.' || r == ':' })
		ws = append(ws, Warning{Severity: SeverityInfo, Rule: "open_question", Entity: entity[0], About: q.About, Message: q.Text})
	}
	sort.SliceStable(ws, func(i, j int) bool { return ws[i].Entity < ws[j].Entity })
	return ws
}

func touches(effects []Effect, node string) bool {
	for _, e := range effects {
		if e.At == node {
			return true
		}
	}
	return false
}
