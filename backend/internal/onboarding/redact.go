package onboarding

import (
	"bytes"
	"errors"
	"io"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"gopkg.in/yaml.v3"
)

// RedactedValue replaces every secret-looking value in values served to the
// browser.
const RedactedValue = "<redacted>"

const (
	// maxYAMLHeight bounds nesting once aliases are followed. Real values files
	// stay far below it.
	maxYAMLHeight = 128
	// maxRedactionWork bounds the text examined, in bytes plus a fixed cost per
	// entry, because one large anchor can be merged into or listed in many
	// places. A file of GitHub's 1 MiB limit with no such reuse fits.
	maxRedactionWork   = 8 << 20
	redactionEntryCost = 16
	// maxRedactedKeyBytes bounds the reported paths, because one long key above
	// many values would be repeated in every path.
	maxRedactedKeyBytes = 1 << 20
	// maxInspectedValue is how much of an embedded value is examined.
	maxInspectedValue = 256
)

// withheldKeys is reported for a file that cannot be redacted safely.
var withheldKeys = []string{"*"}

var (
	errYAMLCycle    = errors.New("YAML alias refers to itself")
	errYAMLDepth    = errors.New("YAML is nested too deeply")
	errRedactLimits = errors.New("YAML exceeds the redaction limits")
	errRedactKey    = errors.New("YAML mapping key is not a scalar")
)

// secretKeyWords are the fragments of keys whose values are likely secrets.
// They err towards hiding too much: the API has no authentication, so a hidden
// harmless value costs a diff line while a leaked one costs a credential.
const secretKeyWords = `pass(?:word)?|passwd|pwd|secret|token|cred|auth|cert|dsn|jwt|bearer|cookie|hmac|salt|` +
	`signature|kubeconfig|docker[-_. ]?config|connection[-_. ]?string|webhook[-_. ]?url|` + secretKeyKinds

const secretKeyKinds = `(?:api|access|private|signing|encryption|shared|master|ssh|account|license|session|` +
	`storage|deploy|aes|rsa|consumer|service|admin|root|app|application|client|fernet|write|hash|tls)[-_. ]?key`

var (
	// The short words count only as a whole last word, or "spin" would match.
	secretKeyPattern = regexp.MustCompile(`(?i)(?:` + secretKeyWords + `)|(?i:(?:^|[-_. ])(?:pw|otp|pin|seed|mnemonic)$)|[a-z]Pw$`)
	// compactKeyPattern is the stricter form needed before a colon with no
	// space after it, where "auth-service:v1.2" is an image and not a secret.
	compactKeyPattern = regexp.MustCompile(
		`(?i)(?:pass(?:word|wd|phrase)?|pwd|secret|token|credentials?|` + secretKeyKinds + `)$`)

	// referenceContainerPattern matches keys that hold references to secrets
	// rather than secrets. Keys nested below them are still judged themselves.
	referenceContainerPattern = regexp.MustCompile(
		`(?i)(?:(?:secret|key|token|credentials?|password|auth)[-_]?refs?|pull[-_]?secrets?|^cert[-_]?manager|^authors?)$`)
	// referenceNamePattern matches keys whose value names a secret object.
	referenceNamePattern = regexp.MustCompile(
		`(?i)(?:(?:secret|cert|certificate|token|credentials?|cookie|key)[-_]?names?|existing[-_]?secret\w*)$`)
	referenceValuePattern = regexp.MustCompile(`^[A-Za-z0-9][\w./:-]{0,252}$`)
	// settingNamePattern and settingValuePattern together recognise tuning
	// knobs such as tokenTTL: 1h; neither is enough on its own.
	settingNamePattern = regexp.MustCompile(
		`(?i)(?:ttl|expiry|expiration|expires(?:[-_]?in)?|lifetime|timeout|duration|interval|max[-_]?age|leeway|` +
			`length|rotation|days|hours|minutes|seconds|count|limit|size|bits|version|retries|port|replicas|max[-_]?tokens)$`)
	settingValuePattern = regexp.MustCompile(`^(?:\d{1,10}(?:\.\d{1,6})?(?:ns|us|ms|[smhdwy])?){1,4}$`)
	filePathNamePattern = regexp.MustCompile(`(?i)(?:file|path|dir|directory)$`)
	filePathPattern     = regexp.MustCompile(`^\.{0,2}/[\w./-]{1,254}$`)

	// envNameKeyPattern and envValueKeyPattern match the two halves of an entry
	// that names its value in a sibling key, as Kubernetes env entries do.
	envNameKeyPattern  = regexp.MustCompile(`(?i)^(?:name|key|variable|var|setting|header|parameter[-_]?(?:key|name))$`)
	envValueKeyPattern = regexp.MustCompile(`(?i)^(?:value|val|content|default|default[-_]?value|parameter[-_]?value)$`)
	secretDataPattern  = regexp.MustCompile(`(?i)^(?:data|stringData)$`)

	// commandPasswordPattern matches commands whose password flag has a name
	// too short to be recognised by itself.
	commandPasswordPattern = regexp.MustCompile(
		`(?i)\bsshpass\s+-p\s*\S|\bredis-cli\b.*\s-a\s*\S|\b(?:mysql|mariadb)\w*\b.*\s-p\S`)

	// credentialPatterns match text that is a credential whatever its key.
	credentialPatterns = []*regexp.Regexp{
		// A URL or DSN carrying a password. The second form allows an unescaped
		// slash in the password without matching host:port/path@digest.
		regexp.MustCompile(`[A-Za-z][A-Za-z0-9+.-]*://[^/\s@]+@`),
		regexp.MustCompile(`[A-Za-z][A-Za-z0-9+.-]*://[^/\s:@]*:\d*[^\d/\s@][^\s@]*@`),
		regexp.MustCompile(`[^\s:/@]+:[^\s@]+@(?:tcp|udp|unix)?\(`),
		credentialsInQuery,
		// Well-known token and key formats.
		regexp.MustCompile(`-----BEGIN [A-Z0-9 ]*PRIVATE KEY|AGE-SECRET-KEY-1`),
		regexp.MustCompile(`\b(?:gh[pousr]_\w{16}|github_pat_\w{16}|glpat-[\w-]{16}|xox[a-z]-[\w-]{10}|xapp-[\w-]{10}|` +
			`npm_\w{30}|dckr_pat_|hv[sbr]\.\w{16}|[sr]k_(?:live|test)_\w{10}|sk-[\w-]{20}|SG\.[\w-]{16}|` +
			`AIza[\w-]{30}|(?:AKIA|ASIA)[A-Z0-9]{16}|eyJ[\w-]{8,}\.[\w-]+)`),
		regexp.MustCompile(`hooks\.slack\.com/(?:services|workflows|triggers)/|discord(?:app)?\.com/api/webhooks/`),
		regexp.MustCompile(`(?i)\b(?:bearer|basic)\s+[\w.~+/-]{6,}`),
		// Password hashes, as in htpasswd and shadow files.
		regexp.MustCompile(`\$(?:2[abxy]|apr1|argon2\w*|[156y])\$|\{S?SHA\d*\}`),
		// Commands and config directives that take a password as a bare word.
		regexp.MustCompile(`(?i)\blogin\s+\S+\s+password\s+\S|\b(?:requirepass|masterauth)\s+\S|\bidentified\s+by\s+\S`),
		commandPasswordPattern,
		// A Kubernetes Secret embedded as text: its data keys can be anything.
		regexp.MustCompile(`\bkind["']?\s*:\s*["']?Secret\b|\bstringData["']?\s*:`),
		// <password>x</password>
		regexp.MustCompile(`(?i)<[\w.:-]*(?:` + secretKeyWords + `)[\w.:-]*(?:\s[^<>]*)?>\s*[^<\s]`),
		// The env-entry shape in embedded text, in either order.
		regexp.MustCompile(`(?is)\b(?:name|key)["'\\]*\s*[:=]\s*["'\\]*[\w.-]*(?:` + secretKeyWords +
			`)[\w.-]*["'\\]*[\s,;].{0,200}?\bvalue["'\\]*\s*[:=]\s*["'\\]*[^\s"'\\]`),
		regexp.MustCompile(`(?is)\bvalue["'\\]*\s*[:=]\s*["'\\]*[^\s"'\\].{0,200}?\b(?:name|key)["'\\]*\s*[:=]\s*["'\\]*[\w.-]*(?:` +
			secretKeyWords + `)`),
	}
	// schemelessUserinfoPattern matches user:password@host without a scheme.
	schemelessUserinfoPattern = regexp.MustCompile(`([\w.+-]+):[^\s@/:]+@([\w.-]+)`)
	digestPattern             = regexp.MustCompile(`^sha\d+$`)
	// principalKindPattern matches prefixes that make prefix:x@y an identity
	// or a package, not a login.
	principalKindPattern = regexp.MustCompile(`(?i)^(?:mailto|user|group|serviceAccount|npm)$`)
	// assignmentPattern finds the key and separator of an assignment; the value
	// is read separately so that a=password=x is seen as two assignments.
	assignmentPattern = regexp.MustCompile(`([\w.-]+)(["'\\\]]*)\s*([?+]?=|:)`)
	// userFlagPattern matches curl-style -u user:password; a numeric pair is a
	// uid and gid.
	userFlagPattern = regexp.MustCompile(`(?:^|\s)(?:-u|--user)[\s=]*[^\s:]+:\S*[^\s\d:]`)
)

// RedactValues hides secret-looking values in a values file while keeping its
// structure, so revisions can still be read and diffed. It returns the
// redacted YAML and the dotted path of every value it hid. A file that cannot
// be parsed, or processed within fixed limits, is withheld entirely.
//
// Comments are dropped: they are free text, so a commented-out password or a
// note of the previous one cannot be told from prose.
//
// Every parseable file is re-encoded, even one with nothing to hide, so two
// revisions diff by content rather than by formatting.
func RedactValues(valuesYAML string) (string, []string) {
	redacted, keys, err := redactValues(valuesYAML)
	if err != nil {
		return "", slices.Clone(withheldKeys)
	}
	return redacted, keys
}

func redactValues(valuesYAML string) (string, []string, error) {
	redactor := valuesRedactor{keys: []string{}, visited: map[visit]bool{}, secretKeys: map[string]bool{}}
	var documents []*yaml.Node
	decoder := yaml.NewDecoder(strings.NewReader(valuesYAML))
	for {
		var document yaml.Node
		err := decoder.Decode(&document)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return "", nil, err
		}
		if err := checkYAMLStructure(&document); err != nil {
			return "", nil, err
		}
		if err := redactor.walk(&document, false); err != nil {
			return "", nil, err
		}
		documents = append(documents, &document)
	}
	if len(documents) == 0 {
		// Not the input: a file of nothing but comments also ends up here.
		return "", redactor.keys, nil
	}
	var output bytes.Buffer
	encoder := yaml.NewEncoder(&output)
	encoder.SetIndent(2)
	for _, document := range documents {
		if err := encoder.Encode(document); err != nil {
			return "", nil, err
		}
	}
	if err := encoder.Close(); err != nil {
		return "", nil, err
	}
	return output.String(), redactor.keys, nil
}

// checkYAMLStructure rejects aliases that contain themselves and nesting
// beyond maxYAMLHeight. Each node is measured once, so aliases of aliases cost
// nothing extra. Decoding into a yaml.Node performs neither check.
func checkYAMLStructure(root *yaml.Node) error {
	const active = -1
	heights := map[*yaml.Node]int{}
	var measure func(node *yaml.Node) (int, error)
	measure = func(node *yaml.Node) (int, error) {
		if height, seen := heights[node]; seen {
			if height == active {
				return 0, errYAMLCycle
			}
			return height, nil
		}
		heights[node] = active
		children := node.Content
		if node.Kind == yaml.AliasNode && node.Alias != nil {
			children = []*yaml.Node{node.Alias}
		}
		height := 0
		for _, child := range children {
			childHeight, err := measure(child)
			if err != nil {
				return 0, err
			}
			height = max(height, childHeight)
		}
		height++
		if height > maxYAMLHeight {
			return 0, errYAMLDepth
		}
		heights[node] = height
		return height, nil
	}
	_, err := measure(root)
	return err
}

type visit struct {
	node *yaml.Node
	hide bool
}

type valuesRedactor struct {
	keys     []string
	keyBytes int
	work     int
	path     []string
	// visited stops a node reached through many aliases from being walked again
	// with the same outcome.
	visited map[visit]bool
	// secretKeys caches the verdict on each distinct key, since merges repeat
	// the same ones.
	secretKeys map[string]bool
}

type yamlField struct {
	key    string
	value  *yaml.Node
	merged bool
}

func (r *valuesRedactor) spend(nodes ...*yaml.Node) error {
	r.work += redactionEntryCost
	for _, node := range nodes {
		r.work += len(node.Value)
	}
	if r.work > maxRedactionWork {
		return errRedactLimits
	}
	return nil
}

func (r *valuesRedactor) secretKey(key string) bool {
	secret, seen := r.secretKeys[key]
	if !seen {
		secret = secretKeyPattern.MatchString(key)
		r.secretKeys[key] = secret
	}
	return secret
}

func resolveAlias(node *yaml.Node) *yaml.Node {
	if node.Kind == yaml.AliasNode && node.Alias != nil {
		return node.Alias
	}
	return node
}

// fields lists a mapping's entries including merged ones, since a merge can
// supply either half of an env entry.
func (r *valuesRedactor) fields(mapping *yaml.Node, merged bool) ([]yamlField, error) {
	var fields []yamlField
	for index := 0; index+1 < len(mapping.Content); index += 2 {
		key, value := resolveAlias(mapping.Content[index]), mapping.Content[index+1]
		if err := r.spend(key, resolveAlias(value)); err != nil {
			return nil, err
		}
		fields = append(fields, yamlField{key: key.Value, value: value, merged: merged})
		if key.Value != "<<" {
			continue
		}
		sources := []*yaml.Node{resolveAlias(value)}
		if sources[0].Kind == yaml.SequenceNode {
			sources = sources[0].Content
		}
		for _, source := range sources {
			if source = resolveAlias(source); source.Kind != yaml.MappingNode {
				continue
			}
			inherited, err := r.fields(source, true)
			if err != nil {
				return nil, err
			}
			fields = append(fields, inherited...)
		}
	}
	return fields, nil
}

// walk visits node, whose location is r.path. hide is set below a
// secret-looking key, where every value is treated as secret: a `credentials:`
// block's contents are secrets whatever their own keys are called.
func (r *valuesRedactor) walk(node *yaml.Node, hide bool) error {
	if r.visited[visit{node, hide}] || r.visited[visit{node, true}] {
		return nil
	}
	r.visited[visit{node, hide}] = true
	dropFreeText(node)

	switch node.Kind {
	case yaml.DocumentNode:
		for _, child := range node.Content {
			if err := r.walk(child, hide); err != nil {
				return err
			}
		}
	case yaml.MappingNode:
		return r.walkMapping(node, hide)
	case yaml.SequenceNode:
		return r.walkSequence(node, hide)
	case yaml.AliasNode:
		// An alias under a secret key would otherwise still point at the
		// secret's anchor, which is encoded in full where it is defined.
		if hide && node.Alias != nil {
			return r.walk(node.Alias, true)
		}
	case yaml.ScalarNode:
		if secretScalar(node, hide) {
			node.Value, node.Tag, node.Style = RedactedValue, "!!str", 0
			return r.report()
		}
	}
	return nil
}

// dropFreeText clears what an author can write anything in without affecting
// the value: comments, and tags Helm would ignore.
func dropFreeText(node *yaml.Node) {
	node.HeadComment, node.LineComment, node.FootComment = "", "", ""
	switch node.ShortTag() {
	case "!!null", "!!bool", "!!str", "!!int", "!!float", "!!timestamp", "!!seq", "!!map", "!!binary", "!!merge":
	default:
		node.Tag = ""
	}
}

func (r *valuesRedactor) walkSequence(node *yaml.Node, hide bool) error {
	// [redis-cli, -a, hunter2] is only recognisable as a whole command.
	var command strings.Builder
	for _, child := range node.Content {
		argument := resolveAlias(child)
		if err := r.spend(argument); err != nil {
			return err
		}
		if argument.Kind == yaml.ScalarNode && len(argument.Value) <= maxInspectedValue {
			command.WriteString(argument.Value + " ")
		}
	}
	hide = hide || commandPasswordPattern.MatchString(command.String())

	flagged := false
	for index, child := range node.Content {
		if err := r.descend("["+strconv.Itoa(index)+"]", child, hide || flagged); err != nil {
			return err
		}
		// In an argument list, --token hides the argument after it.
		argument := resolveAlias(child)
		flagged = argument.Kind == yaml.ScalarNode && index+1 < len(node.Content) &&
			flagTakesSecret(argument.Value, resolveAlias(node.Content[index+1]).Value)
	}
	return nil
}

func (r *valuesRedactor) walkMapping(node *yaml.Node, hide bool) error {
	for index := 0; index+1 < len(node.Content); index += 2 {
		keyNode := node.Content[index]
		dropFreeText(keyNode)
		key := resolveAlias(keyNode)
		if key.Kind != yaml.ScalarNode {
			return errRedactKey
		}
		if r.visited[visit{key, false}] {
			continue
		}
		r.visited[visit{key, false}] = true
		// {password=hunter2} parses as a key with no value.
		if textHoldsCredential(key.Value) {
			key.Value, key.Tag, key.Style = RedactedValue, "!!str", 0
			r.path = append(r.path, RedactedValue)
			err := r.report()
			r.path = r.path[:len(r.path)-1]
			if err != nil {
				return err
			}
		}
	}
	fields, err := r.fields(node, false)
	if err != nil {
		return err
	}
	// Kubernetes env entries name the secret in a sibling key:
	// {name: DB_PASSWORD, value: hunter2}. A Secret's data keys can be anything.
	secretName, secretObject := "", false
	for _, field := range fields {
		value := resolveAlias(field.value)
		if value.Kind != yaml.ScalarNode {
			continue
		}
		if envNameKeyPattern.MatchString(field.key) && r.secretKey(value.Value) {
			secretName = value.Value
		}
		secretObject = secretObject || (field.key == "kind" && value.Value == "Secret")
	}
	for _, field := range fields {
		childHide := hide || r.secretField(field.key, field.value) ||
			(secretName != "" && envValueKeyPattern.MatchString(field.key) && r.secretField(secretName, field.value)) ||
			(secretObject && secretDataPattern.MatchString(field.key))
		// A merged entry is walked where it is defined, unless this mapping is
		// what makes it a secret.
		if field.merged && !childHide {
			continue
		}
		if err := r.descend(field.key, field.value, childHide); err != nil {
			return err
		}
	}
	return nil
}

func (r *valuesRedactor) descend(segment string, node *yaml.Node, hide bool) error {
	r.path = append(r.path, segment)
	err := r.walk(node, hide)
	r.path = r.path[:len(r.path)-1]
	return err
}

func (r *valuesRedactor) report() error {
	for _, segment := range r.path {
		r.keyBytes += len(segment) + 1
	}
	if r.keyBytes > maxRedactedKeyBytes {
		return errRedactLimits
	}
	var path strings.Builder
	for _, segment := range r.path {
		if path.Len() > 0 && !strings.HasPrefix(segment, "[") {
			path.WriteByte('.')
		}
		path.WriteString(segment)
	}
	r.keys = append(r.keys, path.String())
	return nil
}

// secretField reports whether everything under key is to be hidden.
func (r *valuesRedactor) secretField(key string, value *yaml.Node) bool {
	// The annotation prefix would otherwise hide every cert-manager setting.
	key = strings.TrimPrefix(key, "cert-manager.io/")
	if !r.secretKey(key) || referenceContainer(key) {
		return false
	}
	value = resolveAlias(value)
	return value.Kind != yaml.ScalarNode || !ordinarySetting(key, value.Value)
}

func referenceContainer(key string) bool {
	return len(key) <= maxInspectedValue && referenceContainerPattern.MatchString(key)
}

// ordinarySetting reports whether a secret-looking key holds a setting about a
// secret: its name, its lifetime, or the file it is mounted at.
func ordinarySetting(key, value string) bool {
	if len(key) > maxInspectedValue || len(value) > maxInspectedValue {
		return false
	}
	return referenceNamePattern.MatchString(key) && referenceValuePattern.MatchString(value) ||
		settingNamePattern.MatchString(key) && settingValuePattern.MatchString(value) ||
		filePathNamePattern.MatchString(key) && filePathPattern.MatchString(value)
}

func secretScalar(node *yaml.Node, hide bool) bool {
	if node.Value == RedactedValue {
		return false
	}
	// Binary data is opaque to every check below.
	if node.ShortTag() == "!!binary" || textHoldsCredential(node.Value) {
		return true
	}
	if !hide {
		return false
	}
	// Flags and empty values reveal nothing, and hiding them would claim a
	// secret exists where there is none. The tag alone is not proof: an
	// explicit !!null can be put in front of any text.
	switch node.ShortTag() {
	case "!!bool", "!!null":
		return !flagOrEmpty(node.Value)
	}
	return node.Value != ""
}

func flagOrEmpty(value string) bool {
	switch strings.ToLower(value) {
	case "", "~", "null", "true", "false", "yes", "no", "on", "off":
		return true
	}
	return false
}

// textHoldsCredential reports whether text contains a credential regardless of
// the key it is under, such as an argument, a connection string, or a config
// file embedded in a block scalar.
func textHoldsCredential(text string) bool {
	for _, pattern := range credentialPatterns {
		if pattern.MatchString(text) {
			return true
		}
	}
	for _, match := range schemelessUserinfoPattern.FindAllStringSubmatch(text, -1) {
		if !digestPattern.MatchString(match[2]) && !principalKindPattern.MatchString(match[1]) {
			return true
		}
	}
	return userFlagPattern.MatchString(text) || assignsSecret(text) || passesSecretFlag(text)
}

// assignsSecret finds key=value, key: value, and "key":"value" anywhere in
// text.
func assignsSecret(text string) bool {
	for _, match := range assignmentPattern.FindAllStringSubmatchIndex(text, -1) {
		key, quoted, rest := text[match[2]:match[3]], match[4] != match[5], text[match[1]:]
		if !secretKeyPattern.MatchString(key) {
			continue
		}
		if text[match[6]:match[7]] == ":" {
			if !quoted && rest != "" && !strings.ContainsAny(rest[:1], " \t\r\n=") {
				// Without a space this is as likely image:tag, host:port, a URL
				// scheme, or an ARN.
				inPath := match[2] > 0 && strings.ContainsAny(text[match[2]-1:match[2]], "/:@")
				if inPath || strings.HasPrefix(rest, "//") || !compactKeyPattern.MatchString(key) {
					continue
				}
			}
			rest = strings.TrimLeft(rest, " \t\r\n=")
		} else {
			rest = strings.TrimLeft(rest, " \t=>")
		}
		if secretText(key, assignedValue(rest)) {
			return true
		}
	}
	return false
}

// assignedValue returns the start of the value at the beginning of text.
func assignedValue(text string) string {
	if len(text) > maxInspectedValue {
		text = text[:maxInspectedValue]
	}
	text = strings.TrimLeft(text, `\`)
	if text != "" && (text[0] == '"' || text[0] == '\'') {
		value, rest, _ := strings.Cut(text[1:], text[:1])
		if value == "" && strings.HasPrefix(rest, text[:1]) {
			return text // a triple-quoted string
		}
		return value
	}
	if end := strings.IndexAny(text, " \t\r\n,;&\"'}"); end >= 0 {
		return text[:end]
	}
	return text
}

func secretText(key, value string) bool {
	return secretKeyPattern.MatchString(key) && !referenceContainer(key) &&
		value != RedactedValue && !flagOrEmpty(value) && !ordinarySetting(key, value)
}

// passesSecretFlag finds "--token value", including across the elements of an
// embedded JSON argument list.
func passesSecretFlag(text string) bool {
	if !strings.Contains(text, "-") {
		return false
	}
	arguments := strings.FieldsFunc(text, func(char rune) bool {
		return strings.ContainsRune(" \t\r\n[],\"'\\", char)
	})
	for index := 0; index+1 < len(arguments); index++ {
		if flagTakesSecret(arguments[index], arguments[index+1]) {
			return true
		}
	}
	return false
}

// flagTakesSecret reports whether flag is a secret-looking option whose value
// is the next argument.
func flagTakesSecret(flag, next string) bool {
	name := strings.TrimLeft(flag, "-")
	if name == flag || strings.ContainsAny(name, "=: \n") {
		return false
	}
	if (flag == "-u" || flag == "--user") && userFlagPattern.MatchString(flag+" "+next) {
		return true
	}
	return !strings.HasPrefix(next, "--") && secretText(name, next)
}
