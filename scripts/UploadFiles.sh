#!/usr/bin/env bash
# 与 Windows UploadFiles.exe 对应的入口（Linux 剪贴板文件 URI 版）。
set -euo pipefail
cd "$(dirname "$0")/.."
exec npx tsx scripts/upload_files.ts "$@"
