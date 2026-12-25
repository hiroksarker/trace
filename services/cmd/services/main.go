// Command services is the broker, the ingest and the notifier in one file: the
// three images hold the same one, so together they take the space of one.
// TRACE_SERVICE, or the first argument, says which to run.
package main

import (
	"fmt"
	"os"

	"github.com/hiroksarker/trace/services/internal/broker"
	"github.com/hiroksarker/trace/services/internal/ingest"
	"github.com/hiroksarker/trace/services/internal/notifier"
)

func main() {
	name := os.Getenv("TRACE_SERVICE")
	if len(os.Args) > 1 {
		name = os.Args[1]
	}
	switch name {
	case "broker":
		broker.Run()
	case "ingest":
		ingest.Run()
	case "notifier":
		notifier.Run()
	default:
		fmt.Fprintf(os.Stderr, "say which service to run, broker, ingest or notifier; got %q\n", name)
		os.Exit(2)
	}
}
