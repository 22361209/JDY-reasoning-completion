#!/bin/sh
set -eu
umask 077
printf '"stage_lookup" "%s"\n' "$STAGE_LOOKUP" > /run/stage/users
unset STAGE_LOOKUP
exec pgbouncer /opt/stage.ini
