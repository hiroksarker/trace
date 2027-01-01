package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/hiroksarker/trace/services/internal/client"
	"github.com/hiroksarker/trace/services/internal/junit"
)

// reportFiles turns what was typed after `trace upload KEY` into the files to send. Each can be a file, a folder, or a
// pattern such as "reports/**/*.xml". Named is true for a file that was typed itself, which has to be a report; in a
// folder or a pattern, other files are only left out.
type reportFile struct {
	path  string
	named bool
}

func reportFiles(args []string) ([]reportFile, error) {
	var out []reportFile
	seen := map[string]bool{}
	add := func(path string, named bool) {
		if clean := filepath.Clean(path); !seen[clean] {
			seen[clean] = true
			out = append(out, reportFile{clean, named})
		}
	}
	for _, arg := range args {
		st, err := os.Stat(arg)
		switch {
		case err == nil && st.IsDir():
			found, err := under(arg, func(rel string) bool { return looksLikeReport(rel) })
			if err != nil {
				return nil, err
			}
			if len(found) == 0 {
				return nil, fmt.Errorf("no report files in %s (looked for .xml files, and WebdriverIO's junit-reporter.log)", arg)
			}
			for _, f := range found {
				add(f, false)
			}
		case err == nil:
			add(arg, true)
		case strings.ContainsAny(arg, "*?["):
			found, err := glob(arg)
			if err != nil {
				return nil, err
			}
			if len(found) == 0 {
				return nil, fmt.Errorf("no files match %s", arg)
			}
			for _, f := range found {
				add(f, false)
			}
		default:
			return nil, fmt.Errorf("%s is not there", arg)
		}
	}
	return out, nil
}

// looksLikeReport says whether a file in a folder is worth reading. WebdriverIO names its reports .log.
func looksLikeReport(name string) bool {
	name = strings.ToLower(name)
	return strings.HasSuffix(name, ".xml") || strings.HasSuffix(name, "junit-reporter.log")
}

// under lists the files below a folder that want says yes to, in order. Folders of code that is not the project's own
// are not looked into.
func under(dir string, want func(rel string) bool) ([]string, error) {
	var out []string
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if path != dir && (d.Name() == "node_modules" || d.Name() == ".git") {
				return filepath.SkipDir
			}
			return nil
		}
		rel, _ := filepath.Rel(dir, path)
		if want(filepath.ToSlash(rel)) {
			out = append(out, path)
		}
		return nil
	})
	sort.Strings(out)
	return out, err
}

// glob is filepath.Glob that also knows **, for any number of folders.
func glob(pattern string) ([]string, error) {
	slashed := filepath.ToSlash(pattern)
	i := strings.Index(slashed, "**")
	if i < 0 {
		found, err := filepath.Glob(pattern)
		sort.Strings(found)
		return found, err
	}
	base := strings.TrimSuffix(slashed[:i], "/")
	if base == "" && !strings.HasPrefix(slashed, "/") {
		base = "."
	}
	if strings.ContainsAny(base, "*?[") {
		return nil, fmt.Errorf("%s: put ** after the folder to start in, such as reports/**/*.xml", pattern)
	}
	rest := strings.TrimPrefix(slashed[i:], "**/")
	if _, err := os.Stat(filepath.FromSlash(base)); err != nil {
		return nil, nil
	}
	return under(filepath.FromSlash(base), func(rel string) bool { return matchDeep(rest, rel) })
}

// matchDeep matches a path against a pattern whose ** stands for any folders, none included.
func matchDeep(pattern, rel string) bool {
	if head, tail, ok := strings.Cut(pattern, "**/"); ok {
		parts := strings.Split(rel, "/")
		for i := 0; i < len(parts); i++ {
			before, after := strings.Join(parts[:i], "/"), strings.Join(parts[i:], "/")
			if (head == "" && before == "" || matchPath(strings.TrimSuffix(head, "/"), before)) && matchDeep(tail, after) {
				return true
			}
			if head == "" && matchDeep(tail, after) {
				return true
			}
		}
		return false
	}
	if !strings.Contains(pattern, "/") {
		// "**/*.xml" means a file of that name at any depth.
		return matchPath(pattern, rel[strings.LastIndex(rel, "/")+1:])
	}
	return matchPath(pattern, rel)
}

func matchPath(pattern, name string) bool {
	ok, err := filepath.Match(pattern, name)
	return err == nil && ok
}

// ciRun is what the CI system a command runs in says about the run, so nobody has to type it.
type ciRun struct {
	name   string // "GitHub Actions #812"
	commit string
}

// fromCI reads the variables that GitHub Actions, GitLab, Bitbucket, CircleCI and Jenkins set.
func fromCI(env func(string) string) ciRun {
	for _, ci := range []struct{ is, name, number, commit string }{
		{"GITHUB_ACTIONS", "GitHub Actions", "GITHUB_RUN_NUMBER", "GITHUB_SHA"},
		{"GITLAB_CI", "GitLab", "CI_PIPELINE_IID", "CI_COMMIT_SHA"},
		{"BITBUCKET_BUILD_NUMBER", "Bitbucket", "BITBUCKET_BUILD_NUMBER", "BITBUCKET_COMMIT"},
		{"CIRCLECI", "CircleCI", "CIRCLE_BUILD_NUM", "CIRCLE_SHA1"},
		{"JENKINS_URL", "Jenkins", "BUILD_NUMBER", "GIT_COMMIT"},
	} {
		if env(ci.is) == "" {
			continue
		}
		run := ciRun{name: ci.name, commit: env(ci.commit)}
		if n := env(ci.number); n != "" {
			run.name += " #" + n
		}
		return run
	}
	return ciRun{}
}

// upload sends the reports of one run. Files that are not JUnit XML are left out and named on stderr, unless one was
// typed itself.
func upload(ctx context.Context, c *client.Client, key string, paths []string, root, name, commit, release, items string, notes io.Writer) (any, error) {
	ci := fromCI(os.Getenv)
	if name == "" {
		name = ci.name
	}
	if commit == "" {
		commit = ci.commit
	}
	if root == "" {
		root, _ = os.Getwd()
	}
	q := url.Values{}
	for k, v := range map[string]string{"name": name, "commit": commit, "release": release, "items": items, "root": root} {
		if v != "" {
			q.Set(k, v)
		}
	}
	if len(paths) == 1 && paths[0] == "-" {
		return c.UploadJUnit(ctx, key, q, client.Report{Name: "report.xml", Body: os.Stdin})
	}
	files, err := reportFiles(paths)
	if err != nil {
		return nil, err
	}
	var reports []client.Report
	var left []string
	for _, f := range files {
		raw, err := os.ReadFile(f.path)
		if err != nil {
			return nil, err
		}
		var set junit.Set
		if _, err := set.Add(bytes.NewReader(raw)); err != nil {
			if f.named {
				return nil, fmt.Errorf("%s is not JUnit XML (%s). See `trace tools` for how each tool writes it", f.path, strings.TrimPrefix(err.Error(), "junit: "))
			}
			left = append(left, f.path)
			continue
		}
		reports = append(reports, client.Report{Name: f.path, Body: bytes.NewReader(raw)})
	}
	if len(left) > 0 {
		fmt.Fprintf(notes, "trace: left out %d file%s that %s not JUnit XML: %s\n", len(left), plural(len(left)), isAre(len(left)), strings.Join(left, ", "))
	}
	if len(reports) == 0 {
		return nil, errors.New("none of the files is JUnit XML. See `trace tools` for how each tool writes it")
	}
	if len(reports) > 1 {
		fmt.Fprintf(notes, "trace: %d report files, one run\n", len(reports))
	}
	return c.UploadJUnit(ctx, key, q, reports...)
}

func plural(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}

func isAre(n int) string {
	if n == 1 {
		return "is"
	}
	return "are"
}
