#!/bin/bash
set -e
cd /home/jelastic/ROOT
node --version
npm ci --include=dev --no-audit --no-fund
npm run build