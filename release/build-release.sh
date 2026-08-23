#!/usr/bin/env bash
# ============================================================================
# GA FREEZE（v1.0.0 冻结声明）
#   release/ 目录下的 v1.0.0 GA ZIP 与对应 GA MANIFEST 已冻结、不可覆盖。
#   本脚本从 Phase 45 起只生成 **dev 线** beta 产物（按 DEV_VERSION 命名的 ZIP
#   与 MANIFEST），且仅在测试与 Release Gate 实际通过后运行。
#   旧 beta 产物（beta.1 等）同样不被覆盖：rm 只清理本次 DEV_VERSION 的目标文件。
#   脚本绝不引用、绝不删除、绝不覆盖任何 GA 文件与 GA 时代兼容命名产物 ——
#   因此脚本内不出现任何 GA 产物的完整文件名（由 P45 冻结测试强制断言）。
# ============================================================================
#
# Phase 45 · v1.1.0-dev Release Pipeline（可复现 · 任一关键步骤失败即阻止发布）
#
#   Build → Typecheck → Test → Security Audit → Package → ZIP Audit → Manifest → Gate
#
# ZIP 只含生产运行所需文件；绝不含 .env / API Key / SQLite / 测试 / TS 源码 /
# source map / node_modules / Python cache / logs / 用户数据。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EXT="$ROOT/browser-extension"
DIST="$ROOT/release"
STAGE="$DIST/.stage"
DEV_VERSION="1.1.0-beta.2"
ZIP_DEV="$DIST/AI-Assistant-v${DEV_VERSION}.zip"
MANIFEST="$DIST/MANIFEST-${DEV_VERSION}.json"

echo "==> [1/8] Clean（可复现：每次从空白 stage 开始；GA 产物不在清理范围内）"
rm -rf "$STAGE" "$ZIP_DEV" "$MANIFEST"
mkdir -p "$STAGE/content" "$STAGE/background"

echo "==> [2/8] Typecheck / 语法校验（node --check 逐文件）"
while IFS= read -r f; do
  node --check "$f"
done < <(find "$EXT/src" -name '*.js' -not -path '*tests*')

echo "==> [3/8] Test（必要测试，失败即阻止发布）"
if command -v node >/dev/null 2>&1 && [ -d "$EXT/tests" ]; then
  if ls "$EXT"/tests/*.test.mjs >/dev/null 2>&1; then
    # Node v24 / Windows：目录形式参数会 MODULE_NOT_FOUND，显式展开为文件清单
    ( cd "$EXT" && node --test tests/*.test.mjs )
  else
    ( cd "$EXT" && node --test tests/ )
  fi
else
  echo "    node 不可用或无测试目录 —— Release Gate 要求测试，终止"; exit 1
fi

echo "==> [4/8] Manifest 审计（MV3 · 最小权限 · dev 线版本）"
node -e '
  const m = require(process.argv[1]);
  const assert = (c, msg) => { if (!c) { console.error("MANIFEST AUDIT FAIL: " + msg); process.exit(1); } };
  assert(m.manifest_version === 3, "manifest_version must be 3");
  assert(JSON.stringify([...m.permissions].sort()) === JSON.stringify(["scripting", "storage"]), "permissions must be exactly storage+scripting");
  const forbidden = ["tabs","history","cookies","webRequest","downloads","management","debugger","nativeMessaging"];
  forbidden.forEach(p => assert(!m.permissions.includes(p), "forbidden permission: " + p));
  assert(!JSON.stringify(m).includes("<all_urls>"), "no <all_urls>");
  assert(m.version === "1.1.0" && m.version_name === "1.1.0-dev", "dev line version expected");
  console.log("    manifest ok: v" + m.version + " (" + m.version_name + ")");
' "$EXT/manifest.json"

echo "==> [5/8] Package（只复制生产运行所需 + 重指向合并产物）"
cp "$EXT/manifest.json" "$STAGE/manifest.json"
cat "$EXT/src/action-parser.js" "$EXT/src/injected-ui.js" \
    "$EXT/src/assistant/conversation.js" "$EXT/src/assistant/composer.js" \
    "$EXT/src/assistant/persistence.js" "$EXT/src/assistant/streaming.js" \
    "$EXT/src/assistant/search.js" "$EXT/src/assistant/organize.js" \
    "$EXT/src/assistant/exporter.js" "$EXT/src/assistant/codeblock.js" \
    "$EXT/src/assistant/palette.js" "$EXT/src/assistant/theme.js" \
    "$EXT/src/assistant/storage-admin.js" "$EXT/src/assistant/images.js" \
    "$EXT/src/assistant/presets.js" "$EXT/src/assistant/image-context.js" \
    "$EXT/src/assistant/file-context.js" "$EXT/src/assistant/first-run.js" \
    "$EXT/src/assistant/feedback.js" "$EXT/src/assistant/diagnostics.js" \
    "$EXT/src/assistant/a11y.js" "$EXT/src/assistant/recovery.js" \
    "$EXT/src/assistant/privacy.js" "$EXT/src/assistant/migrate.js" \
    "$EXT/src/assistant/errors.js" "$EXT/src/assistant/system-status.js" \
    "$EXT/src/assistant/startup.js" "$EXT/src/assistant/approval-state.js" \
    "$EXT/src/assistant/conversation-workspace.js" \
    "$EXT/src/assistant/advanced-search.js" \
    "$EXT/src/assistant/composer-undo.js" \
    "$EXT/src/assistant/prompt-library.js" \
    "$EXT/src/assistant/model-registry.js" \
    "$EXT/src/assistant/context-chips.js" \
    "$EXT/src/assistant/export-formats.js" \
    "$EXT/src/assistant/a11y-live.js" \
    "$EXT/src/assistant/beta-panel.js" \
    "$EXT/src/usage/local-usage.js" \
    "$EXT/src/usage/observability.js" \
    "$EXT/src/usage/usage-dashboard.js" \
    "$EXT/src/content-script.js" > "$STAGE/content/content.js"
cp "$EXT/src/background.js" "$STAGE/background/service-worker.js"
node -e '
  const fs = require("fs");
  const p = process.argv[1];
  const m = JSON.parse(fs.readFileSync(p, "utf8"));
  m.background = { service_worker: "background/service-worker.js" };
  m.content_scripts = [{ matches: m.content_scripts[0].matches, js: ["content/content.js"], run_at: "document_idle", all_frames: false }];
  fs.writeFileSync(p, JSON.stringify(m, null, 2) + "\n");
' "$STAGE/manifest.json"

echo "==> [6/8] Security Audit（Secret / .env / sourcemap / tests / db / 开发文件）"
fail=0
if grep -rIn --binary-files=without-match -E 'sk-[A-Za-z0-9_-]{12,}|sk-ant-[A-Za-z0-9_-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----' "$STAGE"; then
  echo "AUDIT FAIL: 疑似 API Key / 私钥"; fail=1
fi
if find "$STAGE" \( -name '.env*' -o -name '*.map' -o -name '*.ts' -o -name '*.db' -o -name '*.sqlite*' -o -name '*test*' -o -name 'package*.json' -o -name '*.md' -o -name '__pycache__' -o -name '*.pyc' -o -name '*.log' \) | grep .; then
  echo "AUDIT FAIL: 发现开发/测试/密钥/缓存相关文件"; fail=1
fi
if grep -rIn --binary-files=without-match -E 'Authorization\s*:|api[_-]?key\s*=\s*["\x27]sk-' "$STAGE"; then
  echo "AUDIT FAIL: 发现 Authorization 头或硬编码密钥"; fail=1
fi
[ "$fail" -eq 0 ] || exit 1
echo "    security audit ok"

WL='manifest.json|content/content.js|background/service-worker.js'

echo "==> [7/8] ZIP（dev 线命名，可重复生成；不触碰 GA 产物）"
PS="C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"
if command -v zip >/dev/null 2>&1; then
  ( cd "$STAGE" && zip -qrX "$ZIP_DEV" . )
else
  # Windows（Git Bash 无 zip）：PowerShell Compress-Archive 等价实现
  STAGE_W="$(cygpath -w "$STAGE")"; ZIP_DEV_W="$(cygpath -w "$ZIP_DEV")"
  "$PS" -NoProfile -ExecutionPolicy Bypass -Command "Set-Location '$STAGE_W'; Compress-Archive -Path ./* -DestinationPath '$ZIP_DEV_W' -Force; exit 0" || exit 1
fi

echo "==> [8/8] ZIP Audit（白名单：只允许 3 个运行时文件）+ Release Manifest"
if command -v unzip >/dev/null 2>&1; then
  listing="$(unzip -l "$ZIP_DEV" | awk '{print $4}' | grep -v '^$' || true)"
  bad="$(echo "$listing" | tr '\\' '/' | grep -Ev '^(Name|----|.*files?$)' | grep -Ev "^($WL)\$" || true)"
else
  z_w="$(cygpath -w "$ZIP_DEV")"
  listing="$("$PS" -NoProfile -ExecutionPolicy Bypass -Command "Add-Type -AssemblyName System.IO.Compression.FileSystem; \$zip=[System.IO.Compression.ZipFile]::OpenRead('$z_w'); \$zip.Entries | ForEach-Object { \$_.FullName }; \$zip.Dispose(); exit 0" 2>/dev/null || true)"
  bad="$(echo "$listing" | tr -d '\r' | tr '\\' '/' | grep -Ev "^($WL)\$" || true)"
fi
if [ -n "$bad" ]; then
  echo "AUDIT FAIL: $ZIP_DEV 含白名单之外的文件: $bad"; exit 1
fi
echo "    zip audit ok"

COMMIT="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo unspecified)"
BUILD_TS="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
( cd "$STAGE" && node -e '
  const fs = require("fs"), crypto = require("crypto");
  const files = ["manifest.json", "content/content.js", "background/service-worker.js"];
  const entries = files.map((f) => {
    const buf = fs.readFileSync(f);
    return { path: f, size: buf.length, sha256: crypto.createHash("sha256").update(buf).digest("hex") };
  });
  const manifest = {
    version: process.argv[1],
    line: "v1.1.0-dev",
    baseline: "v1.0.0 (GA, frozen)",
    build: process.argv[2],
    commit: process.argv[3],
    files: entries,
    fileCount: entries.length,
    totalSize: entries.reduce((s, e) => s + e.size, 0),
  };
  fs.writeFileSync(process.argv[4], JSON.stringify(manifest, null, 2) + "\n");
  console.log("    manifest: " + manifest.fileCount + " files, " + manifest.totalSize + " bytes");
' "$DEV_VERSION" "$BUILD_TS" "$COMMIT" "$MANIFEST" )

echo "==> DEV READY: $ZIP_DEV"
echo "==> MANIFEST:  $MANIFEST"
echo "==> 注意：v1.1.0 GA 转正须先通过完整 Release Gate（测试 / 真机 E2E），不得提前。"
