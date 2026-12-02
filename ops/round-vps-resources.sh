#!/bin/sh
# Run on the shared GPS VPS at the start and end of each round.
set -eu
date --iso-8601=seconds
printf 'CPUs: '
nproc
printf 'Load averages (1m 5m 15m): '
cut -d ' ' -f 1-3 /proc/loadavg
free -m
df -Pm /
df -Pi /
