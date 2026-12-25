package authn

import "testing"

// The API stores the same digest (apps/api/src/auth/crypto.test.ts checks it too).
func TestHashTokenMatchesAPI(t *testing.T) {
	const want = "18c9bab505b390bedac28c40dc8bc62220c2916c37248d67b4c0b4797a16b8cc"
	if got := HashToken("trc_example"); got != want {
		t.Fatalf("HashToken = %s, want %s", got, want)
	}
}
