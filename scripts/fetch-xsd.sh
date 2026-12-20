#!/bin/sh
# Downloads the official FatturaPA schemas and the XML Signature schema they import into .xsd/,
# checks them against known SHA-256 digests and points the import at the local copy, so xmllint
# can validate offline:
#   .xsd/fatturapa.xsd        version 1.2.2, the schema the library was written against
#   .xsd/fatturapa-1.2.4.xsd  version 1.2.4 (specifiche tecniche 1.5, November 2026), current
# The 1.2.4 schema is published as two identical files, Schema_VFPR12 and Schema_VFPA12, for
# the two formats. A digest mismatch means the publisher changed a file: review the change,
# then update the digest.
set -eu
dir="$(dirname "$0")/../.xsd"
mkdir -p "$dir"
[ -s "$dir/fatturapa.xsd" ] && [ -s "$dir/fatturapa-1.2.4.xsd" ] && exit 0

fetch() { # url file sha256
  curl -fsSL -o "$dir/$2" "$1"
  echo "$3  $dir/$2" | sha256sum -c --quiet -
}
localise() { # source target
  sed 's#schemaLocation="http://www.w3.org/TR/2002/REC-xmldsig-core-20020212/xmldsig-core-schema.xsd"#schemaLocation="xmldsig-core-schema.xsd"#' \
    "$dir/$1" > "$dir/$2"
  grep -q 'schemaLocation="xmldsig-core-schema.xsd"' "$dir/$2"
}

fetch https://www.w3.org/TR/2002/REC-xmldsig-core-20020212/xmldsig-core-schema.xsd \
  xmldsig-core-schema.xsd 35cf8197da812c85e40d57891b35c94187569ed474a2dac813ce5090dafcd35c
fetch https://www.fatturapa.gov.it/export/documenti/fatturapa/v1.2.2/Schema_del_file_xml_FatturaPA_v1.2.2.xsd \
  official.xsd cedaeece91d7a5334960143f0735ee020e6e94f33685b512f5899eb85c507e18
fetch https://www.fatturapa.gov.it/export/documenti/fatturapa/v1.5/Schema_VFPR12_v1.2.4.xsd \
  official-1.2.4.xsd 0b238434b0ad24c4cfc543afd6d1adcabc5978cdeab0b4235b0bc72f748e7b31
localise official.xsd fatturapa.xsd
localise official-1.2.4.xsd fatturapa-1.2.4.xsd
