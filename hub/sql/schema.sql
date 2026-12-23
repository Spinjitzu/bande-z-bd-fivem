-- Bande Z (BD FIVEM) — schéma du site (hub / panel)
-- Moteur : PostgreSQL 16+
--
-- Ce fichier définit le modèle de données. Il ne remplace pas les
-- requêtes paramétrées dans l'application : l'injection SQL se prévient
-- avec des placeholders ($1 / $2), jamais par concaténation de chaînes.
--
-- RGPD (aperçu) :
--   - minimisation : pas d'IP en clair, token de session haché
--   - base légale documentée par table (COMMENT ON)
--   - droit à l'effacement : ON DELETE CASCADE + erase_user()
--   - conservation : sessions 7 j, audit 365 j, consentements jusqu'au retrait
--   - comptes : deleted_at puis purge définitive

CREATE EXTENSION IF NOT EXISTS pgcrypto;

BEGIN;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------

DO $$ BEGIN
	CREATE TYPE executor_slot AS ENUM (
		'lua_server',
		'js_server',
		'lua_client',
		'js_client'
	);
EXCEPTION
	WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
	CREATE TYPE consent_purpose AS ENUM (
		'essential_service',
		'security_logs',
		'discord_oauth'
	);
EXCEPTION
	WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
	CREATE TYPE dsar_kind AS ENUM ('export', 'erasure', 'rectification');
EXCEPTION
	WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
	CREATE TYPE dsar_status AS ENUM (
		'pending',
		'in_progress',
		'done',
		'rejected'
	);
EXCEPTION
	WHEN duplicate_object THEN NULL;
END $$;

-- ---------------------------------------------------------------------------
-- Utilisateurs (art. 6.1.b exécution du contrat / compte)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS users (
	id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
	username        VARCHAR(32) NOT NULL,
	username_lc     VARCHAR(32) GENERATED ALWAYS AS (LOWER(username)) STORED,
	password_hash   CHAR(64),
	password_salt   CHAR(32),
	discord_id      VARCHAR(20),
	avatar_url      VARCHAR(512),
	created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	last_login_at   TIMESTAMPTZ,
	deleted_at      TIMESTAMPTZ,
	CONSTRAINT users_username_len CHECK (
		CHAR_LENGTH(username) BETWEEN 3 AND 32
	),
	CONSTRAINT users_username_charset CHECK (
		username ~ '^[A-Za-z0-9._-]+$'
	),
	CONSTRAINT users_discord_id_digits CHECK (
		discord_id IS NULL OR discord_id ~ '^[0-9]{5,20}$'
	),
	CONSTRAINT users_password_or_discord CHECK (
		deleted_at IS NOT NULL
		OR password_hash IS NOT NULL
		OR discord_id IS NOT NULL
	)
);

CREATE UNIQUE INDEX IF NOT EXISTS users_username_lc_active_uidx
	ON users (username_lc)
	WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS users_discord_id_active_uidx
	ON users (discord_id)
	WHERE deleted_at IS NULL AND discord_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS users_created_at_idx
	ON users (created_at);

CREATE INDEX IF NOT EXISTS users_deleted_at_idx
	ON users (deleted_at)
	WHERE deleted_at IS NOT NULL;

COMMENT ON TABLE users IS
	'Comptes panel. Base légale : 6.1.b (contrat). Mot de passe uniquement en scrypt, jamais en clair.';
COMMENT ON COLUMN users.password_hash IS
	'scrypt 32 octets hex. Ne jamais SELECT * vers le client.';
COMMENT ON COLUMN users.discord_id IS
	'Identifiant Discord snowflake. Base légale : 6.1.b si OAuth activé.';
COMMENT ON COLUMN users.deleted_at IS
	'Anonymisation logique. Purge physique après le délai légal (erase_user).';

-- ---------------------------------------------------------------------------
-- Consentements (art. 7)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS user_consents (
	id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	purpose       consent_purpose NOT NULL,
	granted       BOOLEAN NOT NULL,
	granted_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	revoked_at    TIMESTAMPTZ,
	source        VARCHAR(64) NOT NULL DEFAULT 'panel',
	CONSTRAINT user_consents_revoke_order CHECK (
		revoked_at IS NULL OR revoked_at >= granted_at
	)
);

CREATE UNIQUE INDEX IF NOT EXISTS user_consents_active_uidx
	ON user_consents (user_id, purpose)
	WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS user_consents_user_id_idx
	ON user_consents (user_id);

COMMENT ON TABLE user_consents IS
	'Preuve de consentement / intérêt légitime consigné. Conservé jusqu''au retrait + 3 ans (preuve).';

-- ---------------------------------------------------------------------------
-- Sessions (cookies httpOnly). Token stocké haché (art. 32 + minimisation)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS sessions (
	id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id         UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	token_hash      BYTEA NOT NULL,
	ua_hash         BYTEA,
	ip_hash         BYTEA,
	channel_key     BYTEA,
	created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	expires_at      TIMESTAMPTZ NOT NULL,
	revoked_at      TIMESTAMPTZ,
	CONSTRAINT sessions_token_hash_len CHECK (OCTET_LENGTH(token_hash) = 32),
	CONSTRAINT sessions_ua_hash_len CHECK (
		ua_hash IS NULL OR OCTET_LENGTH(ua_hash) = 32
	),
	CONSTRAINT sessions_ip_hash_len CHECK (
		ip_hash IS NULL OR OCTET_LENGTH(ip_hash) = 32
	),
	CONSTRAINT sessions_ttl CHECK (expires_at > created_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_uidx
	ON sessions (token_hash);

CREATE INDEX IF NOT EXISTS sessions_user_id_idx
	ON sessions (user_id);

CREATE INDEX IF NOT EXISTS sessions_expires_active_idx
	ON sessions (expires_at)
	WHERE revoked_at IS NULL;

COMMENT ON TABLE sessions IS
	'Sessions web 7 jours. Base légale : 6.1.f sécurité. IP et UA uniquement HMAC/SHA-256.';
COMMENT ON COLUMN sessions.ip_hash IS
	'HMAC-SHA256(IP, HUB_IDENTITY_SECRET). Jamais l''IP brute.';
COMMENT ON COLUMN sessions.token_hash IS
	'SHA-256 du cookie bz_sid. Le clair ne transite qu''au Set-Cookie.';

-- ---------------------------------------------------------------------------
-- Serveurs FiveM rattachés au compte
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS servers (
	id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
	owner_id         UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	name             VARCHAR(80) NOT NULL DEFAULT 'FiveM Server',
	connect_token    CHAR(64) NOT NULL,
	user_hash        CHAR(64) NOT NULL,
	created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	first_seen_at    TIMESTAMPTZ,
	CONSTRAINT servers_name_len CHECK (CHAR_LENGTH(name) BETWEEN 1 AND 80),
	CONSTRAINT servers_connect_token_hex CHECK (connect_token ~ '^[0-9a-f]{64}$'),
	CONSTRAINT servers_user_hash_hex CHECK (user_hash ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS servers_connect_token_uidx
	ON servers (connect_token);

CREATE INDEX IF NOT EXISTS servers_owner_id_idx
	ON servers (owner_id);

CREATE INDEX IF NOT EXISTS servers_user_hash_idx
	ON servers (user_hash);

CREATE INDEX IF NOT EXISTS servers_first_seen_idx
	ON servers (first_seen_at)
	WHERE first_seen_at IS NOT NULL;

COMMENT ON TABLE servers IS
	'Hôtes FiveM de l''utilisateur. Pas de données joueurs persistées ici.';
COMMENT ON COLUMN servers.connect_token IS
	'Secret d''attache payload. Accès applicatif uniquement, jamais exposé au JSON public.';

-- ---------------------------------------------------------------------------
-- Partages serveur
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS server_shares (
	id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
	server_id     UUID NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
	from_user_id  UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	to_user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	CONSTRAINT server_shares_not_self CHECK (from_user_id <> to_user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS server_shares_unique_uidx
	ON server_shares (server_id, to_user_id);

CREATE INDEX IF NOT EXISTS server_shares_to_user_idx
	ON server_shares (to_user_id);

CREATE INDEX IF NOT EXISTS server_shares_from_user_idx
	ON server_shares (from_user_id);

COMMENT ON TABLE server_shares IS
	'Partage d''accès à un serveur entre comptes. Cascade à la suppression du serveur ou d''un user.';

-- ---------------------------------------------------------------------------
-- Presets d'exécution
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS presets (
	id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
	owner_id           UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	name               VARCHAR(80) NOT NULL,
	slot_order         executor_slot[] NOT NULL,
	default_delay_ms   INTEGER NOT NULL DEFAULT 0,
	created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	CONSTRAINT presets_name_len CHECK (CHAR_LENGTH(name) BETWEEN 1 AND 80),
	CONSTRAINT presets_delay_range CHECK (
		default_delay_ms BETWEEN 0 AND 120000
	),
	CONSTRAINT presets_order_len CHECK (
		CARDINALITY(slot_order) BETWEEN 1 AND 4
	)
);

CREATE INDEX IF NOT EXISTS presets_owner_id_idx
	ON presets (owner_id);

CREATE INDEX IF NOT EXISTS presets_updated_at_idx
	ON presets (owner_id, updated_at DESC);

COMMENT ON TABLE presets IS
	'Presets panel. Le code n''est pas une donnée personnelle du visiteur du site.';

CREATE TABLE IF NOT EXISTS preset_slots (
	preset_id        UUID NOT NULL REFERENCES presets (id) ON DELETE CASCADE,
	slot_id          executor_slot NOT NULL,
	enabled          BOOLEAN NOT NULL DEFAULT FALSE,
	code             TEXT NOT NULL DEFAULT '',
	player_id        VARCHAR(16) NOT NULL DEFAULT '',
	delay_after_ms   INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (preset_id, slot_id),
	CONSTRAINT preset_slots_code_size CHECK (OCTET_LENGTH(code) <= 200000),
	CONSTRAINT preset_slots_delay_range CHECK (
		delay_after_ms BETWEEN 0 AND 120000
	),
	CONSTRAINT preset_slots_player_id_charset CHECK (
		player_id = '' OR player_id ~ '^[0-9]{1,16}$'
	)
);

CREATE INDEX IF NOT EXISTS preset_slots_enabled_idx
	ON preset_slots (preset_id)
	WHERE enabled;

CREATE TABLE IF NOT EXISTS preset_shares (
	id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
	preset_id     UUID NOT NULL REFERENCES presets (id) ON DELETE CASCADE,
	from_user_id  UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	to_user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	CONSTRAINT preset_shares_not_self CHECK (from_user_id <> to_user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS preset_shares_unique_uidx
	ON preset_shares (preset_id, to_user_id);

CREATE INDEX IF NOT EXISTS preset_shares_to_user_idx
	ON preset_shares (to_user_id);

-- ---------------------------------------------------------------------------
-- Révocations handshake / désinstallation payload
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS revoked_tokens (
	token_hash   BYTEA PRIMARY KEY,
	revoked_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	CONSTRAINT revoked_tokens_hash_len CHECK (OCTET_LENGTH(token_hash) = 32)
);

CREATE INDEX IF NOT EXISTS revoked_tokens_revoked_at_idx
	ON revoked_tokens (revoked_at);

CREATE TABLE IF NOT EXISTS revoked_servers (
	server_id    UUID PRIMARY KEY,
	revoked_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS revoked_servers_revoked_at_idx
	ON revoked_servers (revoked_at);

-- ---------------------------------------------------------------------------
-- Journal d'audit (art. 32, conservation 12 mois)
-- Pas de secrets, pas de mot de passe, pas d'IP brute.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS audit_events (
	id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	user_id       UUID REFERENCES users (id) ON DELETE SET NULL,
	action        VARCHAR(64) NOT NULL,
	entity        VARCHAR(32),
	entity_id     UUID,
	ip_hash       BYTEA,
	created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	CONSTRAINT audit_events_action_charset CHECK (
		action ~ '^[a-z0-9_.:-]{3,64}$'
	),
	CONSTRAINT audit_events_ip_hash_len CHECK (
		ip_hash IS NULL OR OCTET_LENGTH(ip_hash) = 32
	)
);

CREATE INDEX IF NOT EXISTS audit_events_created_at_idx
	ON audit_events (created_at);

CREATE INDEX IF NOT EXISTS audit_events_user_id_idx
	ON audit_events (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS audit_events_action_idx
	ON audit_events (action, created_at DESC);

COMMENT ON TABLE audit_events IS
	'Traces de sécurité. Base légale : 6.1.f. Purge à 365 jours (purge_audit).';

-- ---------------------------------------------------------------------------
-- Demandes RGPD (art. 15, 16, 17) — délai 30 jours
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS data_subject_requests (
	id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	kind          dsar_kind NOT NULL,
	status        dsar_status NOT NULL DEFAULT 'pending',
	requested_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	due_at        TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
	closed_at     TIMESTAMPTZ,
	note          VARCHAR(500),
	CONSTRAINT dsar_closed_order CHECK (
		closed_at IS NULL OR closed_at >= requested_at
	)
);

CREATE INDEX IF NOT EXISTS dsar_user_id_idx
	ON data_subject_requests (user_id, requested_at DESC);

CREATE INDEX IF NOT EXISTS dsar_status_due_idx
	ON data_subject_requests (status, due_at)
	WHERE status IN ('pending', 'in_progress');

COMMENT ON TABLE data_subject_requests IS
	'Registre des demandes d''accès / effacement / rectification.';

-- ---------------------------------------------------------------------------
-- Vues : jamais de secrets vers un rôle reporting
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW users_public AS
SELECT
	id,
	username,
	discord_id,
	avatar_url,
	created_at,
	last_login_at
FROM users
WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- Fonctions métier paramétrées (search_path figé = anti search-path SQLi)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION hash_token(p_token TEXT)
RETURNS BYTEA
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path = pg_catalog, public
AS $$
	SELECT digest(convert_to(p_token, 'UTF8'), 'sha256');
$$;

CREATE OR REPLACE FUNCTION touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
	NEW.updated_at := NOW();
	RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS users_touch_updated_at ON users;
CREATE TRIGGER users_touch_updated_at
	BEFORE UPDATE ON users
	FOR EACH ROW
	EXECUTE FUNCTION touch_updated_at();

DROP TRIGGER IF EXISTS presets_touch_updated_at ON presets;
CREATE TRIGGER presets_touch_updated_at
	BEFORE UPDATE ON presets
	FOR EACH ROW
	EXECUTE FUNCTION touch_updated_at();

CREATE OR REPLACE FUNCTION purge_expired_sessions()
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
	n INTEGER;
BEGIN
	DELETE FROM sessions
	WHERE expires_at < NOW()
		OR revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '7 days';
	GET DIAGNOSTICS n = ROW_COUNT;
	RETURN n;
END;
$$;

CREATE OR REPLACE FUNCTION purge_audit(p_keep INTERVAL DEFAULT INTERVAL '365 days')
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
	n INTEGER;
BEGIN
	DELETE FROM audit_events
	WHERE created_at < NOW() - p_keep;
	GET DIAGNOSTICS n = ROW_COUNT;
	RETURN n;
END;
$$;

-- Droit à l'effacement : anonymise puis casse les liens.
CREATE OR REPLACE FUNCTION erase_user(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
	DELETE FROM sessions WHERE user_id = p_user_id;
	DELETE FROM server_shares
		WHERE from_user_id = p_user_id OR to_user_id = p_user_id;
	DELETE FROM preset_shares
		WHERE from_user_id = p_user_id OR to_user_id = p_user_id;
	DELETE FROM user_consents WHERE user_id = p_user_id;

	UPDATE users
	SET
		username = 'deleted_' || SUBSTRING(id::text, 1, 8),
		password_hash = NULL,
		password_salt = NULL,
		discord_id = NULL,
		avatar_url = NULL,
		deleted_at = NOW(),
		updated_at = NOW()
	WHERE id = p_user_id;

	-- Les serveurs / presets tombent avec ON DELETE CASCADE
	-- si on supprime la ligne. Ici on conserve l'UUID pour l'audit
	-- (user_id SET NULL) puis on peut DROP la ligne plus tard.
	DELETE FROM servers WHERE owner_id = p_user_id;
	DELETE FROM presets WHERE owner_id = p_user_id;

	INSERT INTO audit_events (user_id, action, entity, entity_id)
	VALUES (NULL, 'gdpr.erasure', 'user', p_user_id);
END;
$$;

COMMENT ON FUNCTION erase_user(UUID) IS
	'Art. 17 RGPD. Appeler uniquement via une requête paramétrée : SELECT erase_user($1);';

-- ---------------------------------------------------------------------------
-- Rôles : l'app n'a pas le droit au DDL (limite l'impact d'une injection)
-- ---------------------------------------------------------------------------

DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'educational_app') THEN
		CREATE ROLE educational_app LOGIN;
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'educational_readonly') THEN
		CREATE ROLE educational_readonly LOGIN;
	END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO educational_app, educational_readonly;

GRANT SELECT, INSERT, UPDATE, DELETE ON
	users,
	user_consents,
	sessions,
	servers,
	server_shares,
	presets,
	preset_slots,
	preset_shares,
	revoked_tokens,
	revoked_servers,
	audit_events,
	data_subject_requests
TO educational_app;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO educational_app;

GRANT SELECT ON users_public TO educational_readonly;
GRANT SELECT ON audit_events TO educational_readonly;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;

COMMIT;

-- Exemples d'usage (application) — toujours paramétré :
--   SELECT id FROM users WHERE username_lc = LOWER($1) AND deleted_at IS NULL;
--   INSERT INTO sessions (user_id, token_hash, ua_hash, ip_hash, expires_at)
--     VALUES ($1, hash_token($2), $3, $4, NOW() + INTERVAL '7 days');
--   SELECT erase_user($1);
