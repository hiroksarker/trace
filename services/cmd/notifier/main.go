// Command notifier tells people about changes and passed due dates (see internal/notifier).
package main

import "github.com/hiroksarker/trace/services/internal/notifier"

func main() { notifier.Run() }
