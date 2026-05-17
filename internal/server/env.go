package server

import "aseedo/internal/envmap"

// AddrFromEnv extracts the listen address from the environment.
func AddrFromEnv(env []string) string {
	values := envmap.Parse(env)
	if values["ASEEDO_PORT"] != "" {
		return "127.0.0.1:" + values["ASEEDO_PORT"]
	}
	if values["ARCH_PORT"] != "" {
		return "127.0.0.1:" + values["ARCH_PORT"]
	}
	return "127.0.0.1:3210"
}
