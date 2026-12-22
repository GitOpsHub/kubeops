package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"strings"

	"github.com/GitOpsHub/kubeops/backend/internal/onboarding"
	"github.com/jackc/pgx/v5"
)

// maxMutationBody caps the console's mutation bodies, which carry a handful
// of ids and flags at most.
const maxMutationBody = 4 << 10

// maxOnboardingBody caps an onboarding request, which carries whole values
// files: the service allows 256 KiB each for the base and the region override,
// and JSON escaping makes them larger on the wire.
const maxOnboardingBody = 1 << 20

// readJSONBody decodes an optional JSON body into target. present reports
// whether there was a body at all; ok is false once an error response has been
// written. Requiring application/json whenever a body is sent means a
// cross-origin browser request carrying one must preflight, which the CORS
// policy refuses for other origins, so another site cannot choose a body's
// options (a dry run's targets, a rollback's commit). That is all it protects:
// a bodyless POST is a simple request that skips the preflight, so a
// cross-site page can still trigger a default sync or an offboard, as it
// always could. Like the missing authentication, that is known and unresolved.
func readJSONBody(w http.ResponseWriter, r *http.Request, target any) (present, ok bool) {
	return readJSONBodyLimit(w, r, target, maxMutationBody)
}

// readJSONBodyLimit is readJSONBody for endpoints whose bodies are legitimately
// larger than a console mutation's.
func readJSONBodyLimit(w http.ResponseWriter, r *http.Request, target any, limit int64) (present, ok bool) {
	if r.Body == nil {
		return false, true
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, fmt.Sprintf("request body must not exceed %d KiB", limit>>10))
			return true, false
		}
		writeError(w, http.StatusBadRequest, "request body could not be read")
		return true, false
	}
	if len(bytes.TrimSpace(body)) == 0 {
		return false, true
	}
	if mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil ||
		mediaType != "application/json" {
		writeError(w, http.StatusUnsupportedMediaType, "Content-Type must be application/json")
		return true, false
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil || decoder.Decode(&struct{}{}) != io.EOF {
		writeError(w, http.StatusBadRequest, "request body must be a single valid JSON object")
		return true, false
	}
	return true, true
}

// detached is the context for work that must finish once started. Onboarding,
// scaling, rollback and the like commit to GitHub, update the database and then
// call Argo CD; a viewer closing the tab between those steps would leave them
// disagreeing, or record a failure nobody caused. Each step has its own timeout,
// and WithoutCancel keeps the identity token the request context carries.
func detached(r *http.Request) context.Context {
	return context.WithoutCancel(r.Context())
}

// consoleMutationsAllowed enforces ONBOARDING_CONSOLE_MUTATIONS for the
// actions that flag covers.
func (api *API) consoleMutationsAllowed(w http.ResponseWriter) bool {
	if api.config.Onboarding.ConsoleMutations {
		return true
	}
	writeError(w, http.StatusForbidden, "Argo CD console actions are disabled on this deployment")
	return false
}

type syncRequest struct {
	TargetIDs          []string `json:"targetIds"`
	Prune              *bool    `json:"prune"`
	DryRun             bool     `json:"dryRun"`
	Force              bool     `json:"force"`
	ApplyOutOfSyncOnly bool     `json:"applyOutOfSyncOnly"`
}

func (api *API) syncApplicationOnboarding(w http.ResponseWriter, r *http.Request) {
	if api.onboarder == nil {
		writeError(w, http.StatusServiceUnavailable, "application onboarding is not available")
		return
	}
	var request syncRequest
	present, ok := readJSONBody(w, r, &request)
	if !ok {
		return
	}
	if !present {
		// No body is the original sync: every target, pruning.
		api.runApplicationAction(w, r, "sync", api.onboarder.Sync)
		return
	}
	options := onboarding.DefaultSyncOptions()
	options.TargetIDs = request.TargetIDs
	if request.Prune != nil {
		options.Prune = *request.Prune
	}
	options.DryRun, options.Force = request.DryRun, request.Force
	options.ApplyOutOfSyncOnly = request.ApplyOutOfSyncOnly

	id := strings.TrimSpace(r.PathValue("id"))
	item, err := api.onboarder.SyncWithOptions(detached(r), id, options)
	var validationError onboarding.ValidationError
	switch {
	case err == nil:
		kind, params := syncOperation(options)
		api.recordOperation(r, id, "", kind, params, operationSucceeded)
		writeJSON(w, http.StatusOK, item)
	case aborted(r):
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, "application onboarding not found")
	case errors.As(err, &validationError):
		writeError(w, http.StatusUnprocessableEntity, validationError.Message)
	case errors.Is(err, onboarding.ErrDryRunFailed):
		slog.Error("dry-run sync application onboarding", "onboarding", id, "error", err)
		kind, params := syncOperation(options)
		api.recordOperation(r, id, "", kind, params, operationFailed)
		writeError(w, http.StatusBadGateway, "Argo CD could not start the dry run on every target")
	default:
		slog.Error("sync application onboarding", "onboarding", id, "error", err)
		kind, params := syncOperation(options)
		api.recordOperation(r, id, "", kind, params, operationFailed)
		writeError(w, http.StatusInternalServerError, "unable to sync application")
	}
}

func (api *API) terminateApplicationOperation(w http.ResponseWriter, r *http.Request) {
	if api.onboarder == nil {
		writeError(w, http.StatusServiceUnavailable, "application onboarding is not available")
		return
	}
	if !api.consoleMutationsAllowed(w) {
		return
	}
	id, targetID := r.PathValue("id"), r.PathValue("targetId")
	err := api.onboarder.TerminateOperation(r.Context(), id, targetID)
	switch {
	case err == nil:
		api.recordOperation(r, id, targetID, "terminate", nil, operationSucceeded)
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, onboarding.ErrNoOperation):
		writeError(w, http.StatusConflict, "no sync operation is in progress")
	default:
		if api.writeResourceError(w, r, err, "terminate Argo CD operation") >= http.StatusInternalServerError {
			api.recordOperation(r, id, targetID, "terminate", nil, operationFailed)
		}
	}
}

func (api *API) rollbackApplicationOnboarding(w http.ResponseWriter, r *http.Request) {
	if api.onboarder == nil {
		writeError(w, http.StatusServiceUnavailable, "application onboarding is not available")
		return
	}
	if !api.consoleMutationsAllowed(w) {
		return
	}
	var request struct {
		CommitSHA string `json:"commitSha"`
	}
	present, ok := readJSONBody(w, r, &request)
	if !ok {
		return
	}
	if !present || !onboarding.ValidCommitSHA(request.CommitSHA) {
		writeError(w, http.StatusBadRequest, "request body must contain a 7 to 40 character lowercase hex commitSha")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	item, err := api.onboarder.Rollback(detached(r), id, request.CommitSHA)
	var validationError onboarding.ValidationError
	var externalError onboarding.ExternalError
	var followUpError onboarding.RollbackFollowUpError
	switch {
	case err == nil:
		api.recordOperation(r, id, "", "rollback",
			map[string]any{"commitSha": request.CommitSHA, "valuesCommitSha": item.ValuesCommitSHA},
			operationSucceeded)
		writeJSON(w, http.StatusOK, item)
	case errors.As(err, &followUpError):
		// The values commit exists whatever failed after it, so the audit
		// trail records the rollback and the response names the commit. This
		// runs before the aborted check: a caller hanging up mid-sync must not
		// erase a commit that already landed.
		slog.Error("finish application rollback", "onboarding", id, "sha", request.CommitSHA, "error", err)
		api.recordOperation(r, id, "", "rollback",
			map[string]any{"commitSha": request.CommitSHA, "valuesCommitSha": followUpError.CommitSHA},
			operationSucceeded)
		status := http.StatusInternalServerError
		if followUpError.Step == onboarding.RollbackStepSync {
			status = http.StatusBadGateway
		}
		writeJSON(w, status, map[string]string{
			"error": followUpError.Message(), "valuesCommitSha": followUpError.CommitSHA,
		})
	case aborted(r):
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, "application onboarding not found")
	case errors.As(err, &validationError):
		writeError(w, http.StatusUnprocessableEntity, validationError.Message)
	case errors.Is(err, onboarding.ErrValuesConflict):
		writeError(w, http.StatusConflict, "the values file changed while rolling back; refresh and try again")
	case errors.As(err, &externalError):
		slog.Error("roll back application through GitHub", "onboarding", id, "sha", request.CommitSHA, "error", externalError)
		api.recordOperation(r, id, "", "rollback", map[string]any{"commitSha": request.CommitSHA}, operationFailed)
		writeError(w, http.StatusBadGateway, "GitHub could not roll back application values")
	default:
		slog.Error("roll back application onboarding", "onboarding", id, "sha", request.CommitSHA, "error", err)
		api.recordOperation(r, id, "", "rollback", map[string]any{"commitSha": request.CommitSHA}, operationFailed)
		writeError(w, http.StatusInternalServerError, "unable to roll back application")
	}
}
