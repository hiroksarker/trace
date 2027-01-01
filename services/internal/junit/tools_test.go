package junit

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// read adds every file of some folders of testdata to one set, as one upload does, and says which it could not read.
func read(t *testing.T, root string, globs ...string) ([]Case, []string) {
	t.Helper()
	s := Set{Root: root}
	var not []string
	for _, g := range globs {
		files, err := filepath.Glob(filepath.Join("testdata", g))
		if err != nil || len(files) == 0 {
			t.Fatalf("no files for %s", g)
		}
		sort.Strings(files)
		for _, f := range files {
			r, err := os.Open(f)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.Add(r); err != nil {
				not = append(not, filepath.Base(f))
			}
			r.Close()
		}
	}
	return s.Cases(), not
}

func find(t *testing.T, cases []Case, key string) Case {
	t.Helper()
	for _, c := range cases {
		if c.Key == key {
			return c
		}
	}
	var keys []string
	for _, c := range cases {
		keys = append(keys, c.Key)
	}
	t.Fatalf("no case %q among:\n  %s", key, strings.Join(keys, "\n  "))
	return Case{}
}

// Every report in testdata was written by the tool itself, run against a made-up pizza shop. One change was made by
// hand: the list of the computer's own settings that Maven writes was taken out, and nothing else. What each tool ran,
// and so what is true, is in testdata/README.md.
func TestReportsOfEveryTool(t *testing.T) {
	tools := []struct {
		name                                  string
		root                                  string
		files                                 []string
		total, passed, failed, skipped, flaky int
	}{
		// Two browsers: 16 results for 8 tests.
		{"Playwright", "", []string{"playwright/default.xml"}, 8, 6, 1, 1, 0},
		{"Playwright, a case for each browser", "", []string{"playwright/with-project.xml"}, 16, 12, 2, 2, 0},
		{"Playwright with includeRetries", "", []string{"playwright/retries.xml"}, 8, 6, 1, 1, 1},
		// Mocha's reporter, which is Cypress's, leaves skipped tests out unless it is told includePending.
		{"Cypress's reporter", "/tmp/fixtures-js/cypress", []string{"cypress/default/*.xml"}, 7, 6, 1, 0, 0},
		{"Cypress's reporter, names the other way round", "/tmp/fixtures-js/cypress", []string{"cypress/switched/*.xml"}, 7, 6, 1, 0, 0},
		{"WebdriverIO", "", []string{"webdriverio/*.log"}, 8, 6, 1, 1, 1},
		{"Appium through WebdriverIO", "", []string{"appium/*.xml"}, 8, 6, 1, 1, 1},
		{"pytest", "", []string{"pytest/xunit2.xml"}, 14, 9, 3, 2, 0},
		{"pytest, xunit1", "", []string{"pytest/xunit1.xml"}, 14, 9, 3, 2, 0},
		// 17 elements for 14 tests: each try is there again.
		{"pytest with pytest-rerunfailures", "", []string{"pytest/reruns.xml"}, 14, 10, 2, 2, 0},
		{"Selenium with pytest", "", []string{"selenium-pytest/junit.xml"}, 10, 7, 2, 1, 0},
		{"JUnit 5 with Maven", "", []string{"junit5-maven/*.xml"}, 12, 9, 2, 1, 1},
		{"Selenium with JUnit 5", "", []string{"selenium-junit5/*.xml"}, 7, 4, 2, 1, 0},
		{"TestNG with Maven", "", []string{"testng/TEST-TestSuite.xml"}, 12, 8, 2, 2, 0},
		{"Robot Framework", "", []string{"robotframework/xunit.xml"}, 8, 6, 1, 1, 0},
		// Two feature files are both named "Pizza shop" and both have "Loads the page": one case.
		{"Cucumber for JavaScript", "", []string{"cucumber-js/junit.xml"}, 10, 6, 3, 1, 0},
		{"Cucumber for Java", "", []string{"cucumber-jvm/cucumber-junit.xml"}, 8, 6, 2, 0, 0},
	}
	for _, tool := range tools {
		t.Run(tool.name, func(t *testing.T) {
			cases, not := read(t, tool.root, tool.files...)
			if len(not) > 0 {
				t.Fatalf("could not read %v", not)
			}
			got := map[Status]int{}
			flaky := 0
			keys := map[string]bool{}
			for _, c := range cases {
				got[c.Status]++
				if c.Flaky {
					flaky++
				}
				if keys[c.Key] {
					t.Errorf("%q is there twice", c.Key)
				}
				keys[c.Key] = true
				if c.Status == Failed && c.Message == "" {
					t.Errorf("%q failed and doesn't say why", c.Key)
				}
			}
			if len(cases) != tool.total || got[Passed] != tool.passed || got[Failed] != tool.failed || got[Skipped] != tool.skipped || flaky != tool.flaky {
				t.Errorf("got %d tests: %d passed, %d failed, %d skipped, %d flaky\nwant %d tests: %d passed, %d failed, %d skipped, %d flaky",
					len(cases), got[Passed], got[Failed], got[Skipped], flaky, tool.total, tool.passed, tool.failed, tool.skipped, tool.flaky)
			}
		})
	}
}

func TestPlaywrightInTwoBrowsersIsOneCaseThatSaysWhichFailed(t *testing.T) {
	cases, _ := read(t, "", "playwright/default.xml")
	c := find(t, cases, "menu.spec.js > Pizza shop › shows the cart total")
	if c.Status != Failed || !strings.HasPrefix(c.Message, "chromium: ") || !strings.Contains(c.Message, "\nmobile: ") {
		t.Errorf("got %+v", c)
	}
	// The same words in another spec file are another test.
	find(t, cases, "checkout.spec.js > Pizza shop › loads the page")
	find(t, cases, "menu.spec.js > Pizza shop › loads the page")
}

func TestFlakyTestsPassAndSayWhatWentWrongFirst(t *testing.T) {
	for key, files := range map[string]string{
		"checkout.spec.js > Pizza shop › cart button shows the count":      "playwright/retries.xml",
		"com.pizzashop.cart.CartTest > flakyDeliveryEstimate":              "junit5-maven/*.xml",
		"test/checkout.spec.js > Pizza shop › cart button shows the count": "webdriverio/*.log",
	} {
		cases, _ := read(t, "", files)
		c := find(t, cases, key)
		if c.Status != Passed || !c.Flaky || c.Retries < 1 || !strings.HasPrefix(c.Message, "Passed when it was run again. The first time: ") {
			t.Errorf("%s: got %+v", files, c)
		}
	}
	// A test that failed every time is failed, and counts its tries.
	cases, _ := read(t, "", "junit5-maven/*.xml")
	if c := find(t, cases, "com.pizzashop.cart.CartTest > discountApplied"); c.Status != Failed || c.Flaky || c.Retries != 1 {
		t.Errorf("got %+v", c)
	}
}

func TestCypressKeysHoldTheSpecFile(t *testing.T) {
	// The same tests, written with the names either way round, are the same cases.
	a, _ := read(t, "/tmp/fixtures-js/cypress", "cypress/default/*.xml")
	b, _ := read(t, "/tmp/fixtures-js/cypress", "cypress/switched/*.xml")
	for _, c := range a {
		if find(t, b, c.Key).Status != c.Status {
			t.Errorf("%q differs", c.Key)
		}
	}
	// Both spec files have "Pizza shop loads the page".
	one := find(t, a, "test/menu.spec.js > Pizza shop loads the page")
	two := find(t, a, "test/checkout.spec.js > Pizza shop loads the page")
	if one.OldKey != "loads the page > Pizza shop loads the page" || two.OldKey != one.OldKey {
		t.Errorf("old keys %q and %q", one.OldKey, two.OldKey)
	}
	if one.Name != "Pizza shop loads the page" {
		t.Errorf("name %q", one.Name)
	}
	// Without the folder the tests ran in, a whole path keeps its name only.
	c, _ := read(t, "", "cypress/default/*.xml")
	find(t, c, "menu.spec.js > Pizza shop cart shows the cart total")
}

func TestWebdriverIOKeysLeaveTheBrowserOut(t *testing.T) {
	cases, _ := read(t, "", "webdriverio/*.log")
	for _, c := range cases {
		if strings.Contains(c.Key, "chrome") || !strings.Contains(c.OldKey, "chrome.159") {
			t.Errorf("key %q, old key %q", c.Key, c.OldKey)
		}
	}
}

func TestPytestNamesItsTestCase(t *testing.T) {
	cases, _ := read(t, "", "pytest/xunit2.xml")
	if c := find(t, cases, "tests.test_cart > test_checkout_recorded"); c.TestID != "SHOP-TC-4" {
		t.Errorf("got %+v", c)
	}
	// A test that passed and whose clean-up failed is one failed test.
	if c := find(t, cases, "tests.test_cart > test_bake_pizza"); c.Status != Failed || !strings.Contains(c.Message, "teardown") {
		t.Errorf("got %+v", c)
	}
}

func TestCucumberSaysWhichStepHasNoCode(t *testing.T) {
	cases, _ := read(t, "", "cucumber-js/junit.xml")
	if c := find(t, cases, "Pizza shop > Applies a coupon code"); c.Message != `Step undefined: When I enter the coupon code "PIZZA10"` {
		t.Errorf("got %q", c.Message)
	}
	if c := find(t, cases, "Pizza shop > Gift wrapping"); c.Message != "Step pending: When I ask for gift wrapping" {
		t.Errorf("got %q", c.Message)
	}
}

func TestOtherFormatsInTheSameFolderAreNotRead(t *testing.T) {
	_, not := read(t, "", "robotframework/*.xml", "testng/*.xml")
	sort.Strings(not)
	if strings.Join(not, " ") != "output.xml testng-results.xml" {
		t.Errorf("not read: %v", not)
	}
}

func TestTestNGRowsOfDataUnderOneNameKeepAFailure(t *testing.T) {
	cases, _ := read(t, "", "testng/junitreports/*.xml")
	if c := find(t, cases, "com.pizzashop.menu.MenuTest > pricePerPizza"); c.Status != Passed {
		t.Errorf("got %+v", c)
	}
	if c := find(t, cases, "com.pizzashop.cart.CartTest > discountApplied"); c.Status != Failed {
		t.Errorf("got %+v", c)
	}
}
