package onboarding

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/GitOpsHub/kubeops/backend/internal/config"
	"github.com/GitOpsHub/kubeops/backend/internal/model"
	"github.com/GitOpsHub/kubeops/backend/internal/secure"
	"github.com/GitOpsHub/kubeops/backend/internal/store"
	"github.com/jackc/pgx/v5"
)

type fakeRepository struct {
	// mu serializes access: Create and Reconcile drive targets concurrently.
	mu              sync.Mutex
	clusters        []model.Cluster
	record          model.ApplicationOnboarding
	active          []model.ApplicationDeployment
	updates         map[string]model.ApplicationDeployment
	access          model.EncryptedArgoAccess
	filter          model.ApplicationOnboardingFilter
	valuesDigest    string
	valuesCommitSHA string
	// restarted records the onboardings whose deployment-timeout window was reopened.
	restarted []string
	// existingID is the onboarding already holding the requested name, if any.
	existingID string
	// activeByNamespace lets duplicate behavior vary by deployment scope.
	activeByNamespace map[string]string
	lookedUpNamespace string
	// createErr overrides the result of CreateApplicationOnboarding.
	createErr error
	// valuesErr and restartErr fail UpdateApplicationOnboardingValues and
	// RestartApplicationDeploymentAttempts, the steps after a values commit.
	valuesErr  error
	restartErr error
	// kubespinArgo maps cluster name to the Argo CD details GetKubespinArgoDetails
	// returns; a cluster name absent here returns pgx.ErrNoRows, as it does when
	// kubespin has no ready entry for that cluster.
	kubespinArgo map[string]model.KubespinArgoCDDetails
	// kubespinLookups counts calls per cluster name, so tests can assert a
	// resolved client is cached rather than re-queried on every use.
	kubespinLookups map[string]int
}

func (f *fakeRepository) GetClustersByIDs(context.Context, []string) ([]model.Cluster, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.clusters, nil
}

func (f *fakeRepository) GetKubespinArgoDetails(
	_ context.Context,
	clusterName string,
) (model.KubespinArgoCDDetails, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.kubespinLookups != nil {
		f.kubespinLookups[clusterName]++
	}
	details, ok := f.kubespinArgo[clusterName]
	if !ok {
		return model.KubespinArgoCDDetails{}, pgx.ErrNoRows
	}
	return details, nil
}
func (f *fakeRepository) ActiveApplicationOnboardingID(
	_ context.Context,
	_ string,
	namespace string,
) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.lookedUpNamespace = namespace
	if f.activeByNamespace != nil {
		return f.activeByNamespace[namespace], nil
	}
	return f.existingID, nil
}
func (f *fakeRepository) CreateApplicationOnboarding(
	_ context.Context,
	record model.ApplicationOnboarding,
	clusters []model.Cluster,
	regionValues map[string]bool,
) (model.ApplicationOnboarding, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.createErr != nil {
		return model.ApplicationOnboarding{}, f.createErr
	}
	record.ID = "onboarding-1"
	record.Status = "progressing"
	record.CreatedAt = time.Now()
	for index, cluster := range clusters {
		record.Targets = append(record.Targets, model.ApplicationDeployment{
			ID: "target-" + string(rune('1'+index)), OnboardingID: record.ID,
			ClusterID: cluster.ID, ClusterName: cluster.Name, Region: cluster.Location,
			SourceID:           cluster.SourceID,
			ProviderResourceID: cluster.ProviderResourceID,
			ArgoApplication:    scopedIdentity(record.Name, record.Environment, record.Region),
			HasRegionValues:    regionValues[cluster.Location],
			Status:             "creating", SyncStatus: "Unknown", HealthStatus: "Unknown",
			CreatedAt: time.Now(),
		})
	}
	f.record = record
	return record, nil
}
func (f *fakeRepository) GetApplicationOnboarding(
	context.Context,
	string,
) (model.ApplicationOnboarding, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for index := range f.record.Targets {
		if update, ok := f.updates[f.record.Targets[index].ID]; ok {
			f.record.Targets[index] = update
		}
	}
	return f.record, nil
}
func (f *fakeRepository) ListApplicationOnboardings(
	_ context.Context,
	filter model.ApplicationOnboardingFilter,
) (model.ApplicationOnboardingPage, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.filter = filter
	return model.ApplicationOnboardingPage{
		Items: []model.ApplicationOnboarding{f.record},
		Total: 1, Page: filter.Page, PageSize: filter.PageSize,
	}, nil
}
func (f *fakeRepository) ListActiveApplicationDeployments(
	context.Context,
) ([]model.ApplicationDeployment, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.active, nil
}
func (f *fakeRepository) UpdateApplicationOnboardingValues(
	_ context.Context,
	_ string,
	valuesDigest string,
	valuesCommitSHA string,
) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.valuesErr != nil {
		return f.valuesErr
	}
	f.valuesDigest = valuesDigest
	f.valuesCommitSHA = valuesCommitSHA
	f.record.ValuesDigest = valuesDigest
	f.record.ValuesCommitSHA = valuesCommitSHA
	return nil
}
func (f *fakeRepository) UpdateApplicationDeployment(
	_ context.Context,
	id, status, syncStatus, healthStatus, message string,
) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.updates == nil {
		f.updates = make(map[string]model.ApplicationDeployment)
	}
	target := f.updates[id]
	if target.ID == "" {
		for _, existing := range f.record.Targets {
			if existing.ID == id {
				target = existing
				break
			}
		}
	}
	target.ID = id
	target.Status = status
	target.SyncStatus = syncStatus
	target.HealthStatus = healthStatus
	target.Message = message
	f.updates[id] = target
	return nil
}
func (f *fakeRepository) RestartApplicationDeploymentAttempts(
	_ context.Context,
	onboardingID string,
) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.restartErr != nil {
		return f.restartErr
	}
	f.restarted = append(f.restarted, onboardingID)
	for index := range f.active {
		f.active[index].AttemptStartedAt = time.Now()
	}
	return nil
}
func (f *fakeRepository) UpsertArgoAccess(
	_ context.Context,
	access model.EncryptedArgoAccess,
) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.access = access
	return nil
}

type fakeArgoClient struct {
	mu        sync.Mutex
	created   ApplicationSpec
	synced    string
	deleted   string
	state     ApplicationState
	err       error
	createErr error
	getErr    error
	syncErr   error
	deleteErr error
	// Resource-tree responses and the ref the last delete was asked for.
	resources       []ResourceNode
	manifest        string
	desiredManifest string
	desiredErr      error
	resourceErr     error
	deletedResource ResourceRef
	logStream       string
	// Console calls.
	logQuery     LogQuery
	status       ArgoAppStatus
	events       []ArgoEvent
	eventQuery   EventQuery
	syncedNames  []string
	syncOptions  SyncOptions
	terminated   string
	terminateErr error
	// Repository credentials registered before each create.
	repoCreds    []RepositoryCredentials
	repoCredsErr error
}

type fakeValuesRepositoryManager struct {
	repository ValuesRepository
	err        error
	deleted    string
	regions    map[string]string
	name       string
	replicas   int32
	update     ValuesUpdate
	// calls counts Ensure invocations, so a refused onboarding can be shown to
	// have left no repository behind.
	calls int
	// Values history and rollback.
	history      []ValuesCommit
	historyErr   error
	historyPath  string
	historyLimit int
	valuesAt     map[string]string
	valuesAtErr  error
	restore      ValuesUpdate
	restoreErr   error
	restoredPath string
	restoredSHA  string
}

func (f *fakeValuesRepositoryManager) Ensure(
	_ context.Context,
	name string,
	_ string,
	baseValues string,
	regionValues map[string]string,
	targetRegions []string,
) (ValuesRepository, error) {
	f.calls++
	f.name = name
	f.regions = regionValues
	if f.repository.ValuesYAML == "" {
		f.repository.ValuesYAML = baseValues
	}
	if f.repository.RegionValues == nil {
		f.repository.RegionValues = regionSet(targetRegions)
	}
	return f.repository, f.err
}
func (f *fakeValuesRepositoryManager) ValuesHistory(
	_ context.Context,
	_, _, path string,
	limit int,
) ([]ValuesCommit, error) {
	f.historyPath, f.historyLimit = path, limit
	return f.history, f.historyErr
}
func (f *fakeValuesRepositoryManager) ValuesAt(_ context.Context, _, path, ref string) (string, error) {
	f.historyPath = path
	return f.valuesAt[ref], f.valuesAtErr
}
func (f *fakeValuesRepositoryManager) RestoreValues(
	_ context.Context,
	_, _, path, sha string,
) (ValuesUpdate, error) {
	f.restoredPath, f.restoredSHA = path, sha
	return f.restore, f.restoreErr
}
func (f *fakeValuesRepositoryManager) UpdateReplicas(
	_ context.Context,
	_, _, _, _ string,
	replicas int32,
) (ValuesUpdate, error) {
	f.replicas = replicas
	return f.update, f.err
}

func (f *fakeArgoClient) EnsureRepositoryCredentials(
	_ context.Context,
	creds RepositoryCredentials,
) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.repoCreds = append(f.repoCreds, creds)
	return f.repoCredsErr
}

func (f *fakeArgoClient) CreateApplication(
	_ context.Context,
	spec ApplicationSpec,
) (ApplicationState, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.created = spec
	if f.createErr != nil {
		return f.state, f.createErr
	}
	return f.state, f.err
}
func (f *fakeArgoClient) GetApplication(
	context.Context,
	string,
	string,
) (ApplicationState, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.getErr != nil {
		return f.state, f.getErr
	}
	return f.state, f.err
}
func (f *fakeArgoClient) SyncApplication(
	_ context.Context,
	name, _ string,
	options SyncOptions,
) (ApplicationState, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.synced = name
	f.syncedNames = append(f.syncedNames, name)
	f.syncOptions = options
	if f.syncErr != nil {
		return f.state, f.syncErr
	}
	return f.state, f.err
}
func (f *fakeArgoClient) DeleteApplication(
	_ context.Context,
	name, _ string,
) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.deleted = name
	if f.deleteErr != nil {
		return f.deleteErr
	}
	return f.err
}
func (f *fakeArgoClient) ApplicationResources(
	_ context.Context,
	_, _ string,
) ([]ResourceNode, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.resources, f.resourceErr
}
func (f *fakeArgoClient) ResourceManifest(
	_ context.Context,
	_, _ string,
	_ ResourceRef,
) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.manifest, f.resourceErr
}
func (f *fakeArgoClient) DesiredResourceManifest(
	_ context.Context,
	_, _ string,
	_ ResourceRef,
) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.desiredManifest, f.desiredErr
}
func (f *fakeArgoClient) DeleteResource(
	_ context.Context,
	_, _ string,
	ref ResourceRef,
) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.deletedResource = ref
	return f.resourceErr
}
func (f *fakeArgoClient) Logs(
	_ context.Context,
	_, _ string,
	query LogQuery,
) (io.ReadCloser, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.logQuery = query
	if f.resourceErr != nil {
		return nil, f.resourceErr
	}
	return io.NopCloser(strings.NewReader(f.logStream)), nil
}
func (f *fakeArgoClient) ApplicationStatus(context.Context, string, string) (ArgoAppStatus, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.status, f.resourceErr
}
func (f *fakeArgoClient) ApplicationEvents(
	_ context.Context,
	_, _ string,
	query EventQuery,
) ([]ArgoEvent, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.eventQuery = query
	return f.events, f.resourceErr
}
func (f *fakeArgoClient) TerminateOperation(_ context.Context, name, _ string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.terminated = name
	return f.terminateErr
}

func TestResourceManifestsAllowsControllerGeneratedResourceWithoutDesiredObject(t *testing.T) {
	target := model.ApplicationDeployment{
		ID: "target-1", SourceID: "gcp", ProviderResourceID: "projects/test/clusters/gke",
		ArgoApplication: "nginx",
	}
	client := &fakeArgoClient{
		manifest:   "apiVersion: v1\nkind: Pod\n",
		desiredErr: ErrResourceNotFound,
	}
	service := &Service{
		store: &fakeRepository{record: model.ApplicationOnboarding{
			ID: "onboarding-1", Targets: []model.ApplicationDeployment{target},
		}},
		config: config.OnboardingConfig{
			ArgoNamespace: "argo-cd", RequestTimeout: time.Second,
		},
		clients: map[string]ArgoClient{
			targetKey(target.SourceID, target.ProviderResourceID): client,
		},
	}

	comparison, err := service.ResourceManifests(
		context.Background(),
		"onboarding-1",
		target.ID,
		ResourceRef{Version: "v1", Kind: "Pod", Namespace: "nginx", Name: "nginx-123"},
	)
	if err != nil {
		t.Fatal(err)
	}
	if comparison.LiveManifest != client.manifest || comparison.DesiredManifest != "" {
		t.Fatalf("unexpected comparison: %#v", comparison)
	}
}

// A missing Argo CD application is reported by identity so a deployment log
// says which application and namespace were looked up, while still matching
// ErrApplicationNotFound for the status mapping in the HTTP layer.
func TestResourceReadsNameTheMissingApplication(t *testing.T) {
	target := model.ApplicationDeployment{
		ID: "target-1", SourceID: "gcp", ProviderResourceID: "projects/test/clusters/gke",
		ArgoApplication: "nginx",
	}
	newService := func() *Service {
		return &Service{
			store: &fakeRepository{record: model.ApplicationOnboarding{
				ID: "onboarding-1", Targets: []model.ApplicationDeployment{target},
			}},
			config: config.OnboardingConfig{
				ArgoNamespace: "argo-cd", RequestTimeout: time.Second,
			},
			clients: map[string]ArgoClient{
				targetKey(target.SourceID, target.ProviderResourceID): &fakeArgoClient{
					resourceErr: ErrApplicationNotFound,
				},
			},
		}
	}
	ref := ResourceRef{Version: "v1", Kind: "Pod", Namespace: "nginx", Name: "nginx-123"}

	for _, test := range []struct {
		name string
		call func(*Service) error
	}{
		{name: "resource tree", call: func(s *Service) error {
			_, err := s.Resources(context.Background(), "onboarding-1", target.ID)
			return err
		}},
		{name: "resource manifests", call: func(s *Service) error {
			_, err := s.ResourceManifests(context.Background(), "onboarding-1", target.ID, ref)
			return err
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			err := test.call(newService())
			if !errors.Is(err, ErrApplicationNotFound) {
				t.Fatalf("unexpected error: %v", err)
			}
			if !strings.Contains(err.Error(), `"nginx"`) ||
				!strings.Contains(err.Error(), `"argo-cd"`) {
				t.Fatalf("error names neither application nor namespace: %v", err)
			}
		})
	}
}

func TestDefaultsIncludeValuesRepositoryCoordinates(t *testing.T) {
	service := &Service{config: config.OnboardingConfig{
		HelmRepoURL:      "oci://ghcr.io/gitopshub/charts",
		HelmChart:        "kubeops",
		HelmRevision:     "1.0.0",
		HelmDefaultsYAML: "replicaCount: 2\n",
		GitHubWebURL:     "https://github.example.test",
		GitHubOrg:        "platform",
		GitHubBranch:     "main",
	}}

	defaults := service.Defaults()
	if defaults.ValuesRepositoryBaseURL != "https://github.example.test/platform" ||
		defaults.ValuesRevision != "main" {
		t.Fatalf("unexpected repository defaults: %#v", defaults)
	}
}

// The UI builds its environment and region pickers from Defaults, so every
// published choice must pass validation and nothing else may.
func TestDefaultsPublishTheReleaseContextsValidationAccepts(t *testing.T) {
	for _, mutations := range []bool{true, false} {
		service := &Service{
			config: config.OnboardingConfig{
				HelmRepoURL: "repo", HelmChart: "chart", HelmRevision: "1",
				HelmDefaultsYAML: "replicaCount: 1\n", ConsoleMutations: mutations,
			},
			github: &fakeValuesRepositoryManager{},
		}
		defaults := service.Defaults()
		if defaults.Capabilities.ConsoleMutations != mutations {
			t.Fatalf("expected consoleMutations=%t, got %#v", mutations, defaults.Capabilities)
		}
		if len(defaults.Environments) == 0 || len(defaults.Regions) == 0 {
			t.Fatalf("expected release contexts, got %#v", defaults)
		}
		valid := CreateInput{
			Name: "payments", Namespace: "payments", ClusterIDs: []string{"cluster-1"},
			ValuesYAML: "replicaCount: 1\n",
		}
		for _, environment := range defaults.Environments {
			for _, region := range defaults.Regions {
				input := valid
				input.Environment, input.Region = environment, region
				if err := service.validateInput(input); err != nil {
					t.Fatalf("published %s/%s was rejected: %v", environment, region, err)
				}
			}
		}
		for _, input := range []CreateInput{
			{Environment: "staging", Region: defaults.Regions[0]},
			{Environment: defaults.Environments[0], Region: "eu-west-1"},
		} {
			candidate := valid
			candidate.Environment, candidate.Region = input.Environment, input.Region
			if err := service.validateInput(candidate); err == nil {
				t.Fatalf("unpublished %s/%s was accepted", input.Environment, input.Region)
			}
		}
		// Callers must not be able to edit the package-level lists through the
		// response.
		defaults.Environments[0] = "mutated"
		if Environments[0] == "mutated" {
			t.Fatal("Defaults exposed the shared environment list")
		}
	}
}

func TestJoinChoices(t *testing.T) {
	for _, test := range []struct {
		choices []string
		want    string
	}{
		{[]string{"a"}, "a"},
		{[]string{"us-east-1", "us-east-2"}, "us-east-1 or us-east-2"},
		{[]string{"dev", "qa", "prod"}, "dev, qa, or prod"},
	} {
		if got := joinChoices(test.choices); got != test.want {
			t.Errorf("joinChoices(%v) = %q, want %q", test.choices, got, test.want)
		}
	}
}

func TestCreateApplicationOnboarding(t *testing.T) {
	cluster := model.Cluster{
		ID: "cluster-1", Name: "prod", SourceID: "aws",
		ProviderResourceID: "arn:cluster/prod",
	}
	repository := &fakeRepository{clusters: []model.Cluster{cluster}}
	client := &fakeArgoClient{state: ApplicationState{
		SyncStatus: "OutOfSync", HealthStatus: "Progressing",
	}}
	valuesManager := &fakeValuesRepositoryManager{repository: ValuesRepository{
		Name: "payments", URL: "https://github.com/GitOpsHub/payments",
		CloneURL: "https://github.com/GitOpsHub/payments.git",
		Revision: "main", CommitSHA: "commit-1",
	}}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			HelmRepoURL: "https://charts.example.test", HelmChart: "global-app",
			HelmRevision: "1.2.3", ArgoProject: "platform", ArgoNamespace: "argo-cd",
			RequestTimeout: time.Second, HelmDefaultsYAML: "replicaCount: 2\n",
		},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): client},
		github:  valuesManager,
	}

	record, err := service.Create(context.Background(), CreateInput{
		Name: "payments", Namespace: "payments", ClusterIDs: []string{"cluster-1"},
		ValuesYAML: "replicaCount: 2\n",
	})
	if err != nil {
		t.Fatal(err)
	}
	if client.created.Chart != "global-app" || client.created.Project != "platform" {
		t.Fatalf("unexpected application spec: %#v", client.created)
	}
	if record.ValuesDigest == "" || record.Targets[0].Status != "progressing" {
		t.Fatalf("unexpected record: %#v", record)
	}
	if record.Environment != "dev" {
		t.Fatalf("expected default environment, got %q", record.Environment)
	}
	if record.Region != "us-east-1" {
		t.Fatalf("expected default application region, got %#v", record)
	}
	if record.Namespace != "payments-dev-us-east-1" ||
		record.Targets[0].ArgoApplication != "payments-dev-us-east-1" ||
		client.created.Name != "payments-dev-us-east-1" ||
		valuesManager.name != "payments" {
		t.Fatalf("deployment identity was not scoped: %#v, %#v", record, client.created)
	}
	if client.created.ValuesRepoURL != valuesManager.repository.CloneURL ||
		record.ValuesRepositoryURL != valuesManager.repository.URL {
		t.Fatalf("unexpected values repository: %#v, %#v", client.created, record)
	}
}

// A second onboarding of the same name would claim the Argo CD application the
// first one already owns, so it is refused before any GitHub or Argo CD work.
func TestCreateApplicationOnboardingRejectsDuplicateName(t *testing.T) {
	cluster := model.Cluster{
		ID: "cluster-1", Name: "prod", SourceID: "aws",
		ProviderResourceID: "arn:cluster/prod",
	}
	repository := &fakeRepository{
		clusters:   []model.Cluster{cluster},
		existingID: "onboarding-1",
	}
	client := &fakeArgoClient{}
	valuesManager := &fakeValuesRepositoryManager{}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			HelmRepoURL: "https://charts.example.test", HelmChart: "global-app",
			HelmRevision: "1.2.3", ArgoProject: "platform", ArgoNamespace: "argo-cd",
			RequestTimeout: time.Second, HelmDefaultsYAML: "replicaCount: 2\n",
		},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): client},
		github:  valuesManager,
	}

	_, err := service.Create(context.Background(), CreateInput{
		Name: "payments", Namespace: "payments", ClusterIDs: []string{"cluster-1"},
		ValuesYAML: "replicaCount: 2\n",
	})

	var conflict ConflictError
	if !errors.As(err, &conflict) {
		t.Fatalf("expected a conflict, got %v", err)
	}
	if valuesManager.calls != 0 {
		t.Fatalf("GitHub was touched %d times for a refused onboarding", valuesManager.calls)
	}
	if client.created.Name != "" {
		t.Fatalf("Argo CD was asked to create %q for a refused onboarding", client.created.Name)
	}
	if repository.lookedUpNamespace != "payments-dev-us-east-1" {
		t.Fatalf("duplicate lookup used %q", repository.lookedUpNamespace)
	}
}

func TestCreateApplicationOnboardingAllowsDifferentEnvironment(t *testing.T) {
	cluster := model.Cluster{
		ID: "cluster-1", Name: "prod", SourceID: "aws",
		ProviderResourceID: "arn:cluster/prod",
	}
	repository := &fakeRepository{
		clusters: []model.Cluster{cluster},
		activeByNamespace: map[string]string{
			"payments-dev-us-east-1": "existing-dev-onboarding",
		},
	}
	client := &fakeArgoClient{}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			HelmRepoURL: "https://charts.example.test", HelmChart: "global-app",
			HelmRevision: "1.2.3", ArgoProject: "platform", ArgoNamespace: "argo-cd",
			RequestTimeout: time.Second, HelmDefaultsYAML: "replicaCount: 2\n",
		},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): client},
		github:  &fakeValuesRepositoryManager{},
	}

	record, err := service.Create(context.Background(), CreateInput{
		Name: "payments", Namespace: "payments", Environment: "qa", Region: "us-east-1",
		ClusterIDs: []string{"cluster-1"}, ValuesYAML: "replicaCount: 2\n",
	})
	if err != nil {
		t.Fatal(err)
	}
	if record.Namespace != "payments-qa-us-east-1" ||
		client.created.Name != "payments-qa-us-east-1" {
		t.Fatalf("qa onboarding did not get an isolated identity: %#v, %#v", record, client.created)
	}
}

// The unique index is the real guard: two requests can pass the lookup at once.
func TestCreateApplicationOnboardingReportsRacedDuplicate(t *testing.T) {
	cluster := model.Cluster{
		ID: "cluster-1", Name: "prod", SourceID: "aws",
		ProviderResourceID: "arn:cluster/prod",
	}
	repository := &fakeRepository{
		clusters:  []model.Cluster{cluster},
		createErr: store.ErrOnboardingExists,
	}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			HelmRepoURL: "https://charts.example.test", HelmChart: "global-app",
			HelmRevision: "1.2.3", ArgoProject: "platform", ArgoNamespace: "argo-cd",
			RequestTimeout: time.Second, HelmDefaultsYAML: "replicaCount: 2\n",
		},
		clients: map[string]ArgoClient{
			targetKey("aws", "arn:cluster/prod"): &fakeArgoClient{},
		},
		github: &fakeValuesRepositoryManager{},
	}

	_, err := service.Create(context.Background(), CreateInput{
		Name: "payments", Namespace: "payments", ClusterIDs: []string{"cluster-1"},
		ValuesYAML: "replicaCount: 2\n",
	})

	var conflict ConflictError
	if !errors.As(err, &conflict) {
		t.Fatalf("expected a conflict, got %v", err)
	}
}

func TestCreateApplicationOnboardingLayersRegionValues(t *testing.T) {
	east := model.Cluster{
		ID: "cluster-1", Name: "prod-east", SourceID: "aws",
		ProviderResourceID: "arn:cluster/east", Location: "us-east-1",
	}
	west := model.Cluster{
		ID: "cluster-2", Name: "prod-west", SourceID: "aws",
		ProviderResourceID: "arn:cluster/west", Location: "eu-west-1",
	}
	repository := &fakeRepository{clusters: []model.Cluster{east, west}}
	state := ApplicationState{SyncStatus: "OutOfSync", HealthStatus: "Progressing"}
	eastClient := &fakeArgoClient{state: state}
	westClient := &fakeArgoClient{state: state}
	valuesManager := &fakeValuesRepositoryManager{repository: ValuesRepository{
		Name: "payments", CloneURL: "https://github.com/GitOpsHub/payments.git",
		Revision: "main",
	}}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			HelmRepoURL: "https://charts.example.test", HelmChart: "global-app",
			HelmRevision: "1.2.3", ArgoProject: "platform", ArgoNamespace: "argo-cd",
			RequestTimeout: time.Second, HelmDefaultsYAML: "replicaCount: 2\n",
		},
		clients: map[string]ArgoClient{
			targetKey("aws", "arn:cluster/east"): eastClient,
			targetKey("aws", "arn:cluster/west"): westClient,
		},
		github: valuesManager,
	}

	_, err := service.Create(context.Background(), CreateInput{
		Name: "payments", Namespace: "payments",
		ClusterIDs: []string{"cluster-1", "cluster-2"},
		ValuesYAML: "replicaCount: 2\n",
		RegionValues: map[string]string{
			"us-east-1": "replicaCount: 5\n",
			// Blank and untargeted regions must never reach the values repository.
			"eu-west-1":  "   ",
			"ap-south-1": "replicaCount: 9\n",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(valuesManager.regions) != 1 || valuesManager.regions["us-east-1"] != "replicaCount: 5\n" {
		t.Fatalf("unexpected committed region values: %#v", valuesManager.regions)
	}
	// Only the region with a committed override may be layered by Argo CD.
	if eastClient.created.Region != "us-east-1" {
		t.Fatalf("expected us-east-1 override, got %q", eastClient.created.Region)
	}
	if westClient.created.Region != "" {
		t.Fatalf("expected no override for eu-west-1, got %q", westClient.created.Region)
	}
}

func TestImageFromValues(t *testing.T) {
	tests := []struct {
		name   string
		values string
		want   string
	}{
		{
			name:   "tagged image",
			values: "image:\n  repository: nginxinc/nginx-unprivileged\n  tag: 1.27-alpine\n",
			want:   "nginxinc/nginx-unprivileged:1.27-alpine",
		},
		{
			name:   "digest takes precedence",
			values: "image:\n  repository: ghcr.io/example/api\n  tag: latest\n  digest: sha256:abc123\n",
			want:   "ghcr.io/example/api@sha256:abc123",
		},
		{
			name:   "missing tag uses latest",
			values: "image:\n  repository: nginx\n",
			want:   "nginx:latest",
		},
		{name: "missing image", values: "replicaCount: 2\n", want: ""},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := imageFromValues(test.values); got != test.want {
				t.Fatalf("imageFromValues() = %q, want %q", got, test.want)
			}
		})
	}
}

func TestCreateApplicationOnboardingReusesGitHubValues(t *testing.T) {
	cluster := model.Cluster{
		ID: "cluster-1", Name: "prod", SourceID: "aws",
		ProviderResourceID: "arn:cluster/prod",
	}
	repository := &fakeRepository{clusters: []model.Cluster{cluster}}
	client := &fakeArgoClient{}
	existingValues := "replicaCount: 9\n"
	valuesManager := &fakeValuesRepositoryManager{repository: ValuesRepository{
		Name: "payments", URL: "https://github.com/GitOpsHub/payments",
		CloneURL: "https://github.com/GitOpsHub/payments.git",
		Revision: "main", CommitSHA: "existing-commit",
		ValuesYAML: existingValues, Existing: true,
	}}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			HelmRepoURL: "repo", HelmChart: "chart", HelmRevision: "1",
			ArgoProject: "default", ArgoNamespace: "argo-cd",
			RequestTimeout: time.Second, HelmDefaultsYAML: "{}\n",
		},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): client},
		github:  valuesManager,
	}

	record, err := service.Create(context.Background(), CreateInput{
		Name: "payments", Namespace: "payments", ClusterIDs: []string{"cluster-1"},
		ValuesYAML: "replicaCount: 2\n",
	})
	if err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256([]byte(existingValues))
	if record.ValuesDigest != "sha256:"+hex.EncodeToString(digest[:]) ||
		record.ValuesCommitSHA != "existing-commit" ||
		record.ValuesRepositoryCloneURL != valuesManager.repository.CloneURL {
		t.Fatalf("existing repository metadata was not persisted: %#v", record)
	}
}

func TestSyncRecreatesMissingApplicationAndSynchronizesIt(t *testing.T) {
	target := model.ApplicationDeployment{
		ID: "target-1", ClusterName: "prod", SourceID: "aws",
		ProviderResourceID: "arn:cluster/prod", ArgoApplication: "payments",
		Status: "failed", SyncStatus: "Unknown", HealthStatus: "Unknown",
	}
	repository := &fakeRepository{record: model.ApplicationOnboarding{
		ID: "onboarding-1", Name: "payments", Namespace: "payments",
		ChartRepoURL: "repo", ChartName: "chart", ChartRevision: "1",
		ValuesRepositoryURL:      "https://github.com/GitOpsHub/payments",
		ValuesRepositoryCloneURL: "https://github.com/GitOpsHub/payments.git",
		ValuesRevision:           "main", Targets: []model.ApplicationDeployment{target},
	}}
	client := &fakeArgoClient{
		state: ApplicationState{SyncStatus: "Synced", HealthStatus: "Healthy"},
	}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			ArgoProject: "default", ArgoNamespace: "argo-cd", RequestTimeout: time.Second,
		},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): client},
	}

	if _, err := service.Sync(context.Background(), "onboarding-1"); err != nil {
		t.Fatal(err)
	}
	if client.created.Name != "payments" || client.synced != "payments" ||
		repository.updates[target.ID].Status != "healthy" {
		t.Fatalf("application was not recreated and synced: client=%#v update=%#v",
			client, repository.updates[target.ID])
	}
}

func TestScaleUpdatesGitValuesAndSynchronizesApplication(t *testing.T) {
	target := model.ApplicationDeployment{
		ID: "target-1", ClusterName: "prod", SourceID: "aws",
		ProviderResourceID: "arn:cluster/prod", ArgoApplication: "payments-prod-us-east-2",
		Status: "healthy", SyncStatus: "Synced", HealthStatus: "Healthy",
	}
	repository := &fakeRepository{record: model.ApplicationOnboarding{
		ID: "onboarding-1", Name: "payments", Namespace: "payments-prod-us-east-2",
		Environment: "prod", Region: "us-east-2",
		ChartRepoURL: "repo", ChartName: "chart", ChartRevision: "1",
		ValuesRepositoryName: "payments", ValuesRevision: "main",
		Targets: []model.ApplicationDeployment{target},
	}}
	valuesManager := &fakeValuesRepositoryManager{update: ValuesUpdate{
		CommitSHA:  "scaled-commit",
		ValuesYAML: "replicaCount: 5\nimage:\n  repository: nginx\n",
	}}
	client := &fakeArgoClient{
		state: ApplicationState{SyncStatus: "OutOfSync", HealthStatus: "Progressing"},
	}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			ArgoProject: "default", ArgoNamespace: "argo-cd", RequestTimeout: time.Second,
		},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): client},
		github:  valuesManager,
	}

	record, err := service.Scale(context.Background(), "onboarding-1", 5)
	if err != nil {
		t.Fatal(err)
	}
	if valuesManager.replicas != 5 || repository.valuesCommitSHA != "scaled-commit" ||
		client.synced != target.ArgoApplication || record.ValuesCommitSHA != "scaled-commit" {
		t.Fatalf(
			"scale did not update Git and sync: manager=%#v repository=%#v client=%#v record=%#v",
			valuesManager, repository, client, record,
		)
	}
}

func TestScaleRejectsReplicaCountsOutsideChartBounds(t *testing.T) {
	service := &Service{store: &fakeRepository{}}
	for _, replicas := range []int32{0, 1001} {
		if _, err := service.Scale(context.Background(), "onboarding-1", replicas); err == nil {
			t.Fatalf("expected %d replicas to be rejected", replicas)
		}
	}
}

func TestOffboardDeletesApplicationButPreservesRepositoryRecord(t *testing.T) {
	target := model.ApplicationDeployment{
		ID: "target-1", ClusterName: "prod", SourceID: "aws",
		ProviderResourceID: "arn:cluster/prod", ArgoApplication: "payments",
		Status: "healthy", SyncStatus: "Synced", HealthStatus: "Healthy",
	}
	repository := &fakeRepository{record: model.ApplicationOnboarding{
		ID: "onboarding-1", Name: "payments",
		ValuesRepositoryURL: "https://github.com/GitOpsHub/payments",
		Targets:             []model.ApplicationDeployment{target},
	}}
	client := &fakeArgoClient{}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			ArgoNamespace: "argo-cd", RequestTimeout: time.Second,
		},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): client},
	}

	record, err := service.Offboard(context.Background(), "onboarding-1")
	if err != nil {
		t.Fatal(err)
	}
	if client.deleted != "payments" ||
		repository.updates[target.ID].Status != "offboarded" ||
		record.ValuesRepositoryURL != "https://github.com/GitOpsHub/payments" {
		t.Fatalf("unexpected offboard result: client=%#v record=%#v update=%#v",
			client, record, repository.updates[target.ID])
	}
}

// A cluster deleted out from under its onboarding takes its Argo CD with it,
// so the delete can never be acknowledged. The inventory decides: a removed or
// absent cluster offboards vacuously, while a live cluster keeps the failure.
func TestOffboardResolvesTargetsOnRemovedClusters(t *testing.T) {
	now := time.Now()
	tests := []struct {
		name       string
		clusters   []model.Cluster
		wantStatus string
	}{
		{name: "cluster marked removed", clusters: []model.Cluster{
			{ID: "cluster-1", RemovedAt: &now},
		}, wantStatus: "offboarded"},
		{name: "cluster hard-deleted", clusters: nil, wantStatus: "offboarded"},
		{name: "cluster still live", clusters: []model.Cluster{
			{ID: "cluster-1"},
		}, wantStatus: "failed"},
	}
	for _, test := range tests {
		// Either Argo CD rejects the delete, or no Argo CD target is configured
		// for the cluster any more (its source or localhost target was dropped).
		for _, argoConfigured := range []bool{true, false} {
			name := test.name + "/argo unreachable"
			if !argoConfigured {
				name = test.name + "/argo not configured"
			}
			t.Run(name, func(t *testing.T) {
				target := model.ApplicationDeployment{
					ID: "target-1", ClusterID: "cluster-1", ClusterName: "prod",
					SourceID: "aws", ProviderResourceID: "arn:cluster/prod",
					ArgoApplication: "payments",
					Status:          "healthy", SyncStatus: "Synced", HealthStatus: "Healthy",
				}
				repository := &fakeRepository{
					clusters: test.clusters,
					record: model.ApplicationOnboarding{
						ID: "onboarding-1", Name: "payments",
						Targets: []model.ApplicationDeployment{target},
					},
				}
				clients := map[string]ArgoClient{}
				if argoConfigured {
					clients[targetKey("aws", "arn:cluster/prod")] =
						&fakeArgoClient{deleteErr: errors.New("connection refused")}
				}
				service := &Service{
					store: repository,
					config: config.OnboardingConfig{
						ArgoNamespace: "argo-cd", RequestTimeout: time.Second,
					},
					clients: clients,
				}

				if _, err := service.Offboard(context.Background(), "onboarding-1"); err != nil {
					t.Fatal(err)
				}
				if got := repository.updates[target.ID].Status; got != test.wantStatus {
					t.Fatalf("target status = %q, want %q", got, test.wantStatus)
				}
			})
		}
	}
}

// Sync must not treat a gone cluster as done: only offboarding resolves
// vacuously.
func TestSyncKeepsFailureWhenArgoTargetIsGone(t *testing.T) {
	target := model.ApplicationDeployment{
		ID: "target-1", ClusterID: "cluster-1", ClusterName: "prod",
		SourceID: "aws", ProviderResourceID: "arn:cluster/prod", ArgoApplication: "payments",
	}
	repository := &fakeRepository{record: model.ApplicationOnboarding{
		ID: "onboarding-1", Name: "payments", Targets: []model.ApplicationDeployment{target},
	}}
	service := &Service{
		store:  repository,
		config: config.OnboardingConfig{ArgoNamespace: "argo-cd", RequestTimeout: time.Second},
	}

	_, _ = service.Sync(context.Background(), "onboarding-1")
	if got := repository.updates[target.ID].Status; got != "failed" {
		t.Fatalf("target status = %q, want failed", got)
	}
}

func TestNewServiceEncryptsArgoUIAccess(t *testing.T) {
	repository := &fakeRepository{}
	key := bytes.Repeat([]byte{3}, secure.KeyBytes)
	_, err := NewService(repository, config.OnboardingConfig{
		ArgoCredentialKey: key,
		RequestTimeout:    time.Second,
		ArgoTargets: []config.ArgoTarget{{
			SourceID: "docker-local", ProviderResourceID: "docker-desktop",
			ServerURL: "https://localhost:18081", Token: "api-token",
			UIURL: "https://localhost:18081", Username: "kubeops",
			Password: "login-password",
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(repository.access.PasswordCiphertext, []byte("login-password")) {
		t.Fatal("stored Argo CD credential exposed plaintext")
	}
	password, err := secure.Decrypt(
		key,
		repository.access.PasswordCiphertext,
		repository.access.PasswordNonce,
	)
	if err != nil || string(password) != "login-password" {
		t.Fatalf("unexpected stored credential: %q, %v", password, err)
	}
}

func TestCreateApplicationOnboardingValidation(t *testing.T) {
	service := &Service{config: config.OnboardingConfig{
		HelmRepoURL: "repo", HelmChart: "chart", HelmRevision: "1",
		HelmDefaultsYAML: "{}\n",
	}, github: &fakeValuesRepositoryManager{}}
	tests := []CreateInput{
		{Name: "Bad_Name", Namespace: "apps", ClusterIDs: []string{"one"}, ValuesYAML: "{}"},
		{Name: "app", Namespace: "apps", Environment: "Bad Env", ClusterIDs: []string{"one"}, ValuesYAML: "{}"},
		{Name: "app", Namespace: "apps", Environment: "stage", ClusterIDs: []string{"one"}, ValuesYAML: "{}"},
		{Name: "app", Namespace: "apps", Region: "us-west-1", ClusterIDs: []string{"one"}, ValuesYAML: "{}"},
		{Name: "app", Namespace: "apps", ClusterIDs: nil, ValuesYAML: "{}"},
		{Name: "app", Namespace: "apps", ClusterIDs: []string{"one"}, ValuesYAML: "- item"},
		{Name: "app", Namespace: "apps", ClusterIDs: []string{"one"}, ValuesYAML: "broken: ["},
	}
	for _, input := range tests {
		if err := service.validateInput(input); err == nil {
			t.Fatalf("expected validation failure for %#v", input)
		}
	}
}

func TestCreateApplicationOnboardingYAMLStructure(t *testing.T) {
	service := &Service{config: config.OnboardingConfig{
		HelmRepoURL: "repo", HelmChart: "chart", HelmRevision: "1",
		HelmDefaultsYAML: "{}\n",
	}, github: &fakeValuesRepositoryManager{}}
	for _, test := range []struct {
		name, values, region string
		want                 string
	}{
		{name: "plain aliases", values: "a: &a {b: 1}\nc: *a\nd:\n  <<: *a\n", region: "a: &a 1\nb: *a\n"},
		{name: "cyclic sequence", values: "secret: &a [*a]\n", want: "valuesYaml must not be nested"},
		{name: "cyclic mapping", values: "a: &a\n  b: *a\n", want: "valuesYaml must not be nested"},
		{name: "deep nesting", values: "a: " + strings.Repeat("[", 500) + strings.Repeat("]", 500),
			want: "valuesYaml must not be nested"},
		{name: "cyclic region values", values: "a: 1\n", region: "a: &a [*a]\n",
			want: "us-east-1 values must not be nested"},
	} {
		t.Run(test.name, func(t *testing.T) {
			err := service.validateInput(CreateInput{
				Name: "app", Namespace: "apps", ClusterIDs: []string{"one"}, ValuesYAML: test.values,
				RegionValues: map[string]string{"us-east-1": test.region},
			})
			if test.want == "" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				return
			}
			var validationError ValidationError
			if !errors.As(err, &validationError) || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("got %v, want %q", err, test.want)
			}
		})
	}
}

func TestReconcileMarksSyncedHealthyApplicationHealthy(t *testing.T) {
	target := model.ApplicationDeployment{
		ID: "target-1", SourceID: "aws", ProviderResourceID: "arn:cluster/prod",
		ArgoApplication: "payments", CreatedAt: time.Now(),
		AttemptStartedAt: time.Now(),
	}
	repository := &fakeRepository{active: []model.ApplicationDeployment{target}}
	client := &fakeArgoClient{state: ApplicationState{
		SyncStatus: "Synced", HealthStatus: "Healthy",
	}}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			ArgoNamespace: "argo-cd", RequestTimeout: time.Second,
			DeploymentTimeout: 15 * time.Minute,
		},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): client},
	}

	service.Reconcile(context.Background())

	if repository.updates[target.ID].Status != "healthy" {
		t.Fatalf("unexpected update: %#v", repository.updates[target.ID])
	}
}

// A target onboarded long ago and re-synced moments ago must be judged on the
// current attempt. Measuring the timeout from CreatedAt failed every target of an
// onboarding older than the timeout before Argo CD was ever read, so no amount of
// re-syncing could bring it back to healthy.
func TestReconcileTimesOutOnAttemptNotTargetAge(t *testing.T) {
	target := model.ApplicationDeployment{
		ID: "target-1", SourceID: "aws", ProviderResourceID: "arn:cluster/prod",
		ArgoApplication: "payments", Status: "progressing",
		CreatedAt:        time.Now().Add(-48 * time.Hour),
		AttemptStartedAt: time.Now(),
	}
	repository := &fakeRepository{active: []model.ApplicationDeployment{target}}
	client := &fakeArgoClient{state: ApplicationState{
		SyncStatus: "Synced", HealthStatus: "Healthy",
	}}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			ArgoNamespace: "argo-cd", RequestTimeout: time.Second,
			DeploymentTimeout: 15 * time.Minute,
		},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): client},
	}

	service.Reconcile(context.Background())

	if update := repository.updates[target.ID]; update.Status != "healthy" {
		t.Fatalf("stale target age timed out a fresh attempt: %#v", update)
	}
}

// The timeout must still fire once the current attempt itself exhausts it.
func TestReconcileTimesOutExhaustedAttempt(t *testing.T) {
	target := model.ApplicationDeployment{
		ID: "target-1", SourceID: "aws", ProviderResourceID: "arn:cluster/prod",
		ArgoApplication: "payments", Status: "progressing",
		CreatedAt:        time.Now().Add(-48 * time.Hour),
		AttemptStartedAt: time.Now().Add(-30 * time.Minute),
	}
	repository := &fakeRepository{active: []model.ApplicationDeployment{target}}
	client := &fakeArgoClient{state: ApplicationState{
		SyncStatus: "Synced", HealthStatus: "Healthy",
	}}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			ArgoNamespace: "argo-cd", RequestTimeout: time.Second,
			DeploymentTimeout: 15 * time.Minute,
		},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): client},
	}

	service.Reconcile(context.Background())

	update := repository.updates[target.ID]
	if update.Status != "failed" ||
		update.Message != "deployment did not become healthy before the configured timeout" {
		t.Fatalf("exhausted attempt was not timed out: %#v", update)
	}
}

// A dead port-forward reported as "did not accept the application" sends
// operators to the manifest instead of to the network.
func TestSafeCreateErrorSeparatesUnreachableFromRejected(t *testing.T) {
	unreachable := &url.Error{
		Op: "Post", URL: "https://localhost:18081/api/v1/applications",
		Err: errors.New("dial tcp [::1]:18081: connect: connection refused"),
	}
	if got := safeCreateError(unreachable); got != "Argo CD could not be reached" {
		t.Fatalf("connection refused was misreported: %q", got)
	}
	// The status is the whole diagnosis of a rejection, and the stored message is
	// the only place it survives.
	if got := safeCreateError(argoAPIError{status: 400}); got != "Argo CD rejected the application (HTTP 400)" {
		t.Fatalf("API rejection was misreported: %q", got)
	}
	if got := safeCreateError(fmt.Errorf("create application: %w", argoAPIError{status: 403})); got !=
		"Argo CD rejected the application (HTTP 403)" {
		t.Fatalf("wrapped API rejection was misreported: %q", got)
	}
	if got := safeCreateError(errors.New("decode Argo CD response: unexpected EOF")); got !=
		"Argo CD did not accept the application" {
		t.Fatalf("unclassified failure was misreported: %q", got)
	}
	if got := safeCreateError(ErrApplicationConflict); got != "an Argo CD application with this name already exists" {
		t.Fatalf("conflict was misreported: %q", got)
	}
	// The raw transport error can echo request details, so it must not reach the client.
	if strings.Contains(safeCreateError(unreachable), "18081") {
		t.Fatal("transport detail leaked to the client message")
	}
}

func TestSyncRestartsDeploymentTimeoutWindow(t *testing.T) {
	target := model.ApplicationDeployment{
		ID: "target-1", ClusterName: "prod", SourceID: "aws",
		ProviderResourceID: "arn:cluster/prod", ArgoApplication: "payments",
		Status: "failed", SyncStatus: "Unknown", HealthStatus: "Unknown",
	}
	repository := &fakeRepository{record: model.ApplicationOnboarding{
		ID: "onboarding-1", Name: "payments", Namespace: "payments",
		ChartRepoURL: "repo", ChartName: "chart", ChartRevision: "1",
		ValuesRepositoryCloneURL: "https://github.com/GitOpsHub/payments.git",
		ValuesRevision:           "main", Targets: []model.ApplicationDeployment{target},
	}}
	client := &fakeArgoClient{
		state: ApplicationState{SyncStatus: "Synced", HealthStatus: "Healthy"},
	}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			ArgoNamespace: "argo-cd", ArgoProject: "default", RequestTimeout: time.Second,
		},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): client},
	}

	if _, err := service.Sync(context.Background(), "onboarding-1"); err != nil {
		t.Fatal(err)
	}

	if len(repository.restarted) != 1 || repository.restarted[0] != "onboarding-1" {
		t.Fatalf("sync did not reopen the timeout window: %#v", repository.restarted)
	}
}

func TestReconcileDoesNotRaceApplicationCreation(t *testing.T) {
	target := model.ApplicationDeployment{
		ID: "target-1", SourceID: "aws", ProviderResourceID: "arn:cluster/prod",
		ArgoApplication: "payments", Status: "creating",
		CreatedAt: time.Now(), UpdatedAt: time.Now(), AttemptStartedAt: time.Now(),
	}
	repository := &fakeRepository{active: []model.ApplicationDeployment{target}}
	client := &fakeArgoClient{getErr: errors.New("permission denied")}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			ArgoNamespace: "argo-cd", RequestTimeout: 10 * time.Second,
			DeploymentTimeout: 15 * time.Minute,
		},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): client},
	}

	service.Reconcile(context.Background())

	if len(repository.updates) != 0 {
		t.Fatalf("creation result was overwritten by reconciliation: %#v", repository.updates)
	}
}

func TestGetAndListEnrichArgoApplicationLinks(t *testing.T) {
	repository := &fakeRepository{record: model.ApplicationOnboarding{
		ID: "onboarding-1", Name: "payments", Targets: []model.ApplicationDeployment{
			{
				ID: "target-1", SourceID: "aws", ProviderResourceID: "arn:cluster/prod",
				ArgoApplication: "payments api",
			},
			{
				ID: "target-2", SourceID: "gcp", ProviderResourceID: "projects/x/clusters/prod",
				ArgoApplication: "payments",
			},
		},
	}}
	linked := config.ArgoTarget{
		SourceID: "aws", ProviderResourceID: "arn:cluster/prod",
		UIURL: "https://argo.example.test", Username: "kubeops",
	}
	service := &Service{
		store:  repository,
		config: config.OnboardingConfig{PublicBaseURL: "https://kubeops.example.test"},
		linkTargets: map[string]config.ArgoTarget{
			targetKey("aws", "arn:cluster/prod"): linked,
		},
	}

	record, err := service.Get(context.Background(), "onboarding-1")
	if err != nil {
		t.Fatal(err)
	}
	// The link addresses this backend's Argo CD proxy, not the Argo CD server, so
	// the browser needs no Argo CD session and no trust in its certificate.
	wantURL := "https://kubeops.example.test/argo/" + linked.ProxyID() +
		"/applications/payments%20api"
	if record.Targets[0].ArgoApplicationURL != wantURL {
		t.Fatalf("unexpected Argo URL: %q", record.Targets[0].ArgoApplicationURL)
	}
	if record.Targets[0].ArgoUsername != "kubeops" {
		t.Fatalf("unexpected Argo username: %q", record.Targets[0].ArgoUsername)
	}
	// A cluster with no Argo CD target at all still advertises nothing.
	if record.Targets[1].ArgoApplicationURL != "" || record.Targets[1].ArgoUsername != "" {
		t.Fatalf("unexpected Argo access on unconfigured target: %#v", record.Targets[1])
	}

	page, err := service.List(context.Background(), model.ApplicationOnboardingFilter{
		Page: 2, PageSize: 5, Search: "pay", Status: "healthy",
	})
	if err != nil {
		t.Fatal(err)
	}
	if repository.filter.Page != 2 || repository.filter.PageSize != 5 ||
		repository.filter.Search != "pay" || repository.filter.Status != "healthy" {
		t.Fatalf("filter was not forwarded: %#v", repository.filter)
	}
	if page.Items[0].Targets[0].ArgoApplicationURL == "" {
		t.Fatalf("listed targets were not enriched: %#v", page.Items[0].Targets[0])
	}
}

// A target reachable by API token alone is still linkable, because the proxy signs
// requests with that token. Only the username, which exists for signing in to Argo
// CD directly, stays empty.
func TestEnrichLinksTokenOnlyTargetWithoutUsername(t *testing.T) {
	t.Setenv("ARGO_TOKEN", "token")
	service, err := NewService(&fakeRepository{}, config.OnboardingConfig{
		RequestTimeout: time.Second, PublicBaseURL: "https://kubeops.example.test",
		ArgoTargets: []config.ArgoTarget{{
			SourceID: "aws", ProviderResourceID: "arn:cluster/prod",
			ServerURL: "https://argo.example.test", Token: "token",
		}},
	})
	if err != nil {
		t.Fatal(err)
	}

	targets := []model.ApplicationDeployment{{
		SourceID: "aws", ProviderResourceID: "arn:cluster/prod", ArgoApplication: "payments",
	}}
	service.enrichTargets(targets)

	if targets[0].ArgoApplicationURL == "" {
		t.Fatal("token-only target was not linked")
	}
	if targets[0].ArgoUsername != "" {
		t.Fatalf("unexpected username without UI credentials: %q", targets[0].ArgoUsername)
	}
}

func TestResolveAccessPrefersStaticTargetOverKubespin(t *testing.T) {
	staticClient := &fakeArgoClient{}
	repository := &fakeRepository{
		kubespinLookups: map[string]int{},
		kubespinArgo: map[string]model.KubespinArgoCDDetails{
			"prod": {Endpoint: "https://should-not-be-used.example.test"},
		},
	}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			RequestTimeout: time.Second, ArgoNamespace: "argo-cd",
			KubespinNamespace: "argocd",
		},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): staticClient},
		linkTargets: map[string]config.ArgoTarget{
			targetKey("aws", "arn:cluster/prod"): {SourceID: "aws", ProviderResourceID: "arn:cluster/prod"},
		},
	}

	access, err := service.resolveAccess(context.Background(), "aws", "arn:cluster/prod", "prod")
	if err != nil {
		t.Fatal(err)
	}
	if access.client != ArgoClient(staticClient) {
		t.Fatal("expected the statically configured client to win")
	}
	// A target that names no namespace of its own shares ARGO_NAMESPACE.
	if access.namespace != "argo-cd" {
		t.Fatalf("unexpected namespace: %q", access.namespace)
	}
	if repository.kubespinLookups["prod"] != 0 {
		t.Fatal("a static target hit must not query kubespin's Argo CD details")
	}
}

func TestResolveAccessFallsBackToKubespinAndCachesTheClient(t *testing.T) {
	var sessionCalls int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/session" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		sessionCalls++
		_ = json.NewEncoder(w).Encode(map[string]string{"token": "kubespin-session-token"})
	}))
	defer server.Close()

	repository := &fakeRepository{
		kubespinLookups: map[string]int{},
		kubespinArgo: map[string]model.KubespinArgoCDDetails{
			"prod": {Endpoint: server.URL, Username: "admin", Password: "secret"},
		},
	}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			RequestTimeout: time.Second, ArgoNamespace: "argo-cd",
			KubespinNamespace: "argocd",
		},
		clients: map[string]ArgoClient{},
	}

	first, err := service.resolveAccess(context.Background(), "aws", "arn:cluster/prod", "prod")
	if err != nil {
		t.Fatal(err)
	}
	if first.client == nil {
		t.Fatal("expected a client resolved from kubespin's Argo CD details")
	}
	// kubespin installs upstream Argo CD, so these clusters must not inherit the
	// local-dev ARGO_NAMESPACE.
	if first.namespace != "argocd" {
		t.Fatalf("unexpected namespace: %q", first.namespace)
	}
	second, err := service.resolveAccess(context.Background(), "aws", "arn:cluster/prod", "prod")
	if err != nil {
		t.Fatal(err)
	}
	if first.client != second.client {
		t.Fatal("expected the resolved client to be cached across calls")
	}
	if second.namespace != "argocd" {
		t.Fatalf("unexpected cached namespace: %q", second.namespace)
	}
	if repository.kubespinLookups["prod"] != 1 {
		t.Fatalf("expected exactly one database lookup, got %d", repository.kubespinLookups["prod"])
	}
	if sessionCalls != 1 {
		t.Fatalf("expected exactly one Argo CD login, got %d", sessionCalls)
	}
}

// A target that names its own namespace overrides ARGO_NAMESPACE, and the
// namespace reaches the Application that is created: Argo CD rejects an
// Application whose metadata.namespace is not its own control-plane namespace,
// which is what a cluster provisioned with upstream Argo CD ("argocd") hits
// against a configuration written for a local Helm install ("argo-cd").
func TestSyncCreatesTheApplicationInTheTargetsOwnArgoNamespace(t *testing.T) {
	target := model.ApplicationDeployment{
		ID: "target-1", SourceID: "aws", ProviderResourceID: "arn:cluster/prod",
		ClusterName: "demo", ArgoApplication: "payments-dev-us-east-1",
	}
	key := targetKey(target.SourceID, target.ProviderResourceID)
	client := &fakeArgoClient{}
	service := &Service{
		store: &fakeRepository{record: model.ApplicationOnboarding{
			ID: "onboarding-1", Targets: []model.ApplicationDeployment{target},
		}},
		config: config.OnboardingConfig{
			ArgoNamespace: "argo-cd", KubespinNamespace: "argocd",
			RequestTimeout: time.Second,
		},
		clients:     map[string]ArgoClient{key: client},
		linkTargets: map[string]config.ArgoTarget{key: {ArgoNamespace: "argocd"}},
	}

	if _, err := service.Sync(context.Background(), "onboarding-1"); err != nil {
		t.Fatal(err)
	}
	if client.created.ArgoNamespace != "argocd" {
		t.Fatalf("unexpected application namespace: %q", client.created.ArgoNamespace)
	}
}

func TestResolveAccessReturnsErrorWhenNothingIsConfigured(t *testing.T) {
	repository := &fakeRepository{}
	service := &Service{store: repository, clients: map[string]ArgoClient{}}

	if _, err := service.resolveAccess(context.Background(), "aws", "arn:cluster/prod", "prod"); err == nil {
		t.Fatal("expected an error when neither a static target nor a kubespin entry exists")
	}
}

// panickingArgoClient stands in for any bug deep in a client call.
type panickingArgoClient struct{ *fakeArgoClient }

func (panickingArgoClient) GetApplication(context.Context, string, string) (ApplicationState, error) {
	panic("boom")
}

// Reconcile runs on every application read in request-driven deployments, so
// only a definitive Argo CD answer may change a target's status.
func TestReconcileOnlyActsOnDefinitiveAnswers(t *testing.T) {
	const staticKey = "aws"
	tests := []struct {
		name        string
		client      ArgoClient
		kubespin    map[string]model.KubespinArgoCDDetails
		wantUpdate  bool
		wantStatus  string
		wantMessage string
	}{
		{
			name:       "status read",
			client:     &fakeArgoClient{state: ApplicationState{SyncStatus: "Synced", HealthStatus: "Healthy"}},
			wantUpdate: true, wantStatus: "healthy",
		},
		{
			name:       "application gone",
			client:     &fakeArgoClient{getErr: ErrApplicationNotFound},
			wantUpdate: true, wantStatus: "failed", wantMessage: "Argo CD application no longer exists",
		},
		{
			name:       "no Argo CD access configured",
			wantUpdate: true, wantStatus: "failed",
			wantMessage: "Argo CD target configuration is no longer available",
		},
		{
			name:   "Argo CD unreachable",
			client: &fakeArgoClient{getErr: &url.Error{Op: "Get", URL: "https://argo", Err: errors.New("connection refused")}},
		},
		{
			name: "kubespin Argo CD login fails",
			kubespin: map[string]model.KubespinArgoCDDetails{
				"prod": {Endpoint: "http://127.0.0.1:1", Username: "admin", Password: "secret"},
			},
		},
		{
			// A bug is not an answer from Argo CD; it must neither crash the
			// process nor fail the deployment.
			name:   "client panics",
			client: panickingArgoClient{&fakeArgoClient{}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			target := model.ApplicationDeployment{
				ID: "target-1", ClusterName: "prod", SourceID: "aws", ProviderResourceID: "arn:cluster/prod",
				ArgoApplication: "payments", Status: "progressing",
				SyncStatus: "OutOfSync", HealthStatus: "Progressing",
				CreatedAt: time.Now(), AttemptStartedAt: time.Now(),
			}
			repository := &fakeRepository{
				active:       []model.ApplicationDeployment{target},
				kubespinArgo: tt.kubespin,
			}
			clients := map[string]ArgoClient{}
			if tt.client != nil {
				clients[targetKey(staticKey, "arn:cluster/prod")] = tt.client
			}
			service := &Service{
				store: repository,
				config: config.OnboardingConfig{
					ArgoNamespace: "argo-cd", RequestTimeout: time.Second,
					DeploymentTimeout: 15 * time.Minute,
				},
				clients: clients,
			}

			service.Reconcile(context.Background())

			update, updated := repository.updates[target.ID]
			if updated != tt.wantUpdate {
				t.Fatalf("updated = %t, want %t (%#v)", updated, tt.wantUpdate, update)
			}
			if !tt.wantUpdate {
				return
			}
			if update.Status != tt.wantStatus || (tt.wantMessage != "" && update.Message != tt.wantMessage) {
				t.Fatalf("unexpected update: %#v", update)
			}
		})
	}
}

func TestReconcileSkipsRecentlyCheckedTargets(t *testing.T) {
	target := model.ApplicationDeployment{
		ID: "target-1", SourceID: "aws", ProviderResourceID: "arn:cluster/prod",
		ArgoApplication: "payments", Status: "progressing",
		CreatedAt: time.Now(), AttemptStartedAt: time.Now(),
	}
	repository := &fakeRepository{active: []model.ApplicationDeployment{target}}
	client := &fakeArgoClient{state: ApplicationState{SyncStatus: "Synced", HealthStatus: "Healthy"}}
	service := &Service{
		store: repository,
		config: config.OnboardingConfig{
			ArgoNamespace: "argo-cd", RequestTimeout: time.Second,
			DeploymentTimeout: 15 * time.Minute,
		},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): client},
	}

	service.Reconcile(context.Background())
	repository.mu.Lock()
	repository.updates = nil
	repository.mu.Unlock()
	service.Reconcile(context.Background())

	if len(repository.updates) != 0 {
		t.Fatalf("a target checked moments ago was queried again: %#v", repository.updates)
	}
}

func (panickingArgoClient) SyncApplication(context.Context, string, string, SyncOptions) (ApplicationState, error) {
	panic("boom")
}

func TestPanickingTargetOperationFailsOnlyThatTarget(t *testing.T) {
	target := model.ApplicationDeployment{
		ID: "target-1", ClusterName: "prod", SourceID: "aws",
		ProviderResourceID: "arn:cluster/prod", ArgoApplication: "payments",
		Status: "healthy", SyncStatus: "Synced", HealthStatus: "Healthy",
	}
	repository := &fakeRepository{record: model.ApplicationOnboarding{
		ID: "onboarding-1", Name: "payments", Namespace: "payments",
		ValuesRepositoryCloneURL: "https://github.com/GitOpsHub/payments.git",
		Targets:                  []model.ApplicationDeployment{target},
	}}
	service := &Service{
		store:   repository,
		config:  config.OnboardingConfig{ArgoNamespace: "argo-cd", RequestTimeout: time.Second},
		clients: map[string]ArgoClient{targetKey("aws", "arn:cluster/prod"): panickingArgoClient{&fakeArgoClient{}}},
	}

	if _, err := service.Sync(context.Background(), "onboarding-1"); err != nil {
		t.Fatal(err)
	}
	if update := repository.updates[target.ID]; update.Status != "failed" ||
		update.Message != "internal error while contacting Argo CD" {
		t.Fatalf("panic was not recorded as the target's failure: %#v", update)
	}
}

func TestRepositoryCredentialsOnlyGoToGitHubHosts(t *testing.T) {
	tests := []struct {
		name      string
		token     string
		chartRepo string
		want      RepositoryCredentials
		wantOK    bool
	}{
		{
			name: "no token", chartRepo: "ghcr.io/gitopshub/charts",
		},
		{
			name: "ghcr chart", token: "gh-token", chartRepo: "ghcr.io/gitopshub/charts",
			want: RepositoryCredentials{
				GitURLPrefix: "https://github.com/GitOpsHub/", ChartRegistry: "ghcr.io/gitopshub/charts",
				Username: "x-access-token", Password: "gh-token",
			},
			wantOK: true,
		},
		{
			name: "ghcr chart with oci scheme", token: "gh-token", chartRepo: "oci://GHCR.io/gitopshub/charts",
			want: RepositoryCredentials{
				GitURLPrefix: "https://github.com/GitOpsHub/", ChartRegistry: "oci://GHCR.io/gitopshub/charts",
				Username: "x-access-token", Password: "gh-token",
			},
			wantOK: true,
		},
		{
			// The GitHub token must never be offered to a registry it is not for.
			name: "other registry", token: "gh-token", chartRepo: "registry.example.test/charts",
			want: RepositoryCredentials{
				GitURLPrefix: "https://github.com/GitOpsHub/", Username: "x-access-token", Password: "gh-token",
			},
			wantOK: true,
		},
		{
			name: "lookalike registry", token: "gh-token", chartRepo: "ghcr.io.example.test/charts",
			want: RepositoryCredentials{
				GitURLPrefix: "https://github.com/GitOpsHub/", Username: "x-access-token", Password: "gh-token",
			},
			wantOK: true,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			service := &Service{config: config.OnboardingConfig{
				GitHubToken: tt.token, GitHubWebURL: "https://github.com", GitHubOrg: "GitOpsHub",
			}}
			got, ok := service.repositoryCredentials(model.ApplicationOnboarding{ChartRepoURL: tt.chartRepo})
			if ok != tt.wantOK || got != tt.want {
				t.Fatalf("got %#v, %v; want %#v, %v", got, ok, tt.want, tt.wantOK)
			}
		})
	}
}

// A freshly provisioned Argo CD holds no credentials for the private chart and
// values repositories, and rejects every application with a bare 400 until it
// does. Sync must register them first, and say so when that is refused too.
func TestSyncRegistersRepositoryCredentialsBeforeCreating(t *testing.T) {
	tests := []struct {
		name        string
		credsErr    error
		createErr   error
		wantStatus  string
		wantMessage string
	}{
		{
			name:       "registered",
			wantStatus: "healthy",
		},
		{
			// Credentials an operator added by hand still let the create through.
			name: "registration refused but create succeeds", credsErr: argoAPIError{status: 403},
			wantStatus: "healthy",
		},
		{
			name: "registration and create refused", credsErr: argoAPIError{status: 403},
			createErr:   argoAPIError{status: 400},
			wantStatus:  "failed",
			wantMessage: "Argo CD rejected the application (HTTP 400); registering its repository credentials also failed (HTTP 403)",
		},
		{
			name: "create refused after registration", createErr: argoAPIError{status: 400},
			wantStatus:  "failed",
			wantMessage: "Argo CD rejected the application (HTTP 400)",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			target := model.ApplicationDeployment{
				ID: "target-1", SourceID: "aws", ProviderResourceID: "arn:cluster/prod",
				ClusterName: "demo", ArgoApplication: "payments-dev-us-east-1",
			}
			key := targetKey(target.SourceID, target.ProviderResourceID)
			repository := &fakeRepository{record: model.ApplicationOnboarding{
				ID: "onboarding-1", ChartRepoURL: "ghcr.io/gitopshub/charts",
				Targets: []model.ApplicationDeployment{target},
			}}
			client := &fakeArgoClient{
				state:        ApplicationState{SyncStatus: "Synced", HealthStatus: "Healthy"},
				repoCredsErr: tt.credsErr,
				createErr:    tt.createErr,
			}
			service := &Service{
				store: repository,
				config: config.OnboardingConfig{
					ArgoNamespace: "argo-cd", RequestTimeout: time.Second,
					GitHubToken: "gh-token", GitHubWebURL: "https://github.com", GitHubOrg: "GitOpsHub",
				},
				clients: map[string]ArgoClient{key: client},
			}

			if _, err := service.Sync(context.Background(), "onboarding-1"); err != nil {
				t.Fatal(err)
			}
			if len(client.repoCreds) != 1 || client.repoCreds[0].ChartRegistry != "ghcr.io/gitopshub/charts" ||
				client.repoCreds[0].GitURLPrefix != "https://github.com/GitOpsHub/" {
				t.Fatalf("unexpected registrations: %#v", client.repoCreds)
			}
			got := repository.updates["target-1"]
			if got.Status != tt.wantStatus || got.Message != tt.wantMessage {
				t.Fatalf("got %q %q; want %q %q", got.Status, got.Message, tt.wantStatus, tt.wantMessage)
			}
		})
	}
}
