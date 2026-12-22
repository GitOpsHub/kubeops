package syncer

import (
	"context"
	"errors"
	"reflect"
	"sync"
	"testing"
	"time"

	"github.com/GitOpsHub/kubeops/backend/internal/model"
	"github.com/GitOpsHub/kubeops/backend/internal/provider"
	"github.com/GitOpsHub/kubeops/backend/internal/store"
)

type fakeStore struct {
	// mu serializes access: SyncAll syncs sources concurrently.
	mu            sync.Mutex
	run           *model.SyncRun
	completeErr   error
	completed     []model.Cluster
	failed        string
	startupCalls  []string
	recoverError  error
	queueAllError error
	// startErr fails StartSync for the named sources.
	startErr   map[string]error
	staleAfter time.Duration
	// due is what StaleSourceIDs reports; dueAsked records its arguments.
	due       []string
	dueErr    error
	dueAsked  []string
	dueMaxAge time.Duration
}

func (f *fakeStore) StaleSourceIDs(_ context.Context, sourceIDs []string, olderThan time.Duration) ([]string, error) {
	f.dueAsked = sourceIDs
	f.dueMaxAge = olderThan
	return f.due, f.dueErr
}

func (f *fakeStore) RecoverStaleSyncs(_ context.Context, staleAfter time.Duration) error {
	f.startupCalls = append(f.startupCalls, "recover")
	f.staleAfter = staleAfter
	return f.recoverError
}
func (f *fakeStore) QueueAll(_ context.Context, trigger string, sourceIDs []string) error {
	f.startupCalls = append(f.startupCalls, "queue:"+trigger)
	return f.queueAllError
}
func (f *fakeStore) StartSync(
	_ context.Context,
	sourceID, trigger string,
	staleAfter time.Duration,
) (model.SyncRun, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.staleAfter = staleAfter
	if err := f.startErr[sourceID]; err != nil {
		return model.SyncRun{}, err
	}
	return model.SyncRun{
		ID: "manual-run", SourceID: sourceID, Trigger: trigger, Status: "running",
	}, nil
}
func (f *fakeStore) ClaimNextSync(context.Context) (*model.SyncRun, error) {
	run := f.run
	f.run = nil
	return run, nil
}
func (f *fakeStore) CompleteSync(_ context.Context, _ model.SyncRun, clusters []model.Cluster) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.completed = clusters
	return f.completeErr
}
func (f *fakeStore) FailSync(_ context.Context, _ model.SyncRun, message string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.failed = message
	return nil
}

type fakeDiscoverer struct {
	provider string
	err      error
	panics   bool
}

func (f fakeDiscoverer) Discover(_ context.Context, source model.CloudSource) ([]model.Cluster, error) {
	if f.panics {
		panic("nil pointer in provider SDK")
	}
	if f.err != nil {
		return nil, f.err
	}
	return []model.Cluster{{
		SourceID: source.ID, Provider: f.provider,
		ProviderResourceID: f.provider + "-cluster", Name: f.provider + "-cluster",
	}}, nil
}

func TestRunNextNormalizesAllProviderResults(t *testing.T) {
	for _, providerName := range []string{
		model.ProviderAWS,
		model.ProviderGCP,
		model.ProviderAzure,
	} {
		t.Run(providerName, func(t *testing.T) {
			repository := &fakeStore{run: &model.SyncRun{ID: "run", SourceID: providerName}}
			source := model.CloudSource{
				ID: providerName, Provider: providerName, Name: providerName,
				ScopeID: "scope", Enabled: true,
			}
			service := New(
				repository,
				provider.Registry{providerName: fakeDiscoverer{provider: providerName}},
				[]model.CloudSource{source},
				5*time.Minute,
				1,
			)

			if err := service.runNext(context.Background(), 1); err != nil {
				t.Fatal(err)
			}
			if len(repository.completed) != 1 || repository.completed[0].Provider != providerName {
				t.Fatalf("unexpected clusters: %#v", repository.completed)
			}
		})
	}
}

func TestInitializeRecoversInterruptedSyncsBeforeQueueing(t *testing.T) {
	repository := &fakeStore{}
	service := New(repository, nil, nil, 5*time.Minute, 1)

	if err := service.initialize(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(repository.startupCalls) != 2 ||
		repository.startupCalls[0] != "recover" ||
		repository.startupCalls[1] != "queue:startup" {
		t.Fatalf("unexpected startup calls: %#v", repository.startupCalls)
	}
}

func TestInitializeDoesNotQueueWhenRecoveryFails(t *testing.T) {
	repository := &fakeStore{recoverError: errors.New("recover failed")}
	service := New(repository, nil, nil, 5*time.Minute, 1)

	if err := service.initialize(context.Background()); err == nil {
		t.Fatal("expected recovery error")
	}
	if len(repository.startupCalls) != 1 || repository.startupCalls[0] != "recover" {
		t.Fatalf("unexpected startup calls: %#v", repository.startupCalls)
	}
}

func TestPrepareRequestDrivenOnlyRecoversOrphanedWork(t *testing.T) {
	repository := &fakeStore{}
	service := New(repository, nil, nil, 5*time.Minute, 1)
	if err := service.PrepareRequestDriven(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(repository.startupCalls) != 1 || repository.startupCalls[0] != "recover" {
		t.Fatalf("unexpected preparation calls: %#v", repository.startupCalls)
	}
	// Only runs older than the source timeout can be orphaned; a younger one
	// may belong to a live request on another instance.
	if want := DefaultSourceTimeout + staleMargin; repository.staleAfter != want {
		t.Fatalf("recovered runs younger than %s (staleAfter %s)", want, repository.staleAfter)
	}
}

func TestRunNextKeepsFailureSanitized(t *testing.T) {
	repository := &fakeStore{run: &model.SyncRun{ID: "run", SourceID: "aws"}}
	service := New(
		repository,
		provider.Registry{"aws": fakeDiscoverer{err: errors.New("request failed token=secret-value more")}},
		[]model.CloudSource{{ID: "aws", Provider: "aws", Name: "AWS", ScopeID: "scope", Enabled: true}},
		5*time.Minute,
		1,
	)

	if err := service.runNext(context.Background(), 1); err != nil {
		t.Fatal(err)
	}
	if repository.failed != "request failed token=[redacted]" {
		t.Fatalf("unexpected sanitized error: %q", repository.failed)
	}
}

func TestSyncRunsDiscoveryInsideRequest(t *testing.T) {
	repository := &fakeStore{}
	service := New(
		repository,
		provider.Registry{"gcp": fakeDiscoverer{provider: "gcp"}},
		[]model.CloudSource{{
			ID: "gcp", Provider: "gcp", Name: "GCP", ScopeID: "project", Enabled: true,
		}},
		5*time.Minute,
		1,
	)

	run, err := service.Sync(context.Background(), "gcp", "manual")
	if err != nil {
		t.Fatal(err)
	}
	if run.Status != "succeeded" || run.DiscoveredCount != 1 || len(repository.completed) != 1 {
		t.Fatalf("unexpected sync result: %#v, clusters: %#v", run, repository.completed)
	}
}

func TestSyncAllRunsEveryEnabledSource(t *testing.T) {
	repository := &fakeStore{}
	service := New(
		repository,
		provider.Registry{
			"gcp": fakeDiscoverer{provider: "gcp"},
			"aws": fakeDiscoverer{provider: "aws"},
		},
		[]model.CloudSource{
			{ID: "gcp", Provider: "gcp", Name: "GCP", ScopeID: "project", Enabled: true},
			{ID: "aws", Provider: "aws", Name: "AWS", ScopeID: "account", Enabled: true},
			{ID: "disabled", Provider: "aws", Name: "Disabled", ScopeID: "account", Enabled: false},
		},
		5*time.Minute,
		1,
	)

	runs, err := service.SyncAll(context.Background(), "cron")
	if err != nil {
		t.Fatal(err)
	}
	if len(runs) != 2 {
		t.Fatalf("expected 2 runs, got %#v", runs)
	}
	for _, run := range runs {
		if run.Trigger != "cron" || run.Status != "succeeded" {
			t.Fatalf("unexpected run: %#v", run)
		}
	}
}

func TestSyncRejectsSourceMissingFromRuntimeConfiguration(t *testing.T) {
	service := New(&fakeStore{}, nil, nil, 5*time.Minute, 1)
	if _, err := service.Sync(context.Background(), "stale-source", "manual"); !errors.Is(err, ErrSourceUnavailable) {
		t.Fatalf("expected unavailable source error, got %v", err)
	}
}

func TestSyncAllContinuesPastFailingSource(t *testing.T) {
	repository := &fakeStore{startErr: map[string]error{"aws": errors.New("database unavailable")}}
	service := New(
		repository,
		provider.Registry{
			"gcp":   fakeDiscoverer{provider: "gcp"},
			"aws":   fakeDiscoverer{provider: "aws"},
			"azure": fakeDiscoverer{provider: "azure"},
		},
		[]model.CloudSource{
			{ID: "aws", Provider: "aws", Name: "AWS", ScopeID: "account", Enabled: true},
			{ID: "azure", Provider: "azure", Name: "Azure", ScopeID: "sub", Enabled: true},
			{ID: "gcp", Provider: "gcp", Name: "GCP", ScopeID: "project", Enabled: true},
		},
		5*time.Minute,
		1,
		WithSourceTimeout(90*time.Second),
	)

	runs, err := service.SyncAll(context.Background(), "cron")
	if err == nil {
		t.Fatal("expected the failing source's error")
	}
	if len(runs) != 2 || runs[0].SourceID != "azure" || runs[1].SourceID != "gcp" {
		t.Fatalf("sources after the failure were not synced: %#v", runs)
	}
	if want := 90*time.Second + staleMargin; repository.staleAfter != want {
		t.Fatalf("staleAfter = %s, want %s", repository.staleAfter, want)
	}
}

func TestSyncStale(t *testing.T) {
	sources := []model.CloudSource{
		{ID: "aws", Provider: "aws", Name: "AWS", ScopeID: "account", Enabled: true},
		{ID: "gcp", Provider: "gcp", Name: "GCP", ScopeID: "project", Enabled: true},
		{ID: "off", Provider: "aws", Name: "Off", ScopeID: "account", Enabled: false},
	}
	registry := provider.Registry{
		"aws": fakeDiscoverer{provider: "aws"},
		"gcp": fakeDiscoverer{provider: "gcp"},
	}
	tests := []struct {
		name    string
		store   *fakeStore
		want    []string
		wantErr bool
	}{
		{name: "syncs only due sources", store: &fakeStore{due: []string{"gcp"}}, want: []string{"gcp"}},
		{name: "nothing due", store: &fakeStore{due: []string{}}, want: []string{}},
		{
			name:  "a source another caller is syncing is skipped",
			store: &fakeStore{due: []string{"aws", "gcp"}, startErr: map[string]error{"aws": store.ErrSyncAlreadyActive}},
			want:  []string{"gcp"},
		},
		{name: "lookup failure", store: &fakeStore{dueErr: errors.New("database unavailable")}, wantErr: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			service := New(test.store, registry, sources, 7*time.Minute, 1)
			runs, err := service.SyncStale(context.Background(), "auto")
			if test.wantErr {
				if err == nil || runs != nil {
					t.Fatalf("expected an error and no runs, got %#v, %v", runs, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(test.store.dueAsked, []string{"aws", "gcp"}) || test.store.dueMaxAge != 7*time.Minute {
				t.Fatalf("asked for %v older than %s", test.store.dueAsked, test.store.dueMaxAge)
			}
			got := make([]string, 0, len(runs))
			for _, run := range runs {
				if run.Trigger != "auto" || run.Status != "succeeded" {
					t.Fatalf("unexpected run: %#v", run)
				}
				got = append(got, run.SourceID)
			}
			if !reflect.DeepEqual(got, test.want) {
				t.Fatalf("synced %v, want %v", got, test.want)
			}
		})
	}
}

func TestSyncAllContainsProviderPanic(t *testing.T) {
	repository := &fakeStore{}
	service := New(
		repository,
		provider.Registry{
			"aws": fakeDiscoverer{provider: "aws", panics: true},
			"gcp": fakeDiscoverer{provider: "gcp"},
		},
		[]model.CloudSource{
			{ID: "aws", Provider: "aws", Enabled: true},
			{ID: "gcp", Provider: "gcp", Enabled: true},
		},
		5*time.Minute, 1,
	)

	runs, err := service.SyncAll(context.Background(), "auto")
	if err != nil {
		t.Fatal(err)
	}
	if len(runs) != 2 || runs[0].Status != "failed" || runs[1].Status != "succeeded" {
		t.Fatalf("unexpected runs: %#v", runs)
	}
	// The run must be closed, and without echoing the panic to API callers.
	if repository.failed != errDiscoveryPanicked.Error() {
		t.Fatalf("recorded failure %q", repository.failed)
	}
}

func TestSyncReportsAbandonedRunAsFailed(t *testing.T) {
	service := New(
		&fakeStore{completeErr: store.ErrSyncAbandoned},
		provider.Registry{"gcp": fakeDiscoverer{provider: "gcp"}},
		[]model.CloudSource{{ID: "gcp", Provider: "gcp", Enabled: true}},
		5*time.Minute, 1,
	)
	run, err := service.Sync(context.Background(), "gcp", "manual")
	if err != nil {
		t.Fatal(err)
	}
	if run.Status != "failed" || run.Error == "" || run.DiscoveredCount != 0 {
		t.Fatalf("unexpected run: %#v", run)
	}
}

func TestSurvivePanicKeepsTheLoopRunning(t *testing.T) {
	iterations := 0
	for range 3 {
		survivePanic("test", func() {
			iterations++
			panic("boom")
		})
	}
	if iterations != 3 {
		t.Fatalf("ran %d iterations, want 3", iterations)
	}
}
