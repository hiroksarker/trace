// Package junit reads JUnit XML, the result format that Playwright, Cypress,
// WebdriverIO, pytest, JUnit, TestNG, Cucumber, Robot Framework, Jest, Go (via
// go-junit-report) and most CI tools can write. Selenium and Appium have no
// format of their own: the tool that runs them writes one of these.
//
// The tools agree on the elements and on little else, so this package also
// evens out what each of them does with names, files and tests that ran twice.
// testdata holds a report from each, as the tool wrote it.
package junit

import (
	"encoding/xml"
	"fmt"
	"io"
	"math"
	"path"
	"regexp"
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
	// OldKey is the key this test had before Trace knew its tool, when that
	// differs. A test case found under it is the same test.
	OldKey string
	// Retries counts the times the tool ran the test again after it failed.
	Retries int
	// Flaky says the test passed only when it was run again.
	Flaky bool
	// TestID is what the test's "test_id" property says, such as WEB-TC-4.
	TestID string
}

type xmlFailure struct {
	Message string `xml:"message,attr"`
	Type    string `xml:"type,attr"`
	Body    string `xml:",chardata"`
}

type xmlProp struct {
	Name  string `xml:"name,attr"`
	Value string `xml:"value,attr"`
}

type xmlCase struct {
	Name      string      `xml:"name,attr"`
	Classname string      `xml:"classname,attr"`
	Time      string      `xml:"time,attr"`
	File      string      `xml:"file,attr"`
	Failure   *xmlFailure `xml:"failure"`
	Error     *xmlFailure `xml:"error"`
	Skipped   *struct{}   `xml:"skipped"`
	// Maven, Gradle and Playwright keep the tries that failed beside the result.
	FlakyFailure []xmlFailure `xml:"flakyFailure"`
	FlakyError   []xmlFailure `xml:"flakyError"`
	RerunFailure []xmlFailure `xml:"rerunFailure"`
	RerunError   []xmlFailure `xml:"rerunError"`
	Props        []xmlProp    `xml:"properties>property"`
	SystemOut    string       `xml:"system-out"`
	SystemErr    string       `xml:"system-err"`
}

type xmlSuite struct {
	Name     string     `xml:"name,attr"`
	File     string     `xml:"file,attr"`
	Hostname string     `xml:"hostname,attr"`
	Props    []xmlProp  `xml:"properties>property"`
	Suites   []xmlSuite `xml:"testsuite"`
	Cases    []xmlCase  `xml:"testcase"`
}

// Set gathers the results of one run from any number of reports: a tool that
// writes a file for each spec, class or worker still makes one run.
type Set struct {
	// Root is the folder the tests ran in. A file a report names with its whole
	// path is told from there, so a test keeps its key on another computer.
	Root string

	out   []Case
	more  []extra
	index map[string]int
}

// extra is what merging needs to know about a result and a Case doesn't say.
type extra struct {
	where string // the browser or project, when a report names one
	tried string // why a try that the tool then skipped had failed
}

// Parse reads a <testsuites> or <testsuite> document, including nested suites.
// A test that is there twice counts once: see Add.
func Parse(r io.Reader) ([]Case, error) {
	var s Set
	if _, err := s.Add(r); err != nil {
		return nil, err
	}
	return s.Cases(), nil
}

// Cases returns what was added, in the order the tests first appeared.
func (s *Set) Cases() []Case { return s.out }

// Add reads one report into the set and says how many results it held.
//
// A test can be in a run more than once: in two browsers, with several rows of
// data under one name, or tried again. It stays one case with the worst of its
// results, so a failure in one browser isn't hidden by a pass in another.
func (s *Set) Add(r io.Reader) (int, error) {
	var root struct {
		XMLName xml.Name
		xmlSuite
	}
	if err := xml.NewDecoder(r).Decode(&root); err != nil {
		return 0, fmt.Errorf("junit: %w", err)
	}
	if root.XMLName.Local != "testsuites" && root.XMLName.Local != "testsuite" {
		return 0, fmt.Errorf("junit: root element is <%s>, want <testsuites> or <testsuite>", root.XMLName.Local)
	}
	if s.index == nil {
		s.index = map[string]int{}
	}
	d := doc{root: s.Root, mocha: isMocha(root.xmlSuite), file: firstFile(root.xmlSuite)}
	n := 0
	var walk func(x xmlSuite)
	walk = func(x xmlSuite) {
		for _, c := range x.Cases {
			tc, e := d.convert(x, c)
			n++
			if i, seen := s.index[tc.Key]; seen {
				s.out[i], s.more[i] = merge(s.out[i], s.more[i], tc, e)
				continue
			}
			s.index[tc.Key] = len(s.out)
			s.out = append(s.out, tc)
			s.more = append(s.more, e)
		}
		for _, child := range x.Suites {
			walk(child)
		}
	}
	walk(root.xmlSuite)
	return n, nil
}

// doc is what holds for every test of one report.
type doc struct {
	root  string
	mocha bool   // written by Mocha's reporter, which is also Cypress's
	file  string // the spec file, where the report names one only once
}

// isMocha tells Mocha's reporter by the empty suite it always writes first.
func isMocha(root xmlSuite) bool {
	for _, x := range root.Suites {
		if x.Name == "Root Suite" {
			return true
		}
	}
	return false
}

func firstFile(x xmlSuite) string {
	if x.File != "" {
		return x.File
	}
	for _, child := range x.Suites {
		if f := firstFile(child); f != "" {
			return f
		}
	}
	return ""
}

func prop(props []xmlProp, name string) string {
	for _, p := range props {
		if strings.EqualFold(p.Name, name) {
			return strings.TrimSpace(p.Value)
		}
	}
	return ""
}

var drive = regexp.MustCompile(`^[A-Za-z]:/`)

// relative tells a file from the folder the tests ran in. A whole path from
// somewhere else keeps only its name, which is the same on every computer.
func relative(file, root string) string {
	f := strings.ReplaceAll(strings.TrimSpace(file), `\`, "/")
	f = strings.TrimPrefix(f, "file://")
	root = strings.TrimRight(strings.ReplaceAll(root, `\`, "/"), "/")
	if root != "" && strings.HasPrefix(f, root+"/") {
		f = f[len(root)+1:]
	}
	f = strings.TrimPrefix(f, "./")
	if strings.HasPrefix(f, "/") || drive.MatchString(f) {
		return path.Base(f)
	}
	return f
}

func (d doc) convert(x xmlSuite, c xmlCase) (Case, extra) {
	name := strings.TrimSpace(c.Name)
	cls := strings.TrimSpace(c.Classname)
	key := name
	if cls != "" {
		key = cls + " > " + name
	}
	tc := Case{Key: key, Name: name, Status: Passed, DurationMs: seconds(c.Time), TestID: prop(c.Props, "test_id")}
	e := extra{where: strings.TrimSpace(x.Hostname)}

	switch {
	case prop(x.Props, "specId") != "" && prop(x.Props, "capabilities") != "":
		// WebdriverIO puts the browser and its version in the classname, so the
		// key would change with every new Chrome. The spec file doesn't.
		file := c.File
		if file == "" {
			file = prop(x.Props, "file")
		}
		suite := prop(x.Props, "suiteName")
		if suite == "" {
			suite = strings.TrimSpace(x.Name)
		}
		if f := relative(file, d.root); f != "" {
			tc.Key, tc.OldKey = f+" > "+suite+" › "+name, key
		}
		e.where = prop(x.Props, "capabilities")
	case d.mocha && cls != "" && cls != name:
		// Mocha writes the whole title in one of the two and the test's own words
		// in the other, so two spec files with the same titles look like one test.
		full := name
		if strings.HasSuffix(cls, " "+name) {
			full = cls
		}
		file := x.File
		if file == "" {
			file = d.file
		}
		if f := relative(file, d.root); f != "" && (strings.HasSuffix(full, " "+name) || strings.HasSuffix(full, " "+cls)) {
			tc.Key, tc.OldKey, tc.Name = f+" > "+full, key, full
		}
	}

	flaky := append(append([]xmlFailure{}, c.FlakyFailure...), c.FlakyError...)
	rerun := append(append([]xmlFailure{}, c.RerunFailure...), c.RerunError...)
	switch {
	case c.Failure != nil:
		tc.Status, tc.Message = Failed, message(c.Failure, c.SystemOut)
		tc.Retries = len(rerun)
	case c.Error != nil:
		tc.Status, tc.Message = Failed, message(c.Error, c.SystemOut)
		tc.Retries = len(rerun)
	case c.Skipped != nil:
		tc.Status = Skipped
		// WebdriverIO writes a try that failed as skipped, with the error beside it.
		e.tried = firstLine(c.SystemErr)
	case len(flaky) > 0:
		tc.Flaky, tc.Retries = true, len(flaky)
		tc.Message = again(message(&flaky[0], ""))
	}
	return tc, e
}

func again(first string) string {
	if first == "" {
		return "Passed when it was run again."
	}
	return clip("Passed when it was run again. The first time: " + first)
}

var rank = map[Status]int{Skipped: 0, Passed: 1, Failed: 2}

// merge makes one result of two for the same test.
func merge(a Case, ae extra, b Case, be extra) (Case, extra) {
	out, oe := a, ae
	out.DurationMs += b.DurationMs
	out.Retries += b.Retries
	if out.TestID == "" {
		out.TestID = b.TestID
	}
	if out.OldKey == "" {
		out.OldKey = b.OldKey
	}
	switch {
	case a.Status == Skipped && ae.tried != "" && b.Status == Passed:
		out.Status, out.Flaky, out.Message = Passed, true, again(ae.tried)
		out.Retries++
		oe.tried = ""
	case a.Status == Failed && b.Status == Failed:
		if ae.where != be.where && b.Message != "" {
			out.Message = clip(named(ae.where, a.Message) + "\n" + named(be.where, b.Message))
			oe.where = ""
		}
	case rank[b.Status] > rank[a.Status]:
		out.Status, out.Message = b.Status, b.Message
		if b.Status == Failed && ae.where != be.where {
			out.Message = named(be.where, b.Message)
		}
		oe.where, oe.tried = be.where, be.tried
	case a.Status == Failed && ae.where != be.where:
		out.Message = named(ae.where, a.Message)
		oe.where = ""
	}
	out.Flaky = out.Status == Passed && (out.Flaky || b.Flaky)
	if out.Status == Passed && out.Message == "" {
		out.Message = b.Message
	}
	return out, oe
}

// named says which browser or project a failure is from, once.
func named(where, msg string) string {
	if where == "" || strings.HasPrefix(msg, where+": ") {
		return msg
	}
	return where + ": " + msg
}

var stepWentWrong = regexp.MustCompile(`\.{2,}(failed|undefined|pending|ambiguous)\s*$`)

// message is what a failure says. Cucumber says nothing there for a step that
// has no code yet, and writes its steps as the test's output instead.
func message(f *xmlFailure, out string) string {
	msg := strings.TrimSpace(f.Message)
	if msg == "" {
		msg = strings.TrimSpace(f.Body)
	}
	if msg == "" {
		for _, line := range strings.Split(out, "\n") {
			if m := stepWentWrong.FindStringSubmatch(line); m != nil {
				step := strings.TrimRight(strings.TrimSpace(stepWentWrong.ReplaceAllString(line, "")), ".")
				msg = "Step " + m[1] + ": " + step
				break
			}
		}
	}
	return clip(msg)
}

func clip(msg string) string {
	if len(msg) > 4000 {
		msg = msg[:4000]
	}
	return msg
}

func firstLine(s string) string {
	for _, line := range strings.Split(s, "\n") {
		if line = strings.TrimSpace(line); line != "" {
			return clip(line)
		}
	}
	return ""
}

func seconds(s string) int {
	f, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil || f < 0 {
		return 0
	}
	return int(math.Round(f * 1000))
}
