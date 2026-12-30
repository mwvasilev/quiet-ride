#!/bin/sh
# Pack the map drawing into a single file the browser reads in pieces.
# usage: tools/build_tiles.sh WORKDIR [OUT.pmtiles]   (needs tippecanoe 2.79)
set -e
tippecanoe -q -f -o "${2:-data/map.pmtiles}" -Z8 -z14 --no-tile-size-limit --no-feature-limit \
  --simplification=4 --drop-rate=1 --detect-shared-borders \
  -L"{\"file\":\"$1/water.geojson\",\"layer\":\"water\"}" \
  -L"{\"file\":\"$1/green.geojson\",\"layer\":\"green\"}" \
  -L"{\"file\":\"$1/roads.geojson\",\"layer\":\"roads\"}" \
  -L"{\"file\":\"$1/labels.geojson\",\"layer\":\"labels\"}" \
  -j '{"roads":["any",[">=","r",4],["all",[">=","$zoom",11],[">=","r",3]],["all",[">=","$zoom",12],["==","r",0]],["all",[">=","$zoom",13],[">=","r",2]],[">=","$zoom",14]],"labels":["any",["<=","w",1],["all",[">=","$zoom",11],["<=","w",2]],[">=","$zoom",12]]}'
