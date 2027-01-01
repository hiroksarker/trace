package junit

import (
	"strings"
	"testing"
)

const report = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="checkout">
    <testcase classname="checkout.spec.ts" name="pays by card" time="1.25"/>
    <testcase classname="checkout.spec.ts" name="rejects expired card" time="0.5">
      <failure message="expected 402, got 200" type="AssertionError">stack...</failure>
    </testcase>
    <testsuite name="nested">
      <testcase classname="cart" name="empty cart" time="0.01"><skipped/></testcase>
      <testcase name="crashes"><error>panic: nil map</error></testcase>
    </testsuite>
  </testsuite>
</testsuites>`

func TestParse(t *testing.T) {
	cases, err := Parse(strings.NewReader(report))
	if err != nil {
		t.Fatal(err)
	}
	want := []Case{
		{Key: "checkout.spec.ts > pays by card", Name: "pays by card", Status: Passed, DurationMs: 1250},
		{Key: "checkout.spec.ts > rejects expired card", Name: "rejects expired card", Status: Failed, DurationMs: 500, Message: "expected 402, got 200"},
		{Key: "cart > empty cart", Name: "empty cart", Status: Skipped, DurationMs: 10},
		{Key: "crashes", Name: "crashes", Status: Failed, Message: "panic: nil map"},
	}
	if len(cases) != len(want) {
		t.Fatalf("got %d cases, want %d: %+v", len(cases), len(want), cases)
	}
	for i := range want {
		if cases[i] != want[i] {
			t.Errorf("case %d:\n got  %+v\n want %+v", i, cases[i], want[i])
		}
	}
}

func TestParseSingleSuite(t *testing.T) {
	doc := `<testsuite><testcase name="alone" time="2"/></testsuite>`
	cases, err := Parse(strings.NewReader(doc))
	if err != nil {
		t.Fatal(err)
	}
	if len(cases) != 1 || cases[0].Status != Passed || cases[0].DurationMs != 2000 {
		t.Fatalf("got %+v", cases)
	}
}

// A name that is there twice can be two rows of data or two browsers as well as a
// second try, so a pass must not hide a failure.
func TestParseKeepsTheWorstOfTwoResults(t *testing.T) {
	for _, doc := range []string{
		`<testsuite><testcase name="twice"><failure message="timeout"/></testcase><testcase name="twice" time="1"/></testsuite>`,
		`<testsuite><testcase name="twice" time="1"/><testcase name="twice"><failure message="timeout"/></testcase></testsuite>`,
		`<testsuite><testcase name="twice"><skipped/></testcase><testcase name="twice"><error message="timeout"/></testcase></testsuite>`,
	} {
		cases, err := Parse(strings.NewReader(doc))
		if err != nil {
			t.Fatal(err)
		}
		if len(cases) != 1 || cases[0].Status != Failed || cases[0].Message != "timeout" {
			t.Fatalf("want one failed case, got %+v", cases)
		}
	}
	cases, _ := Parse(strings.NewReader(`<testsuite><testcase name="twice"><skipped/></testcase><testcase name="twice"/></testsuite>`))
	if len(cases) != 1 || cases[0].Status != Passed || cases[0].Flaky {
		t.Fatalf("a skip and a pass is a pass, got %+v", cases)
	}
}

func TestParseRejectsOtherXML(t *testing.T) {
	if _, err := Parse(strings.NewReader(`<html></html>`)); err == nil {
		t.Fatal("expected an error for a non-JUnit document")
	}
}
