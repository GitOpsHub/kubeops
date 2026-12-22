package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/GitOpsHub/kubeops/backend/internal/config"
	"github.com/GitOpsHub/kubeops/backend/internal/onboarding"
)

func onboardingRequest(t *testing.T, input onboarding.CreateInput) *http.Request {
	t.Helper()
	body, err := json.Marshal(input)
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(
		http.MethodPost, "/api/application-onboardings", strings.NewReader(string(body)),
	)
	request.Header.Set("Content-Type", "application/json")
	return request
}

// The UI submits the chart's whole values.yaml, which is far larger than the
// console mutations' body limit.
func TestCreateApplicationOnboardingBodySize(t *testing.T) {
	chartDefaults, err := os.ReadFile("../../../charts/kubeops/values.yaml")
	if err != nil {
		t.Fatal(err)
	}
	largest := strings.Repeat("a: \"b\"\n", 256*1024/7)
	tests := []struct {
		name   string
		values string
		region string
		want   int
	}{
		{name: "chart defaults", values: string(chartDefaults), want: http.StatusCreated},
		{name: "largest values the service accepts", values: largest, region: largest, want: http.StatusCreated},
		{name: "beyond the limit", values: strings.Repeat("a", maxOnboardingBody), want: http.StatusRequestEntityTooLarge},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			onboarder := &fakeApplicationOnboarder{}
			handler := NewHandlerWithOnboarding(
				config.Config{}, &fakeRepository{}, &fakeClusterManager{}, onboarder,
			)
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, onboardingRequest(t, onboarding.CreateInput{
				Name: "payments", ValuesYAML: test.values,
				RegionValues: map[string]string{"us-east-1": test.region},
			}))
			if response.Code != test.want {
				t.Fatalf("status = %d, want %d: %s", response.Code, test.want, response.Body)
			}
			if test.want == http.StatusCreated && onboarder.input.ValuesYAML != test.values {
				t.Fatal("values did not reach the service intact")
			}
		})
	}
}

func TestMutationsOutliveTheClient(t *testing.T) {
	jsonRequest := func(path, body string) *http.Request {
		request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		return request
	}
	tests := []struct {
		name    string
		request *http.Request
	}{
		{name: "create", request: onboardingRequest(t, onboarding.CreateInput{Name: "payments"})},
		{name: "scale", request: jsonRequest("/api/application-onboardings/one/scale", `{"replicas":2}`)},
		{name: "offboard", request: jsonRequest("/api/application-onboardings/one/offboard", "")},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			onboarder := &fakeApplicationOnboarder{ctxErr: context.Canceled}
			handler := NewHandlerWithOnboarding(
				config.Config{}, &fakeRepository{}, &fakeClusterManager{}, onboarder,
			)
			ctx, disconnect := context.WithCancel(context.Background())
			disconnect()
			handler.ServeHTTP(httptest.NewRecorder(), test.request.WithContext(ctx))
			if onboarder.ctxErr != nil {
				t.Fatalf("the mutation ran under the client's cancelled context: %v", onboarder.ctxErr)
			}
		})
	}
}
