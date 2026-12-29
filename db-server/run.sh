#!/usr/bin/env bash
# Installs the WABEK database (Postgres, REST, auth, storage: the parts of Supabase WABEK
# uses) next to the other sites, reachable from this machine only (127.0.0.1).
#   settings and keys /etc/wabek-db (root only) · data /var/lib/wabek-db · units wabek-db-*
# Safe to run again: keys and data are kept.
set -euo pipefail
ETC=/etc/wabek-db; DATA=/var/lib/wabek-db; Q=/etc/containers/systemd; NODE=/opt/wabek-node/bin/node
PG=docker.io/supabase/postgres:17.6.1.104 REST=docker.io/postgrest/postgrest:v14.18
AUTH=docker.io/supabase/gotrue:v2.200.0 STO=docker.io/supabase/storage-api:v1.112.8 GW=docker.io/library/caddy:2.10-alpine
P_GW=54321 P_PG=54322 P_REST=54323 P_AUTH=54324 P_STO=54325 P_RADM=54326 P_SADM=54327
die() { echo "ERROR: $*"; exit 1; }
[ "$(id -u)" = 0 ] || die root; command -v podman >/dev/null || die podman; [ -x $NODE ] || die node
if [ ! -d $DATA/pg/base ]; then for p in $P_GW $P_PG $P_REST $P_AUTH $P_STO $P_RADM $P_SADM; do ss -Hltn "sport = :$p" | grep -q . && die "port $p is taken"; done; fi
export PODMAN_IGNORE_CGROUPSV1_WARNING=1; umask 077; mkdir -p $ETC $DATA/pg $DATA/pgconf $DATA/storage $DATA/backup $Q; chmod 700 $ETC $DATA
if [ ! -s $ETC/keys.env ]; then
  $NODE -e '
    const c=require("crypto"),b=x=>Buffer.from(JSON.stringify(x)).toString("base64url"),s=c.randomBytes(48).toString("hex"),iat=Math.floor(Date.now()/1000)
    const k=role=>{const h=b({alg:"HS256",typ:"JWT"})+"."+b({iss:"supabase",ref:"wabek",role,iat,exp:iat+3650*86400});return h+"."+c.createHmac("sha256",s).update(h).digest("base64url")}
    console.log(`PG_PASSWORD=${c.randomBytes(24).toString("hex")}\nJWT_SECRET=${s}\nANON_KEY=${k("anon")}\nSERVICE_KEY=${k("service_role")}`)' > $ETC/keys.env
fi
. $ETC/keys.env
[ -s $ETC/seal.pem ] || openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out $ETC/seal.pem 2>/dev/null
PUBLIC=${PUBLIC_URL:-http://127.0.0.1:$P_GW}

cat > $ETC/db.env <<X
POSTGRES_HOST=/var/run/postgresql
PGPORT=$P_PG
POSTGRES_PORT=$P_PG
PGPASSWORD=$PG_PASSWORD
POSTGRES_PASSWORD=$PG_PASSWORD
PGDATABASE=postgres
POSTGRES_DB=postgres
JWT_EXP=3600
X
cat > $ETC/roles.sql <<'X'
\set pgpass `echo "$POSTGRES_PASSWORD"`
ALTER USER authenticator WITH PASSWORD :'pgpass';
ALTER USER pgbouncer WITH PASSWORD :'pgpass';
ALTER USER supabase_auth_admin WITH PASSWORD :'pgpass';
ALTER USER supabase_storage_admin WITH PASSWORD :'pgpass';
X
cat > $ETC/rest.env <<X
PGRST_DB_URI=postgres://authenticator:$PG_PASSWORD@127.0.0.1:$P_PG/postgres
PGRST_DB_SCHEMAS=public
PGRST_DB_MAX_ROWS=1000
PGRST_DB_EXTRA_SEARCH_PATH=public,extensions
PGRST_DB_ANON_ROLE=anon
PGRST_DB_POOL=40
PGRST_SERVER_HOST=127.0.0.1
PGRST_SERVER_PORT=$P_REST
PGRST_ADMIN_SERVER_HOST=127.0.0.1
PGRST_ADMIN_SERVER_PORT=$P_RADM
PGRST_JWT_SECRET=$JWT_SECRET
X
cat > $ETC/auth.env <<X
GOTRUE_API_HOST=127.0.0.1
GOTRUE_API_PORT=$P_AUTH
API_EXTERNAL_URL=$PUBLIC/auth/v1
GOTRUE_DB_DRIVER=postgres
GOTRUE_DB_DATABASE_URL=postgres://supabase_auth_admin:$PG_PASSWORD@127.0.0.1:$P_PG/postgres
GOTRUE_DB_MAX_POOL_SIZE=10
GOTRUE_SITE_URL=https://waabek.com/
GOTRUE_URI_ALLOW_LIST=https://waabek.com/auth/oauth-callback
GOTRUE_DISABLE_SIGNUP=false
GOTRUE_JWT_ADMIN_ROLES=service_role
GOTRUE_JWT_AUD=authenticated
GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated
GOTRUE_JWT_EXP=3600
GOTRUE_JWT_SECRET=$JWT_SECRET
GOTRUE_JWT_ISSUER=$PUBLIC/auth/v1
GOTRUE_EXTERNAL_EMAIL_ENABLED=true
GOTRUE_MAILER_AUTOCONFIRM=false
X
cat > $ETC/storage.env <<X
SERVER_HOST=127.0.0.1
SERVER_PORT=$P_STO
SERVER_ADMIN_PORT=$P_SADM
ANON_KEY=$ANON_KEY
SERVICE_KEY=$SERVICE_KEY
AUTH_JWT_SECRET=$JWT_SECRET
DATABASE_URL=postgres://supabase_storage_admin:$PG_PASSWORD@127.0.0.1:$P_PG/postgres
STORAGE_PUBLIC_URL=$PUBLIC
REQUEST_ALLOW_X_FORWARDED_PATH=true
FILE_SIZE_LIMIT=52428800
UPLOAD_SIGNED_URL_EXPIRATION_TIME=7200
STORAGE_BACKEND=file
GLOBAL_S3_BUCKET=wabek
FILE_STORAGE_BACKEND_PATH=/var/lib/storage
TENANT_ID=wabek
REGION=local
ENABLE_IMAGE_TRANSFORMATION=false
X
# REST and auth answer only to a caller that brings one of the two keys, like Supabase's own gateway.
cat > $ETC/Caddyfile <<X
{
	admin off
	auto_https off
}
http://127.0.0.1:$P_GW {
	bind 127.0.0.1
	# "route" keeps this order; without it Caddy would forward first and refuse never.
	route {
		@nokey {
			not path /storage/v1/* /auth/v1/authorize /auth/v1/callback /auth/v1/verify /auth/v1/health
			not header apikey "$ANON_KEY"
			not header apikey "$SERVICE_KEY"
		}
		respond @nokey "{\"message\":\"No API key found in request\"}" 401
		handle_path /rest/v1/* {
			reverse_proxy 127.0.0.1:$P_REST
		}
		handle_path /auth/v1/* {
			reverse_proxy 127.0.0.1:$P_AUTH
		}
		handle_path /storage/v1/* {
			reverse_proxy 127.0.0.1:$P_STO {
				header_up X-Forwarded-Path {http.request.orig_uri.path}
			}
		}
		respond "{\"message\":\"no Route matched\"}" 404
	}
}
X
chmod 644 $ETC/roles.sql $ETC/Caddyfile

unit() { # name image after memory extra-lines…
  local n=$1 i=$2 a=$3 m=$4; shift 4
  { echo "[Unit]"; echo "Description=WABEK database: $n"; [ -n "$a" ] && printf 'After=%s\nRequires=%s\n' "$a" "$a"
    printf '\n[Container]\nContainerName=wabek-db-%s\nImage=%s\nNetwork=host\nPodmanArgs=--memory=%s\nLogDriver=journald\n' "$n" "$i" "$m"; printf '%s\n' "$@"
    printf '\n[Service]\nRestart=always\nRestartSec=5\nTimeoutStartSec=600\nTimeoutStopSec=90\n\n[Install]\nWantedBy=multi-user.target\n'; } > $Q/wabek-db-$n.container; }
unit pg $PG "" 12g "EnvironmentFile=$ETC/db.env" "Volume=$DATA/pg:/var/lib/postgresql/data" "Volume=$DATA/pgconf:/etc/postgresql-custom" "Volume=$ETC/roles.sql:/docker-entrypoint-initdb.d/init-scripts/99-roles.sql:ro" "ShmSize=1g" \
  "Exec=postgres -c config_file=/etc/postgresql/postgresql.conf -c listen_addresses=127.0.0.1 -c port=$P_PG -c max_connections=200 -c shared_buffers=4GB -c effective_cache_size=16GB -c work_mem=16MB -c maintenance_work_mem=512MB -c max_wal_size=4GB -c log_min_messages=warning -c statement_timeout=120000" \
  "HealthCmd=pg_isready -U postgres -h 127.0.0.1 -p $P_PG" "HealthInterval=10s" "HealthStartPeriod=120s" "Notify=healthy"
unit rest $REST wabek-db-pg.service 1g "EnvironmentFile=$ETC/rest.env"
unit auth $AUTH wabek-db-pg.service 512m "EnvironmentFile=$ETC/auth.env"
unit storage $STO wabek-db-pg.service 2g "EnvironmentFile=$ETC/storage.env" "Volume=$DATA/storage:/var/lib/storage"
unit gw $GW "" 512m "Volume=$ETC/Caddyfile:/etc/caddy/Caddyfile:ro"

for i in $PG $REST $AUTH $STO $GW; do podman image exists $i || podman pull -q $i >/dev/null || die "pull $i"; done; echo "images ready"
# The image keeps its own defaults in this folder; a mounted empty one would hide them.
if [ -z "$(ls -A $DATA/pgconf)" ]; then c=$(podman create $PG); podman cp $c:/etc/postgresql-custom/. $DATA/pgconf/; podman rm $c >/dev/null; uid=$(podman run --rm --entrypoint id $PG -u postgres); gid=$(podman run --rm --entrypoint id $PG -g postgres); chown -R $uid:$gid $DATA/pgconf; fi
systemctl daemon-reload
for n in pg rest auth storage gw; do systemctl restart wabek-db-$n.service || { journalctl -u wabek-db-$n -n 40 --no-pager -o cat; die "wabek-db-$n did not start"; }; done
sleep 12
for n in pg rest auth storage gw; do echo "wabek-db-$n: $(systemctl is-active wabek-db-$n) restarts=$(systemctl show -p NRestarts --value wabek-db-$n)"; done
G=http://127.0.0.1:$P_GW
for u in "/rest/v1/" "/auth/v1/settings" "/auth/v1/health" "/storage/v1/bucket"; do echo "$u no key $(curl -s -m 10 -o /dev/null -w '%{http_code}' $G$u) · service key $(curl -s -m 10 -o /dev/null -w '%{http_code}' -H "apikey: $SERVICE_KEY" -H "Authorization: Bearer $SERVICE_KEY" $G$u)"; done
echo "outside address: $(ss -Hltn | awk '{print $4}' | grep -E ':5432[1-7]$' | paste -sd' ')"
free -m | sed -n 2p
for n in pg rest auth storage gw; do journalctl -u wabek-db-$n --since -3min --no-pager -o cat | { grep -E '(ERROR|FATAL|PANIC):|"level":"(error|fatal)"' || true; } | tail -4 | cut -c1-300 | sed "s/^/[$n] /"; done
echo "PUB $(openssl pkey -in $ETC/seal.pem -pubout | base64 -w0)"
