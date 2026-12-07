#!/usr/bin/env bash
set -u
input="${1:?usage: lo-reference.sh <input-dir> <output-dir> <format> <ext>[,<ext>...]}"
output="${2:?usage: lo-reference.sh <input-dir> <output-dir> <format> <ext>[,<ext>...]}"
format="${3:?usage: lo-reference.sh <input-dir> <output-dir> <format> <ext>[,<ext>...]}"
exts="${4:?usage: lo-reference.sh <input-dir> <output-dir> <format> <ext>[,<ext>...]}"
limit="${LO_TIMEOUT:-60}"
batch="${LO_BATCH:-25}"
soffice_bin="$(command -v soffice || command -v libreoffice)"
[ -z "$soffice_bin" ] && { echo "soffice not found" >&2; exit 2; }

mkdir -p "$output"
count=0
done_count=0
profile=""

fresh_profile() {
  [ -n "$profile" ] && rm -rf "$profile"
  profile="$(mktemp -d /tmp/seam-lo-XXXXXX)"
}

for file in "$input"/*; do
  [ -f "$file" ] || continue
  ext="${file##*.}"
  ext="${ext,,}"
  case ",$exts," in *",$ext,"*) ;; *) continue ;; esac
  if [ $((count % batch)) -eq 0 ]; then fresh_profile; fi
  count=$((count + 1))
  timeout -k 5 "$limit" "$soffice_bin" "-env:UserInstallation=file://$profile" --headless --norestore --nolockcheck --convert-to "$format" --outdir "$output" "$file" >/dev/null 2>&1
  [ "$?" -eq 124 ] && fresh_profile
  base="$(basename "${file%.*}")"
  ls "$output/$base".* >/dev/null 2>&1 && done_count=$((done_count + 1))
done
[ -n "$profile" ] && rm -rf "$profile"
echo "converted $done_count of $count files to $format in $output"
exit 0
