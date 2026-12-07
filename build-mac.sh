#!/usr/bin/env bash
set -euo pipefail

# One-click macOS build script for Antigravity CLI Desktop Manager
# Requires: Xcode Command Line Tools + Rust toolchain (rustup)

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

echo "==> Checking Rust toolchain..."
command -v cargo >/dev/null 2>&1 || { echo "Error: cargo not found. Install from https://rustup.rs"; exit 1; }

if command -v npx >/dev/null 2>&1; then
  echo "==> Building macOS .app & .dmg via Tauri CLI..."
  npx --yes @tauri-apps/cli@2 build
  echo "==> Done! Check src-tauri/target/release/bundle/macos/ and dmg/"
else
  echo "==> npx not found, building standalone binary via cargo..."
  cargo build --release --manifest-path src-tauri/Cargo.toml
  echo "==> Done! Binary at src-tauri/target/release/agy-desktop-manager"
fi
