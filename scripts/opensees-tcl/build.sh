#!/usr/bin/env sh
# Builds the pysees-opensees-tcl image (OpenSees Tcl interpreter, from source). Once per machine; ~15-30 min.
set -e
cd "$(dirname "$0")"
docker build -t pysees-opensees-tcl "$@" .
