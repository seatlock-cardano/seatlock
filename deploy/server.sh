#!/bin/sh
# Runs on the server, sent there by deploy.sh: `ssh host sh -s -- <command> < server.sh`.
#
# Every deployed build is kept in its own folder, and the site is a link to one
# of them, so going back to an earlier build is one quick, atomic switch:
#
#   /var/www/seatlock-releases/v0.1.0/    one folder per build
#   /var/www/seatlock-releases/v0.2.0/
#   /var/www/seatlock-releases/.previous  the build that was live before
#   /var/www/seatlock -> seatlock-releases/v0.2.0    what nginx serves
#
# Commands:
#   install <name> <archive>  unpack a web app archive as build <name>, then switch to it
#   switch <name>             make an installed build live
#   rollback                  switch back to the build that was live before
#   has <name>                exit 0 if build <name> is installed
#   list                      the installed builds, newest first
#   current                   the live build's name
#
# Switching only changes a link: nginx needs no reload, and the files of the
# build being left stay in place for requests still in flight.
set -eu

WWW=${SEATLOCK_WWW:-/var/www}
SITE="$WWW/seatlock"
RELEASES="$WWW/seatlock-releases"
KEEP=${SEATLOCK_KEEP:-5}

die() { echo "server: $*" >&2; exit 1; }

valid() {
  case "$1" in
    "" | .* | *[!A-Za-z0-9._-]*) die "not a build name: '$1'" ;;
  esac
}

current() {
  [ -L "$SITE" ] || return 0
  basename "$(readlink "$SITE")"
}

# The first time: a site that is a plain folder becomes the build "before-releases".
adopt() {
  mkdir -p "$RELEASES"
  if [ -d "$SITE" ] && [ ! -L "$SITE" ]; then
    mv "$SITE" "$RELEASES/before-releases"
    ln -s "seatlock-releases/before-releases" "$SITE"
    echo "Kept the site that was online as build before-releases."
  fi
  rm -rf "$WWW/seatlock.old" "$WWW/seatlock.new"
}

switch() {
  valid "$1"
  [ -f "$RELEASES/$1/index.html" ] || die "build $1 is not installed (see: list)"
  was=$(current)
  if [ "$was" = "$1" ]; then
    echo "Build $1 is already live."
    return 0
  fi
  # A new link, renamed over the old one: there is never a moment without a site.
  ln -sfn "seatlock-releases/$1" "$SITE.next"
  mv -T "$SITE.next" "$SITE"
  [ -z "$was" ] || echo "$was" > "$RELEASES/.previous"
  touch "$RELEASES/$1"
  echo "Build $1 is live${was:+ (was $was)}."
}

# Keep the newest $KEEP builds, and always the live and the previous one.
prune() {
  live=$(current)
  previous=$(cat "$RELEASES/.previous" 2>/dev/null || true)
  # shellcheck disable=SC2012 # build names are checked by valid()
  ls -1t "$RELEASES" | tail -n +"$((KEEP + 1))" | while read -r old; do
    [ "$old" = "$live" ] || [ "$old" = "$previous" ] || rm -rf "${RELEASES:?}/$old"
  done
}

command=${1:-}
[ $# -gt 0 ] && shift
case "$command" in
  install)
    [ $# -eq 2 ] || die "usage: install <name> <archive>"
    valid "$1"
    [ -f "$2" ] || die "no archive at $2"
    adopt
    tmp="$RELEASES/.incoming-$1"
    rm -rf "$tmp"
    mkdir -p "$tmp"
    tar -xzf "$2" -C "$tmp"
    rm -f "$2"
    [ -f "$tmp/index.html" ] || { rm -rf "$tmp"; die "the archive holds no index.html"; }
    chmod -R a+rX "$tmp"
    # Reinstalling a build replaces its files; if it is the live one, for an instant it has none.
    rm -rf "$RELEASES/$1.replaced"
    [ ! -d "$RELEASES/$1" ] || mv "$RELEASES/$1" "$RELEASES/$1.replaced"
    mv "$tmp" "$RELEASES/$1"
    rm -rf "$RELEASES/$1.replaced"
    switch "$1"
    prune
    ;;
  switch)
    [ $# -eq 1 ] || die "usage: switch <name>"
    adopt
    switch "$1"
    ;;
  rollback)
    adopt
    previous=$(cat "$RELEASES/.previous" 2>/dev/null || true)
    [ -n "$previous" ] || die "no earlier build is recorded"
    switch "$previous"
    ;;
  has)
    [ $# -eq 1 ] || die "usage: has <name>"
    valid "$1"
    [ -f "$RELEASES/$1/index.html" ]
    ;;
  list)
    live=$(current)
    previous=$(cat "$RELEASES/.previous" 2>/dev/null || true)
    [ -d "$RELEASES" ] || { echo "No builds installed yet."; exit 0; }
    # shellcheck disable=SC2012
    ls -1t "$RELEASES" | while read -r name; do
      mark="  "
      note=""
      [ "$name" = "$live" ] && mark="* " && note="  (live)"
      [ "$name" = "$previous" ] && note="  (previous: rollback goes here)"
      echo "$mark$name$note"
    done
    ;;
  current)
    current
    ;;
  *)
    die "unknown command '$command' (install, switch, rollback, has, list, current)"
    ;;
esac
