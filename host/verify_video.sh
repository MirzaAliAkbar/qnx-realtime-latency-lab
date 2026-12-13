#!/usr/bin/env bash
# Verify the freshly rendered demo video: audio stream present, duration, and
# visibly changing on-screen numbers in the dashboard scene.
set -u
V="${1:-/home/ali/qnx-hackathon/demo.mp4}"
echo "=== file ==="
ls -la "$V"
echo
echo "=== streams (expect 1 video + 1 audio) ==="
ffprobe -v error -show_entries stream=index,codec_type,codec_name,width,height,sample_rate,channels -of default=noprint_wrappers=1 "$V"
echo
echo "=== duration ==="
ffprobe -v error -show_entries format=duration,size,bit_rate -of default=noprint_wrappers=1 "$V"
echo
echo "=== OCR of dashboard scene (t=50,60,70,80,90) — numbers must DIFFER ==="
rm -rf /tmp/opencode/vfy && mkdir -p /tmp/opencode/vfy
for t in 50 60 70 80 90; do
  ffmpeg -v error -ss $t -i "$V" -frames:v 1 /tmp/opencode/vfy/f$t.png -y
  echo "----- t=$t -----"
  tesseract /tmp/opencode/vfy/f$t.png - 2>/dev/null | grep -iE "scheduling|interrupt|message|priority|cross|APS|P50|P99|round" | head -8
done
