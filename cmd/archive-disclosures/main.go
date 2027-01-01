// Command archive-disclosures validates and appends manually reviewed local JSON.
package main

import (
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing/fstest"

	"github.com/RomaticDOG/fund/internal/service"
)

const lockName = ".archive-disclosures.lock"

type addition struct {
	name     string
	data     []byte
	evidence service.DisclosureEvidence
}

func main() {
	if err := run(os.Args[1:], os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string, out io.Writer) (err error) {
	f := flag.NewFlagSet("archive-disclosures", flag.ContinueOnError)
	candidates := f.String("candidates", "", "directory of manually verified JSON candidates")
	pdfs := f.String("pdf-dir", "", "directory of original <id>.v<revision>.pdf files")
	archive := f.String("archive", "", "existing archive directory")
	apply := f.Bool("apply", false, "append after validation (default: dry-run)")
	if err := f.Parse(args); err != nil {
		return err
	}
	if f.NArg() != 0 || *candidates == "" || *pdfs == "" || *archive == "" {
		return fmt.Errorf("usage: archive-disclosures -candidates DIR -pdf-dir DIR -archive DIR [-apply]")
	}
	var dirs []os.FileInfo
	for _, arg := range []*string{candidates, pdfs, archive} {
		path := *arg
		if strings.HasPrefix(filepath.ToSlash(path), "//") || strings.Contains(path, "://") {
			return fmt.Errorf("expected local directory: %s", path)
		}
		*arg = filepath.Clean(path)
		info, err := os.Lstat(*arg)
		if err != nil {
			return err
		}
		if !info.IsDir() || slices.ContainsFunc(dirs, func(d os.FileInfo) bool { return os.SameFile(d, info) }) {
			return fmt.Errorf("expected three distinct local directories, got %s", path)
		}
		dirs = append(dirs, info)
	}

	// Serialize writers before reading history, not just during publication.
	stage := filepath.Join(*archive, lockName)
	mode := "dry-run"
	if *apply {
		mode = "apply"
		if err := os.Mkdir(stage, 0700); err != nil {
			return fmt.Errorf("lock archive: %w", err)
		}
		defer func() { err = errors.Join(err, os.Remove(stage)) }()
	}
	batch, skipped, err := plan(*archive, *candidates, *pdfs)
	if err != nil {
		return err
	}
	if *apply {
		if err := publish(*archive, stage, batch); err != nil {
			return err
		}
	}
	fmt.Fprintf(out, "%s new=%d unchanged=%d\n", mode, len(batch), skipped)
	for _, item := range batch {
		fmt.Fprintln(out, item.name)
	}
	return nil
}

// Snapshot once: the bytes passed to the service are the bytes we publish.
func plan(archive, candidates, pdfs string) ([]addition, int, error) {
	files := fstest.MapFS{}
	var batch []addition
	skipped := 0
	for _, dir := range []string{archive, candidates} {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return nil, 0, err
		}
		if dir == candidates && len(entries) == 0 {
			return nil, 0, fmt.Errorf("empty candidate directory")
		}
		for _, entry := range entries {
			name := entry.Name()
			if !strings.HasSuffix(name, ".json") && dir == archive {
				continue
			}
			if !strings.HasSuffix(name, ".json") || !entry.Type().IsRegular() {
				return nil, 0, fmt.Errorf("expected regular JSON file: %s", name)
			}
			data, err := os.ReadFile(filepath.Join(dir, name))
			if err != nil {
				return nil, 0, err
			}
			if old := files[name]; old != nil {
				if !bytes.Equal(old.Data, data) {
					return nil, 0, fmt.Errorf("refusing to overwrite %s", name)
				}
				skipped++
				continue
			}
			files[name] = &fstest.MapFile{Data: data}
			if dir == candidates {
				var ev service.DisclosureEvidence
				if err := json.Unmarshal(data, &ev); err != nil {
					return nil, 0, fmt.Errorf("%s: %w", name, err)
				}
				if ev.Review != "verified" {
					return nil, 0, fmt.Errorf("%s: manual verification required", name)
				}
				batch = append(batch, addition{name, data, ev})
			}
		}
		// Validate history independently so a candidate cannot fill an old gap.
		if len(files) > 0 {
			if _, err := service.LoadDisclosureArchive(files); err != nil {
				return nil, 0, fmt.Errorf("%s: %w", dir, err)
			}
		}
	}
	// Publish v9 before v10, keeping each series contiguous even mid-batch.
	slices.SortStableFunc(batch, func(a, b addition) int { return cmp.Compare(a.evidence.Revision, b.evidence.Revision) })
	for _, item := range batch {
		path := filepath.Join(pdfs, strings.TrimSuffix(item.name, ".json")+".pdf")
		info, err := os.Lstat(path)
		if err != nil {
			return nil, 0, err
		}
		if !info.Mode().IsRegular() {
			return nil, 0, fmt.Errorf("expected regular PDF: %s", path)
		}
		if err := item.evidence.VerifyPDF(os.DirFS(pdfs)); err != nil {
			return nil, 0, err
		}
	}
	return batch, skipped, nil
}

// Hard-link fully written files without ever replacing a destination. Keep the
// staging links until commit so rollback can check file identity in reverse order.
func publish(dir, stage string, batch []addition) (err error) {
	committed := false
	for _, item := range batch {
		src := filepath.Join(stage, item.name)
		f, openErr := os.OpenFile(src, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
		if openErr != nil {
			return openErr
		}
		defer func() { err = errors.Join(err, os.Remove(src)) }()
		_, writeErr := f.Write(item.data)
		if err := errors.Join(writeErr, f.Close()); err != nil {
			return err
		}
	}
	for _, item := range batch {
		src, dst := filepath.Join(stage, item.name), filepath.Join(dir, item.name)
		if err := os.Link(src, dst); err != nil {
			return err
		}
		defer func() {
			if committed {
				return
			}
			a, e1 := os.Lstat(src)
			b, e2 := os.Lstat(dst)
			if e1 != nil || e2 != nil || !os.SameFile(a, b) {
				err = errors.Join(err, fmt.Errorf("cannot safely roll back %s", dst), e1, e2)
				return
			}
			err = errors.Join(err, os.Remove(dst))
		}()
	}
	committed = true
	return nil
}
