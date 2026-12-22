package onboarding

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"

	"github.com/GitOpsHub/kubeops/backend/internal/config"
	"gopkg.in/yaml.v3"
)

var (
	ErrApplicationConflict = errors.New("Argo CD application already exists")
	ErrApplicationNotFound = errors.New("Argo CD application not found")
	ErrResourceNotFound    = errors.New("Kubernetes resource not found")
	ErrPodLogsForbidden    = errors.New("Argo CD Pod log access is not configured")
)

type ApplicationSpec struct {
	Name           string
	Namespace      string
	Project        string
	RepoURL        string
	Chart          string
	Revision       string
	ValuesRepoURL  string
	ValuesRevision string
	Environment    string
	Region         string
	ArgoNamespace  string
}

type ApplicationState struct {
	SyncStatus     string
	HealthStatus   string
	OperationPhase string
	Message        string
}

// ResourceRef identifies a single Kubernetes object managed by an application.
// Argo CD addresses resources by this tuple rather than by any opaque id.
type ResourceRef struct {
	Group     string `json:"group"`
	Version   string `json:"version"`
	Kind      string `json:"kind"`
	Namespace string `json:"namespace"`
	Name      string `json:"name"`
}

// ResourceNode is one object in an application's resource tree. ParentUID
// carries the hierarchy (Deployment → ReplicaSet → Pod); an empty ParentUID
// means the node sits at the root.
type ResourceNode struct {
	ResourceRef
	UID          string           `json:"uid"`
	ParentUID    string           `json:"parentUid"`
	HealthStatus string           `json:"healthStatus"`
	SyncStatus   string           `json:"syncStatus"`
	CreatedAt    string           `json:"createdAt"`
	Images       []string         `json:"images,omitempty"`
	Info         []ResourceInfo   `json:"info,omitempty"`
	Exposure     *NetworkExposure `json:"exposure,omitempty"`
}

// ResourceInfo is a label Argo CD attaches to a node, such as a revision or a
// pod's restart count.
type ResourceInfo struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

// NetworkExposure describes the cloud entry point attached to a Service or
// Ingress. Argo's resource-tree response omits this live status, so it is
// enriched from the resource manifest for the topology view.
type NetworkExposure struct {
	Type      string   `json:"type"`
	Addresses []string `json:"addresses"`
	Ports     []string `json:"ports,omitempty"`
}

// RepositoryCredentials is what an Argo CD instance needs to read the private
// sources of every onboarded application: a credential template matching each
// values repository by URL prefix, and the OCI registry holding the chart.
// An empty GitURLPrefix or ChartRegistry skips that entry.
type RepositoryCredentials struct {
	GitURLPrefix  string
	ChartRegistry string
	Username      string
	Password      string
}

type ArgoClient interface {
	// EnsureRepositoryCredentials is part of the interface rather than an
	// optional extension so that no client can silently skip it: without it a
	// freshly provisioned Argo CD rejects every application with a bare 400.
	EnsureRepositoryCredentials(context.Context, RepositoryCredentials) error
	CreateApplication(context.Context, ApplicationSpec) (ApplicationState, error)
	GetApplication(context.Context, string, string) (ApplicationState, error)
	SyncApplication(context.Context, string, string, SyncOptions) (ApplicationState, error)
	DeleteApplication(context.Context, string, string) error
	ApplicationResources(context.Context, string, string) ([]ResourceNode, error)
	ResourceManifest(context.Context, string, string, ResourceRef) (string, error)
	DesiredResourceManifest(context.Context, string, string, ResourceRef) (string, error)
	DeleteResource(context.Context, string, string, ResourceRef) error
	Logs(context.Context, string, string, LogQuery) (io.ReadCloser, error)
	ApplicationStatus(context.Context, string, string) (ArgoAppStatus, error)
	ApplicationEvents(context.Context, string, string, EventQuery) ([]ArgoEvent, error)
	TerminateOperation(context.Context, string, string) error
}

type HTTPArgoClient struct {
	serverURL string
	client    *http.Client

	// tokenMu guards token: a session client rewrites it on relogin while other
	// requests on the same cached client are reading it.
	tokenMu sync.Mutex
	token   string
}

func (c *HTTPArgoClient) currentToken() string {
	c.tokenMu.Lock()
	defer c.tokenMu.Unlock()
	return c.token
}

func (c *HTTPArgoClient) setToken(token string) {
	c.tokenMu.Lock()
	c.token = token
	c.tokenMu.Unlock()
}

func (c *HTTPArgoClient) authorization() string {
	return "Bearer " + c.currentToken()
}

func NewHTTPArgoClient(target config.ArgoTarget, timeoutConfig config.OnboardingConfig) (*HTTPArgoClient, error) {
	if _, err := target.Endpoint(); err != nil {
		return nil, err
	}
	transport, err := target.Transport()
	if err != nil {
		return nil, err
	}
	return &HTTPArgoClient{
		serverURL: target.ServerURL,
		token:     target.Token,
		client:    &http.Client{Transport: transport, Timeout: timeoutConfig.RequestTimeout},
	}, nil
}

// sessionArgoClient wraps HTTPArgoClient for Argo CD servers that hand out only
// a username/password, not a long-lived API token — kubespin's per-cluster Argo
// CD details are exactly this shape. A custom transport attaches the current
// session token to every request and relogs in once on a 401, since Argo CD
// session JWTs expire and kubespin exposes no separate long-lived token.
type sessionArgoClient struct {
	*HTTPArgoClient
	username, password string
	// loginMu serializes relogins so a burst of 401s logs in once. It is
	// deliberately separate from mu: the login handshake runs verifyConnection,
	// which takes mu, so holding mu across a login would deadlock on any new
	// TLS connection.
	loginMu sync.Mutex
	mu      sync.Mutex
	// pinnedSPKI is the SHA-256 hash of the first leaf certificate's
	// SubjectPublicKeyInfo seen for this endpoint (trust-on-first-use),
	// guarded by mu. Nil until the first successful handshake.
	pinnedSPKI []byte
}

// NewSessionArgoClient builds an ArgoClient for a server that authenticates by
// username/password rather than a static API token. The plaintext password is
// held only on this struct for the process lifetime of the cached client (see
// onboarding.Service.resolveAccess); it is never logged and never placed on a
// struct with a JSON marshaler.
//
// kubespin's Argo CD servers present Argo CD's own self-signed default
// certificate, with no CA and no SAN matching the ELB hostname or node IP
// kubespin reports, so the default chain-and-hostname verification can never
// succeed here — kubespin gives kubeops no CA to validate against.
// InsecureSkipVerify only turns off that default check; verifyConnection
// replaces it with certificate pinning (the same trust-on-first-use model
// SSH host keys use, and the same approach httpapi's Argo CD reverse proxy
// already uses for these same kubespin endpoints — see
// backend/internal/httpapi/argoproxy.go's kubespinArgoSession).
func NewSessionArgoClient(
	ctx context.Context,
	endpoint, username, password string,
	cfg config.OnboardingConfig,
) (ArgoClient, error) {
	parsed, err := url.Parse(endpoint)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return nil, fmt.Errorf("invalid kubespin Argo CD server URL: %q", endpoint)
	}

	client := &sessionArgoClient{
		HTTPArgoClient: &HTTPArgoClient{serverURL: endpoint},
		username:       username,
		password:       password,
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.TLSClientConfig = &tls.Config{
		MinVersion:         tls.VersionTLS12,
		InsecureSkipVerify: true,
		VerifyConnection:   client.verifyConnection,
	}
	client.client = &http.Client{
		Transport: &sessionRoundTripper{base: transport, client: client},
		Timeout:   cfg.RequestTimeout,
	}
	if err := client.login(ctx); err != nil {
		return nil, err
	}
	return client, nil
}

// verifyConnection implements certificate pinning in place of the default
// chain-and-hostname verification, which InsecureSkipVerify has disabled on
// this transport. It runs once per new TLS connection, not per request.
func (c *sessionArgoClient) verifyConnection(state tls.ConnectionState) error {
	if len(state.PeerCertificates) == 0 {
		return errors.New("kubespin Argo CD server presented no certificate")
	}
	sum := sha256.Sum256(state.PeerCertificates[0].RawSubjectPublicKeyInfo)

	c.mu.Lock()
	defer c.mu.Unlock()
	if c.pinnedSPKI == nil {
		c.pinnedSPKI = sum[:]
		slog.Warn("pinning kubespin Argo CD certificate on first connection",
			"endpoint", c.serverURL, "fingerprint", hex.EncodeToString(sum[:]))
		return nil
	}
	if !bytes.Equal(c.pinnedSPKI, sum[:]) {
		return fmt.Errorf("kubespin Argo CD certificate for %s does not match the pinned certificate", c.serverURL)
	}
	return nil
}

// relogin replaces a token the server rejected. A caller that waited on
// loginMu while another request already refreshed the token reuses that token
// instead of logging in again.
func (c *sessionArgoClient) relogin(ctx context.Context, rejected string) (string, error) {
	c.loginMu.Lock()
	defer c.loginMu.Unlock()
	if current := c.currentToken(); current != "" && current != rejected {
		return current, nil
	}
	if err := c.login(ctx); err != nil {
		return "", err
	}
	return c.currentToken(), nil
}

// login authenticates against Argo CD's session endpoint and stores the
// resulting bearer token. It must not be called with c.mu held.
func (c *sessionArgoClient) login(ctx context.Context) error {
	body, err := json.Marshal(map[string]string{"username": c.username, "password": c.password})
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(
		ctx, http.MethodPost, c.serverURL+"/api/v1/session", bytes.NewReader(body),
	)
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	// Bypass the session transport for the login call itself: it has no token
	// yet, and a 401 here is a genuine bad-credential failure, not a stale
	// session to retry.
	base := c.client.Transport.(*sessionRoundTripper).base
	if base == nil {
		base = http.DefaultTransport
	}
	response, err := base.RoundTrip(request)
	if err != nil {
		return fmt.Errorf("log in to Argo CD: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
		return fmt.Errorf("Argo CD login returned status %d", response.StatusCode)
	}
	var payload struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&payload); err != nil {
		return fmt.Errorf("decode Argo CD login response: %w", err)
	}
	if payload.Token == "" {
		return errors.New("Argo CD login response did not include a token")
	}
	c.setToken(payload.Token)
	return nil
}

// sessionRoundTripper attaches the current session token to every request and
// relogs in once when a request comes back unauthorized, retrying it with the
// refreshed token. This is where an expired or rotated kubespin Argo CD
// credential actually gets noticed and recovered from.
type sessionRoundTripper struct {
	base   http.RoundTripper
	client *sessionArgoClient
}

func (t *sessionRoundTripper) RoundTrip(request *http.Request) (*http.Response, error) {
	base := t.base
	if base == nil {
		base = http.DefaultTransport
	}
	// A RoundTripper must not modify the caller's request.
	sent := t.client.currentToken()
	first := request.Clone(request.Context())
	first.Header.Set("Authorization", "Bearer "+sent)

	response, err := base.RoundTrip(first)
	if err != nil || response.StatusCode != http.StatusUnauthorized {
		return response, err
	}
	if request.Body != nil && request.Body != http.NoBody && request.GetBody == nil {
		// The request body was already consumed and cannot be replayed safely,
		// so the caller gets the untouched 401.
		return response, nil
	}
	retry := request.Clone(request.Context())
	if request.GetBody != nil {
		body, bodyErr := request.GetBody()
		if bodyErr != nil {
			return response, nil
		}
		retry.Body = body
	}
	io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
	response.Body.Close()

	token, err := t.client.relogin(request.Context(), sent)
	if err != nil {
		if retry.Body != nil {
			retry.Body.Close()
		}
		return nil, fmt.Errorf("relog in to Argo CD after 401: %w", err)
	}
	retry.Header.Set("Authorization", "Bearer "+token)
	return base.RoundTrip(retry)
}

// EnsureRepositoryCredentials upserts the credentials rather than creating them
// once, so a rotated token replaces the old one and an Argo CD that was
// reinstalled or had its secrets wiped is repaired on the next call.
func (c *HTTPArgoClient) EnsureRepositoryCredentials(
	ctx context.Context,
	creds RepositoryCredentials,
) error {
	if creds.GitURLPrefix != "" {
		if err := c.postUpsert(ctx, "/api/v1/repocreds", map[string]any{
			"url":      creds.GitURLPrefix,
			"type":     "git",
			"username": creds.Username,
			"password": creds.Password,
		}); err != nil {
			return fmt.Errorf("register values repository credentials: %w", err)
		}
	}
	if creds.ChartRegistry != "" {
		if err := c.postUpsert(ctx, "/api/v1/repositories", map[string]any{
			"repo":      creds.ChartRegistry,
			"type":      "helm",
			"name":      "kubeops-charts",
			"enableOCI": true,
			"username":  creds.Username,
			"password":  creds.Password,
		}); err != nil {
			return fmt.Errorf("register chart repository: %w", err)
		}
	}
	return nil
}

// postUpsert reports only the status: the request carries a credential and
// Argo CD error bodies can echo it back.
func (c *HTTPArgoClient) postUpsert(ctx context.Context, path string, payload map[string]any) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(
		ctx, http.MethodPost, c.serverURL+path+"?upsert=true", bytes.NewReader(body),
	)
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", c.authorization())
	request.Header.Set("Content-Type", "application/json")
	response, err := c.client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return argoAPIError{status: response.StatusCode}
	}
	return nil
}

func (c *HTTPArgoClient) CreateApplication(
	ctx context.Context,
	spec ApplicationSpec,
) (ApplicationState, error) {
	valueFiles := []string{"$values/values.yaml"}
	if spec.Environment != "" && spec.Region != "" {
		valueFiles = []string{
			"$values/" + spec.Environment + "/" + spec.Region + "/values.yaml",
		}
	}
	payload := map[string]any{
		"metadata": map[string]any{
			"name":      spec.Name,
			"namespace": spec.ArgoNamespace,
		},
		"spec": map[string]any{
			"project": spec.Project,
			"sources": []any{
				map[string]any{
					"repoURL":        spec.RepoURL,
					"chart":          spec.Chart,
					"targetRevision": spec.Revision,
					"helm": map[string]any{
						"valueFiles": valueFiles,
					},
				},
				map[string]any{
					"repoURL":        spec.ValuesRepoURL,
					"targetRevision": spec.ValuesRevision,
					"ref":            "values",
				},
			},
			"destination": map[string]any{
				"server":    "https://kubernetes.default.svc",
				"namespace": spec.Namespace,
			},
			"syncPolicy": map[string]any{
				"automated": map[string]any{
					"prune":    true,
					"selfHeal": true,
				},
				"syncOptions": []string{"CreateNamespace=true"},
			},
		},
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return ApplicationState{}, err
	}
	request, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		c.serverURL+"/api/v1/applications?validate=true&upsert=false",
		bytes.NewReader(body),
	)
	if err != nil {
		return ApplicationState{}, err
	}
	request.Header.Set("Authorization", c.authorization())
	request.Header.Set("Content-Type", "application/json")
	return c.do(request)
}

func (c *HTTPArgoClient) GetApplication(
	ctx context.Context,
	name, argoNamespace string,
) (ApplicationState, error) {
	endpoint := c.serverURL + "/api/v1/applications/" + url.PathEscape(name) +
		"?appNamespace=" + url.QueryEscape(argoNamespace)
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return ApplicationState{}, err
	}
	request.Header.Set("Authorization", c.authorization())
	state, err := c.do(request)
	var apiErr argoAPIError
	if errors.As(err, &apiErr) && apiErr.status == http.StatusForbidden {
		// Argo CD deliberately returns PermissionDenied instead of NotFound for
		// an absent application to avoid disclosing its existence.
		return ApplicationState{}, ErrApplicationNotFound
	}
	return state, err
}

func (c *HTTPArgoClient) SyncApplication(
	ctx context.Context,
	name, argoNamespace string,
	options SyncOptions,
) (ApplicationState, error) {
	payload := map[string]any{
		"name":         name,
		"appNamespace": argoNamespace,
		"prune":        options.Prune,
	}
	if options.DryRun {
		payload["dryRun"] = true
	}
	if options.Force {
		payload["strategy"] = map[string]any{"apply": map[string]any{"force": true}}
	}
	if options.ApplyOutOfSyncOnly {
		payload["syncOptions"] = map[string]any{"items": []string{"ApplyOutOfSyncOnly=true"}}
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return ApplicationState{}, err
	}
	endpoint := c.serverURL + "/api/v1/applications/" + url.PathEscape(name) + "/sync"
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return ApplicationState{}, err
	}
	request.Header.Set("Authorization", c.authorization())
	request.Header.Set("Content-Type", "application/json")
	return c.do(request)
}

func (c *HTTPArgoClient) DeleteApplication(
	ctx context.Context,
	name, argoNamespace string,
) error {
	query := url.Values{
		"appNamespace":      []string{argoNamespace},
		"cascade":           []string{"true"},
		"propagationPolicy": []string{"foreground"},
	}
	endpoint := c.serverURL + "/api/v1/applications/" + url.PathEscape(name) + "?" + query.Encode()
	request, err := http.NewRequestWithContext(ctx, http.MethodDelete, endpoint, nil)
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", c.authorization())
	// Argo CD's grpc-gateway rejects a DELETE without a media type as 415 even
	// though the request carries no body, which made every offboard fail.
	request.Header.Set("Content-Type", "application/json")
	response, err := c.client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
	// Argo CD answers PermissionDenied rather than NotFound for an application that
	// is not there, the same way it does for reads. Treating that as missing keeps
	// offboarding idempotent: a target whose application is already gone is
	// offboarded, not failed.
	if response.StatusCode == http.StatusNotFound ||
		response.StatusCode == http.StatusForbidden {
		return ErrApplicationNotFound
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("Argo CD API returned status %d", response.StatusCode)
	}
	return nil
}

// ApplicationResources returns the application's resource tree. Health and
// hierarchy come from the tree endpoint; per-resource sync state lives on the
// application itself, so the two are merged here rather than leaving every row
// showing an unknown sync status.
func (c *HTTPArgoClient) ApplicationResources(
	ctx context.Context,
	name, argoNamespace string,
) ([]ResourceNode, error) {
	query := url.Values{"appNamespace": []string{argoNamespace}}
	endpoint := c.serverURL + "/api/v1/applications/" + url.PathEscape(name) +
		"/resource-tree?" + query.Encode()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	request.Header.Set("Authorization", c.authorization())

	var tree struct {
		Nodes []struct {
			ResourceRef
			UID        string `json:"uid"`
			ParentRefs []struct {
				UID string `json:"uid"`
			} `json:"parentRefs"`
			Health struct {
				Status string `json:"status"`
			} `json:"health"`
			CreatedAt string         `json:"createdAt"`
			Images    []string       `json:"images"`
			Info      []ResourceInfo `json:"info"`
		} `json:"nodes"`
	}
	if err := c.decode(request, &tree); err != nil {
		return nil, err
	}

	syncStates, err := c.resourceSyncStates(ctx, name, argoNamespace)
	if err != nil {
		return nil, err
	}

	nodes := make([]ResourceNode, 0, len(tree.Nodes))
	for _, node := range tree.Nodes {
		parent := ""
		if len(node.ParentRefs) > 0 {
			parent = node.ParentRefs[0].UID
		}
		resource := ResourceNode{
			ResourceRef:  node.ResourceRef,
			UID:          node.UID,
			ParentUID:    parent,
			HealthStatus: valueOrUnknown(node.Health.Status),
			// Only resources Argo CD manages directly carry a sync status;
			// generated children such as pods inherit nothing and stay blank.
			SyncStatus: syncStates[refKey(node.ResourceRef)],
			CreatedAt:  node.CreatedAt,
			Images:     node.Images,
			Info:       node.Info,
		}
		if node.Kind == "Service" || node.Kind == "Ingress" {
			manifest, manifestErr := c.ResourceManifest(
				ctx, name, argoNamespace, node.ResourceRef,
			)
			if manifestErr == nil {
				resource.Exposure = networkExposure(node.Kind, manifest)
			}
		}
		nodes = append(nodes, resource)
	}
	return nodes, nil
}

func networkExposure(kind, manifest string) *NetworkExposure {
	var resource struct {
		Spec struct {
			Type  string `yaml:"type"`
			Ports []struct {
				Port     int    `yaml:"port"`
				Protocol string `yaml:"protocol"`
			} `yaml:"ports"`
		} `yaml:"spec"`
		Status struct {
			LoadBalancer struct {
				Ingress []struct {
					IP       string `yaml:"ip"`
					Hostname string `yaml:"hostname"`
				} `yaml:"ingress"`
			} `yaml:"loadBalancer"`
		} `yaml:"status"`
	}
	if err := yaml.Unmarshal([]byte(manifest), &resource); err != nil {
		return nil
	}

	exposureType := kind
	if kind == "Service" {
		if !strings.EqualFold(resource.Spec.Type, "LoadBalancer") {
			return nil
		}
		exposureType = "LoadBalancer"
	}

	exposure := &NetworkExposure{Type: exposureType, Addresses: []string{}}
	seenAddresses := map[string]struct{}{}
	for _, ingress := range resource.Status.LoadBalancer.Ingress {
		address := strings.TrimSpace(ingress.IP)
		if address == "" {
			address = strings.TrimSpace(ingress.Hostname)
		}
		if address == "" {
			continue
		}
		if _, exists := seenAddresses[address]; exists {
			continue
		}
		seenAddresses[address] = struct{}{}
		exposure.Addresses = append(exposure.Addresses, address)
	}
	for _, port := range resource.Spec.Ports {
		protocol := strings.ToUpper(strings.TrimSpace(port.Protocol))
		if protocol == "" {
			protocol = "TCP"
		}
		exposure.Ports = append(exposure.Ports, fmt.Sprintf("%d/%s", port.Port, protocol))
	}
	return exposure
}

func (c *HTTPArgoClient) resourceSyncStates(
	ctx context.Context,
	name, argoNamespace string,
) (map[string]string, error) {
	endpoint := c.serverURL + "/api/v1/applications/" + url.PathEscape(name) +
		"?appNamespace=" + url.QueryEscape(argoNamespace)
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	request.Header.Set("Authorization", c.authorization())

	var application struct {
		Status struct {
			Resources []struct {
				ResourceRef
				Status string `json:"status"`
			} `json:"resources"`
		} `json:"status"`
	}
	if err := c.decode(request, &application); err != nil {
		return nil, err
	}
	states := make(map[string]string, len(application.Status.Resources))
	for _, resource := range application.Status.Resources {
		states[refKey(resource.ResourceRef)] = resource.Status
	}
	return states, nil
}

// ResourceManifest returns the live manifest of one resource as YAML.
func (c *HTTPArgoClient) ResourceManifest(
	ctx context.Context,
	name, argoNamespace string,
	ref ResourceRef,
) (string, error) {
	endpoint := c.serverURL + "/api/v1/applications/" + url.PathEscape(name) +
		"/resource?" + resourceQuery(argoNamespace, ref).Encode()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return "", err
	}
	request.Header.Set("Authorization", c.authorization())

	var payload struct {
		Manifest string `json:"manifest"`
	}
	if err := c.decode(request, &payload); err != nil {
		return "", err
	}
	return payload.Manifest, nil
}

// DesiredResourceManifest returns the Helm-rendered object Argo CD intends to
// apply. The manifests endpoint returns every rendered resource, so select the
// requested object by its Kubernetes identity.
func (c *HTTPArgoClient) DesiredResourceManifest(
	ctx context.Context,
	name, argoNamespace string,
	ref ResourceRef,
) (string, error) {
	endpoint := c.serverURL + "/api/v1/applications/" + url.PathEscape(name) +
		"/manifests?appNamespace=" + url.QueryEscape(argoNamespace)
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return "", err
	}
	request.Header.Set("Authorization", c.authorization())

	var payload struct {
		Manifests []string `json:"manifests"`
	}
	if err := c.decode(request, &payload); err != nil {
		return "", err
	}
	for _, manifest := range payload.Manifests {
		var identity struct {
			APIVersion string `yaml:"apiVersion"`
			Kind       string `yaml:"kind"`
			Metadata   struct {
				Name      string `yaml:"name"`
				Namespace string `yaml:"namespace"`
			} `yaml:"metadata"`
		}
		if err := yaml.Unmarshal([]byte(manifest), &identity); err != nil {
			continue
		}
		group, version := "", identity.APIVersion
		if slash := strings.LastIndex(identity.APIVersion, "/"); slash >= 0 {
			group, version = identity.APIVersion[:slash], identity.APIVersion[slash+1:]
		}
		if identity.Kind == ref.Kind &&
			identity.Metadata.Name == ref.Name &&
			(identity.Metadata.Namespace == "" || identity.Metadata.Namespace == ref.Namespace) &&
			group == ref.Group &&
			version == ref.Version {
			return manifest, nil
		}
	}
	return "", ErrResourceNotFound
}

// DeleteResource removes one resource from the cluster. Argo CD will recreate
// anything still declared in Git on the next sync, so this deletes the live
// object rather than changing what the application should contain.
func (c *HTTPArgoClient) DeleteResource(
	ctx context.Context,
	name, argoNamespace string,
	ref ResourceRef,
) error {
	endpoint := c.serverURL + "/api/v1/applications/" + url.PathEscape(name) +
		"/resource?" + resourceQuery(argoNamespace, ref).Encode()
	status, err := c.deleteStatus(ctx, endpoint)
	if err != nil {
		return err
	}
	if status == http.StatusNotFound || status == http.StatusForbidden {
		return ErrResourceNotFound
	}
	if status < 200 || status >= 300 {
		return argoAPIError{status: status}
	}
	return nil
}

// deleteStatus sends an authorized DELETE and reports only the status code;
// the body is drained and dropped because Argo CD error bodies can echo
// credentials back.
func (c *HTTPArgoClient) deleteStatus(ctx context.Context, endpoint string) (int, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodDelete, endpoint, nil)
	if err != nil {
		return 0, err
	}
	request.Header.Set("Authorization", c.authorization())
	// The same grpc-gateway media-type requirement that DeleteApplication hits.
	request.Header.Set("Content-Type", "application/json")
	response, err := c.client.Do(request)
	if err != nil {
		return 0, err
	}
	defer response.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
	return response.StatusCode, nil
}

func resourceQuery(argoNamespace string, ref ResourceRef) url.Values {
	return url.Values{
		"appNamespace": []string{argoNamespace},
		"namespace":    []string{ref.Namespace},
		"resourceName": []string{ref.Name},
		"version":      []string{ref.Version},
		"kind":         []string{ref.Kind},
		"group":        []string{ref.Group},
	}
}

func refKey(ref ResourceRef) string {
	return ref.Group + "/" + ref.Kind + "/" + ref.Namespace + "/" + ref.Name
}

// decode performs the request and unmarshals a successful response. Error
// bodies are discarded for the same reason do() discards them: they can echo
// credentials back to the caller.
func (c *HTTPArgoClient) decode(request *http.Request, target any) error {
	response, err := c.client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotFound ||
		response.StatusCode == http.StatusForbidden {
		io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
		return ErrApplicationNotFound
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
		return argoAPIError{status: response.StatusCode}
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 8<<20)).Decode(target); err != nil {
		return fmt.Errorf("decode Argo CD response: %w", err)
	}
	return nil
}

func (c *HTTPArgoClient) do(request *http.Request) (ApplicationState, error) {
	response, err := c.client.Do(request)
	if err != nil {
		return ApplicationState{}, err
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusConflict {
		io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
		return ApplicationState{}, ErrApplicationConflict
	}
	if response.StatusCode == http.StatusNotFound {
		io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
		return ApplicationState{}, ErrApplicationNotFound
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		// The body is discarded deliberately: it can echo credentials back. See
		// TestHTTPArgoClientDoesNotExposeResponseBody.
		io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
		return ApplicationState{}, argoAPIError{status: response.StatusCode}
	}
	var application struct {
		Status struct {
			Sync struct {
				Status string `json:"status"`
			} `json:"sync"`
			Health struct {
				Status  string `json:"status"`
				Message string `json:"message"`
			} `json:"health"`
			OperationState struct {
				Phase   string `json:"phase"`
				Message string `json:"message"`
			} `json:"operationState"`
		} `json:"status"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 2<<20)).Decode(&application); err != nil {
		return ApplicationState{}, fmt.Errorf("decode Argo CD response: %w", err)
	}
	message := application.Status.OperationState.Message
	if message == "" {
		message = application.Status.Health.Message
	}
	return ApplicationState{
		SyncStatus:     valueOrUnknown(application.Status.Sync.Status),
		HealthStatus:   valueOrUnknown(application.Status.Health.Status),
		OperationPhase: application.Status.OperationState.Phase,
		// Stored as the target message, which the unauthenticated API returns.
		Message: ScrubMessage(message),
	}, nil
}

type argoAPIError struct {
	status int
}

func (e argoAPIError) Error() string {
	return fmt.Sprintf("Argo CD API returned status %d", e.status)
}

func valueOrUnknown(value string) string {
	if value == "" {
		return "Unknown"
	}
	return value
}
