#!/bin/sh
# Downloads the public ball-by-ball data the research scripts use into research/data/ (gitignored).
#   Cricsheet (https://cricsheet.org): men's T20 leagues and ODIs, as JSON. Open Data Commons Attribution License.
#   CAMP (Ayub et al., github.com/sohaibayub/CAMP): only the list of match IDs in their ODI set, read from the
#   repository's file listing, so the ODI comparison uses the same matches. None of their code is downloaded.
# Usage: sh research/get-data.sh [league ...]   (default: every league below, the ODIs and the CAMP match list)
set -eu
DIR="$(cd "$(dirname "$0")" && pwd)/data"
mkdir -p "$DIR/zips"

# Cricsheet short names: ipl Indian Premier League, bbl Big Bash League, psl Pakistan Super League, cpl Caribbean
# Premier League, sat SA20, bpl Bangladesh Premier League, lpl Lanka Premier League, ilt International League T20,
# mlc Major League Cricket, ssm Super Smash, ntb T20 Blast; odis = all men's ODIs.
SETS="${*:-ipl bbl psl cpl sat bpl lpl ilt mlc ssm ntb odis camp}"

for s in $SETS; do
  if [ "$s" = camp ]; then
    echo "CAMP match IDs"
    curl -fsSL "https://api.github.com/repos/sohaibayub/CAMP/git/trees/main?recursive=1" \
      | grep -o '"path": *"Ball-by-Ball_ODIs/[0-9][0-9]*_' | grep -o '[0-9][0-9]*_$' | tr -d _ | sort -u > "$DIR/camp-ids.txt"
    echo "  $(wc -l < "$DIR/camp-ids.txt" | tr -d ' ') match IDs"
    continue
  fi
  echo "Cricsheet $s"
  curl -fsSL "https://cricsheet.org/downloads/${s}_male_json.zip" -o "$DIR/zips/$s.zip"
  rm -rf "$DIR/$s" && mkdir -p "$DIR/$s"
  unzip -q -o "$DIR/zips/$s.zip" '*.json' -d "$DIR/$s"
  echo "  $(ls "$DIR/$s" | wc -l | tr -d ' ') matches"
done
