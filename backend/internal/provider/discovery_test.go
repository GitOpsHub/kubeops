package provider

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"cloud.google.com/go/container/apiv1/containerpb"
	"github.com/GitOpsHub/kubeops/backend/internal/model"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/eks"
)

// Every request goes to a local stub, never to AWS.
func TestDiscoverEKSRegionHandlesClustersDeletedMidSync(t *testing.T) {
	tests := []struct {
		name      string
		status    int
		errorType string
		want      []string
		wantErr   bool
	}{
		{name: "deleted cluster is left out", status: http.StatusNotFound,
			errorType: "ResourceNotFoundException", want: []string{"kept"}},
		{name: "any other failure still fails the sync", status: http.StatusForbidden,
			errorType: "AccessDeniedException", wantErr: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				switch r.URL.Path {
				case "/clusters":
					io.WriteString(w, `{"clusters":["gone","kept"]}`)
				case "/clusters/gone":
					w.Header().Set("X-Amzn-ErrorType", test.errorType)
					w.WriteHeader(test.status)
					io.WriteString(w, `{"message":"no"}`)
				case "/clusters/kept":
					io.WriteString(w, `{"cluster":{"name":"kept","arn":"arn:kept","status":"ACTIVE"}}`)
				case "/clusters/kept/node-groups":
					io.WriteString(w, `{"nodegroups":[]}`)
				default:
					t.Errorf("unexpected request %s", r.URL.Path)
					w.WriteHeader(http.StatusTeapot)
				}
			}))
			defer server.Close()
			client := eks.New(eks.Options{
				Region: "us-east-1", BaseEndpoint: aws.String(server.URL),
				Credentials: aws.AnonymousCredentials{}, RetryMaxAttempts: 1,
			})

			clusters, err := discoverEKSRegion(
				context.Background(), client, model.CloudSource{ID: "aws"}, "us-east-1",
			)
			if (err != nil) != test.wantErr {
				t.Fatalf("err = %v, wantErr %t", err, test.wantErr)
			}
			names := make([]string, 0, len(clusters))
			for _, cluster := range clusters {
				names = append(names, cluster.Name)
			}
			if strings.Join(names, ",") != strings.Join(test.want, ",") {
				t.Fatalf("discovered %v, want %v", names, test.want)
			}
		})
	}
}

func TestCompleteGKEListing(t *testing.T) {
	tests := []struct {
		name    string
		missing []string
		wantErr bool
	}{
		{name: "complete"},
		{name: "zone outage", missing: []string{"us-central1-a"}, wantErr: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := completeGKEListing("project", &containerpb.ListClustersResponse{MissingZones: test.missing})
			if (err != nil) != test.wantErr {
				t.Fatalf("err = %v, wantErr %t", err, test.wantErr)
			}
			if test.wantErr && !strings.Contains(err.Error(), test.missing[0]) {
				t.Fatalf("error does not name the zone: %v", err)
			}
		})
	}
}
