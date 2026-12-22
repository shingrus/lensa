// Command lensa is the Lensa game server.
//
//	lensa serve                         run the API and map page (default)
//	lensa migrate                       apply DB migrations
//	lensa seed -central                 load central London from testdata/central-london.csv (no network)
//	lensa seed -london                  load Greater London (downloads once, then uses data/london.csv)
//	lensa seed -london -refresh         download the latest Greater London file and rebuild its CSV
//	lensa seed -lat 51.5074 -lon -0.1278 -radius 2000
//	lensa seed -file testdata/sample-overpass.json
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
	"strconv"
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
	perTile, err := strconv.Atoi(env("POIS_PER_TILE", "5"))
	if err != nil || perTile < 1 {
		return errors.New("POIS_PER_TILE must be a positive number")
	}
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
		OSM:         osm.NewClient(os.Getenv("OVERPASS_URL")),
		POIsPerTile: perTile,
		AppleAppID:  env("APPLE_APP_ID", "ABCDE12345.com.example.lensa"),
		Static:      web.Files,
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
	london := fs.Bool("london", false, "seed Greater London from data/london.csv")
	central := fs.Bool("central", false, "seed central London from testdata/central-london.csv")
	pbf := fs.String("pbf", "data/greater-london.osm.pbf", "OpenStreetMap extract the CSVs are built from; downloaded if missing")
	refresh := fs.Bool("refresh", false, "with -london or -central: download the extract again and rebuild the CSV")
	lat := fs.Float64("lat", 0, "centre latitude (queries Overpass)")
	lon := fs.Float64("lon", 0, "centre longitude (queries Overpass)")
	radius := fs.Float64("radius", 2000, "radius in metres around -lat/-lon")
	file := fs.String("file", "", "load a saved Overpass JSON response")
	fs.Parse(args)

	return withDB(ctx, func(p *api.Server) error {
		var pois []osm.POI
		var err error
		switch {
		case *central:
			pois, err = snapshot(ctx, "testdata/central-london.csv", *pbf, osm.CentralLondon, *refresh)
		case *london:
			pois, err = snapshot(ctx, "data/london.csv", *pbf, osm.London, *refresh)
		case *file != "":
			var raw []byte
			if raw, err = os.ReadFile(*file); err != nil {
				return err
			}
			var data struct{ Elements []osm.Element }
			err = json.Unmarshal(raw, &data)
			pois = osm.Parse(data.Elements)
		case *lat != 0 || *lon != 0:
			var els []osm.Element
			els, err = p.OSM.Fetch(ctx, osm.Around(*lat, *lon, *radius))
			pois = osm.Parse(els)
		default:
			return errors.New("pass -central, -london, -lat/-lon[/-radius], or -file")
		}
		if err != nil {
			return err
		}
		n, err := osm.Upsert(ctx, p.DB, pois)
		if err != nil {
			return err
		}
		slog.Info("seed done", "pois", n)
		return nil
	})
}

// snapshot loads POIs from csvPath. If that file is missing, or refresh is set, it is first built from
// the OpenStreetMap extract at pbfPath, which is downloaded when needed.
func snapshot(ctx context.Context, csvPath, pbfPath string, box osm.BBox, refresh bool) ([]osm.POI, error) {
	if !refresh {
		pois, err := osm.LoadCSV(csvPath)
		if !errors.Is(err, os.ErrNotExist) {
			return pois, err
		}
	}
	if _, err := os.Stat(pbfPath); refresh || errors.Is(err, os.ErrNotExist) {
		slog.Info("downloading OpenStreetMap extract", "url", osm.GreaterLondonURL)
		if err := osm.Download(ctx, osm.GreaterLondonURL, pbfPath); err != nil {
			return nil, err
		}
	}
	pois, err := osm.ExtractPBF(ctx, pbfPath, box)
	if err != nil {
		return nil, err
	}
	if err := osm.SaveCSV(csvPath, pois); err != nil {
		return nil, err
	}
	slog.Info("saved snapshot", "file", csvPath, "pois", len(pois))
	return pois, nil
}
