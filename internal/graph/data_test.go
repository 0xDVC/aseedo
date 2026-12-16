package graph

import (
	"sort"
	"strings"
	"testing"
)

func shortenerNodes() []Command {
	nodes := []struct {
		id, name string
		t        NodeType
	}{
		{"link", "Link Service", NodeService}, {"alias", "Alias Generator", NodeComponent},
		{"pg", "Postgres", NodeDatabase}, {"redis", "Redis", NodeCache},
		{"kafka", "Kafka", NodeQueue}, {"worker", "Analytics Worker", NodeWorker}, {"ch", "ClickHouse", NodeDatabase},
	}
	var cmds []Command
	for _, n := range nodes {
		cmds = append(cmds, Command{Type: CommandAddNode, NodeID: n.id, Name: n.name, NodeType: n.t})
	}
	return cmds
}

// What the speaker said about links and clicks, as the LLM would emit it.
func shortenerData() []Command {
	return []Command{
		{Type: CommandAddEntity, Entity: "link", Name: "Link"},
		{Type: CommandAddField, Entity: "link", Field: "code", Role: "key", SetBy: "Alias Generator"},
		{Type: CommandAddField, Entity: "link", Field: "owner_id", Role: "ref", Ref: "owner"},
		{Type: CommandPlaceEntity, Entity: "link", NodeID: "pg", As: "truth"},
		{Type: CommandPlaceEntity, Entity: "link", NodeID: "redis", As: "copy"},
		{Type: CommandSetPlacementAttribute, Entity: "link", NodeID: "redis", Key: "ttl", Value: "24h"},
		{Type: CommandAddState, Entity: "link", State: "created", Initial: true},
		{Type: CommandAddState, Entity: "link", State: "deleted"},
		{Type: CommandAddTransition, Entity: "link", From: "created", To: "cached", On: "first redirect", Effects: []Effect{{At: "redis", Op: "create"}}},
		{Type: CommandAddEntity, Entity: "click", Name: "Click"},
		{Type: CommandPlaceEntity, Entity: "click", NodeID: "kafka", As: "transit"},
		{Type: CommandSetPlacementAttribute, Entity: "click", NodeID: "kafka", Key: "delivery", Value: "at_least_once", Status: "inferred"},
		{Type: CommandPlaceEntity, Entity: "click", NodeID: "ch", As: "truth"},
		{Type: CommandSetAccess, Entity: "click", NodeID: "worker", Op: "create", At: "ch"},
	}
}

func dataGaps(g Graph) []string {
	var out []string
	for _, w := range lintData(g) {
		out = append(out, w.Rule+" "+w.About)
	}
	sort.Strings(out)
	return out
}

func TestDataGapsFollowTheConversation(t *testing.T) {
	p := NewProcessor(New())
	if _, err := p.ApplyBatch(append(shortenerNodes(), shortenerData()...)); err != nil {
		t.Fatal(err)
	}
	want := []string{
		"duplicates_on_replay ch",
		"ref_to_unstored owner",
		"transit_without_retention kafka",
		"unreachable_state link:deleted",
	}
	if got := dataGaps(p.Graph()); strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("gaps before delete answer:\n got %v\nwant %v", got, want)
	}

	// "Deleting a link just removes the row": deleted becomes reachable, and the Redis copy goes stale.
	res, err := p.ApplyBatch([]Command{
		{Type: CommandAddTransition, Entity: "link", From: "created", To: "deleted", On: "owner deletes it", Effects: []Effect{{At: "pg", Op: "delete"}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	want = []string{
		"duplicates_on_replay ch",
		"ref_to_unstored owner",
		"stale_copy redis",
		"transit_without_retention kafka",
	}
	if got := dataGaps(p.Graph()); strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("gaps after delete answer:\n got %v\nwant %v", got, want)
	}
	found := false
	for _, w := range res.Graph.Warnings {
		if w.Rule == "stale_copy" && strings.Contains(w.Message, "up to 24h") {
			found = true
		}
	}
	if !found {
		t.Fatalf("graph:update payload lacks the stale_copy warning: %+v", res.Graph.Warnings)
	}

	// Answering every gap clears them.
	if _, err := p.ApplyBatch([]Command{
		{Type: CommandAddTransition, Entity: "link", From: "created", To: "deleted", On: "owner deletes it", Effects: []Effect{{At: "pg", Op: "delete"}, {At: "redis", Op: "delete"}}},
		{Type: CommandSetPlacementAttribute, Entity: "click", NodeID: "ch", Key: "dedupeBy", Value: "click_id"},
		{Type: CommandSetPlacementAttribute, Entity: "click", NodeID: "kafka", Key: "retention", Value: "7d"},
		{Type: CommandPlaceEntity, Entity: "owner", NodeID: "pg", As: "truth"},
	}); err != nil {
		t.Fatal(err)
	}
	if got := dataGaps(p.Graph()); len(got) != 0 {
		t.Fatalf("expected no gaps once answered, got %v", got)
	}
}

func TestDataFactsCanBeRestated(t *testing.T) {
	p := NewProcessor(New())
	batch := append(shortenerNodes(), shortenerData()...)
	if _, err := p.ApplyBatch(batch); err != nil {
		t.Fatal(err)
	}
	before := p.Graph().Data
	if _, err := p.ApplyBatch(shortenerData()); err != nil {
		t.Fatalf("restating facts failed the batch: %v", err)
	}
	after := p.Graph().Data
	if len(after.Entities) != len(before.Entities) || len(after.Placements) != len(before.Placements) ||
		len(after.States) != len(before.States) || len(after.Transitions) != len(before.Transitions) {
		t.Fatalf("restating duplicated facts: before %+v after %+v", before, after)
	}
	if i := after.entityIndex("owner"); i < 0 || after.Entities[i].Status != StatusOpen {
		t.Fatal("a ref to an undescribed entity should keep it as an open entity")
	}
}

func TestDeleteNodeDropsItsDataFacts(t *testing.T) {
	p := NewProcessor(New())
	if _, err := p.ApplyBatch(append(shortenerNodes(), shortenerData()...)); err != nil {
		t.Fatal(err)
	}
	if _, err := p.ApplyBatch([]Command{{Type: CommandDeleteNode, NodeID: "redis"}}); err != nil {
		t.Fatal(err)
	}
	d := p.Graph().Data
	for _, pl := range d.Placements {
		if pl.Node == "redis" {
			t.Fatal("placement in a deleted node survived")
		}
	}
	for _, tr := range d.Transitions {
		for _, e := range tr.Effects {
			if e.At == "redis" {
				t.Fatal("transition effect on a deleted node survived")
			}
		}
	}
	// Undo restores the node and its facts.
	if _, err := p.Undo(); err != nil {
		t.Fatal(err)
	}
	if len(p.Graph().Data.Placements) != 4 {
		t.Fatalf("undo did not restore placements: %+v", p.Graph().Data.Placements)
	}
}
