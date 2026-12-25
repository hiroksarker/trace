// Command desktop runs all of Trace on one computer without Docker: it is the engine inside the
// Mac app (see internal/desktop and apps/mac). It holds the broker, the ingest and the notifier
// too, and starts itself again as each of them.
package main

import (
	"flag"
	"fmt"
	"os"

	"github.com/hiroksarker/trace/services/internal/broker"
	"github.com/hiroksarker/trace/services/internal/desktop"
	"github.com/hiroksarker/trace/services/internal/ingest"
	"github.com/hiroksarker/trace/services/internal/notifier"
)

func main() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "broker":
			broker.Run()
			return
		case "ingest":
			ingest.Run()
			return
		case "notifier":
			notifier.Run()
			return
		}
	}
	resources := flag.String("resources", "", "folder with node, postgres, api, web, migrations and marketplace")
	data := flag.String("data", "", "folder for the database, settings and logs")
	flag.Parse()
	if *resources == "" || *data == "" {
		flag.Usage()
		os.Exit(2)
	}
	if err := desktop.Run(*resources, *data); err != nil {
		// The Mac app shows this line to the person.
		fmt.Printf("ERROR %v\n", err)
		os.Exit(1)
	}
}
