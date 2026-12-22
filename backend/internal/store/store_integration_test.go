package store

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/GitOpsHub/kubeops/backend/internal/model"
	"github.com/GitOpsHub/kubeops/backend/internal/secure"
	"github.com/jackc/pgx/v5"
)

const truncateIntegrationData = "TRUNCATE sync_runs, application_onboardings, clusters, cloud_sources CASCADE"

// integrationDatabaseURL resolves the database these tests are allowed to wipe.
// They TRUNCATE every table, so pointing TEST_DATABASE_URL at the local dev
// database destroys real onboarding records — which is exactly what happened
// when the Makefile target still used the `kubeops` database. Only a database
// named with a `_test` suffix is accepted, and never the one DATABASE_URL
// already names. Set KUBEOPS_ALLOW_DESTRUCTIVE_TESTS=1 to bypass both checks.
func integrationDatabaseURL(t *testing.T) string {
	t.Helper()

	databaseURL := os.Getenv("TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("TEST_DATABASE_URL is not configured")
	}
	if os.Getenv("KUBEOPS_ALLOW_DESTRUCTIVE_TESTS") == "1" {
		return databaseURL
	}

	name, target, err := databaseIdentity(databaseURL)
	if err != nil {
		t.Fatalf("parse TEST_DATABASE_URL: %v", err)
	}
	if developmentURL := os.Getenv("DATABASE_URL"); developmentURL != "" {
		if _, developmentTarget, err := databaseIdentity(developmentURL); err == nil && developmentTarget == target {
			t.Fatalf("refusing to truncate %s: TEST_DATABASE_URL points at the same database as DATABASE_URL", target)
		}
	}
	if !strings.HasSuffix(name, "_test") {
		t.Fatalf("refusing to truncate %s: these tests TRUNCATE every table, so TEST_DATABASE_URL must name a database ending in _test (for example kubeops_test)", target)
	}
	return databaseURL
}

// databaseIdentity reports the database name of a PostgreSQL URL plus a
// host-qualified identifier used to tell two connection strings apart.
func databaseIdentity(databaseURL string) (name string, target string, err error) {
	parsed, err := url.Parse(databaseURL)
	if err != nil {
		return "", "", err
	}
	name = strings.TrimPrefix(parsed.Path, "/")
	if parsed.Host == "" || name == "" {
		return "", "", fmt.Errorf("%q is not a postgres://host/database URL", parsed.Redacted())
	}
	return name, parsed.Host + "/" + name, nil
}

func TestInventoryLifecycle(t *testing.T) {
	databaseURL := integrationDatabaseURL(t)

	ctx := context.Background()
	repository, err := Open(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := repository.pool.Exec(context.Background(), truncateIntegrationData); err != nil {
			t.Errorf("clean integration data: %v", err)
		}
		repository.Close()
	})

	if _, err := repository.pool.Exec(ctx, truncateIntegrationData); err != nil {
		t.Fatal(err)
	}
	sources := []model.CloudSource{
		{
			ID: "aws-test", Provider: model.ProviderAWS, Name: "AWS Test",
			ScopeID: "123456789012", Regions: []string{"us-east-1"}, Enabled: true,
		},
		{
			ID: "gcp-test", Provider: model.ProviderGCP, Name: "GCP Test",
			ScopeID: "test-project", Regions: []string{"-"}, Enabled: true,
		},
		{
			ID: "azure-test", Provider: model.ProviderAzure, Name: "Azure Test",
			ScopeID: "test-subscription", Regions: []string{"*"}, Enabled: true,
		},
	}
	if err := repository.UpsertSources(ctx, sources); err != nil {
		t.Fatal(err)
	}

	run, err := repository.QueueSync(ctx, sources[0].ID, "manual")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repository.QueueSync(ctx, sources[0].ID, "manual"); !errors.Is(err, ErrSyncAlreadyActive) {
		t.Fatalf("expected ErrSyncAlreadyActive, got %v", err)
	}
	claimed, err := repository.ClaimNextSync(ctx)
	if err != nil || claimed == nil || claimed.ID != run.ID {
		t.Fatalf("unexpected claimed run: %#v, %v", claimed, err)
	}
	interruptedRunID := claimed.ID

	// A run younger than the stale threshold may belong to a live instance
	// sharing this database, so recovery must leave it alone.
	if err := repository.RecoverStaleSyncs(ctx, 5*time.Minute); err != nil {
		t.Fatal(err)
	}
	var liveStatus string
	if err := repository.pool.QueryRow(ctx,
		`SELECT status FROM sync_runs WHERE id = $1`, claimed.ID,
	).Scan(&liveStatus); err != nil || liveStatus != "running" {
		t.Fatalf("recovery failed a live run: status=%q err=%v", liveStatus, err)
	}
	if _, err := repository.pool.Exec(ctx,
		`UPDATE sync_runs SET started_at = NOW() - INTERVAL '10 minutes' WHERE id = $1`, claimed.ID,
	); err != nil {
		t.Fatal(err)
	}
	if err := repository.RecoverStaleSyncs(ctx, 5*time.Minute); err != nil {
		t.Fatal(err)
	}
	var recoveredStatus, recoveredError, sourceStatus, sourceError string
	var hasCompletedAt bool
	if err := repository.pool.QueryRow(ctx, `
		SELECT status, error, completed_at IS NOT NULL
		FROM sync_runs WHERE id = $1`, claimed.ID,
	).Scan(&recoveredStatus, &recoveredError, &hasCompletedAt); err != nil {
		t.Fatal(err)
	}
	if err := repository.pool.QueryRow(ctx, `
		SELECT last_sync_status, last_sync_error
		FROM cloud_sources WHERE id = $1`, sources[0].ID,
	).Scan(&sourceStatus, &sourceError); err != nil {
		t.Fatal(err)
	}
	if recoveredStatus != "failed" || !hasCompletedAt ||
		recoveredError != abandonedSyncMessage ||
		sourceStatus != "failed" || sourceError != recoveredError {
		t.Fatalf(
			"unexpected recovered sync: status=%q error=%q completed=%t source_status=%q source_error=%q",
			recoveredStatus, recoveredError, hasCompletedAt, sourceStatus, sourceError,
		)
	}

	run, err = repository.QueueSync(ctx, sources[0].ID, "manual")
	if err != nil {
		t.Fatal(err)
	}
	claimed, err = repository.ClaimNextSync(ctx)
	if err != nil || claimed == nil || claimed.ID != run.ID {
		t.Fatalf("unexpected replacement run: %#v, %v", claimed, err)
	}

	nodeCount := int32(3)
	// The run recovered as stale above finishes late: nothing it found may land.
	late := *claimed
	late.ID = interruptedRunID
	if err := repository.CompleteSync(ctx, late, []model.Cluster{{
		Provider: model.ProviderAWS, ProviderResourceID: "cluster-late", Name: "cluster-late",
		Location: "us-east-1", KubernetesVersion: "1.34", Status: "active",
		EndpointAccess: "private", NodeCount: &nodeCount, Metadata: map[string]any{},
	}}); !errors.Is(err, ErrSyncAbandoned) {
		t.Fatalf("completing an abandoned run: got %v, want ErrSyncAbandoned", err)
	}
	if err := repository.CompleteSync(ctx, *claimed, []model.Cluster{
		{
			Provider: model.ProviderAWS, ProviderResourceID: "cluster-a", Name: "cluster-a",
			Location: "us-east-1", KubernetesVersion: "1.34", Status: "active",
			EndpointAccess: "private", NodeCount: &nodeCount, Metadata: map[string]any{},
		},
		{
			Provider: model.ProviderAWS, ProviderResourceID: "cluster-b", Name: "cluster-b",
			Location: "us-east-1", KubernetesVersion: "1.34", Status: "active",
			EndpointAccess: "public", NodeCount: &nodeCount, Metadata: map[string]any{},
		},
	}); err != nil {
		t.Fatal(err)
	}

	for _, source := range sources[1:] {
		run, err := repository.QueueSync(ctx, source.ID, "manual")
		if err != nil {
			t.Fatal(err)
		}
		claimed, err := repository.ClaimNextSync(ctx)
		if err != nil || claimed == nil || claimed.ID != run.ID {
			t.Fatalf("unexpected %s run: %#v, %v", source.Provider, claimed, err)
		}
		nodeCount := int32(5)
		if err := repository.CompleteSync(ctx, *claimed, []model.Cluster{{
			Provider: source.Provider, ProviderResourceID: source.Provider + "-cluster",
			Name: source.Provider + "-cluster", Location: "global",
			KubernetesVersion: "1.34", Status: "running", EndpointAccess: "public",
			NodeCount: &nodeCount, Metadata: map[string]any{"mocked": true},
		}}); err != nil {
			t.Fatal(err)
		}
	}

	page, err := repository.ListClusters(ctx, model.ClusterFilter{Page: 1, PageSize: 25})
	if err != nil || page.Total != 4 {
		t.Fatalf("expected four active clusters, got %#v, %v", page, err)
	}
	accessInput := model.EncryptedArgoAccess{
		SourceID: page.Items[0].SourceID, ProviderResourceID: page.Items[0].ProviderResourceID,
		URL: "https://argo.example.test", Username: "kubeops",
		PasswordCiphertext: []byte("encrypted-password"), PasswordNonce: []byte("nonce-value"),
	}
	if err := repository.UpsertArgoAccess(ctx, accessInput); err != nil {
		t.Fatal(err)
	}
	access, err := repository.GetArgoAccessByClusterID(ctx, page.Items[0].ID)
	if err != nil || access.URL != accessInput.URL || access.Username != accessInput.Username ||
		string(access.PasswordCiphertext) != "encrypted-password" {
		t.Fatalf("unexpected Argo access: %#v, %v", access, err)
	}

	onboarding, err := repository.CreateApplicationOnboarding(ctx, model.ApplicationOnboarding{
		Name: "payments", Namespace: "payments", Environment: "prod", Region: "us-east-2",
		ChartRepoURL: "https://charts.example.test",
		ChartName:    "global-app", ChartRevision: "1.2.3", ValuesDigest: "sha256:test",
		ValuesRepositoryURL:      "https://github.com/GitOpsHub/payments",
		ValuesRepositoryCloneURL: "https://github.com/GitOpsHub/payments.git",
		ValuesRepositoryName:     "payments", ValuesRevision: "main", ValuesCommitSHA: "commit-1",
	}, []model.Cluster{page.Items[0]}, map[string]bool{"us-east-2": true})
	if err != nil {
		t.Fatal(err)
	}
	if len(onboarding.Targets) != 1 || onboarding.Targets[0].Status != "creating" {
		t.Fatalf("unexpected onboarding: %#v", onboarding)
	}
	if err := repository.UpdateApplicationDeployment(
		ctx, onboarding.Targets[0].ID, "healthy", "Synced", "Healthy", "",
	); err != nil {
		t.Fatal(err)
	}
	storedOnboarding, err := repository.GetApplicationOnboarding(ctx, onboarding.ID)
	if err != nil || storedOnboarding.Status != "healthy" ||
		storedOnboarding.Environment != "prod" || storedOnboarding.Region != "us-east-2" ||
		storedOnboarding.Targets[0].Region != "us-east-2" ||
		storedOnboarding.Targets[0].HealthStatus != "Healthy" ||
		!storedOnboarding.Targets[0].HasRegionValues ||
		storedOnboarding.ValuesCommitSHA != "commit-1" ||
		storedOnboarding.ValuesRepositoryCloneURL != "https://github.com/GitOpsHub/payments.git" {
		t.Fatalf("unexpected stored onboarding: %#v, %v", storedOnboarding, err)
	}

	if _, err := repository.CreateApplicationOnboarding(ctx, model.ApplicationOnboarding{
		Name: "checkout", Namespace: "storefront", ChartRepoURL: "https://charts.example.test",
		ChartName: "global-app", ChartRevision: "1.2.3", ValuesDigest: "sha256:test",
		ValuesRepositoryURL:  "https://github.com/GitOpsHub/checkout",
		ValuesRepositoryName: "checkout", ValuesRevision: "main", ValuesCommitSHA: "commit-2",
	}, []model.Cluster{page.Items[0]}, nil); err != nil {
		t.Fatal(err)
	}

	onboardings, err := repository.ListApplicationOnboardings(
		ctx, model.ApplicationOnboardingFilter{Page: 1, PageSize: 1},
	)
	if err != nil || onboardings.Total != 2 || len(onboardings.Items) != 1 ||
		onboardings.Page != 1 || onboardings.PageSize != 1 {
		t.Fatalf("unexpected onboarding page: %#v, %v", onboardings, err)
	}
	secondPage, err := repository.ListApplicationOnboardings(
		ctx, model.ApplicationOnboardingFilter{Page: 2, PageSize: 1},
	)
	if err != nil || len(secondPage.Items) != 1 ||
		secondPage.Items[0].ID == onboardings.Items[0].ID {
		t.Fatalf("unexpected second onboarding page: %#v, %v", secondPage, err)
	}
	// Search is case-insensitive and spans both the name and the namespace.
	byNamespace, err := repository.ListApplicationOnboardings(
		ctx, model.ApplicationOnboardingFilter{Page: 1, PageSize: 20, Search: "STOREFRONT"},
	)
	if err != nil || byNamespace.Total != 1 || byNamespace.Items[0].Name != "checkout" {
		t.Fatalf("unexpected search result: %#v, %v", byNamespace, err)
	}
	byStatus, err := repository.ListApplicationOnboardings(
		ctx, model.ApplicationOnboardingFilter{Page: 1, PageSize: 20, Status: model.OnboardingHealthy},
	)
	if err != nil || byStatus.Total != 1 || byStatus.Items[0].Name != "payments" ||
		len(byStatus.Items[0].Targets) != 1 {
		t.Fatalf("unexpected status filter result: %#v, %v", byStatus, err)
	}
	if err := repository.UpdateApplicationDeployment(
		ctx, onboarding.Targets[0].ID, "offboarded", "Unknown", "Missing",
		"Removed from the cluster; GitHub values were preserved",
	); err != nil {
		t.Fatal(err)
	}
	offboarded, err := repository.GetApplicationOnboarding(ctx, onboarding.ID)
	if err != nil || offboarded.Status != "offboarded" ||
		offboarded.ValuesRepositoryURL != "https://github.com/GitOpsHub/payments" {
		t.Fatalf("unexpected offboarded onboarding: %#v, %v", offboarded, err)
	}

	run, err = repository.QueueSync(ctx, sources[0].ID, "scheduled")
	if err != nil {
		t.Fatal(err)
	}
	claimed, err = repository.ClaimNextSync(ctx)
	if err != nil || claimed == nil || claimed.ID != run.ID {
		t.Fatalf("unexpected second run: %#v, %v", claimed, err)
	}
	if err := repository.CompleteSync(ctx, *claimed, []model.Cluster{
		{
			Provider: model.ProviderAWS, ProviderResourceID: "cluster-a", Name: "cluster-a",
			Location: "us-east-1", KubernetesVersion: "1.35", Status: "active",
			EndpointAccess: "private", NodeCount: &nodeCount, Metadata: map[string]any{},
		},
	}); err != nil {
		t.Fatal(err)
	}

	active, err := repository.ListClusters(ctx, model.ClusterFilter{Page: 1, PageSize: 25})
	if err != nil || active.Total != 3 {
		t.Fatalf("expected three active clusters, got %#v, %v", active, err)
	}
	all, err := repository.ListClusters(ctx, model.ClusterFilter{
		Page: 1, PageSize: 25, IncludeRemoved: true,
	})
	if err != nil || all.Total != 4 {
		t.Fatalf("expected one removed cluster to be retained, got %#v, %v", all, err)
	}

	runs, err := repository.ListSyncRuns(ctx, 10, nil)
	if err != nil || len(runs) != 5 || runs[0].RemovedCount != 1 ||
		runs[4].ID != interruptedRunID || runs[4].Status != "failed" ||
		runs[4].Error != abandonedSyncMessage {
		t.Fatalf("unexpected sync history: %#v, %v", runs, err)
	}

	t.Run("cron runs and stale recovery in StartSync", func(t *testing.T) {
		source := sources[1].ID
		// Vercel Cron records its runs as 'cron'; the original CHECK rejected it.
		cronRun, err := repository.StartSync(ctx, source, "cron", 5*time.Minute)
		if err != nil || cronRun.Trigger != "cron" || cronRun.Status != "running" {
			t.Fatalf("unexpected cron run: %#v, %v", cronRun, err)
		}
		if _, err := repository.StartSync(ctx, source, "manual", 5*time.Minute); !errors.Is(err, ErrSyncAlreadyActive) {
			t.Fatalf("a live run was displaced: %v", err)
		}
		// A function killed at its duration limit never reaches FailSync. A warm
		// instance must still recover, not answer 409 until the next cold start.
		if _, err := repository.pool.Exec(ctx,
			`UPDATE sync_runs SET started_at = NOW() - INTERVAL '10 minutes' WHERE id = $1`, cronRun.ID,
		); err != nil {
			t.Fatal(err)
		}
		replacement, err := repository.StartSync(ctx, source, "manual", 5*time.Minute)
		if err != nil {
			t.Fatalf("stale run still blocks its source: %v", err)
		}
		var status, message string
		if err := repository.pool.QueryRow(ctx,
			`SELECT status, error FROM sync_runs WHERE id = $1`, cronRun.ID,
		).Scan(&status, &message); err != nil || status != "failed" || message != abandonedSyncMessage {
			t.Fatalf("stale run was not abandoned: status=%q error=%q err=%v", status, message, err)
		}
		if err := repository.FailSync(ctx, replacement, "test cleanup"); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("malformed ids are not found", func(t *testing.T) {
		if _, err := repository.GetCluster(ctx, "not-a-uuid"); !errors.Is(err, pgx.ErrNoRows) {
			t.Fatalf("GetCluster: %v", err)
		}
		if _, err := repository.GetApplicationOnboarding(ctx, "not-a-uuid"); !errors.Is(err, pgx.ErrNoRows) {
			t.Fatalf("GetApplicationOnboarding: %v", err)
		}
		clusters, err := repository.GetClustersByIDs(ctx, []string{"not-a-uuid", page.Items[0].ID})
		if err != nil || len(clusters) != 1 {
			t.Fatalf("GetClustersByIDs: %#v, %v", clusters, err)
		}
	})
}

// TestConcurrentDeploymentUpdatesSettleParentStatus covers targets that finish at
// the same moment, which is what Create does when it fans out to every cluster.
// Before the parent row was locked first, the last writer could persist a total it
// computed before its sibling committed, stranding the onboarding on 'progressing'.
func TestConcurrentDeploymentUpdatesSettleParentStatus(t *testing.T) {
	databaseURL := integrationDatabaseURL(t)

	ctx := context.Background()
	repository, err := Open(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := repository.pool.Exec(context.Background(), truncateIntegrationData); err != nil {
			t.Errorf("clean integration data: %v", err)
		}
		repository.Close()
	})
	if _, err := repository.pool.Exec(ctx, truncateIntegrationData); err != nil {
		t.Fatal(err)
	}

	if err := repository.UpsertSources(ctx, []model.CloudSource{{
		ID: "aws-test", Provider: model.ProviderAWS, Name: "AWS Test",
		ScopeID: "123456789012", Regions: []string{"us-east-1"}, Enabled: true,
	}}); err != nil {
		t.Fatal(err)
	}
	if _, err := repository.QueueSync(ctx, "aws-test", "manual"); err != nil {
		t.Fatal(err)
	}
	claimed, err := repository.ClaimNextSync(ctx)
	if err != nil || claimed == nil {
		t.Fatalf("claim sync: %#v, %v", claimed, err)
	}
	if err := repository.CompleteSync(ctx, *claimed, []model.Cluster{
		{
			Provider: model.ProviderAWS, ProviderResourceID: "cluster-east", Name: "east",
			Location: "us-east-1", Status: "active", EndpointAccess: "public",
			Metadata: map[string]any{},
		},
		{
			Provider: model.ProviderAWS, ProviderResourceID: "cluster-west", Name: "west",
			Location: "us-west-2", Status: "active", EndpointAccess: "public",
			Metadata: map[string]any{},
		},
	}); err != nil {
		t.Fatal(err)
	}
	clusterPage, err := repository.ListClusters(ctx, model.ClusterFilter{Page: 1, PageSize: 25})
	if err != nil || len(clusterPage.Items) != 2 {
		t.Fatalf("expected two clusters: %#v, %v", clusterPage, err)
	}

	// Repeat so an unlucky interleaving is caught rather than passing by chance.
	for attempt := 0; attempt < 15; attempt++ {
		onboarding, err := repository.CreateApplicationOnboarding(ctx, model.ApplicationOnboarding{
			Name:      fmt.Sprintf("race-%d", attempt),
			Namespace: "race", ChartRepoURL: "repo", ChartName: "chart",
			ChartRevision: "1", ValuesDigest: "digest", ValuesRepositoryURL: "url",
			ValuesRepositoryName: "name", ValuesRevision: "main", ValuesCommitSHA: "sha",
		}, clusterPage.Items, nil)
		if err != nil {
			t.Fatal(err)
		}

		var wait sync.WaitGroup
		errs := make(chan error, len(onboarding.Targets))
		for _, target := range onboarding.Targets {
			wait.Add(1)
			go func() {
				defer wait.Done()
				if err := repository.UpdateApplicationDeployment(
					ctx, target.ID, "failed", "Unknown", "Unknown", "rejected",
				); err != nil {
					errs <- err
				}
			}()
		}
		wait.Wait()
		close(errs)
		if err := <-errs; err != nil {
			t.Fatal(err)
		}

		settled, err := repository.GetApplicationOnboarding(ctx, onboarding.ID)
		if err != nil {
			t.Fatal(err)
		}
		if settled.Status != model.OnboardingFailed {
			t.Fatalf(
				"attempt %d: every target failed but the onboarding is %q",
				attempt, settled.Status,
			)
		}
		if settled.CompletedAt == nil {
			t.Fatalf("attempt %d: terminal onboarding has no completed_at", attempt)
		}
	}
}

// TestGetKubespinArgoDetails simulates kubespin's own schema as test fixtures
// — fleet_registry and cluster_argocd_details are owned by kubespin, not by
// kubeops's migrations, so they do not exist until a test (or kubespin
// itself) creates them. It proves the lookup matches by cluster name, filters
// on phase='ready' with no special-casing of any other phase, and returns
// pgx.ErrNoRows for a cluster kubespin has never captured Argo CD details for.
func TestGetKubespinArgoDetails(t *testing.T) {
	databaseURL := integrationDatabaseURL(t)

	ctx := context.Background()
	repository, err := Open(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		repository.pool.Exec(context.Background(), "DROP TABLE IF EXISTS cluster_argocd_details, fleet_registry")
		repository.Close()
	})

	if _, err := repository.pool.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS fleet_registry (
			cluster_id text PRIMARY KEY,
			phase text NOT NULL
		)`); err != nil {
		t.Fatal(err)
	}
	if _, err := repository.pool.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS cluster_argocd_details (
			cluster_id text PRIMARY KEY REFERENCES fleet_registry(cluster_id) ON DELETE CASCADE,
			kube_context text NOT NULL,
			argocd_endpoint text NOT NULL,
			argocd_username text NOT NULL,
			argocd_password text NOT NULL,
			captured_at timestamptz NOT NULL DEFAULT NOW(),
			updated_at timestamptz NOT NULL DEFAULT NOW()
		)`); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		repository.pool.Exec(context.Background(), "TRUNCATE cluster_argocd_details, fleet_registry CASCADE")
	})

	if _, err := repository.pool.Exec(ctx, `
		INSERT INTO fleet_registry (cluster_id, phase) VALUES
			('prod', 'ready'), ('retired', 'decommissioned')`); err != nil {
		t.Fatal(err)
	}
	// kubespin writes a bare host or IP with no scheme, the way it does in
	// production (an ELB hostname, a node IP) — the lookup must add https://.
	if _, err := repository.pool.Exec(ctx, `
		INSERT INTO cluster_argocd_details (cluster_id, kube_context, argocd_endpoint, argocd_username, argocd_password)
		VALUES
			('prod', 'prod-ctx', 'argo.prod.example.test', 'admin', 'secret'),
			('retired', 'retired-ctx', 'argo.retired.example.test', 'admin', 'secret')`); err != nil {
		t.Fatal(err)
	}

	details, err := repository.GetKubespinArgoDetails(ctx, "prod")
	if err != nil {
		t.Fatal(err)
	}
	if details.Endpoint != "https://argo.prod.example.test" || details.Username != "admin" {
		t.Fatalf("unexpected details: %#v", details)
	}

	if _, err := repository.GetKubespinArgoDetails(ctx, "retired"); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("expected pgx.ErrNoRows for a decommissioned cluster, got %v", err)
	}
	if _, err := repository.GetKubespinArgoDetails(ctx, "unknown"); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("expected pgx.ErrNoRows for an unknown cluster, got %v", err)
	}
}

func TestArgoTargetsAndCloudSourcesConfigRoundTrip(t *testing.T) {
	databaseURL := integrationDatabaseURL(t)

	ctx := context.Background()
	repository, err := Open(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		repository.pool.Exec(context.Background(), truncateIntegrationData)
		repository.Close()
	})
	if _, err := repository.pool.Exec(ctx, truncateIntegrationData); err != nil {
		t.Fatal(err)
	}

	source := model.CloudSource{
		ID: "aws-test", Provider: model.ProviderAWS, Name: "AWS Test",
		ScopeID: "465532803838", Regions: []string{"us-east-1"}, Enabled: true,
		RoleARN: "arn:aws:iam::465532803838:role/KubeOpsInventory",
	}
	if err := repository.UpsertSources(ctx, []model.CloudSource{source}); err != nil {
		t.Fatal(err)
	}

	// A row left over from local kubeconfig discovery must not reach the
	// syncer, which has no provider for it.
	if _, err := repository.pool.Exec(ctx, `
		INSERT INTO cloud_sources (id, provider, name, scope_id, regions, enabled)
		VALUES ('docker-legacy', 'docker', 'Docker', 'local', '{local}', true)`); err != nil {
		t.Fatal(err)
	}

	configured, err := repository.ListCloudSourcesConfig(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(configured) != 1 || configured[0].RoleARN != source.RoleARN {
		t.Fatalf("unexpected cloud source config: %#v, %v", configured, err)
	}

	key := make([]byte, secure.KeyBytes)
	tokenCiphertext, tokenNonce, err := secure.Encrypt(key, []byte("api-token"))
	if err != nil {
		t.Fatal(err)
	}
	passwordCiphertext, passwordNonce, err := secure.Encrypt(key, []byte("ui-password"))
	if err != nil {
		t.Fatal(err)
	}

	target := model.EncryptedArgoTarget{
		SourceID: source.ID, ProviderResourceID: "arn:aws:eks:us-east-1:465532803838:cluster/eks-spot-dev-02",
		ServerURL: "https://argocd.example.test", TokenCiphertext: tokenCiphertext, TokenNonce: tokenNonce,
		CACert: "-----BEGIN CERTIFICATE-----\ntest\n-----END CERTIFICATE-----\n",
		UIURL:  "https://argocd.example.test", Username: "kubeops",
		PasswordCiphertext: passwordCiphertext, PasswordNonce: passwordNonce,
	}
	if err := repository.UpsertArgoTarget(ctx, target); err != nil {
		t.Fatal(err)
	}

	targets, err := repository.ListArgoTargets(ctx, key)
	if err != nil {
		t.Fatal(err)
	}
	if len(targets) != 1 {
		t.Fatalf("expected one Argo target, got %#v", targets)
	}
	got := targets[0]
	if got.SourceID != target.SourceID || got.ProviderResourceID != target.ProviderResourceID ||
		got.ServerURL != target.ServerURL || got.Token != "api-token" || got.Password != "ui-password" ||
		got.UIURL != target.UIURL || got.Username != target.Username {
		t.Fatalf("unexpected decrypted target: %#v", got)
	}
	if got.CAFile == "" {
		t.Fatal("expected a CA file to be written for a target with ca_cert set")
	}
	caContent, err := os.ReadFile(got.CAFile)
	if err != nil {
		t.Fatal(err)
	}
	if string(caContent) != target.CACert {
		t.Fatalf("CA file content = %q, want %q", caContent, target.CACert)
	}

	if _, err := repository.ListArgoTargets(ctx, nil); err == nil {
		t.Fatal("expected an error when a row exists but no decryption key is configured")
	}
}

func TestStaleSourceIDs(t *testing.T) {
	databaseURL := integrationDatabaseURL(t)

	ctx := context.Background()
	repository, err := Open(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		repository.pool.Exec(context.Background(), truncateIntegrationData)
		repository.Close()
	})
	if _, err := repository.pool.Exec(ctx, truncateIntegrationData); err != nil {
		t.Fatal(err)
	}

	sources := []model.CloudSource{
		{ID: "never-synced", Provider: model.ProviderAWS, Name: "Never", ScopeID: "1", Enabled: true},
		{ID: "fresh", Provider: model.ProviderAWS, Name: "Fresh", ScopeID: "2", Enabled: true},
		{ID: "old", Provider: model.ProviderGCP, Name: "Old", ScopeID: "3", Enabled: true},
		{ID: "old-running", Provider: model.ProviderGCP, Name: "Running", ScopeID: "4", Enabled: true},
		{ID: "disabled", Provider: model.ProviderAzure, Name: "Disabled", ScopeID: "5", Enabled: false},
		{ID: "unscoped", Provider: model.ProviderAzure, Name: "Unscoped", ScopeID: "6", Enabled: true},
	}
	if err := repository.UpsertSources(ctx, sources); err != nil {
		t.Fatal(err)
	}
	if _, err := repository.pool.Exec(ctx, `
		UPDATE cloud_sources SET last_sync_at = CASE id
			WHEN 'fresh' THEN NOW() - INTERVAL '1 minute'
			ELSE NOW() - INTERVAL '1 hour' END
		WHERE id <> 'never-synced'`); err != nil {
		t.Fatal(err)
	}
	if _, err := repository.StartSync(ctx, "old-running", "manual", time.Hour); err != nil {
		t.Fatal(err)
	}

	got, err := repository.StaleSourceIDs(ctx,
		[]string{"never-synced", "fresh", "old", "old-running", "disabled"}, 5*time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"never-synced", "old"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("StaleSourceIDs = %v, want %v", got, want)
	}
}
