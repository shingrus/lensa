// Command lensa is the Lensa game server.
//
//	lensa serve                         run the API and map page (default)
//	lensa migrate                       apply DB migrations
//	lensa seed -london                  pull Greater London POIs from OpenStreetMap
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
		total := 0
		for i, t := range tiles {
			var n int
			var err error
			for attempt := 1; attempt <= 4; attempt++ {
				if n, err = p.OSM.Import(ctx, p.DB, t); err == nil {
					break
				}
				slog.Warn("tile failed, retrying", "tile", i+1, "err", err)
				time.Sleep(time.Duration(5*attempt) * time.Second)
			}
			if err != nil {
				return err
			}
			total += n
			slog.Info("tile done", "tile", fmt.Sprintf("%d/%d", i+1, len(tiles)), "pois", n, "total", total)
			time.Sleep(time.Second) // be polite to the public Overpass server
		}
		slog.Info("seed done", "pois", total)
		return nil
	})
}
