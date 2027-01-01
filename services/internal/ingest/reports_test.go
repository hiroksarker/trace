package ingest

import (
	"bytes"
	"mime/multipart"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/hiroksarker/trace/services/internal/junit"
)

func form(t *testing.T, files map[string]string, order ...string) (*bytes.Buffer, string) {
	t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	for _, name := range order {
		part, err := w.CreateFormFile("report", name)
		if err != nil {
			t.Fatal(err)
		}
		part.Write([]byte(files[name]))
	}
	w.Close()
	return &buf, w.FormDataContentType()
}

func TestReadReportsTakesOneReportOrAFormOfThem(t *testing.T) {
	one := `<testsuite><testcase classname="cart" name="adds"/></testsuite>`
	two := `<testsuite><testcase classname="cart" name="adds"><failure message="no"/></testcase><testcase classname="menu" name="lists"/></testsuite>`

	r := httptest.NewRequest("POST", "/v1/projects/SHOP/junit", strings.NewReader(one))
	r.Header.Set("Content-Type", "application/xml")
	cases, files, err := readReports(r, "")
	if err != nil || files != 1 || len(cases) != 1 {
		t.Fatalf("one report: %v, %d files, %+v", err, files, cases)
	}

	body, kind := form(t, map[string]string{"a.xml": one, "b.xml": two}, "a.xml", "b.xml")
	r = httptest.NewRequest("POST", "/v1/projects/SHOP/junit", body)
	r.Header.Set("Content-Type", kind)
	cases, files, err = readReports(r, "")
	if err != nil || files != 2 || len(cases) != 2 {
		t.Fatalf("two reports: %v, %d files, %+v", err, files, cases)
	}
	// The test that is in both files is one case, and the failure counts.
	if cases[0].Key != "cart > adds" || cases[0].Status != junit.Failed {
		t.Errorf("got %+v", cases[0])
	}

	// A file that is not a report is named.
	body, kind = form(t, map[string]string{"a.xml": one, "output.xml": "<robot/>"}, "a.xml", "output.xml")
	r = httptest.NewRequest("POST", "/v1/projects/SHOP/junit", body)
	r.Header.Set("Content-Type", kind)
	if _, _, err = readReports(r, ""); err == nil || !strings.HasPrefix(err.Error(), "output.xml: ") {
		t.Errorf("got %v", err)
	}
}

func TestReadReportsTellsFilesFromTheFolderTheTestsRanIn(t *testing.T) {
	mocha := `<testsuites><testsuite name="Root Suite"/><testsuite name="Shop" file="/builds/shop/cypress/e2e/menu.cy.js">
	  <testcase name="Shop lists pizzas" classname="lists pizzas"/></testsuite></testsuites>`
	r := httptest.NewRequest("POST", "/v1/projects/SHOP/junit", strings.NewReader(mocha))
	cases, _, err := readReports(r, "/builds/shop")
	if err != nil || len(cases) != 1 || cases[0].Key != "cypress/e2e/menu.cy.js > Shop lists pizzas" {
		t.Fatalf("%v %+v", err, cases)
	}
}

func TestCaseNumber(t *testing.T) {
	for _, c := range []struct {
		id, name string
		want     int
	}{
		{"SHOP-TC-4", "test_checkout", 4},
		{"", "SHOP-TC-12 pays by card", 12},
		{"", "pays by card [shop-tc-7]", 7},
		{"SHOP-TC-4", "SHOP-TC-9 the property wins", 4},
		{"", "SHOP-12 pays by card", 0},
		{"WEB-TC-4", "another project's case", 0},
		{"", "WORKSHOP-TC-4", 0},
	} {
		if got := caseNumber("SHOP", junit.Case{TestID: c.id, Name: c.name}); got != c.want {
			t.Errorf("%q %q: got %d, want %d", c.id, c.name, got, c.want)
		}
	}
}

func TestWorse(t *testing.T) {
	if !worse(junit.Failed, junit.Passed) || !worse(junit.Passed, junit.Skipped) || worse(junit.Passed, junit.Failed) || worse(junit.Passed, junit.Passed) {
		t.Error("failed is worse than passed, which is worse than skipped")
	}
}
