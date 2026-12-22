package db

// Needs a real Postgres+PostGIS at DATABASE_URL. Each test creates and drops its own database. Skipped
// if the server isn't reachable.

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// tempDB creates an empty database and returns its DSN.
func tempDB(t *testing.T) string {
	t.Helper()
	ctx := context.Background()
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://lensa:lensa@localhost:5432/lensa"
	}
	admin, err := Connect(ctx, dsn)
	if err != nil {
		t.Skip("no database:", err)
	}
	t.Cleanup(admin.Close)
	name := fmt.Sprintf("lensa_migrate_%d", time.Now().UnixNano())
	if _, err := admin.Exec(ctx, `CREATE DATABASE `+name); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := admin.Exec(ctx, `DROP DATABASE `+name+` WITH (FORCE)`); err != nil {
			t.Error(err)
		}
	})
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	return u.String()
}

func open(t *testing.T, dsn string) *pgxpool.Pool {
	t.Helper()
	pool, err := Connect(context.Background(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool
}

// checkMigrated wants every migration recorded once and no advisory lock left held.
func checkMigrated(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	files, _ := fs.Glob(migrations, "migrations/*.sql")
	var rows, names, locks int
	if err := pool.QueryRow(context.Background(), `SELECT count(*), count(DISTINCT name),
		(SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database()))
		FROM schema_migrations`).Scan(&rows, &names, &locks); err != nil {
		t.Fatal(err)
	}
	if rows != len(files) || names != len(files) || locks != 0 {
		t.Fatalf("%d rows, %d names, want %d; %d advisory locks held", rows, names, len(files), locks)
	}
}

func TestConcurrentMigrate(t *testing.T) {
	dsn := tempDB(t)
	var pools []*pgxpool.Pool // one per process that might be migrating
	for range 8 {
		pools = append(pools, open(t, dsn))
	}
	start := make(chan struct{})
	var wg sync.WaitGroup
	for _, pool := range pools {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			if err := Migrate(context.Background(), pool); err != nil {
				t.Error(err)
			}
		}()
	}
	close(start)
	wg.Wait()
	checkMigrated(t, pools[0])
}

func TestMigrateCancelledWhileWaiting(t *testing.T) {
	dsn := tempDB(t)
	pool := open(t, dsn)
	ctx := context.Background()
	holder, err := open(t, dsn).Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer holder.Release()
	if _, err := holder.Exec(ctx, `SELECT pg_advisory_lock($1)`, migrateLock); err != nil {
		t.Fatal(err)
	}
	short, cancel := context.WithTimeout(ctx, 500*time.Millisecond)
	defer cancel()
	start := time.Now()
	if err := Migrate(short, pool); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("want deadline exceeded, got", err)
	}
	if d := time.Since(start); d > 3*time.Second {
		t.Fatal("took", d)
	}
	var created bool
	if err := pool.QueryRow(ctx, `SELECT to_regclass('schema_migrations') IS NOT NULL`).Scan(&created); err != nil || created {
		t.Fatal("migrated without the lock", err)
	}
	if _, err := holder.Exec(ctx, `SELECT pg_advisory_unlock($1)`, migrateLock); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	checkMigrated(t, pool)
}
