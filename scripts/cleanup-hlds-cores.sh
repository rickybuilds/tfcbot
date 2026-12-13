#!/bin/sh
set -eu

core_dir=${HLDS_CORE_DIR:-/root/steamcmd}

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

set -- "$core_dir"
if [ -z "${HLDS_CORE_DIR:-}" ]; then
    for server_dir in "$core_dir/tfc" "$core_dir/tfc-conc"; do
        if [ -d "$server_dir" ] && [ ! -L "$server_dir" ]; then
            set -- "$@" "$server_dir"
        fi
    done
fi
for directory do
    if [ -d "$directory/crashlogs" ] && [ ! -L "$directory/crashlogs" ]; then
        set -- "$@" "$directory/crashlogs"
    fi
done

# GNU find rounds age down to whole minutes. This selects ages of 48 hours or more.
exec find -P "$@" -regextype posix-extended -maxdepth 1 -type f \
    \( -name 'core.hlds*' -o -regex '.*/core[.][0-9]+' \) \
    -mmin +2879 "$action"
