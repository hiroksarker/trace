// Command ingest receives test reports from CI (see internal/ingest).
package main

import "github.com/hiroksarker/trace/services/internal/ingest"

func main() { ingest.Run() }
