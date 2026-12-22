// Command lensa is the Lensa game server.
//
//	lensa serve                         run the API and map page (default)
//	lensa migrate                       apply DB migrations
//	lensa seed -london                  load Greater London POIs (downloads once, then uses data/london.csv)
//	lensa seed -london -refresh         download London again and rewrite data/london.csv
//	lensa seed -lat 51.5074 -lon -0.1278 -radius 2000
//	lensa seed -file fixtures/sample-overpass.json
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/shingrus/lensa/server/internal/api"
	"github.com/shingrus/lensa/server/internal/auth"
	"github.com/shingrus/lensa/server/internal/db"
	"github.com/shingrus/lensa/server/internal/osm"
	"github.com/shingrus/lensa/server/web"
)

func main() {
	loadDotEnv(".env")
	cmd := "serve"
	args := os.Args[1:]
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		cmd, args = args[0], args[1:]
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var err error
	switch cmd {
	case "serve":
		err = serve(ctx)
	case "migrate":
		err = withDB(ctx, func(*api.Server) error { return nil })
	case "seed":
		err = seed(ctx, args)
	default:
		err = fmt.Errorf("unknown command %q (serve | migrate | seed)", cmd)
	}
	if err != nil {
		slog.Error(err.Error())
		os.Exit(1)
	}
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// loadDotEnv sets KEY=VALUE lines from a .env file without overriding the real environment.
func loadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		k, v, ok := strings.Cut(line, "=")
		if !ok || strings.HasPrefix(line, "#") {
			continue
		}
		if _, set := os.LookupEnv(strings.TrimSpace(k)); !set {
			os.Setenv(strings.TrimSpace(k), strings.Trim(strings.TrimSpace(v), `"'`))
		}
	}
}

func withDB(ctx context.Context, fn func(*api.Server) error) error {
	pool, err := db.Connect(ctx, env("DATABASE_URL", "postgres://lensa:lensa@localhost:5432/lensa"))
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		return err
	}
	return fn(&api.Server{
		DB: pool,
		Auth: &auth.Service{
			DB: pool, PublicURL: env("PUBLIC_URL", "http://localhost:"+env("PORT", "3000")),
			SMTPURL: os.Getenv("SMTP_URL"), MailFrom: env("MAIL_FROM", "Lensa <login@example.com>"),
		},
		OSM:        osm.NewClient(os.Getenv("OVERPASS_URL")),
		AppleAppID: env("APPLE_APP_ID", "ABCDE12345.com.example.lensa"),
		Static:     web.Files,
	})
}

func serve(ctx context.Context) error {
	return withDB(ctx, func(p *api.Server) error {
		srv := &http.Server{Addr: ":" + env("PORT", "3000"), Handler: logRequests(p.Handler()), ReadHeaderTimeout: 10 * time.Second}
		go func() {
			<-ctx.Done()
			sctx, c := context.WithTimeout(context.Background(), 5*time.Second)
			defer c()
			srv.Shutdown(sctx)
		}()
		slog.Info("listening", "addr", srv.Addr, "public_url", p.Auth.PublicURL)
		if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	})
}

func logRequests(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		h.ServeHTTP(w, r)
		slog.Debug("http", "method", r.Method, "path", r.URL.Path, "dur", time.Since(start))
	})
}

func seed(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("seed", flag.ExitOnError)
	london := fs.Bool("london", false, "seed all of Greater London")
	lat := fs.Float64("lat", 0, "centre latitude")
	lon := fs.Float64("lon", 0, "centre longitude")
	radius := fs.Float64("radius", 2000, "radius in metres around -lat/-lon")
	file := fs.String("file", "", "load a saved Overpass JSON response instead of calling Overpass")
	csvPath := fs.String("csv", "data/london.csv", "local snapshot used by -london")
	refresh := fs.Bool("refresh", false, "with -london: download again even if the snapshot exists")
	fs.Parse(args)

	return withDB(ctx, func(p *api.Server) error {
		if *file != "" {
			raw, err := os.ReadFile(*file)
			if err != nil {
				return err
			}
			var data struct{ Elements []osm.Element }
			if err := json.Unmarshal(raw, &data); err != nil {
				return err
			}
			n, err := osm.Upsert(ctx, p.DB, osm.Parse(data.Elements))
			slog.Info("upserted", "pois", n)
			return err
		}
		if *london && !*refresh {
			pois, err := osm.LoadCSV(*csvPath)
			if err == nil {
				n, err := osm.Upsert(ctx, p.DB, pois)
				slog.Info("loaded from snapshot", "file", *csvPath, "pois", n)
				return err
			}
			if !errors.Is(err, os.ErrNotExist) {
				return fmt.Errorf("%w (use -refresh to download it again)", err)
			}
			slog.Info("no snapshot yet, downloading from OpenStreetMap", "file", *csvPath)
		}
		var box osm.BBox
		switch {
		case *london:
			box = osm.London
		case *lat != 0 || *lon != 0:
			box = osm.Around(*lat, *lon, *radius)
		default:
			return errors.New("pass -london, -lat/-lon[/-radius], or -file")
		}
		tiles := box.Tiles(0.1)
		// Finished London tiles are kept on disk, so a run cut short by a busy Overpass resumes where it stopped.
		partsDir := *csvPath + ".parts"
		var all []osm.POI
		for i, t := range tiles {
			part := filepath.Join(partsDir, fmt.Sprintf("%02d.csv", i+1))
			var pois []osm.POI
			cached := false
			if *london {
				var err error
				if pois, err = osm.LoadCSV(part); err == nil {
					cached = true
				} else if !errors.Is(err, os.ErrNotExist) {
					return err
				}
			}
			if !cached {
				els, err := fetchTile(ctx, p.OSM, t)
				if err != nil {
					return fmt.Errorf("tile %d/%d: %w (run the same command again to resume)", i+1, len(tiles), err)
				}
				pois = osm.Parse(els)
				if *london {
					if err := osm.SaveCSV(part, pois); err != nil {
						return err
					}
				}
			}
			if _, err := osm.Upsert(ctx, p.DB, pois); err != nil {
				return err
			}
			all = append(all, pois...)
			slog.Info("tile done", "tile", fmt.Sprintf("%d/%d", i+1, len(tiles)), "pois", len(pois), "resumed", cached)
			if !cached {
				if err := sleep(ctx, time.Second); err != nil { // be polite to the public Overpass server
					return err
				}
			}
		}
		all = osm.Dedupe(all)
		if *london {
			if err := osm.SaveCSV(*csvPath, all); err != nil {
				return err
			}
			if err := os.RemoveAll(partsDir); err != nil {
				return err
			}
			slog.Info("saved snapshot", "file", *csvPath)
		}
		slog.Info("seed done", "pois", len(all))
		return nil
	})
}

// fetchTile retries with growing pauses, because the public Overpass server is often at capacity.
func fetchTile(ctx context.Context, c *osm.Client, t osm.BBox) ([]osm.Element, error) {
	const attempts = 8
	for i := 1; ; i++ {
		els, err := c.Fetch(ctx, t)
		if err == nil || i == attempts || ctx.Err() != nil {
			return els, err
		}
		wait := min(time.Duration(i)*15*time.Second, time.Minute)
		slog.Warn("tile failed, retrying", "err", err, "wait", wait)
		if err := sleep(ctx, wait); err != nil {
			return nil, err
		}
	}
}

func sleep(ctx context.Context, d time.Duration) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(d):
		return nil
	}
}
