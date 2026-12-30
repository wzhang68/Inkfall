#!/bin/sh
# Stands in for native/build/mdv-dictation: no microphone or permissions needed.
echo '{"type":"listening","onDevice":true}'
echo '{"type":"level","value":0.7}'
echo '{"type":"partial","text":"嗯，今天用Markdown写"}'
while read -r line; do
  [ "$line" = stop ] && echo '{"type":"final","text":"嗯，今天用Markdown写笔记。"}' && exit 0
  exit 0
done
