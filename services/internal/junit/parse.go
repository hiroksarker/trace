// Package junit reads JUnit XML, the result format that Playwright, Cypress,
// pytest, Jest, Go (via go-junit-report) and most CI tools can write.
package junit

import (
	"encoding/xml"
	"fmt"
	"io"
	"math"
	"strconv"
	"strings"
)

// Status is the outcome of one test, using Trace's result statuses.
type Status string

const (
	Passed  Status = "passed"
	Failed  Status = "failed"
	Skipped Status = "skipped"
)

// Case is one test result from a report.
type Case struct {
	// Key identifies the test across runs: "classname > name", or just the
	// name when there is no classname. It maps to a test case's automation key.
	Key        string
	Name       string
	Status     Status
	DurationMs int
	Message    string
}

type xmlFailure struct {
	Message string `xml:"message,attr"`
	Type    string `xml:"type,attr"`
	Body    string `xml:",chardata"`
}

type xmlCase struct {
	Name      string      `xml:"name,attr"`
	Classname string      `xml:"classname,attr"`
	Time      string      `xml:"time,attr"`
	Failure   *xmlFailure `xml:"failure"`
	Error     *xmlFailure `xml:"error"`
	Skipped   *struct{}   `xml:"skipped"`
}

type xmlSuite struct {
	Suites []xmlSuite `xml:"testsuite"`
	Cases  []xmlCase  `xml:"testcase"`
}

// Parse reads a <testsuites> or <testsuite> document, including nested suites.
// When the same key appears twice (a retried test), the last result wins.
func Parse(r io.Reader) ([]Case, error) {
	var root struct {
		XMLName xml.Name
		xmlSuite
	}
	if err := xml.NewDecoder(r).Decode(&root); err != nil {
		return nil, fmt.Errorf("junit: %w", err)
	}
	if root.XMLName.Local != "testsuites" && root.XMLName.Local != "testsuite" {
		return nil, fmt.Errorf("junit: root element is <%s>, want <testsuites> or <testsuite>", root.XMLName.Local)
	}

	var out []Case
	index := map[string]int{}
	var walk func(s xmlSuite)
	walk = func(s xmlSuite) {
		for _, c := range s.Cases {
			tc := convert(c)
			if i, seen := index[tc.Key]; seen {
				out[i] = tc
				continue
			}
			index[tc.Key] = len(out)
			out = append(out, tc)
		}
		for _, child := range s.Suites {
			walk(child)
		}
	}
	walk(root.xmlSuite)
	return out, nil
}

func convert(c xmlCase) Case {
	name := strings.TrimSpace(c.Name)
	key := name
	if cls := strings.TrimSpace(c.Classname); cls != "" {
		key = cls + " > " + name
	}
	tc := Case{Key: key, Name: name, Status: Passed, DurationMs: seconds(c.Time)}
	switch {
	case c.Failure != nil:
		tc.Status, tc.Message = Failed, message(c.Failure)
	case c.Error != nil:
		tc.Status, tc.Message = Failed, message(c.Error)
	case c.Skipped != nil:
		tc.Status = Skipped
	}
	return tc
}

func message(f *xmlFailure) string {
	msg := strings.TrimSpace(f.Message)
	if msg == "" {
		msg = strings.TrimSpace(f.Body)
	}
	if len(msg) > 4000 {
		msg = msg[:4000]
	}
	return msg
}

func seconds(s string) int {
	f, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil || f < 0 {
		return 0
	}
	return int(math.Round(f * 1000))
}
