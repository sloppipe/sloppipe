#!/usr/bin/env bash
# Release version of a snapshot commit, printed as two lines for $GITHUB_OUTPUT:
#
#   version=YYYY.MM.DD[.N]
#   released=true|false
#
#   .github/scripts/version.sh [COMMIT]     (default HEAD; needs the repo's tags fetched)
#
# The version is the `date` in the commit's .export.json with dots. A commit that already carries
# a release tag (vYYYY.MM.DD or vYYYY.MM.DD.N) keeps it: released=true, and nothing new may be
# created for it. Otherwise the first free tag wins: vYYYY.MM.DD, then .1, .2 and so on.
set -euo pipefail

commit=$(git rev-parse --verify --quiet "${1:-HEAD}^{commit}") || {
	echo "version.sh: unknown commit ${1:-HEAD}" >&2
	exit 2
}
tag_re='^v[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]+)?$'

existing=$(git tag --points-at "$commit" | grep -E "$tag_re" | sort -V | head -n 1 || true)
if [ -n "$existing" ]; then
	printf 'version=%s\nreleased=true\n' "${existing#v}"
	exit 0
fi

date=$(git show "$commit:.export.json" 2>/dev/null |
	python3 -c 'import json, sys; print(json.load(sys.stdin).get("date", ""))' 2>/dev/null || true)
if ! [[ "$date" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; then
	echo "version.sh: $commit has no .export.json with a YYYY-MM-DD date; is it a snapshot commit?" >&2
	exit 1
fi

base=${date//-/.}
version=$base
n=0
while git rev-parse --verify --quiet "refs/tags/v$version" >/dev/null; do
	n=$((n + 1))
	version="$base.$n"
done
printf 'version=%s\nreleased=false\n' "$version"
