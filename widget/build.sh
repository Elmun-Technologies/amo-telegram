#!/usr/bin/env bash
# amoCRM arxiv nomi widget.zip bo'lishini va fayllar arxiv ildizida turishini talab qiladi.
set -euo pipefail
cd "$(dirname "$0")/src"
rm -f ../widget.zip
zip -qrX ../widget.zip manifest.json script.js i18n images
unzip -l ../widget.zip
