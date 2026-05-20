package graph

import "testing"

func TestShortNodeName(t *testing.T) {
	tests := []struct {
		in, want string
	}{
		{"", ""},
		{"API", "API"},
		{"Payment API", "Payment API"},
		{"Payment API Gateway", "Payment API Gateway"},
		{"Payment API Gateway Service", "Payment API Gateway"},
		{"  many   extra   words  here  ", "many extra words"},
	}
	for _, tt := range tests {
		if got := ShortNodeName(tt.in); got != tt.want {
			t.Errorf("ShortNodeName(%q) = %q want %q", tt.in, got, tt.want)
		}
	}
}
