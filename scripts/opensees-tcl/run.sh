#!/usr/bin/env sh
# OpenSees (Tcl) from the pysees-opensees-tcl image, run in the current directory: run.sh script.tcl
exec docker run --rm -i -u "$(id -u):$(id -g)" -v "$PWD:/work" -w /work pysees-opensees-tcl "$@"
