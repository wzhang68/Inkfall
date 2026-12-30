#!/bin/sh
# Builds the speech helper. The embedded Info.plist carries the permission texts.
set -e
cd "$(dirname "$0")"
mkdir -p build
swiftc -O -swift-version 5 -target arm64-apple-macos13.0 dictation.swift -o build/mdv-dictation \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker Info.plist
codesign --force --sign - --identifier io.github.wzhang68.inkfall.dictation build/mdv-dictation
