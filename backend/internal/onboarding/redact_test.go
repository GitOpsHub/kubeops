package onboarding

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestRedactValues(t *testing.T) {
	for _, test := range []struct {
		name     string
		values   string
		want     string
		wantKeys []string
	}{
		{name: "nothing to hide", values: "replicaCount: 3\nimage:\n  tag: v1\n",
			want: "replicaCount: 3\nimage:\n  tag: v1\n", wantKeys: []string{}},
		{name: "empty file", values: "", want: "", wantKeys: []string{}},
		{name: "secret-looking keys in any case",
			values: "db:\n  Password: hunter2\n  host: db\napiKey: k\nAPI_KEY: k\nclient_secret: s\n" +
				"githubToken: t\nsentryDsn: https://x.ingest\ncredentials: c\nconnectionString: c\n",
			want: "db:\n  Password: <redacted>\n  host: db\napiKey: <redacted>\nAPI_KEY: <redacted>\n" +
				"client_secret: <redacted>\ngithubToken: <redacted>\nsentryDsn: <redacted>\n" +
				"credentials: <redacted>\nconnectionString: <redacted>\n",
			wantKeys: []string{"db.Password", "apiKey", "API_KEY", "client_secret", "githubToken", "sentryDsn",
				"credentials", "connectionString"}},
		{name: "everything below a secret-looking key",
			values:   "auth:\n  enabled: true\n  username: admin\n  keys:\n    - k1\n    - k2\n  expiry: 30\n  empty: \"\"\n",
			want:     "auth:\n  enabled: true\n  username: <redacted>\n  keys:\n    - <redacted>\n    - <redacted>\n  expiry: <redacted>\n  empty: \"\"\n",
			wantKeys: []string{"auth.username", "auth.keys[0]", "auth.keys[1]", "auth.expiry"}},
		{name: "flags and empty values under a secret key stay",
			values: "tls:\n  certManager: true\n  secretName:\n",
			want:   "tls:\n  certManager: true\n  secretName:\n", wantKeys: []string{}},
		{name: "env entry named like a secret",
			values:   "env:\n  - name: LOG_LEVEL\n    value: debug\n  - name: DB_PASSWORD\n    value: hunter2\n",
			want:     "env:\n  - name: LOG_LEVEL\n    value: debug\n  - name: DB_PASSWORD\n    value: <redacted>\n",
			wantKeys: []string{"env[1].value"}},
		{name: "URL with userinfo under any key",
			values:   "database:\n  url: postgres://app:hunter2@db:5432/app\n  replica: https://db.internal/app\n",
			want:     "database:\n  url: <redacted>\n  replica: https://db.internal/app\n",
			wantKeys: []string{"database.url"}},
		{name: "URL with userinfo inside a longer value",
			values: "args:\n  - --verbose\n  - --db=mysql://root:pw@db/app\n",
			want:   "args:\n  - --verbose\n  - <redacted>\n", wantKeys: []string{"args[1]"}},
		{name: "embedded config file with a secret assignment",
			values: "config: |\n  [db]\n  host = db\n  password = hunter2\nbanner: |\n  hello\n  world\n",
			want:   "config: <redacted>\nbanner: |\n  hello\n  world\n", wantKeys: []string{"config"}},
		{name: "block scalar under a secret key",
			values: "privateKey: |\n  -----BEGIN KEY-----\n  abc\n",
			want:   "privateKey: <redacted>\n", wantKeys: []string{"privateKey"}},
		{name: "anchored secret reached through an alias",
			values:   "shared: &pw hunter2\ndb:\n  password: *pw\n",
			want:     "shared: &pw <redacted>\ndb:\n  password: *pw\n",
			wantKeys: []string{"db.password"}},
		// Free text beside a value may be the value itself, or the last one.
		{name: "comments are dropped",
			values:   "# password: hunter2\ntoken: abc # was hunter2\nimage: x # hunter2\n# hunter2\n",
			want:     "token: <redacted>\nimage: x\n",
			wantKeys: []string{"token"}},
		{name: "every document of a stream",
			values:   "a: 1\n---\ntoken: abc\n",
			want:     "a: 1\n---\ntoken: <redacted>\n",
			wantKeys: []string{"token"}},
		{name: "invalid YAML is withheld", values: "password: [unterminated\n", want: "", wantKeys: []string{"*"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			got, keys := RedactValues(test.values)
			if got != test.want || !reflect.DeepEqual(keys, test.wantKeys) {
				t.Fatalf("got %q %q\nwant %q %q", got, keys, test.want, test.wantKeys)
			}
			if strings.Contains(got, "hunter2") {
				t.Fatalf("secret survived redaction: %q", got)
			}
		})
	}
}

// Every form must lose the credential, whatever else is hidden with it.
func TestRedactValuesHidesCredentialForms(t *testing.T) {
	const secret = "hunter2"
	for name, values := range map[string]string{
		"comment only file":           "# password: hunter2\n",
		"application key":             "datadog:\n  appKey: hunter2\n",
		"client key":                  "client_key: hunter2\n",
		"fernet key":                  "fernetKey: hunter2\n",
		"write key":                   "writeKey: hunter2\n",
		"hash key":                    "hashKey: hunter2\n",
		"tls key":                     "tls.key: hunter2\n",
		"short password suffix":       "smtp_pw: hunter2\n",
		"camel case password suffix":  "dbPw: hunter2\n",
		"one time password":           "otp: hunter2\n",
		"pin":                         "pin: hunter2\n",
		"seed":                        "wallet-seed: hunter2\n",
		"mnemonic":                    "mnemonic: hunter2\n",
		"foot comment":                "a: 1\n\n# hunter2\n",
		"comment on a sequence item":  "a:\n  - x # hunter2\n",
		"comment on an alias":         "a: &a x\nb: *a # hunter2\n",
		"flag with equals":            `args: ["--db-password=hunter2"]`,
		"flag in a command string":    `command: "app --token hunter2"`,
		"single dash flag":            `command: "app -token hunter2"`,
		"flag and value as two items": `args: ["--token", "hunter2"]`,
		"flag through an alias":       "a: &f --token\nargs: [*f, hunter2]\n",
		"flag value with a dash":      `args: ["--password", "-hunter2"]`,
		"basic auth flag":             `command: "curl -u app:hunter2 https://db"`,
		"basic auth items":            `args: ["-u", "app:hunter2"]`,
		"one-line assignment":         `config: "password=hunter2"`,
		"assignment after another":    `config: "a=1 b=password=hunter2"`,
		"semicolon separated":         `conn: "Server=db;User Id=sa;Pwd=hunter2;"`,
		"assignment with spaces":      `config: "password = hunter2"`,
		"one-line colon assignment":   `config: "password: hunter2"`,
		"compact colon assignment":    `config: "password:hunter2"`,
		"value with a leading space":  `config: "password=' hunter2'"`,
		"triple quoted value":         "config: |\n  password = \"\"\"hunter2\"\"\"\n",
		"hash rocket":                 `config: "'password' => 'hunter2'"`,
		"plain flow key":              "config: {password=hunter2}\n",
		"JSON in a block scalar":      "config: |\n  {\"a\":1, \"password\":\"hunter2\"}\n",
		"JSON in a string":            `config: '{"a":1,"password":"hunter2"}'`,
		"escaped JSON":                `config: '{\"password\":\"hunter2\"}'`,
		"JSON argument list":          `config: '["--token","hunter2"]'`,
		"XML element":                 `config: "<db><password>hunter2</password></db>"`,
		"XML attributes":              `config: '<add key="DbPassword" value="hunter2"/>'`,
		"embedded env entry":          "config: |\n  - name: DB_PASSWORD\n    value: hunter2\n",
		"embedded env entry reversed": "config: |\n  - value: hunter2\n    name: DB_PASSWORD\n",
		"embedded Secret":             "extra: |\n  kind: Secret\n  data:\n    a: hunter2\n",
		"netrc":                       `netrc: "machine x login app password hunter2"`,
		"redis directive":             "conf: |\n  requirepass hunter2\n",
		"mysql short flag":            `command: "mysqldump -uroot -phunter2 app"`,
		"command as items":            "command: [redis-cli, -a, hunter2]\n",
		"custom tag":                  "a: !hunter2 b\n",
		"pwd key":                     "pwd: hunter2\n",
		"suffixed pwd key":            "DB_PWD: hunter2\n",
		"creds key":                   "creds: hunter2\n",
		"signing key":                 "signingKey: hunter2\n",
		"env entry with key":          "env:\n  - key: DB_PASSWORD\n    value: hunter2\n",
		"env entry in upper camel":    "env:\n  - Name: DB_PASSWORD\n    Value: hunter2\n",
		"env name through an alias":   "a: &n DB_PASSWORD\nenv:\n  - name: *n\n    value: hunter2\n",
		"env name through a merge":    "a: &n {name: DB_PASSWORD}\nenv:\n  - <<: *n\n    value: hunter2\n",
		"env value through a merge":   "a: &v {value: hunter2}\nenv:\n  - <<: [*v]\n    name: DB_PASSWORD\n",
		"key through an alias":        "a: &k password\n*k : hunter2\n",
		"Secret object":               "extra:\n  - kind: Secret\n    stringData:\n      a: hunter2\n",
		"mistagged null":              "password: !!null hunter2\n",
		"mistagged bool":              "password: !!bool hunter2\n",
		"userinfo with a slash":       "url: postgres://app:hun/hunter2@db/app\n",
		"userinfo with an at sign":    "url: postgres://app:p@hunter2@db/app\n",
		"DSN without a scheme":        "url: app:hunter2@tcp(db:3306)/app\n",
		"userinfo without a scheme":   "url: app:hunter2@db:5432\n",
		"URL as a key":                "hosts:\n  postgres://app:hunter2@db: primary\n",
		"signed query":                "url: https://x/y?sig=hunter2\n",
		"bearer header":               `header: "Bearer hunter2abc"`,
		"GitHub token":                "a: ghp_hunter2hunter2hunter2\n",
		"AWS key id":                  "a: AKIAIOSFODNN7EXAMPLE # hunter2\n",
		"JWT":                         "a: eyJhbGciOiJI.hunter2.sig\n",
		"private key":                 "a: |\n  -----BEGIN RSA PRIVATE KEY-----\n  hunter2\n",
		"Slack webhook":               "a: https://hooks.slack.com/services/T0/B0/hunter2\n",
		"password hash":               "users: app:$2y$10$hunter2\n",
	} {
		t.Run(name, func(t *testing.T) {
			got, keys := RedactValues(values)
			if strings.Contains(got, secret) || strings.Contains(strings.Join(keys, " "), secret) ||
				strings.Contains(got, "AKIA") {
				t.Fatalf("credential survived: %q %q", got, keys)
			}
			// Redaction must hide the value, not merely give up on the file.
			if reflect.DeepEqual(keys, withheldKeys) {
				t.Fatalf("whole file withheld")
			}
			if again, more := RedactValues(got); again != got || len(more) != 0 {
				t.Fatalf("not idempotent: %q then %q %q", got, again, more)
			}
		})
	}
}

func TestRedactValuesKeepsOrdinaryValues(t *testing.T) {
	const values = `image:
  repository: ghcr.io/org/auth-service
  tag: v1.2.3
images:
  - ghcr.io/org/auth-service:v1.2
  - quay.io/jetstack/cert-manager-controller:v1.14.0
  - ghcr.io/org/token:v1
  - ghcr.io/org/app:v1@sha256:0123456789abcdef
  - registry:5000/org/app@sha256:0123456789abcdef
secretName: app-tls
existingSecret: app-credentials
existingSecretPasswordKey: password
imagePullSecrets:
  - name: regcred
ingress:
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt
    nginx.ingress.kubernetes.io/session-cookie-name: route
  tls:
    - secretName: app-tls
      hosts:
        - app.example.com
tokenTTL: 3600
accessTokenLifetime: 1h30m
passwordMinLength: 12
maxTokens: 4096
certFile: /etc/tls/tls.crt
automountServiceAccountToken: false
env:
  - name: DB_PASSWORD
    valueFrom:
      secretKeyRef:
        name: db
        key: password
  - name: TOKEN_TTL
    value: 15m
  - name: LOG_LEVEL
    value: debug
args:
  - --port=8080
  - --token-ttl=1h
  - --tls-cert-file=/etc/tls/tls.crt
  - --auth-enabled=true
  - --secret-name
  - app-tls
  - -u
  - "1000:1000"
command: app --token-ttl 1h --verbose
spin: fast
seedJob: nightly
topologyKey: kubernetes.io/hostname
serviceUrl: http://auth-service.default.svc:8080/token
roleArn: arn:aws:secretsmanager:us-east-1:123456789012:secret:app
member: serviceAccount:app@project.iam.gserviceaccount.com
contact: team@example.com
nodeSelector:
  kubernetes.io/os: linux
script: |
  set -e
  mkdir -p /data
  exec app --port 8080
manifest: |
  tls:
    - secretName: app-tls
`
	got, keys := RedactValues(values)
	if got != values || len(keys) != 0 {
		t.Fatalf("over-redacted %q:\n%s", keys, got)
	}
}

// A values file is attacker-controlled input to an unauthenticated endpoint, so
// each of these must finish quickly instead of exhausting the process.
func TestRedactValuesBoundsWork(t *testing.T) {
	bomb := "a0: &a0 [hunter2]\n"
	for level := 1; level <= 30; level++ {
		bomb += fmt.Sprintf("a%d: &a%d [%s*a%d]\n", level, level,
			strings.Repeat(fmt.Sprintf("*a%d, ", level-1), 9), level-1)
	}
	chain := "a0: &a0 [x]\n"
	for level := 1; level <= 2000; level++ {
		chain += fmt.Sprintf("a%d: &a%d [*a%d]\n", level, level, level-1)
	}
	wide := "base: &b {"
	for key := range 10000 {
		wide += fmt.Sprintf("k%d: 1, ", key)
	}
	wide += "}\nitems:\n" + strings.Repeat("  - <<: *b\n", 10000)
	for _, test := range []struct {
		name, values string
		withheld     bool
	}{
		{name: "self-referencing sequence", values: "secret: &a [*a]\n", withheld: true},
		{name: "self-referencing mapping", values: "secret: &a\n  b: *a\n", withheld: true},
		{name: "cycle outside a secret key", values: "a: &a [*a]\n", withheld: true},
		{name: "cycle through a merge", values: "a: &a\n  <<: *a\n", withheld: true},
		{name: "cycle in a later document", values: "a: 1\n---\nsecret: &a [*a]\n", withheld: true},
		{name: "nested aliases", values: bomb + "secret: *a30\n"},
		{name: "long alias chain", values: chain + "secret: *a2000\n", withheld: true},
		{name: "deep nesting", values: "secret: " + strings.Repeat("[", 5000) + strings.Repeat("]", 5000), withheld: true},
		{name: "wide merges", values: wide, withheld: true},
		{name: "long key merged many times",
			values:   "a: &a {" + strings.Repeat("x", 1000) + ": 1}\nb:\n" + strings.Repeat("  - <<: *a\n", 20000),
			withheld: true},
		{name: "long argument listed many times",
			values:   "a: &a --" + strings.Repeat("x", 100000) + "\nb: [" + strings.Repeat("*a, ", 30000) + "*a]\n",
			withheld: true},
		{name: "long key reused many times",
			values:   "a: &a " + strings.Repeat("x", 100000) + "\nb:\n" + strings.Repeat("  - {*a : 1}\n", 10000),
			withheld: true},
		{name: "large ordinary file",
			values: strings.Repeat("a:\n", 1<<18)},
		{name: "long key above many values",
			values:   "secret" + strings.Repeat("x", 1000) + ": [" + strings.Repeat("1,", 60000) + "]\n",
			withheld: true},
		{name: "repeated assignments", values: "a: " + strings.Repeat("pwd=", 60000) + "\n"},
		{name: "non-scalar key", values: "? [password, hunter2]\n: 1\n", withheld: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			type result struct {
				values string
				keys   []string
			}
			done := make(chan result, 1)
			go func() {
				values, keys := RedactValues(test.values)
				done <- result{values, keys}
			}()
			select {
			case got := <-done:
				if withheld := reflect.DeepEqual(got.keys, withheldKeys); withheld != test.withheld ||
					(withheld && got.values != "") {
					t.Fatalf("withheld = %t, want %t (%d bytes)", withheld, test.withheld, len(got.values))
				}
				if strings.Contains(got.values, "hunter2") {
					t.Fatal("secret survived redaction")
				}
			case <-time.After(10 * time.Second):
				// A runaway goroutine cannot be stopped, and would take the
				// machine's memory with it.
				panic("redaction did not finish")
			}
		})
	}
}
