package main

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const original = "%PDF-1.7\nreview fixture\n%%EOF\n"

func notice(id string, rev int, code string) string {
	return fmt.Sprintf(`{"id":%q,"revision":%d,"sha256":"%x","review":"verified",
"url":"https://www.99fund.com/doc.pdf","pages":"1","published_on":"2026-01-01",
"recorded_at":"2026-01-%02dT15:00:00+08:00","name":"Notice","portfolio":%q,
"shares":[%q],"valid_from":"2026-01-01"}`, id, rev, sha256.Sum256([]byte(original)), rev, code, code)
}

type dirs struct{ candidates, pdf, archive string }

func (d dirs) args(extra ...string) []string {
	return append([]string{"-candidates", d.candidates, "-pdf-dir", d.pdf, "-archive", d.archive}, extra...)
}

func write(t *testing.T, dir, name, data string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
}

// Check both exact bytes and the absence of lock/staging leftovers.
func checkDir(t *testing.T, dir string, want map[string]string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != len(want) {
		t.Fatalf("unexpected entries: %v, %v", entries, err)
	}
	for name, contents := range want {
		got, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil || string(got) != contents {
			t.Fatalf("%s changed or missing: %v", name, err)
		}
	}
}

func TestDryRunApplyReplay(t *testing.T) {
	d := dirs{t.TempDir(), t.TempDir(), t.TempDir()}
	old := strings.Replace(notice("a", 1, "000001"), "verified", "pending", 1)
	want := map[string]string{"a.v1.json": old}
	write(t, d.archive, "a.v1.json", old)
	for _, v := range []int{3, 2} {
		base := fmt.Sprintf("a.v%d", v)
		write(t, d.candidates, base+".json", notice("a", v, "000001"))
		write(t, d.pdf, base+".pdf", original)
	}
	var out bytes.Buffer
	if err := run(d.args(), &out); err != nil || !strings.Contains(out.String(), "dry-run") || !strings.Contains(out.String(), "a.v2.json") {
		t.Fatalf("%v: %s", err, &out)
	}
	checkDir(t, d.archive, want)
	if err := run(d.args("-apply"), io.Discard); err != nil {
		t.Fatal(err)
	}
	want["a.v2.json"], want["a.v3.json"] = notice("a", 2, "000001"), notice("a", 3, "000001")
	checkDir(t, d.archive, want)
	d.pdf = t.TempDir() // unchanged revisions need no originals
	out.Reset()
	if err := run(d.args("-apply"), &out); err != nil || !strings.Contains(out.String(), "new=0") {
		t.Fatalf("replay: %v: %s", err, &out)
	}
	checkDir(t, d.archive, want)
}

func TestRejectWholeBatch(t *testing.T) {
	v1, v2 := notice("b", 1, "000002"), notice("b", 2, "000002")
	for _, tc := range []struct{ label, history, name, data, pdf string }{
		{"overwrite", v1, "b.v1", v1 + "\n", original},
		{"backfill damaged history", v2, "b.v1", v1, original},
		{"gap", v1, "b.v3", notice("b", 3, "000002"), original},
		{"backdated", v1, "b.v2", strings.Replace(v2, "01-02T", "01-01T", 1), original},
		{"identity", v1, "b.v2", notice("b", 2, "000003"), original},
		{"overlap", v1, "c.v1", notice("c", 1, "000002"), original},
		{"pending", v1, "b.v2", strings.Replace(v2, "verified", "pending", 1), original},
		{"filename", v1, "c.v2", v2, original},
		{"unexpected field", v1, "b.v2", strings.Replace(v2, "{", `{"extra":true,`, 1), original},
		{"tampered PDF", v1, "b.v2", v2, original + "!"},
		{"missing PDF", v1, "b.v2", v2, ""},
	} {
		t.Run(tc.label, func(t *testing.T) {
			d := dirs{t.TempDir(), t.TempDir(), t.TempDir()}
			hist := "b.v1.json"
			if tc.history == v2 {
				hist = "b.v2.json"
			}
			write(t, d.archive, hist, tc.history)
			write(t, d.candidates, "a.v1.json", notice("a", 1, "000001"))
			write(t, d.pdf, "a.v1.pdf", original)
			write(t, d.candidates, tc.name+".json", tc.data)
			if tc.pdf != "" {
				write(t, d.pdf, tc.name+".pdf", tc.pdf)
			}
			for _, args := range [][]string{d.args(), d.args("-apply")} {
				if run(args, io.Discard) == nil {
					t.Fatal("accepted invalid batch")
				}
				checkDir(t, d.archive, map[string]string{hist: tc.history})
			}
		})
	}
}

func TestRequireDirectoriesAndExclusiveWriter(t *testing.T) {
	d := dirs{t.TempDir(), t.TempDir(), t.TempDir()}
	if run(d.args(), io.Discard) == nil {
		t.Fatal("accepted empty batch")
	}
	write(t, d.candidates, "a.v1.json", notice("a", 1, "000001"))
	write(t, d.pdf, "a.v1.pdf", original)
	for _, args := range [][]string{nil, d.args("unexpected"), d.args("-archive", d.candidates), d.args("-archive", filepath.Join(d.archive, "missing"))} {
		if run(args, io.Discard) == nil {
			t.Fatalf("accepted %v", args)
		}
	}
	if err := run(d.args(), io.Discard); err != nil {
		t.Fatal(err)
	}
	lock := filepath.Join(d.archive, lockName)
	if err := os.Mkdir(lock, 0700); err != nil {
		t.Fatal(err)
	}
	if run(d.args("-apply"), io.Discard) == nil {
		t.Fatal("ignored another writer")
	}
	if err := os.Remove(lock); err != nil {
		t.Fatal(err)
	}
	checkDir(t, d.archive, nil)
}

func TestPublishCollisionRollsBackOnlyOwnFiles(t *testing.T) {
	dir := t.TempDir()
	stage := t.TempDir()
	write(t, dir, "b.v1.json", "other writer")
	batch := []addition{{name: "a.v1.json", data: []byte("first")}, {name: "b.v1.json", data: []byte("second")}}
	if err := publish(dir, stage, batch); !errors.Is(err, os.ErrExist) {
		t.Fatalf("expected exclusive creation failure, got %v", err)
	}
	checkDir(t, dir, map[string]string{"b.v1.json": "other writer"})
	checkDir(t, stage, nil)
}

func TestRejectLinkedOriginal(t *testing.T) {
	d := dirs{t.TempDir(), t.TempDir(), t.TempDir()}
	write(t, d.candidates, "a.v1.json", notice("a", 1, "000001"))
	write(t, d.pdf, "other.pdf", original)
	if err := os.Symlink(filepath.Join(d.pdf, "other.pdf"), filepath.Join(d.pdf, "a.v1.pdf")); err != nil {
		t.Skip(err)
	}
	if run(d.args("-apply"), io.Discard) == nil {
		t.Fatal("followed a symlink")
	}
	checkDir(t, d.archive, nil)
}
