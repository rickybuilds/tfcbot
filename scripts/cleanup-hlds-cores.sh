#!/bin/sh
set -eu

core_dir=${HLDS_CORE_DIR:-/root/steamcmd/tfc}

if [ "$#" -eq 0 ]; then
    action=-delete
elif [ "$#" -eq 1 ] && [ "$1" = --dry-run ]; then
    action=-print
else
    printf 'Usage: %s [--dry-run]\n' "$0" >&2
    exit 2
fi

# Require an absolute path so find cannot interpret it as an option.
case "$core_dir" in
    /*) ;;
    *) printf 'HLDS_CORE_DIR must be an absolute path\n' >&2; exit 2 ;;
esac

# GNU find rounds age down to whole minutes. This selects ages of 48 hours or more.
exec find -P "$core_dir" -maxdepth 1 -type f -name 'core.hlds*' -mmin +2879 "$action"
