package onboarding

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"regexp"
	"runtime/debug"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/GitOpsHub/kubeops/backend/internal/config"
	"github.com/GitOpsHub/kubeops/backend/internal/model"
	"github.com/GitOpsHub/kubeops/backend/internal/secure"
	"github.com/GitOpsHub/kubeops/backend/internal/store"
	"github.com/jackc/pgx/v5"
	"golang.org/x/sync/errgroup"
	"gopkg.in/yaml.v3"
)

const maxValuesBytes = 256 * 1024

var dnsLabel = regexp.MustCompile(`^[a-z0-9]([-a-z0-9]*[a-z0-9])?$`)

// Environments and Regions are the release contexts an application can be
// onboarded into. Defaults publishes them so the UI offers exactly what
// validateInput accepts; the first entry of each is the default.
var (
	Environments = []string{"dev", "qa", "prod"}
	Regions      = []string{"us-east-1", "us-east-2"}
)

type Repository interface {
	GetClustersByIDs(context.Context, []string) ([]model.Cluster, error)
	// GetKubespinArgoDetails resolves the Argo CD connection kubespin captured
	// for a cloud-discovered cluster, matched by cluster name. It returns
	// pgx.ErrNoRows when kubespin has no ready entry for that cluster.
	GetKubespinArgoDetails(context.Context, string) (model.KubespinArgoCDDetails, error)
	CreateApplicationOnboarding(
		context.Context,
		model.ApplicationOnboarding,
		[]model.Cluster,
		map[string]bool,
	) (model.ApplicationOnboarding, error)
	ActiveApplicationOnboardingID(context.Context, string, string) (string, error)
	GetApplicationOnboarding(context.Context, string) (model.ApplicationOnboarding, error)
	ListApplicationOnboardings(
		context.Context,
		model.ApplicationOnboardingFilter,
	) (model.ApplicationOnboardingPage, error)
	ListActiveApplicationDeployments(context.Context) ([]model.ApplicationDeployment, error)
	UpdateApplicationOnboardingValues(context.Context, string, string, string) error
	UpdateApplicationDeployment(context.Context, string, string, string, string, string) error
	RestartApplicationDeploymentAttempts(context.Context, string) error
	UpsertArgoAccess(context.Context, model.EncryptedArgoAccess) error
}

type CreateInput struct {
	Name        string   `json:"name"`
	Namespace   string   `json:"namespace"`
	Environment string   `json:"environment"`
	Region      string   `json:"region"`
	ClusterIDs  []string `json:"clusterIds"`
	ValuesYAML  string   `json:"valuesYaml"`
	// RegionValues holds per-region override files keyed by region, layered over
	// ValuesYAML by Argo CD. Regions without an entry deploy the base values alone.
	RegionValues map[string]string `json:"regionValues,omitempty"`
}

type Defaults struct {
	ChartRepoURL            string       `json:"chartRepoUrl"`
	ChartName               string       `json:"chartName"`
	ChartRevision           string       `json:"chartRevision"`
	ValuesYAML              string       `json:"valuesYaml"`
	ValuesRepositoryBaseURL string       `json:"valuesRepositoryBaseUrl"`
	ValuesRevision          string       `json:"valuesRevision"`
	Environments            []string     `json:"environments"`
	Regions                 []string     `json:"regions"`
	Capabilities            Capabilities `json:"capabilities"`
}

// Capabilities tells the UI which optional actions this deployment allows, so
// it can hide controls the API would refuse.
type Capabilities struct {
	// ConsoleMutations covers the Argo CD console's rollback and terminate
	// actions (ONBOARDING_CONSOLE_MUTATIONS).
	ConsoleMutations bool `json:"consoleMutations"`
}

// ErrTargetNotFound reports that an onboarding has no deployment with the
// requested id.
var ErrTargetNotFound = errors.New("deployment target not found")

type ValidationError struct {
	Message string
}

func (e ValidationError) Error() string { return e.Message }

type ConflictError struct {
	Message string
}

func (e ConflictError) Error() string { return e.Message }

type ExternalError struct {
	Err error
}

func (e ExternalError) Error() string { return e.Err.Error() }
func (e ExternalError) Unwrap() error { return e.Err }

type Service struct {
	store   Repository
	config  config.OnboardingConfig
	clients map[string]ArgoClient
	// linkTargets holds every configured Argo CD target. Deep links go through this
	// backend's proxy, which authenticates with the API token, so a target needs no
	// UI credentials to be linkable.
	linkTargets map[string]config.ArgoTarget
	github      ValuesRepositoryManager
	// dynamicClients caches Argo CD clients resolved on demand from kubespin's
	// cluster_argocd_details for clusters with no statically configured target.
	// The cache lives for the process lifetime; a stale session recovers via
	// sessionArgoClient's own 401-triggered relogin rather than a cache TTL.
	dynamicClients sync.Map

	// reconcileMu guards lastReconciled; see claimReconcile.
	reconcileMu    sync.Mutex
	lastReconciled map[string]time.Time
}

func NewService(repository Repository, cfg config.OnboardingConfig) (*Service, error) {
	clients := make(map[string]ArgoClient, len(cfg.ArgoTargets))
	linkTargets := make(map[string]config.ArgoTarget, len(cfg.ArgoTargets))
	for _, target := range cfg.ArgoTargets {
		client, err := NewHTTPArgoClient(target, cfg)
		if err != nil {
			return nil, err
		}
		clients[targetKey(target.SourceID, target.ProviderResourceID)] = client
		linkTargets[targetKey(target.SourceID, target.ProviderResourceID)] = target
	}
	github, err := NewGitHubClient(cfg)
	if err != nil {
		return nil, err
	}
	for _, target := range cfg.ArgoTargets {
		if target.Password == "" {
			continue
		}
		ciphertext, nonce, err := secure.Encrypt(
			cfg.ArgoCredentialKey,
			[]byte(target.Password),
		)
		if err != nil {
			return nil, fmt.Errorf("encrypt Argo CD UI credential: %w", err)
		}
		if err := repository.UpsertArgoAccess(context.Background(), model.EncryptedArgoAccess{
			SourceID:           target.SourceID,
			ProviderResourceID: target.ProviderResourceID,
			URL:                target.UIURL,
			Username:           target.Username,
			PasswordCiphertext: ciphertext,
			PasswordNonce:      nonce,
		}); err != nil {
			return nil, fmt.Errorf("persist Argo CD UI credential: %w", err)
		}
	}
	svc := &Service{store: repository, config: cfg, clients: clients, linkTargets: linkTargets}
	// NewGitHubClient returns a nil *GitHubClient when onboarding is unconfigured.
	// Assign it to the interface field only when non-nil, otherwise the field holds
	// a typed nil that defeats the `s.github == nil` guard in validateInput and
	// panics when Provision is invoked on the nil receiver.
	if github != nil {
		svc.github = github
	}
	return svc, nil
}

func (s *Service) Create(ctx context.Context, input CreateInput) (model.ApplicationOnboarding, error) {
	input.Name = strings.TrimSpace(input.Name)
	input.Namespace = strings.TrimSpace(input.Namespace)
	input.Environment = strings.ToLower(strings.TrimSpace(input.Environment))
	if input.Environment == "" {
		input.Environment = Environments[0]
	}
	input.Region = strings.ToLower(strings.TrimSpace(input.Region))
	if input.Region == "" {
		input.Region = Regions[0]
	}
	if err := s.validateInput(input); err != nil {
		return model.ApplicationOnboarding{}, err
	}

	deploymentNamespace := scopedIdentity(input.Namespace, input.Environment, input.Region)
	deploymentName := scopedIdentity(input.Name, input.Environment, input.Region)
	if !validDNSLabel(deploymentNamespace) {
		return model.ApplicationOnboarding{}, ValidationError{
			Message: "namespace plus environment and region must fit in a 63-character DNS label",
		}
	}
	if !validDNSLabel(deploymentName) {
		return model.ApplicationOnboarding{}, ValidationError{
			Message: "application name plus environment and region must fit in a 63-character DNS label",
		}
	}
	input.Namespace = deploymentNamespace

	// Environment and region are part of the deployment identity. The same
	// logical application may therefore be onboarded into dev, qa, and prod
	// without sharing a Kubernetes namespace, Argo CD application, or values
	// repository with another release context.
	existing, err := s.store.ActiveApplicationOnboardingID(ctx, input.Name, input.Namespace)
	if err != nil {
		return model.ApplicationOnboarding{}, fmt.Errorf("look up existing onboarding: %w", err)
	}
	if existing != "" {
		return model.ApplicationOnboarding{}, ConflictError{
			Message: fmt.Sprintf(
				"%s is already onboarded in namespace %s; sync it instead, or offboard it first",
				input.Name, input.Namespace,
			),
		}
	}

	clusterIDs := uniqueStrings(input.ClusterIDs)
	clusters, err := s.store.GetClustersByIDs(ctx, clusterIDs)
	if err != nil {
		return model.ApplicationOnboarding{}, fmt.Errorf("load target clusters: %w", err)
	}
	if len(clusters) != len(clusterIDs) {
		return model.ApplicationOnboarding{}, ValidationError{Message: "every target cluster must exist"}
	}
	for _, cluster := range clusters {
		if cluster.RemovedAt != nil {
			return model.ApplicationOnboarding{}, ValidationError{Message: "removed clusters cannot receive applications"}
		}
		if _, err := s.resolveAccess(ctx, cluster.SourceID, cluster.ProviderResourceID, cluster.Name); err != nil {
			return model.ApplicationOnboarding{}, ValidationError{Message: argoTargetErrorMessage(cluster.Name, err)}
		}
	}

	// Every selected cluster receives the application release context chosen in
	// the form. Inventory location remains available separately on the cluster.
	targetRegions := map[string]struct{}{input.Region: {}}
	regionValues := make(map[string]string, len(input.RegionValues))
	for region, values := range input.RegionValues {
		if _, ok := targetRegions[region]; !ok {
			continue
		}
		if strings.TrimSpace(values) == "" {
			continue
		}
		regionValues[region] = values
	}

	targetRegionNames := make([]string, 0, len(targetRegions))
	for region := range targetRegions {
		targetRegionNames = append(targetRegionNames, region)
	}
	valuesRepository, err := s.github.Ensure(
		ctx, input.Name, input.Environment, input.ValuesYAML, regionValues, targetRegionNames,
	)
	if err != nil {
		return model.ApplicationOnboarding{}, ExternalError{
			Err: fmt.Errorf("prepare GitHub values repository: %w", err),
		}
	}

	digest := sha256.Sum256([]byte(valuesRepository.ValuesYAML))
	scopedValues := input.ValuesYAML
	if override := regionValues[input.Region]; override != "" {
		if merged, mergeErr := mergeValuesYAML(scopedValues, override); mergeErr == nil {
			scopedValues = merged
		}
	}
	onboarding, err := s.store.CreateApplicationOnboarding(ctx, model.ApplicationOnboarding{
		Name:                     input.Name,
		Namespace:                input.Namespace,
		Environment:              input.Environment,
		Region:                   input.Region,
		ChartRepoURL:             s.config.HelmRepoURL,
		ChartName:                s.config.HelmChart,
		ChartRevision:            s.config.HelmRevision,
		Image:                    imageFromValues(scopedValues),
		ValuesDigest:             "sha256:" + hex.EncodeToString(digest[:]),
		ValuesRepositoryURL:      valuesRepository.URL,
		ValuesRepositoryCloneURL: valuesRepository.CloneURL,
		ValuesRepositoryName:     valuesRepository.Name,
		ValuesRevision:           valuesRepository.Revision,
		ValuesCommitSHA:          valuesRepository.CommitSHA,
	}, clusters, valuesRepository.RegionValues)
	if errors.Is(err, store.ErrOnboardingExists) {
		// Two requests for the same name raced past the check above; the index
		// caught the loser.
		return model.ApplicationOnboarding{}, ConflictError{
			Message: fmt.Sprintf(
				"%s is already onboarded in namespace %s; sync it instead, or offboard it first",
				input.Name, input.Namespace,
			),
		}
	}
	if err != nil {
		return model.ApplicationOnboarding{}, fmt.Errorf("store application onboarding: %w", err)
	}

	var wait sync.WaitGroup
	errs := make(chan error, len(onboarding.Targets))
	for _, target := range onboarding.Targets {
		target := target
		wait.Add(1)
		go func() {
			defer wait.Done()
			defer s.recoverTarget(ctx, target, "create", errs)
			callCtx, cancel := context.WithTimeout(ctx, s.config.RequestTimeout)
			defer cancel()
			// Already validated above; a cache hit unless the target's Argo CD
			// session expired between validation and this call, in which case
			// sessionArgoClient's own relogin handles it transparently.
			access, clientErr := s.resolveAccess(callCtx, target.SourceID, target.ProviderResourceID, target.ClusterName)
			if clientErr != nil {
				if updateErr := s.store.UpdateApplicationDeployment(
					context.WithoutCancel(ctx), target.ID, "failed",
					"Unknown", "Unknown", "Argo CD target configuration is no longer available",
				); updateErr != nil {
					errs <- updateErr
				}
				return
			}
			target.HasRegionValues = valuesRepository.RegionValues[target.Region]
			credErr := s.ensureRepositoryCredentials(callCtx, access, onboarding, target)
			state, createErr := access.client.CreateApplication(
				callCtx, s.applicationSpec(onboarding, target, access.namespace),
			)
			status, message := stateToDeployment(state)
			if createErr != nil {
				// The client only ever sees the sanitised message, so the real
				// cause has to be logged or it is lost entirely.
				slog.Error("create Argo CD application",
					"onboarding", onboarding.ID, "target", target.ID,
					"cluster", target.ClusterName, "application", input.Name,
					"error", createErr)
				status = "failed"
				message = createFailureMessage(createErr, credErr)
			}
			if updateErr := s.store.UpdateApplicationDeployment(
				context.WithoutCancel(ctx),
				target.ID,
				status,
				valueOrUnknown(state.SyncStatus),
				valueOrUnknown(state.HealthStatus),
				message,
			); updateErr != nil {
				errs <- updateErr
			}
		}()
	}
	wait.Wait()
	close(errs)
	if updateErr := <-errs; updateErr != nil {
		return model.ApplicationOnboarding{}, fmt.Errorf("store Argo CD creation result: %w", updateErr)
	}
	return s.Get(ctx, onboarding.ID)
}

// target resolves one deployment of an onboarding to the Argo CD client that
// owns it, so resource calls cannot be pointed at another application's cluster
// by editing the URL.
func (s *Service) target(
	ctx context.Context,
	onboardingID string,
	targetID string,
) (model.ApplicationDeployment, argoAccess, error) {
	record, err := s.store.GetApplicationOnboarding(ctx, onboardingID)
	if err != nil {
		return model.ApplicationDeployment{}, argoAccess{}, err
	}
	for _, target := range record.Targets {
		if target.ID != targetID {
			continue
		}
		access, err := s.resolveAccess(ctx, target.SourceID, target.ProviderResourceID, target.ClusterName)
		if err != nil {
			return model.ApplicationDeployment{}, argoAccess{}, ValidationError{
				Message: argoTargetErrorMessage(target.ClusterName, err),
			}
		}
		return target, access, nil
	}
	return model.ApplicationDeployment{}, argoAccess{}, ErrTargetNotFound
}

// errArgoTargetUnavailable reports that a cluster has neither a statically
// configured Argo CD target nor a matching kubespin entry to fall back to.
var errArgoTargetUnavailable = errors.New("no Argo CD target is configured for this cluster")

// argoTargetErrorMessage distinguishes "nothing is configured for this
// cluster" from "a target is configured but resolving/reaching it failed"
// (e.g. a kubespin login error, an unreachable server, a bad certificate).
// Collapsing both into the same "not configured" message hides the real
// cause of a connectivity or credential problem behind a message that reads
// as a config-editing task, not an outage. The underlying error is logged,
// not returned to the caller — like the Argo CD reverse proxy's own error
// handler, it can name internal hosts, and the API has no authentication.
func argoTargetErrorMessage(clusterName string, err error) string {
	if errors.Is(err, errArgoTargetUnavailable) {
		return fmt.Sprintf("cluster %q does not have an Argo CD target configured", clusterName)
	}
	slog.Error("resolve Argo CD target", "cluster", clusterName, "error", err)
	return fmt.Sprintf("cluster %q has an Argo CD target configured, but it could not be reached", clusterName)
}

// argoAccess is one cluster's Argo CD: the client, and the namespace that
// installation's control plane runs in. The namespace travels with the client
// because it belongs to the installation rather than to kubeops — the local-dev
// scripts install the chart into "argo-cd" while kubespin provisions upstream
// Argo CD in "argocd" — and Argo CD rejects an Application created in any
// namespace but its own unless apps-in-any-namespace is enabled.
type argoAccess struct {
	client    ArgoClient
	namespace string
}

// resolveAccess returns the Argo CD client for a cluster and the namespace to
// address it in. A statically configured target (config.ArgoTarget) always wins
// and is never queried against the database. Otherwise it falls back to
// kubespin's cluster_argocd_details, matched by cluster name, and caches the
// resulting client for the process lifetime — clusters remain discovered
// exclusively through the ordinary cloud-provider sync; kubespin only supplies
// Argo CD access for a cluster kubeops already knows about.
func (s *Service) resolveAccess(
	ctx context.Context,
	sourceID, providerResourceID, clusterName string,
) (argoAccess, error) {
	key := targetKey(sourceID, providerResourceID)
	if client, ok := s.clients[key]; ok {
		return argoAccess{client: client, namespace: s.staticNamespace(key)}, nil
	}
	if cached, ok := s.dynamicClients.Load(key); ok {
		return argoAccess{
			client:    cached.(ArgoClient),
			namespace: s.config.KubespinNamespace,
		}, nil
	}

	details, err := s.store.GetKubespinArgoDetails(ctx, clusterName)
	if errors.Is(err, pgx.ErrNoRows) {
		return argoAccess{}, errArgoTargetUnavailable
	}
	if err != nil {
		return argoAccess{}, fmt.Errorf("look up kubespin Argo CD access: %w", err)
	}
	client, err := NewSessionArgoClient(ctx, details.Endpoint, details.Username, details.Password, s.config)
	if err != nil {
		return argoAccess{}, fmt.Errorf("connect to Argo CD for cluster %q: %w", clusterName, err)
	}
	actual, _ := s.dynamicClients.LoadOrStore(key, client)
	return argoAccess{
		client:    actual.(ArgoClient),
		namespace: s.config.KubespinNamespace,
	}, nil
}

// staticNamespace is the namespace a configured target names for its own Argo
// CD, falling back to ARGO_NAMESPACE for the targets that share one.
func (s *Service) staticNamespace(key string) string {
	if namespace := strings.TrimSpace(s.linkTargets[key].ArgoNamespace); namespace != "" {
		return namespace
	}
	return s.config.ArgoNamespace
}

// Resources lists the Kubernetes objects Argo CD manages for one deployment.
func (s *Service) Resources(
	ctx context.Context,
	onboardingID string,
	targetID string,
) ([]ResourceNode, error) {
	target, access, err := s.target(ctx, onboardingID, targetID)
	if err != nil {
		return nil, err
	}
	callCtx, cancel := context.WithTimeout(ctx, s.config.RequestTimeout)
	defer cancel()
	nodes, err := access.client.ApplicationResources(
		callCtx, target.ArgoApplication, access.namespace,
	)
	return nodes, annotateApplicationNotFound(err, target.ArgoApplication, access.namespace)
}

// annotateApplicationNotFound names the application and namespace that were
// looked up. The HTTP layer never returns err to the caller, so this text is
// for the deployment logs only, where it supplies the one detail that makes an
// Argo CD 404 actionable: most often ARGO_NAMESPACE does not match the
// namespace the application actually lives in, and the application name and
// namespace are identifiers, not credentials.
func annotateApplicationNotFound(err error, application, argoNamespace string) error {
	if !errors.Is(err, ErrApplicationNotFound) {
		return err
	}
	return fmt.Errorf(
		"application %q not found in Argo CD namespace %q: %w",
		application, argoNamespace, err,
	)
}

// ResourceManifest returns the live manifest of a single resource.
func (s *Service) ResourceManifest(
	ctx context.Context,
	onboardingID string,
	targetID string,
	ref ResourceRef,
) (string, error) {
	target, access, err := s.target(ctx, onboardingID, targetID)
	if err != nil {
		return "", err
	}
	callCtx, cancel := context.WithTimeout(ctx, s.config.RequestTimeout)
	defer cancel()
	return access.client.ResourceManifest(callCtx, target.ArgoApplication, access.namespace, ref)
}

type ResourceManifestComparison struct {
	DesiredManifest string `json:"desiredManifest"`
	LiveManifest    string `json:"manifest"`
}

// ResourceManifests returns the Helm-rendered desired object beside the live
// cluster object so callers can present reconciliation drift accurately.
func (s *Service) ResourceManifests(
	ctx context.Context,
	onboardingID string,
	targetID string,
	ref ResourceRef,
) (ResourceManifestComparison, error) {
	target, access, err := s.target(ctx, onboardingID, targetID)
	if err != nil {
		return ResourceManifestComparison{}, err
	}
	callCtx, cancel := context.WithTimeout(ctx, s.config.RequestTimeout)
	defer cancel()
	live, err := access.client.ResourceManifest(
		callCtx, target.ArgoApplication, access.namespace, ref,
	)
	if err != nil {
		return ResourceManifestComparison{}, annotateApplicationNotFound(
			err, target.ArgoApplication, access.namespace,
		)
	}
	desired, err := access.client.DesiredResourceManifest(
		callCtx, target.ArgoApplication, access.namespace, ref,
	)
	if err != nil && !errors.Is(err, ErrResourceNotFound) {
		return ResourceManifestComparison{}, err
	}
	return ResourceManifestComparison{
		DesiredManifest: desired,
		LiveManifest:    live,
	}, nil
}

// DeleteResource removes one live resource from its cluster. Anything still
// declared in Git comes back on the next sync, which the caller is told.
func (s *Service) DeleteResource(
	ctx context.Context,
	onboardingID string,
	targetID string,
	ref ResourceRef,
) error {
	target, access, err := s.target(ctx, onboardingID, targetID)
	if err != nil {
		return err
	}
	callCtx, cancel := context.WithTimeout(ctx, s.config.RequestTimeout)
	defer cancel()
	if err := access.client.DeleteResource(
		callCtx, target.ArgoApplication, access.namespace, ref,
	); err != nil {
		slog.Error("delete Argo CD managed resource",
			"onboarding", onboardingID, "target", targetID,
			"kind", ref.Kind, "name", ref.Name, "error", err)
		return err
	}
	slog.Info("deleted Argo CD managed resource",
		"onboarding", onboardingID, "target", targetID,
		"cluster", target.ClusterName, "kind", ref.Kind, "name", ref.Name)
	return nil
}

func (s *Service) Scale(
	ctx context.Context,
	id string,
	replicas int32,
) (model.ApplicationOnboarding, error) {
	if replicas < 1 || replicas > 1000 {
		return model.ApplicationOnboarding{}, ValidationError{
			Message: "replicas must be between 1 and 1000",
		}
	}
	record, err := s.store.GetApplicationOnboarding(ctx, id)
	if err != nil {
		return model.ApplicationOnboarding{}, err
	}
	if record.Status == model.OnboardingOffboarded {
		return model.ApplicationOnboarding{}, ValidationError{
			Message: "offboarded applications cannot be scaled",
		}
	}
	if _, err := s.valuesPath(record); err != nil {
		return model.ApplicationOnboarding{}, err
	}
	update, err := s.github.UpdateReplicas(
		ctx,
		record.ValuesRepositoryName,
		record.ValuesRevision,
		record.Environment,
		record.Region,
		replicas,
	)
	if err != nil {
		return model.ApplicationOnboarding{}, ExternalError{
			Err: fmt.Errorf("update application replicas in GitHub: %w", err),
		}
	}
	digest := sha256.Sum256([]byte(update.ValuesYAML))
	if err := s.store.UpdateApplicationOnboardingValues(
		ctx,
		record.ID,
		"sha256:"+hex.EncodeToString(digest[:]),
		update.CommitSHA,
	); err != nil {
		return model.ApplicationOnboarding{}, fmt.Errorf("store scaled application values: %w", err)
	}
	return s.Sync(ctx, id)
}

func (s *Service) Sync(ctx context.Context, id string) (model.ApplicationOnboarding, error) {
	return s.SyncWithOptions(ctx, id, DefaultSyncOptions())
}

// SyncWithOptions runs a manual sync shaped by options. A dry run only asks
// Argo CD to compute the result: it neither recreates a missing application
// nor records anything, so the stored deployment state stays what Argo CD last
// really did. The dry run's outcome is read back from the target's status.
func (s *Service) SyncWithOptions(
	ctx context.Context,
	id string,
	options SyncOptions,
) (model.ApplicationOnboarding, error) {
	record, err := s.store.GetApplicationOnboarding(ctx, id)
	if err != nil {
		return model.ApplicationOnboarding{}, err
	}
	if record.Status == model.OnboardingOffboarded {
		return model.ApplicationOnboarding{}, ValidationError{
			Message: "offboarded applications cannot be synced",
		}
	}
	targets, err := selectTargets(record.Targets, options.TargetIDs)
	if err != nil {
		return model.ApplicationOnboarding{}, err
	}
	record.Targets = targets
	if options.DryRun {
		if err := s.dryRun(ctx, record, options); err != nil {
			return model.ApplicationOnboarding{}, err
		}
		return s.Get(ctx, id)
	}
	// A sync is a new deployment attempt, so the timeout window restarts here.
	// Without this the reconciler fails every target of an onboarding older than
	// the timeout before it ever reads the state back from Argo CD.
	if err := s.store.RestartApplicationDeploymentAttempts(ctx, record.ID); err != nil {
		return model.ApplicationOnboarding{}, fmt.Errorf("restart deployment attempts: %w", err)
	}
	if err := s.forEachTarget(ctx, record, "sync", func(
		callCtx context.Context,
		access argoAccess,
		target model.ApplicationDeployment,
	) (string, string, string, string) {
		// Registered on every sync, not only at onboarding: an application that
		// already exists still needs them to render, and this is how a cluster
		// whose Argo CD was reinstalled recovers.
		credErr := s.ensureRepositoryCredentials(callCtx, access, record, target)
		if _, createErr := access.client.CreateApplication(
			callCtx, s.applicationSpec(record, target, access.namespace),
		); createErr != nil && !errors.Is(createErr, ErrApplicationConflict) {
			slog.Error("ensure Argo CD application",
				"onboarding", record.ID, "target", target.ID,
				"cluster", target.ClusterName, "application", target.ArgoApplication,
				"argoNamespace", access.namespace, "error", createErr)
			return "failed", "Unknown", "Unknown", createFailureMessage(createErr, credErr)
		}

		state, syncErr := access.client.SyncApplication(
			callCtx, target.ArgoApplication, access.namespace, options,
		)
		if syncErr != nil {
			slog.Error("sync Argo CD application",
				"onboarding", record.ID, "target", target.ID,
				"cluster", target.ClusterName, "application", target.ArgoApplication,
				"error", syncErr)
			message := "Argo CD could not start synchronization"
			if reach := unreachableError(syncErr); reach != "" {
				message = reach
			}
			return "failed", "Unknown", "Unknown", message
		}
		status, message := stateToDeployment(state)
		return status, valueOrUnknown(state.SyncStatus), valueOrUnknown(state.HealthStatus), message
	}); err != nil {
		return model.ApplicationOnboarding{}, err
	}
	return s.Get(ctx, id)
}

func (s *Service) Offboard(ctx context.Context, id string) (model.ApplicationOnboarding, error) {
	record, err := s.store.GetApplicationOnboarding(ctx, id)
	if err != nil {
		return model.ApplicationOnboarding{}, err
	}
	if err := s.forEachTarget(ctx, record, "offboard", func(
		callCtx context.Context,
		access argoAccess,
		target model.ApplicationDeployment,
	) (string, string, string, string) {
		deleteErr := access.client.DeleteApplication(
			callCtx, target.ArgoApplication, access.namespace,
		)
		if deleteErr != nil && !errors.Is(deleteErr, ErrApplicationNotFound) {
			// A cluster deleted out from under its onboarding takes its Argo CD
			// with it, so this delete can never be acknowledged and the
			// onboarding would stay stuck forever. The inventory is the
			// authority on existence: once the syncer no longer reports the
			// cluster, there is nothing left to remove. The lookup gets a fresh
			// context because the failed delete may have consumed callCtx's
			// entire timeout.
			if s.clusterRemoved(context.WithoutCancel(callCtx), target.ClusterID) {
				return offboardedFromRemovedCluster(record, target)
			}
			slog.Error("delete Argo CD application",
				"onboarding", record.ID, "target", target.ID,
				"cluster", target.ClusterName, "application", target.ArgoApplication,
				"error", deleteErr)
			return "failed", target.SyncStatus, target.HealthStatus,
				"Argo CD could not remove the application"
		}
		return "offboarded", "Unknown", "Missing",
			"Removed from the cluster; GitHub values were preserved"
	}); err != nil {
		return model.ApplicationOnboarding{}, err
	}
	return s.Get(ctx, id)
}

func offboardedFromRemovedCluster(
	record model.ApplicationOnboarding,
	target model.ApplicationDeployment,
) (string, string, string, string) {
	slog.Info("offboarded target on a removed cluster",
		"onboarding", record.ID, "target", target.ID,
		"cluster", target.ClusterName, "application", target.ArgoApplication)
	return "offboarded", "Unknown", "Missing",
		"Cluster no longer exists; GitHub values were preserved"
}

// clusterRemoved reports whether the inventory no longer carries the cluster —
// hard-deleted or marked removed by the syncer. A lookup error returns false:
// uncertainty must keep the offboard failure rather than fake a success.
func (s *Service) clusterRemoved(ctx context.Context, clusterID string) bool {
	clusters, err := s.store.GetClustersByIDs(ctx, []string{clusterID})
	if err != nil {
		return false
	}
	for _, cluster := range clusters {
		if cluster.RemovedAt == nil {
			return false
		}
	}
	return true
}

type targetOperation func(
	context.Context,
	argoAccess,
	model.ApplicationDeployment,
) (status, syncStatus, healthStatus, message string)

func (s *Service) forEachTarget(
	ctx context.Context,
	record model.ApplicationOnboarding,
	operation string,
	run targetOperation,
) error {
	var wait sync.WaitGroup
	errs := make(chan error, len(record.Targets))
	for _, target := range record.Targets {
		target := target
		wait.Add(1)
		go func() {
			defer wait.Done()
			defer s.recoverTarget(ctx, target, operation, errs)
			access, err := s.resolveAccess(ctx, target.SourceID, target.ProviderResourceID, target.ClusterName)
			if err != nil {
				status, message := "failed", "Argo CD target configuration is no longer available"
				syncStatus, healthStatus := target.SyncStatus, target.HealthStatus
				// A cluster that left the inventory usually took its Argo CD
				// access with it (a removed source, a dropped localhost target),
				// so this is the common way to reach a gone cluster. Offboarding
				// must still finish there, or the application can never be
				// offboarded; other operations keep the failure.
				if operation == "offboard" && s.clusterRemoved(ctx, target.ClusterID) {
					status, syncStatus, healthStatus, message = offboardedFromRemovedCluster(record, target)
				}
				if updateErr := s.store.UpdateApplicationDeployment(
					context.WithoutCancel(ctx), target.ID, status,
					syncStatus, healthStatus, message,
				); updateErr != nil {
					errs <- fmt.Errorf("%s target %s: %w", operation, target.ID, updateErr)
				}
				return
			}
			callCtx, cancel := context.WithTimeout(ctx, s.config.RequestTimeout)
			status, syncStatus, healthStatus, message := run(callCtx, access, target)
			cancel()
			if updateErr := s.store.UpdateApplicationDeployment(
				context.WithoutCancel(ctx), target.ID,
				status, syncStatus, healthStatus, message,
			); updateErr != nil {
				errs <- fmt.Errorf("%s target %s: %w", operation, target.ID, updateErr)
			}
		}()
	}
	wait.Wait()
	close(errs)
	if operationErr := <-errs; operationErr != nil {
		return operationErr
	}
	return nil
}

// recoverTarget is deferred by every per-target goroutine. A panic there would
// otherwise take down the whole process, so it becomes that target's failure
// instead and its siblings carry on. Reconcile passes nil errs: a panic is not
// a definitive answer from Argo CD, so it is only logged.
func (s *Service) recoverTarget(
	ctx context.Context,
	target model.ApplicationDeployment,
	operation string,
	errs chan<- error,
) {
	recovered := recover()
	if recovered == nil {
		return
	}
	slog.Error("panic in application target operation",
		"operation", operation, "target", target.ID, "cluster", target.ClusterName,
		"panic", recovered, "stack", string(debug.Stack()))
	if errs == nil {
		return
	}
	err := s.store.UpdateApplicationDeployment(
		context.WithoutCancel(ctx), target.ID, "failed",
		target.SyncStatus, target.HealthStatus, "internal error while contacting Argo CD",
	)
	if err == nil {
		return
	}
	select {
	case errs <- fmt.Errorf("%s target %s: %w", operation, target.ID, err):
	default:
	}
}

func (s *Service) applicationSpec(
	record model.ApplicationOnboarding,
	target model.ApplicationDeployment,
	argoNamespace string,
) ApplicationSpec {
	cloneURL := record.ValuesRepositoryCloneURL
	if cloneURL == "" {
		cloneURL = strings.TrimSuffix(record.ValuesRepositoryURL, "/") + ".git"
	}
	environment := ""
	region := ""
	if target.HasRegionValues {
		environment = record.Environment
		region = target.Region
	}
	return ApplicationSpec{
		Name: target.ArgoApplication, Namespace: record.Namespace,
		Project: s.config.ArgoProject, RepoURL: record.ChartRepoURL,
		Chart: record.ChartName, Revision: record.ChartRevision,
		ValuesRepoURL: cloneURL, ValuesRevision: record.ValuesRevision,
		Environment: environment, Region: region, ArgoNamespace: argoNamespace,
	}
}

func (s *Service) Get(ctx context.Context, id string) (model.ApplicationOnboarding, error) {
	record, err := s.store.GetApplicationOnboarding(ctx, id)
	if err != nil {
		return model.ApplicationOnboarding{}, err
	}
	if record.Image == "" {
		record.Image = imageFromValues(s.config.HelmDefaultsYAML)
	}
	s.enrichTargets(record.Targets)
	return record, nil
}

func (s *Service) List(
	ctx context.Context,
	filter model.ApplicationOnboardingFilter,
) (model.ApplicationOnboardingPage, error) {
	page, err := s.store.ListApplicationOnboardings(ctx, filter)
	if err != nil {
		return model.ApplicationOnboardingPage{}, err
	}
	for i := range page.Items {
		if page.Items[i].Image == "" {
			page.Items[i].Image = imageFromValues(s.config.HelmDefaultsYAML)
		}
		s.enrichTargets(page.Items[i].Targets)
	}
	return page, nil
}

func imageFromValues(valuesYAML string) string {
	var values struct {
		Image struct {
			Repository string `yaml:"repository"`
			Tag        string `yaml:"tag"`
			Digest     string `yaml:"digest"`
		} `yaml:"image"`
	}
	if err := yaml.Unmarshal([]byte(valuesYAML), &values); err != nil {
		return ""
	}
	repository := strings.TrimSpace(values.Image.Repository)
	if repository == "" {
		return ""
	}
	if digest := strings.TrimSpace(values.Image.Digest); digest != "" {
		return repository + "@" + digest
	}
	tag := strings.TrimSpace(values.Image.Tag)
	if tag == "" {
		tag = "latest"
	}
	return repository + ":" + tag
}

// enrichTargets attaches the Argo CD deep link for every target whose cluster maps
// to a configured Argo CD target, plus the username when that target also has UI
// credentials configured for signing in to Argo CD directly.
func (s *Service) enrichTargets(targets []model.ApplicationDeployment) {
	for i := range targets {
		target, ok := s.linkTargets[targetKey(targets[i].SourceID, targets[i].ProviderResourceID)]
		if !ok {
			continue
		}
		// Routed through this backend's Argo CD proxy rather than straight at
		// target.UIURL: the proxy attaches the API token and terminates TLS against
		// the Argo CD server, so the browser needs no Argo CD login and no trust in
		// that server's certificate.
		targets[i].ArgoApplicationURL = s.config.PublicBaseURL + "/argo/" +
			target.ProxyID() + "/applications/" +
			url.PathEscape(targets[i].ArgoApplication)
		targets[i].ArgoUsername = target.Username
	}
}

func (s *Service) Defaults() Defaults {
	return Defaults{
		ChartRepoURL:            s.config.HelmRepoURL,
		ChartName:               s.config.HelmChart,
		ChartRevision:           s.config.HelmRevision,
		ValuesYAML:              s.config.HelmDefaultsYAML,
		ValuesRepositoryBaseURL: s.config.GitHubWebURL + "/" + s.config.GitHubOrg,
		ValuesRevision:          s.config.GitHubBranch,
		Environments:            slices.Clone(Environments),
		Regions:                 slices.Clone(Regions),
		Capabilities:            Capabilities{ConsoleMutations: s.config.ConsoleMutations},
	}
}

func (s *Service) Start(ctx context.Context) {
	go func() {
		s.Reconcile(ctx)
		ticker := time.NewTicker(s.config.PollInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.Reconcile(ctx)
			}
		}
	}()
}

const (
	// reconcileConcurrency bounds how many Argo CD servers one Reconcile
	// queries at once. Request-driven runtimes reconcile inside list and get
	// handlers, so querying targets one after another made every read as slow
	// as the sum of the slowest servers.
	reconcileConcurrency = 4
	// reconcileTargetTimeout caps a single target's status read for the same
	// reason; an unreachable server is retried on a later pass.
	reconcileTargetTimeout = 3 * time.Second
	// reconcileMinInterval skips a target this instance checked moments ago, so
	// a UI polling several endpoints does not query Argo CD on every request.
	reconcileMinInterval = 10 * time.Second
)

// Reconcile refreshes active deployment state from Argo CD. Continuous
// backends call it on a ticker; request-driven runtimes call it while serving
// application reads.
//
// Only a definitive answer changes a target's status: the target has no Argo
// CD access configured, the application is gone, or Argo CD reported its
// state. Network failures, timeouts and database errors leave the row as it
// was, since reconciling on every read would otherwise turn a brief outage
// into permanently failed deployments.
func (s *Service) Reconcile(ctx context.Context) {
	targets, err := s.store.ListActiveApplicationDeployments(ctx)
	if err != nil {
		slog.Error("list active application deployments", "error", err)
		return
	}
	var group errgroup.Group
	group.SetLimit(reconcileConcurrency)
	for _, target := range targets {
		// Creation runs concurrently with reconciliation. A target can be selected
		// as "creating" immediately before CreateApplication finishes and updates
		// it. Do not let that stale snapshot overwrite the creation result.
		if target.Status == "creating" &&
			time.Since(target.UpdatedAt) < s.config.RequestTimeout {
			continue
		}
		if !s.claimReconcile(target.ID) {
			continue
		}
		group.Go(func() error {
			defer s.recoverTarget(ctx, target, "reconcile", nil)
			s.reconcileTarget(ctx, target)
			return nil
		})
	}
	_ = group.Wait()
}

// claimReconcile reports whether target is due for a check and, if so, records
// this attempt. The record is per instance and in memory only: it is a load
// shield, not state, so losing it on a cold start merely costs one extra check.
func (s *Service) claimReconcile(targetID string) bool {
	s.reconcileMu.Lock()
	defer s.reconcileMu.Unlock()
	now := time.Now()
	if last, ok := s.lastReconciled[targetID]; ok && now.Sub(last) < reconcileMinInterval {
		return false
	}
	if s.lastReconciled == nil {
		s.lastReconciled = make(map[string]time.Time)
	}
	for id, last := range s.lastReconciled {
		if now.Sub(last) >= reconcileMinInterval {
			delete(s.lastReconciled, id)
		}
	}
	s.lastReconciled[targetID] = now
	return true
}

func (s *Service) reconcileTarget(ctx context.Context, target model.ApplicationDeployment) {
	// Measured from the current attempt, not from CreatedAt: the target may have
	// been onboarded long ago and re-synced seconds ago.
	if time.Since(target.AttemptStartedAt) >= s.config.DeploymentTimeout {
		if err := s.store.UpdateApplicationDeployment(
			ctx, target.ID, "failed", target.SyncStatus, target.HealthStatus,
			"deployment did not become healthy before the configured timeout",
		); err != nil {
			slog.Error("timeout application deployment", "target", target.ID, "error", err)
		}
		return
	}

	timeout := reconcileTargetTimeout
	if s.config.RequestTimeout > 0 && s.config.RequestTimeout < timeout {
		timeout = s.config.RequestTimeout
	}
	callCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	access, err := s.resolveAccess(callCtx, target.SourceID, target.ProviderResourceID, target.ClusterName)
	if errors.Is(err, errArgoTargetUnavailable) {
		if err := s.store.UpdateApplicationDeployment(
			ctx, target.ID, "failed", target.SyncStatus, target.HealthStatus,
			"Argo CD target configuration is no longer available",
		); err != nil {
			slog.Error("fail unconfigured application deployment", "target", target.ID, "error", err)
		}
		return
	}
	if err != nil {
		slog.Warn("resolve Argo CD client during reconcile; leaving status unchanged",
			"target", target.ID, "cluster", target.ClusterName, "error", err)
		return
	}

	state, getErr := access.client.GetApplication(callCtx, target.ArgoApplication, access.namespace)
	status, message := stateToDeployment(state)
	switch {
	case errors.Is(getErr, ErrApplicationNotFound):
		status, message = "failed", "Argo CD application no longer exists"
	case getErr != nil:
		slog.Warn("read Argo CD application status; leaving status unchanged",
			"target", target.ID, "cluster", target.ClusterName,
			"application", target.ArgoApplication, "error", getErr)
		return
	}
	if err := s.store.UpdateApplicationDeployment(
		ctx, target.ID, status, valueOrUnknown(state.SyncStatus),
		valueOrUnknown(state.HealthStatus), message,
	); err != nil {
		slog.Error("update application deployment status", "target", target.ID, "error", err)
	}
}

func (s *Service) validateInput(input CreateInput) error {
	if s.config.HelmRepoURL == "" || s.config.HelmChart == "" ||
		s.config.HelmRevision == "" || s.config.HelmDefaultsYAML == "" || s.github == nil {
		return ValidationError{Message: "application onboarding is not configured"}
	}
	if !validDNSLabel(input.Name) {
		return ValidationError{Message: "name must be a lowercase DNS label"}
	}
	if !validDNSLabel(input.Namespace) {
		return ValidationError{Message: "namespace must be a lowercase DNS label"}
	}
	if input.Environment != "" && !validDNSLabel(input.Environment) {
		return ValidationError{Message: "environment must be a lowercase DNS label"}
	}
	if input.Environment != "" && !slices.Contains(Environments, input.Environment) {
		return ValidationError{Message: "environment must be " + joinChoices(Environments)}
	}
	if input.Region != "" && !slices.Contains(Regions, input.Region) {
		return ValidationError{Message: "region must be " + joinChoices(Regions)}
	}
	if len(input.ClusterIDs) == 0 {
		return ValidationError{Message: "at least one target cluster is required"}
	}
	if len(uniqueStrings(input.ClusterIDs)) != len(input.ClusterIDs) {
		return ValidationError{Message: "target clusters must be unique"}
	}
	if len(input.ValuesYAML) == 0 {
		return ValidationError{Message: "valuesYaml is required"}
	}
	if len(input.ValuesYAML) > maxValuesBytes {
		return ValidationError{Message: "valuesYaml must not exceed 256 KiB"}
	}
	var document yaml.Node
	if err := yaml.Unmarshal([]byte(input.ValuesYAML), &document); err != nil {
		return ValidationError{Message: "valuesYaml must contain valid YAML"}
	}
	// Parsing into a node accepts these, but nothing downstream can use them.
	if checkYAMLStructure(&document) != nil {
		return ValidationError{Message: "valuesYaml must not be nested too deeply or contain itself through an alias"}
	}
	if len(document.Content) == 0 || document.Content[0].Kind != yaml.MappingNode {
		return ValidationError{Message: "valuesYaml must contain a top-level mapping"}
	}
	for region, values := range input.RegionValues {
		if strings.TrimSpace(values) == "" {
			continue
		}
		if !validDNSLabel(region) {
			return ValidationError{Message: "region names must be lowercase DNS labels"}
		}
		if len(values) > maxValuesBytes {
			return ValidationError{
				Message: fmt.Sprintf("%s values must not exceed 256 KiB", region),
			}
		}
		var regionDocument yaml.Node
		if err := yaml.Unmarshal([]byte(values), &regionDocument); err != nil {
			return ValidationError{Message: fmt.Sprintf("%s values must contain valid YAML", region)}
		}
		if checkYAMLStructure(&regionDocument) != nil {
			return ValidationError{Message: fmt.Sprintf(
				"%s values must not be nested too deeply or contain themselves through an alias", region,
			)}
		}
		if len(regionDocument.Content) == 0 || regionDocument.Content[0].Kind != yaml.MappingNode {
			return ValidationError{
				Message: fmt.Sprintf("%s values must contain a top-level mapping", region),
			}
		}
	}
	return nil
}

// joinChoices renders a list the way validation messages always have:
// "a or b", "a, b, or c".
func joinChoices(choices []string) string {
	switch len(choices) {
	case 0:
		return ""
	case 1:
		return choices[0]
	case 2:
		return choices[0] + " or " + choices[1]
	}
	return strings.Join(choices[:len(choices)-1], ", ") + ", or " + choices[len(choices)-1]
}

// regionOverride returns the region only when an override file was committed for
// it, so Argo CD is never pointed at a values file that does not exist.
func regionOverride(regionValues map[string]string, region string) string {
	if _, ok := regionValues[region]; ok {
		return region
	}
	return ""
}

func validDNSLabel(value string) bool {
	return len(value) <= 63 && dnsLabel.MatchString(value)
}

func scopedIdentity(base, environment, region string) string {
	scope := environment + "-" + region
	if strings.HasSuffix(base, "-"+scope) {
		return base
	}
	return base + "-" + scope
}

func uniqueStrings(values []string) []string {
	seen := make(map[string]struct{}, len(values))
	result := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if _, exists := seen[value]; exists {
			continue
		}
		seen[value] = struct{}{}
		result = append(result, value)
	}
	return result
}

func targetKey(sourceID, providerResourceID string) string {
	return sourceID + "\x00" + providerResourceID
}

func stateToDeployment(state ApplicationState) (string, string) {
	if state.OperationPhase == "Failed" || state.OperationPhase == "Error" {
		if state.Message != "" {
			return "failed", state.Message
		}
		return "failed", "Argo CD synchronization failed"
	}
	if state.HealthStatus == "Degraded" {
		if state.Message != "" {
			return "failed", state.Message
		}
		return "failed", "Argo CD reports degraded application health"
	}
	if state.SyncStatus == "Synced" && state.HealthStatus == "Healthy" {
		return "healthy", ""
	}
	return "progressing", state.Message
}

// repositoryCredentials is what an Argo CD instance needs to read record's
// private sources with GITHUB_TOKEN. The token is only ever offered to the
// hosts it belongs to — the GitHub organisation's repositories and GitHub's
// own container registry — so a chart moved to another registry never
// receives it. ok is false when there is nothing to register.
func (s *Service) repositoryCredentials(
	record model.ApplicationOnboarding,
) (RepositoryCredentials, bool) {
	if s.config.GitHubToken == "" {
		return RepositoryCredentials{}, false
	}
	creds := RepositoryCredentials{Username: "x-access-token", Password: s.config.GitHubToken}
	if s.config.GitHubWebURL != "" && s.config.GitHubOrg != "" {
		creds.GitURLPrefix = strings.TrimSuffix(s.config.GitHubWebURL, "/") + "/" + s.config.GitHubOrg + "/"
	}
	if registryHost(record.ChartRepoURL) == "ghcr.io" {
		creds.ChartRegistry = record.ChartRepoURL
	}
	if creds.GitURLPrefix == "" && creds.ChartRegistry == "" {
		return RepositoryCredentials{}, false
	}
	return creds, true
}

// registryHost is the lower-cased host of an OCI chart repository, which Argo
// CD accepts both bare ("ghcr.io/org/charts") and with an oci:// scheme.
func registryHost(repoURL string) string {
	host := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(repoURL)), "oci://")
	if i := strings.IndexByte(host, '/'); i >= 0 {
		host = host[:i]
	}
	return host
}

// ensureRepositoryCredentials registers record's repository credentials with a
// target's Argo CD. A failure is returned rather than aborting the create: the
// credentials may already be there from an earlier call or an operator, and
// only the create can tell.
func (s *Service) ensureRepositoryCredentials(
	ctx context.Context,
	access argoAccess,
	record model.ApplicationOnboarding,
	target model.ApplicationDeployment,
) error {
	creds, ok := s.repositoryCredentials(record)
	if !ok {
		return nil
	}
	err := access.client.EnsureRepositoryCredentials(ctx, creds)
	if err != nil {
		slog.Warn("register Argo CD repository credentials",
			"onboarding", record.ID, "target", target.ID,
			"cluster", target.ClusterName, "error", err)
	}
	return err
}

// createFailureMessage is safeCreateError plus, when Argo CD also refused the
// repository credentials, that refusal: a rejected create is most often Argo CD
// being unable to read a private source, and the credential status says why.
func createFailureMessage(createErr, credErr error) string {
	message := safeCreateError(createErr)
	var createAPIErr, credAPIErr argoAPIError
	if !errors.As(createErr, &createAPIErr) || !errors.As(credErr, &credAPIErr) {
		return message
	}
	return fmt.Sprintf(
		"%s; registering its repository credentials also failed (HTTP %d)",
		message, credAPIErr.status,
	)
}

func safeCreateError(err error) string {
	if errors.Is(err, ErrApplicationConflict) {
		return "an Argo CD application with this name already exists"
	}
	if reach := unreachableError(err); reach != "" {
		return reach
	}
	// The status is the whole diagnosis for a rejected create — 403 is the
	// namespace or project Argo CD will not accept, 400 a malformed spec — and
	// this message is the only trace a target keeps of the failure. The status
	// alone carries no request detail, unlike the response body the client
	// deliberately discards.
	var apiErr argoAPIError
	if errors.As(err, &apiErr) {
		return fmt.Sprintf("Argo CD rejected the application (HTTP %d)", apiErr.status)
	}
	return "Argo CD did not accept the application"
}

// unreachableError distinguishes "the server was never reached" from "the server
// refused the request", and returns "" when the request did reach Argo CD. The
// two demand opposite investigations, and reporting a dead port-forward as a
// rejected application sends operators to the manifest instead of the network.
// Only the classification is returned: the underlying text is logged instead
// because transport errors can echo request details back to the client.
func unreachableError(err error) string {
	var urlErr *url.Error
	if !errors.As(err, &urlErr) {
		return ""
	}
	if urlErr.Timeout() {
		return "Argo CD did not respond before the request timeout"
	}
	return "Argo CD could not be reached"
}
