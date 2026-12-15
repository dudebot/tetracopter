#!/usr/bin/env bash
# Build and publish dist/ to the gh-pages branch.
#
# The commit is made inside this repository (not in a throwaway repository
# inside dist/), so it carries this repository's own author identity and
# uses its own credentials. Pass --dry-run to build the commit without pushing.
set -euo pipefail
cd "$(dirname "$0")/.."

npm run build

git_dir="$(git rev-parse --absolute-git-dir)"
index="$(mktemp -u)"
trap 'rm -f "$index"' EXIT

work_tree="$(pwd)/dist"
(cd dist && GIT_INDEX_FILE="$index" git --git-dir="$git_dir" --work-tree="$work_tree" add -A .)
tree="$(GIT_INDEX_FILE="$index" git write-tree)"
commit="$(git commit-tree "$tree" -m "Deploy $(git rev-parse --short HEAD)")"
echo "deploy commit $commit (tree $tree) built from $(git rev-parse --short HEAD)"
git ls-tree -r --name-only "$commit"

if [ "${1:-}" = "--dry-run" ]; then
    echo "dry run: not pushed"
    exit 0
fi
git push -f origin "$commit:refs/heads/gh-pages"
