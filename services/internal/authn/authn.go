// Package authn checks Trace bearer tokens and workspace membership for the
// Go services, using the same tables and hashing as the NestJS API.
package authn

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ErrInvalid means the token is unknown, expired, revoked or an invite link.
var ErrInvalid = errors.New("token is invalid, expired or revoked")

// ErrNotMember means the account has no role in the workspace.
var ErrNotMember = errors.New("not a member of this workspace")

// Principal is the account behind a token.
type Principal struct {
	AccountID string
	Email     string
	Kind      string // session, personal or agent
	// WorkspaceID is set for agent tokens, which work in one workspace only.
	WorkspaceID string
	// Actor is how changes are attributed: the email, or agent:<token name>.
	Actor string
	// AuthMethod is how the token's holder signed in: password, google, microsoft or saml.
	AuthMethod string
}

// HashToken is the SHA-256 hex digest stored in tokens.token_hash.
func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// Lookup resolves a raw bearer token.
func Lookup(ctx context.Context, db *pgxpool.Pool, token string) (Principal, error) {
	if token == "" {
		return Principal{}, ErrInvalid
	}
	var p Principal
	var name string
	var ws *string
	err := db.QueryRow(ctx,
		`UPDATE tokens t SET last_used_at = now() FROM accounts a
		 WHERE t.token_hash = $1 AND a.id = t.account_id AND t.kind <> 'invite'
		   AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())
		 RETURNING a.id, a.email, t.kind, t.name, t.workspace_id, COALESCE(t.auth_method, 'password')`,
		HashToken(token)).Scan(&p.AccountID, &p.Email, &p.Kind, &name, &ws, &p.AuthMethod)
	if errors.Is(err, pgx.ErrNoRows) {
		return Principal{}, ErrInvalid
	} else if err != nil {
		return Principal{}, err
	}
	if ws != nil {
		p.WorkspaceID = *ws
	}
	p.Actor = p.Email
	if p.Kind == "agent" {
		p.Actor = "agent:" + name
	}
	return p, nil
}

// TokenWorks says whether the token with this hash still signs someone in. Unlike Lookup, it doesn't count as using it.
func TokenWorks(ctx context.Context, db *pgxpool.Pool, hash string) (bool, error) {
	var ok bool
	err := db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM tokens WHERE token_hash = $1 AND kind <> 'invite'
		AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now()))`, hash).Scan(&ok)
	return ok, err
}

// Role returns the account's role in the workspace, or ErrNotMember.
// Agent tokens only reach their own workspace.
func Role(ctx context.Context, db *pgxpool.Pool, p Principal, workspaceID string) (string, error) {
	if p.WorkspaceID != "" && p.WorkspaceID != workspaceID {
		return "", ErrNotMember
	}
	var role string
	err := db.QueryRow(ctx, `SELECT role FROM users WHERE workspace_id::text = $1 AND account_id = $2 AND deactivated_at IS NULL
		 AND mfa_ok(workspace_id, account_id, $3) AND sso_ok(workspace_id, $3)`,
		workspaceID, p.AccountID, p.AuthMethod).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotMember
	}
	return role, err
}

// IsMemberRow reports whether userID is the account's own membership row in the workspace.
func IsMemberRow(ctx context.Context, db *pgxpool.Pool, p Principal, workspaceID, userID string) (bool, error) {
	if p.WorkspaceID != "" && p.WorkspaceID != workspaceID {
		return false, nil
	}
	var ok bool
	err := db.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM users WHERE id::text = $1 AND workspace_id::text = $2 AND account_id = $3 AND deactivated_at IS NULL
		 AND mfa_ok(workspace_id, account_id, $4) AND sso_ok(workspace_id, $4))`,
		userID, workspaceID, p.AccountID, p.AuthMethod).Scan(&ok)
	return ok, err
}

// ProjectPermissions returns what the account may do in the project (see db/migrations/0027),
// such as "browse" and "execute_tests"; empty when it can't see the project or it doesn't exist.
func ProjectPermissions(ctx context.Context, db *pgxpool.Pool, p Principal, workspaceID, key string) ([]string, error) {
	if p.WorkspaceID != "" && p.WorkspaceID != workspaceID {
		return nil, nil
	}
	var perms []string
	err := db.QueryRow(ctx,
		`SELECT project_permissions(pr.id, u.id) FROM projects pr
		 JOIN users u ON u.workspace_id = pr.workspace_id AND u.account_id = $3
		 WHERE pr.workspace_id::text = $1 AND pr.key = upper($2) AND mfa_ok(pr.workspace_id, u.account_id, $4) AND sso_ok(pr.workspace_id, $4)`,
		workspaceID, key, p.AccountID, p.AuthMethod).Scan(&perms)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return perms, err
}
