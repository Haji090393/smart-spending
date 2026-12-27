#!/bin/bash
# A private copy of the database for payments.e2e.mjs. Usage: setup.sh <empty folder>
# Needs Postgres and npm. Installs PostgREST and Deno in that folder.
set -e
LAB=$1; REPO=$(cd "$(dirname "$0")/.." && pwd); BIN=$(ls -d /usr/lib/postgresql/*/bin | tail -1)
mkdir -p "$LAB"; cd "$LAB"
[ -d node_modules/deno ] || { npm init -y >/dev/null; npm i deno >/dev/null 2>&1; }
[ -x postgrest ] || curl -sL https://github.com/PostgREST/postgrest/releases/download/v14.18/postgrest-v14.18-linux-static-x86-64.tar.xz | tar xJ
if [ ! -d pg ]; then mkdir pg; chown postgres pg; su postgres -c "$BIN/initdb -D $LAB/pg -A trust" >/dev/null; fi
su postgres -c "$BIN/pg_ctl -D $LAB/pg status" >/dev/null || su postgres -c "$BIN/pg_ctl -D $LAB/pg -o '-p 5544 -k /tmp' -l /tmp/lab-pg.log -w start" >/dev/null
P="psql -h /tmp -p 5544 -U postgres -v ON_ERROR_STOP=1 -q"
for role in anon authenticated "service_role bypassrls"; do $P -c "create role $role" 2>/dev/null || true; done
$P -c 'drop database if exists lab with (force)' -c 'create database lab'
$P -d lab <<'S'
create schema auth; create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true),'')::json->>'sub')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role;
S
for f in "$REPO"/supabase/migrations/*.sql; do case $f in *0003*) ;; *) $P -d lab -f "$f" 2>&1 | grep -v NOTICE || true;; esac; done
