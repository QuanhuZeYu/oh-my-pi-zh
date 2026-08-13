#!/bin/sh
set -e

# OMP-ZH Coding Agent Installer
# Usage: curl -fsSL https://raw.githubusercontent.com/QuanhuZeYu/oh-my-pi-zh/main/scripts/install.sh | sh
#
# Options:
#   --source       Install via bun (installs bun if needed)
#   --binary       Always install prebuilt binary
#   --ref <ref>    Install specific tag/commit/branch
#   -r <ref>       Shorthand for --ref

REPO="QuanhuZeYu/oh-my-pi-zh"
INSTALL_DIR="${PI_INSTALL_DIR:-$HOME/.local/bin}"
MIN_BUN_VERSION="1.3.14"

# Parse arguments
MODE=""
REF=""
while [ $# -gt 0 ]; do
    case "$1" in
        --source)
            MODE="source"
            shift
            ;;
        --binary)
            MODE="binary"
            shift
            ;;
        --ref)
            shift
            if [ -z "$1" ]; then
                echo "Missing value for --ref"
                exit 1
            fi
            REF="$1"
            shift
            ;;
        --ref=*)
            REF="${1#*=}"
            if [ -z "$REF" ]; then
                echo "Missing value for --ref"
                exit 1
            fi
            shift
            ;;
        -r)
            shift
            if [ -z "$1" ]; then
                echo "Missing value for -r"
                exit 1
            fi
            REF="$1"
            shift
            ;;
        *)
            echo "Unknown option: $1"
            exit 1
            ;;
    esac
done

# If a ref is provided, default to source install
if [ -n "$REF" ] && [ -z "$MODE" ]; then
    MODE="source"
fi

# Check if bun is available
has_bun() {
    command -v bun >/dev/null 2>&1
}

# Normalized host architecture (x64|arm64). On macOS this uses
# `sysctl hw.optional.arm64` so it stays correct inside a Rosetta session,
# where `uname -m` reports the translated x86_64.
host_arch() {
    if [ "$(uname -s)" = "Darwin" ]; then
        if [ "$(sysctl -in hw.optional.arm64 2>/dev/null || /usr/sbin/sysctl -in hw.optional.arm64 2>/dev/null)" = "1" ]; then
            echo "arm64"
        else
            echo "x64"
        fi
        return
    fi
    case "$(uname -m)" in
        x86_64|amd64)  echo "x64" ;;
        arm64|aarch64) echo "arm64" ;;
        *)             uname -m ;;
    esac
}

# Bun's own architecture (x64|arm64), or empty when it can't be determined.
bun_arch() {
    bun -e 'process.stdout.write(process.arch)' 2>/dev/null
}

# True when Bun's architecture matches the host. If Bun's arch can't be read,
# assume a match rather than block the install.
bun_arch_matches_host() {
    ba="$(bun_arch)"
    [ -z "$ba" ] && return 0
    [ "$ba" = "$(host_arch)" ]
}

version_ge() {
    current="$1"
    minimum="$2"

    current_major="${current%%.*}"
    current_rest="${current#*.}"
    current_minor="${current_rest%%.*}"
    current_patch="${current_rest#*.}"
    current_patch="${current_patch%%.*}"

    minimum_major="${minimum%%.*}"
    minimum_rest="${minimum#*.}"
    minimum_minor="${minimum_rest%%.*}"
    minimum_patch="${minimum_rest#*.}"
    minimum_patch="${minimum_patch%%.*}"

    if [ "$current_major" -ne "$minimum_major" ]; then
        [ "$current_major" -gt "$minimum_major" ]
        return $?
    fi

    if [ "$current_minor" -ne "$minimum_minor" ]; then
        [ "$current_minor" -gt "$minimum_minor" ]
        return $?
    fi

    [ "$current_patch" -ge "$minimum_patch" ]
}

require_bun_version() {
    version_raw=$(bun --version 2>/dev/null || true)
    if [ -z "$version_raw" ]; then
        echo "Failed to read bun version"
        exit 1
    fi

    version_clean=${version_raw%%-*}
    if ! version_ge "$version_clean" "$MIN_BUN_VERSION"; then
        echo "Bun ${MIN_BUN_VERSION} or newer is required. Current version: ${version_clean}"
        echo "Upgrade Bun at https://bun.sh/docs/installation"
        exit 1
    fi
}

# Check if git is available
has_git() {
    command -v git >/dev/null 2>&1
}

# Install bun
install_bun() {
    echo "Installing bun..."
    if command -v bash >/dev/null 2>&1; then
        curl -fsSL https://bun.sh/install | bash
    else
        echo "bash not found; attempting install with sh..."
        curl -fsSL https://bun.sh/install | sh
    fi
    export BUN_INSTALL="$HOME/.bun"
    export PATH="$BUN_INSTALL/bin:$PATH"
    require_bun_version
}

# Check if git-lfs is available
has_git_lfs() {
    command -v git-lfs >/dev/null 2>&1
}

# --- Strict release metadata handling ---
# Release metadata is read with a real structured JSON parser: python3,
# python, node, or bun (the first one that actually works), in that order. jq
# is never required, and the GitHub REST "pretty" line layout is not relied on
# (compact JSON parses identically). If no parser is available the installer
# fails with a clear message instead of falling back to text heuristics that
# could bind the wrong digest or download URL.

JSON_PARSER=""

# Probe one candidate parser: it must accept JSON on stdin and exit 0.
probe_json_parser() {
    case "$1" in
        python3|python)
            "$1" -c 'import json,sys;json.load(sys.stdin)' 2>/dev/null
            ;;
        node|bun)
            "$1" -e 'const fs=require("fs");JSON.parse(fs.readFileSync(0,"utf8"))' 2>/dev/null
            ;;
        *)
            return 1
            ;;
    esac
}

json_parser_path() {
    for candidate in python3 python node bun; do
        if command -v "$candidate" >/dev/null 2>&1; then
            if printf '{}' | probe_json_parser "$candidate"; then
                printf '%s' "$candidate"
                return 0
            fi
        fi
    done
    return 1
}

require_json_parser() {
    if [ -z "$JSON_PARSER" ]; then
        JSON_PARSER="$(json_parser_path)" || {
            echo "No JSON parser available. omp-zh needs python3, python, node, or bun"
            echo "to read GitHub release metadata; install one and re-run the installer."
            exit 1
        }
    fi
}

# Run a query against JSON on stdin. $1 is the python source, $2 the JS source
# (node and bun), $3 an optional single positional argument. Query scripts
# must print nothing and exit non-zero when they cannot produce a strict
# answer, so the caller can distinguish missing/duplicate/malformed.
json_eval() {
    case "$JSON_PARSER" in
        python3|python)
            "$JSON_PARSER" -c "$1" "$3"
            ;;
        node|bun)
            "$JSON_PARSER" -e "const fs=require('fs');const j=JSON.parse(fs.readFileSync(0,'utf8'));$2" "$3"
            ;;
        *)
            echo "No JSON parser available" >&2
            exit 1
            ;;
    esac
}

# Print the release `tag_name` (strict: the field must exist).
JSON_QUERY_TAG_PY='import json,sys;print(json.load(sys.stdin)["tag_name"])'
JSON_QUERY_TAG_JS='console.log(j.tag_name)'

# Select the unique asset whose `name` equals the argument (case-sensitive),
# then print two lines: browser_download_url, and the validated
# `sha256:<64 lowercase hex>` digest (empty when absent). Exit codes:
# 2 = no such asset, 3 = duplicate names, 4 = digest present but malformed,
# 5 = browser_download_url missing/empty/non-string (never prints a bare
# `None`/`undefined` token that could be handed to curl).
JSON_QUERY_ASSET_PY='import json,sys,re
j=json.load(sys.stdin)
m=[a for a in j.get("assets") or [] if a.get("name")==sys.argv[1]]
if len(m)!=1: sys.exit(2 if not m else 3)
a=m[0]
u=a.get("browser_download_url")
if not isinstance(u,str) or not u: sys.exit(5)
d=a.get("digest")
if d is not None:
    x=re.fullmatch(r"sha256:([0-9a-f]{64})",str(d))
    if not x: sys.exit(4)
    print(u);print(x.group(1))
else:
    print(u);print("")'
JSON_QUERY_ASSET_JS='const m=(j.assets||[]).filter(a=>a.name===process.argv[1]);
if(m.length!==1)process.exit(m.length===0?2:3);
const a=m[0];
const u=a.browser_download_url;
if(typeof u!=="string"||u==="")process.exit(5);
if(a.digest!==null&&a.digest!==undefined){const x=/^sha256:([0-9a-f]{64})$/.exec(String(a.digest));if(!x)process.exit(4);console.log(u);console.log(x[1]);}
else{console.log(u);console.log("");}'

# Print the unique SHA256SUMS.txt asset's browser_download_url. Exit codes:
# 2 = no such asset, 3 = duplicate names, 5 = browser_download_url
# missing/empty/non-string.
JSON_QUERY_SUMS_PY='import json,sys
j=json.load(sys.stdin)
m=[a for a in j.get("assets") or [] if a.get("name")=="SHA256SUMS.txt"]
if len(m)!=1: sys.exit(2 if not m else 3)
u=m[0].get("browser_download_url")
if not isinstance(u,str) or not u: sys.exit(5)
print(u)'
JSON_QUERY_SUMS_JS='const m=(j.assets||[]).filter(a=>a.name==="SHA256SUMS.txt");
if(m.length!==1)process.exit(m.length===0?2:3);
const u=m[0].browser_download_url;
if(typeof u!=="string"||u==="")process.exit(5);
console.log(u);'

# SHA-256 of a file via sha256sum, shasum, or openssl; empty on failure.
file_sha256() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" 2>/dev/null | awk '{print $1}'
    elif command -v shasum >/dev/null 2>&1; then
        shasum -a 256 "$1" 2>/dev/null | awk '{print $1}'
    elif command -v openssl >/dev/null 2>&1; then
        openssl dgst -sha256 "$1" 2>/dev/null | sed -E 's/.*=[[:space:]]*//'
    fi
}

# Create a unique temp file inside $INSTALL_DIR so the final `mv -f` stays on
# the same filesystem and is atomic.
make_install_temp() {
    if command -v mktemp >/dev/null 2>&1; then
        mktemp "$INSTALL_DIR/$1.XXXXXX" 2>/dev/null
    else
        printf '%s/%s.tmp.%s\n' "$INSTALL_DIR" "$1" "$$"
    fi
}

# Install via bun
install_via_bun() {
    echo "Installing via bun..."
    if ! has_git; then
        echo "git is required when installing omp-zh from source"
        exit 1
    fi

    TMP_DIR="$(mktemp -d)"
    trap 'rm -rf "$TMP_DIR"' EXIT

    if [ -n "$REF" ]; then
        # A shallow `--branch` clone only works for tags/branches; fall back to
        # a full clone plus checkout for commit refs. Both steps must succeed —
        # a silently wrong checkout would install the wrong revision.
        if ! git clone --depth 1 --branch "$REF" "https://github.com/${REPO}.git" "$TMP_DIR" >/dev/null 2>&1; then
            if ! git clone "https://github.com/${REPO}.git" "$TMP_DIR"; then
                echo "Failed to clone ${REPO} (network or repository unavailable)"
                exit 1
            fi
            if ! (cd "$TMP_DIR" && git checkout "$REF"); then
                echo "Could not find ref ${REF} in ${REPO} (git clone --branch and git checkout both failed)"
                exit 1
            fi
        fi
    else
        if ! git clone --depth 1 "https://github.com/${REPO}.git" "$TMP_DIR"; then
            echo "Failed to clone ${REPO} (network or repository unavailable)"
            exit 1
        fi
    fi

    # Pull LFS files
    if has_git_lfs; then
        if ! (cd "$TMP_DIR" && git lfs pull); then
            echo "Failed to pull LFS files in ${TMP_DIR}"
            exit 1
        fi
    fi

    if [ ! -d "$TMP_DIR/packages/coding-agent" ]; then
        echo "Expected package at ${TMP_DIR}/packages/coding-agent"
        exit 1
    fi

    (cd "$TMP_DIR" && bun install --frozen-lockfile && bun run build:native && bun --cwd=packages/coding-agent run build) || {
        echo "Failed to build omp-zh from source"
        exit 1
    }

    BUILT_BINARY="$TMP_DIR/packages/coding-agent/dist/omp-zh"
    if [ ! -f "$BUILT_BINARY" ]; then
        echo "Build did not produce ${BUILT_BINARY}"
        exit 1
    fi

    # Copy the fresh build to a unique temp sibling of the final binary, verify
    # it can actually start, and only then atomically replace the target so a
    # broken build never clobbers the previous installation.
    mkdir -p "$INSTALL_DIR" || {
        echo "Failed to create ${INSTALL_DIR}"
        exit 1
    }
    TMP_BIN="$(make_install_temp omp-zh)" || {
        echo "Failed to create a temp file in ${INSTALL_DIR}"
        exit 1
    }
    trap 'rm -rf "$TMP_DIR"; rm -f "$TMP_BIN"' EXIT

    if ! cp "$BUILT_BINARY" "$TMP_BIN"; then
        echo "Failed to copy the built binary to ${TMP_BIN}"
        exit 1
    fi
    # The temp file starts 0700 (mktemp); give the installed binary the same
    # 0755 permissions the build produced.
    chmod 755 "$TMP_BIN" || {
        echo "Failed to mark ${TMP_BIN} executable"
        exit 1
    }

    if ! SMOKE_OUTPUT="$("$TMP_BIN" --version 2>&1)"; then
        echo ""
        echo "✗ Verification failed: the freshly built binary at ${TMP_BIN} cannot start:"
        echo "$SMOKE_OUTPUT" | sed 's/^/    /'
        echo "The previous version at ${INSTALL_DIR}/omp-zh was left untouched."
        exit 1
    fi

    if ! mv -f "$TMP_BIN" "${INSTALL_DIR}/omp-zh"; then
        echo "✗ Failed to install the verified binary to ${INSTALL_DIR}/omp-zh; previous version left in place"
        exit 1
    fi

    echo ""
    echo "✓ Installed omp-zh from source to ${INSTALL_DIR}/omp-zh"
    echo "Run 'omp-zh' to get started!"
}

# Install binary from GitHub releases
install_binary() {
    # Detect platform
    OS="$(uname -s)"
    ARCH="$(host_arch)"

    case "$OS" in
        Linux)  PLATFORM="linux" ;;
        Darwin) PLATFORM="darwin" ;;
        *)      echo "Unsupported OS: $OS"; exit 1 ;;
    esac

    case "$ARCH" in
        x64|arm64) ;;
        *)         echo "Unsupported architecture: $ARCH"; exit 1 ;;
    esac

    if [ "$PLATFORM" = "linux" ]; then
        if [ -f /etc/alpine-release ] || { command -v ldd >/dev/null 2>&1 && ldd --version 2>&1 | grep -qi musl; }; then
            PLATFORM="linux-musl"
        fi
    fi

    BINARY="omp-zh-${PLATFORM}-${ARCH}"
    require_json_parser
    # Get release tag. The tag must exist; otherwise we stop here instead of
    # guessing at a download URL.
    if [ -n "$REF" ]; then
        echo "Fetching release $REF..."
        if ! RELEASE_JSON=$(curl -fsSL --connect-timeout 10 --max-time 60 "https://api.github.com/repos/${REPO}/releases/tags/${REF}"); then
            echo "Release tag not found: $REF"
            echo "For branch/commit installs, use --source with --ref."
            exit 1
        fi
    else
        echo "Fetching latest release..."
        if ! RELEASE_JSON=$(curl -fsSL --connect-timeout 10 --max-time 60 "https://api.github.com/repos/${REPO}/releases/latest"); then
            echo "Failed to fetch release metadata from GitHub API"
            exit 1
        fi
    fi

    LATEST="$(printf '%s' "$RELEASE_JSON" | json_eval "$JSON_QUERY_TAG_PY" "$JSON_QUERY_TAG_JS")" || {
        echo "Failed to read the release tag from GitHub release metadata"
        exit 1
    }
    if [ -z "$LATEST" ]; then
        echo "Failed to fetch release tag"
        exit 1
    fi
    echo "Using version: $LATEST"

    # Select the binary asset strictly by name: exactly one asset whose
    # `name` field equals the target basename (case-sensitive).
    ASSET_QUERY_RC=0
    ASSET_LINES="$(printf '%s' "$RELEASE_JSON" | json_eval "$JSON_QUERY_ASSET_PY" "$JSON_QUERY_ASSET_JS" "$BINARY")" || ASSET_QUERY_RC=$?
    if [ "$ASSET_QUERY_RC" -ne 0 ]; then
        case "$ASSET_QUERY_RC" in
            2) echo "Release ${LATEST} contains no asset named ${BINARY}" ;;
            3) echo "Release ${LATEST} contains more than one asset named ${BINARY}" ;;
            4) echo "Release asset ${BINARY} carries an invalid digest (expected exactly 'sha256:<64 lowercase hex>')" ;;
            5) echo "Release asset ${BINARY} has no browser_download_url" ;;
            *) echo "Failed to parse release metadata for ${BINARY}" ;;
        esac
        exit 1
    fi
    BINARY_URL="$(printf '%s\n' "$ASSET_LINES" | sed -n '1p')"
    EXPECTED="$(printf '%s\n' "$ASSET_LINES" | sed -n '2p')"
    if [ -z "$BINARY_URL" ]; then
        echo "Release asset ${BINARY} has no browser_download_url"
        exit 1
    fi

    # Expected hash: prefer the asset's strict `sha256:<64 hex>` digest. When
    # the digest is absent, download the unique SHA256SUMS.txt manifest and
    # accept only one strictly formatted `<64 hex>  <basename>` line.
    MANIFEST_URL=""
    if [ -z "$EXPECTED" ]; then
        SUMS_RC=0
        SUMS_URL="$(printf '%s' "$RELEASE_JSON" | json_eval "$JSON_QUERY_SUMS_PY" "$JSON_QUERY_SUMS_JS")" || SUMS_RC=$?
        if [ "$SUMS_RC" -eq 2 ]; then
            echo "Release ${LATEST} has no SHA256SUMS.txt asset to verify ${BINARY}"
            exit 1
        elif [ "$SUMS_RC" -eq 3 ]; then
            echo "Release ${LATEST} carries more than one SHA256SUMS.txt asset"
            exit 1
        elif [ "$SUMS_RC" -eq 5 ]; then
            echo "SHA256SUMS.txt asset has no browser_download_url"
            exit 1
        elif [ "$SUMS_RC" -ne 0 ]; then
            echo "Failed to read SHA256SUMS.txt metadata for release ${LATEST}"
            exit 1
        fi
        if [ -z "$SUMS_URL" ]; then
            echo "SHA256SUMS.txt asset has no browser_download_url"
            exit 1
        fi
        MANIFEST_URL="$SUMS_URL"
    fi

    # Download the binary into a unique temp sibling of the final target so the
    # publish step is an atomic same-directory rename.
    mkdir -p "$INSTALL_DIR" || {
        echo "Failed to create ${INSTALL_DIR}"
        exit 1
    }
    TMP_BIN=""
    MANIFEST_TMP=""
    trap 'rm -f "$TMP_BIN" "$MANIFEST_TMP"' EXIT

    TMP_BIN="$(make_install_temp omp-zh)" || {
        echo "Failed to create a temp file in ${INSTALL_DIR}"
        exit 1
    }

    echo "Downloading ${BINARY}..."
    if ! curl -fsSL --connect-timeout 10 --speed-limit 1024 --speed-time 30 "$BINARY_URL" -o "$TMP_BIN"; then
        echo "Failed to download ${BINARY_URL}"
        exit 1
    fi

    # Mark the temp binary executable so the hash check and smoke test below
    # can run it, and so the final rename keeps a usable 0755 file. `chmod +x`
    # alone would leave mktemp's 0700 in place (owner-only read); 755 keeps the
    # installed binary world-readable on shared machines.
    chmod 755 "$TMP_BIN" || {
        echo "Failed to mark ${TMP_BIN} executable"
        exit 1
    }

    if [ -n "$MANIFEST_URL" ]; then
        MANIFEST_TMP="$(make_install_temp omp-zh-sums)" || {
            echo "Failed to create a temp file in ${INSTALL_DIR}"
            exit 1
        }
        if ! curl -fsSL --connect-timeout 10 --max-time 60 "$MANIFEST_URL" -o "$MANIFEST_TMP"; then
            echo "Failed to download checksum manifest ${MANIFEST_URL}"
            exit 1
        fi
        STRICT_COUNT="$(grep -Ec "^[0-9a-f]{64}  ${BINARY}\$" "$MANIFEST_TMP" || true)"
        if [ "$STRICT_COUNT" -eq 1 ]; then
            EXPECTED="$(grep -E "^[0-9a-f]{64}  ${BINARY}\$" "$MANIFEST_TMP" | cut -d' ' -f1)"
        elif [ "$STRICT_COUNT" -gt 1 ]; then
            echo "Checksum manifest ${MANIFEST_URL} lists ${BINARY} more than once"
            exit 1
        elif grep -Fq "$BINARY" "$MANIFEST_TMP"; then
            echo "Checksum manifest ${MANIFEST_URL} has no strictly formatted entry for ${BINARY} (expected '<64 lowercase hex>  ${BINARY}')"
            exit 1
        else
            echo "Checksum manifest ${MANIFEST_URL} has no entry for ${BINARY}"
            exit 1
        fi
    fi

    # Verify the downloaded bytes against the expected hash (case-normalized).
    ACTUAL="$(file_sha256 "$TMP_BIN")"
    if ! printf '%s' "$ACTUAL" | grep -Eq '^[0-9a-fA-F]{64}$'; then
        echo "Could not compute a valid SHA-256 for ${TMP_BIN} (need sha256sum, shasum, or openssl)"
        exit 1
    fi
    EXPECTED_LOWER="$(printf '%s' "$EXPECTED" | tr 'A-F' 'a-f')"
    ACTUAL_LOWER="$(printf '%s' "$ACTUAL" | tr 'A-F' 'a-f')"
    if [ "$ACTUAL_LOWER" != "$EXPECTED_LOWER" ]; then
        echo "SHA-256 mismatch for downloaded ${BINARY}:"
        echo "  expected: ${EXPECTED_LOWER}"
        echo "  actual:   ${ACTUAL_LOWER}"
        echo "The previous version at ${INSTALL_DIR}/omp-zh was left untouched."
        exit 1
    fi

    # Smoke the temp binary before touching the target. Bun's musl-target
    # binaries link libstdc++/libgcc dynamically, which stock Alpine/musl
    # systems do not ship, so the download can succeed while the binary exits
    # 127 with relocation errors. Never claim success for a binary that cannot
    # run, and never replace the old version with one that cannot start.
    if ! SMOKE_OUTPUT="$("$TMP_BIN" --version 2>&1)"; then
        echo ""
        echo "✗ Verification failed: the downloaded binary at ${TMP_BIN} cannot start:"
        echo "$SMOKE_OUTPUT" | sed 's/^/    /'
        echo "The previous version at ${INSTALL_DIR}/omp-zh was left untouched."
        if [ "$PLATFORM" = "linux-musl" ]; then
            echo ""
            echo "The musl build links libstdc++/libgcc dynamically. Install them, then re-run the installer:"
            if command -v apk >/dev/null 2>&1; then
                echo "    apk add libstdc++ libgcc"
            else
                echo "    (install the libstdc++ and libgcc runtime packages for your distro)"
            fi
        fi
        exit 1
    fi

    # All checks passed: atomically replace the old binary.
    if ! mv -f "$TMP_BIN" "${INSTALL_DIR}/omp-zh"; then
        echo "✗ Failed to install the verified binary to ${INSTALL_DIR}/omp-zh; previous version left in place"
        exit 1
    fi

    echo ""
    echo "✓ Installed omp-zh ${LATEST} to ${INSTALL_DIR}/omp-zh"

    # Check if in PATH
    case ":$PATH:" in
        *":$INSTALL_DIR:"*) echo "Run 'omp-zh' to get started!" ;;
        *) echo "Add ${INSTALL_DIR} to your PATH, then run 'omp-zh'" ;;
    esac
}

# Main logic
case "$MODE" in
    source)
        if ! has_bun; then
            install_bun
        fi
        require_bun_version
        if ! bun_arch_matches_host; then
            echo "Error: bun reports architecture '$(bun_arch)' but this host is '$(host_arch)'."
            echo "Installing from source with this bun would produce a mismatched binary"
            echo "(e.g. x86_64 under Rosetta on Apple Silicon), causing slow startup and AVX warnings."
            echo "Install a native bun for your architecture, or re-run without --source to fetch the prebuilt $(host_arch) binary."
            exit 1
        fi
        install_via_bun
        ;;
    binary)
        install_binary
        ;;
    *)
        # GitHub binaries are the canonical fork distribution until a fork-owned
        # npm package is configured. Use --source explicitly for a checkout install.
        install_binary
        ;;
esac
