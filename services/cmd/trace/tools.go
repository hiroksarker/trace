package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"strings"
)

// The steps for each test tool, the same as the web app shows under "Results from your tools". The web app's file is
// the one to change: apps/web/src/autotests/testTools.json. A test says when this copy is behind.
//
//go:embed testTools.json
var testToolsJSON []byte

type testTool struct {
	ID    string   `json:"id"`
	Name  string   `json:"name"`
	About string   `json:"about"`
	Ways  []way    `json:"ways"`
	Know  []string `json:"know"`
}

type way struct {
	Name    string `json:"name"`
	Checked string `json:"checked"`
	Steps   []struct {
		Do   string `json:"do"`
		File string `json:"file"`
		Code string `json:"code"`
	} `json:"steps"`
	Upload string `json:"upload"`
}

func testTools() []testTool {
	var tools []testTool
	if err := json.Unmarshal(testToolsJSON, &tools); err != nil {
		panic(err)
	}
	return tools
}

// printTools writes the list of tools, or the steps for one of them. key is the project the results go to.
func printTools(w io.Writer, name, key string) error {
	tools := testTools()
	if name == "" {
		fmt.Fprintln(w, "Trace takes the results of any tool that writes JUnit XML. The steps for:")
		fmt.Fprintln(w)
		for _, t := range tools {
			fmt.Fprintf(w, "  trace tools %-13s %s\n", t.ID, t.Name)
		}
		fmt.Fprintln(w)
		fmt.Fprintln(w, "Another tool? Make it write JUnit XML, then: trace upload KEY REPORT.xml")
		return nil
	}
	want := strings.ToLower(strings.Join(strings.Fields(name), ""))
	for _, t := range tools {
		if want != t.ID && want != strings.ToLower(strings.ReplaceAll(t.Name, " ", "")) {
			continue
		}
		fmt.Fprintf(w, "%s\n%s\n", t.Name, t.About)
		for _, way := range t.Ways {
			fmt.Fprintln(w)
			if way.Name != "" {
				fmt.Fprintf(w, "== %s ==\n\n", way.Name)
			}
			n := 0
			for _, s := range way.Steps {
				n++
				fmt.Fprintf(w, "%d. %s\n", n, s.Do)
				if s.File != "" {
					fmt.Fprintf(w, "   In %s:\n", s.File)
				}
				fmt.Fprintf(w, "\n     %s\n\n", s.Code)
			}
			fmt.Fprintf(w, "%d. Send the results to Trace. In CI, do this also when tests failed.\n\n     trace upload %s %s\n", n+1, key, way.Upload)
			if way.Checked != "" {
				fmt.Fprintf(w, "\n   Checked with %s.\n", way.Checked)
			} else {
				fmt.Fprintf(w, "\n   From the tool's documentation. Not run by us yet.\n")
			}
		}
		if len(t.Know) > 0 {
			fmt.Fprintln(w, "\nGood to know:")
			for _, k := range t.Know {
				fmt.Fprintf(w, "  - %s\n", k)
			}
		}
		return nil
	}
	var ids []string
	for _, t := range tools {
		ids = append(ids, t.ID)
	}
	return fmt.Errorf("no steps for %q. There are steps for: %s", name, strings.Join(ids, ", "))
}
