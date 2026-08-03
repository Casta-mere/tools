#!/bin/bash
# Sync an Android emulator's clock to real time.
#
# Why: quickboot snapshots restore the guest clock from when the snapshot was
# saved, and the emulator may not resync for a long while. FeedMe POS validates
# device time against the backend at boot and refuses to start
# ("This Device has incorrect time").
#
# Production emulator images (e.g. Pixel_Tablet Play image) refuse `adb root`,
# and the adb shell uid lacks SUGGEST_MANUAL_TIME_AND_ZONE, so the clock cannot
# be set directly. Forcing an NTP refresh is the only in-place fix — and it
# works in ~2s without restarting the emulator.
#
# Usage:
#   ./fix-time.sh                # single connected device
#   ./fix-time.sh -s emulator-5556
#
# Fallback if this fails (e.g. no network in guest): cold-boot the AVD:
#   emulator -avd <name> -no-snapshot

set -euo pipefail

ADB=(adb)
if [ "${1:-}" = "-s" ] && [ -n "${2:-}" ]; then
  ADB=(adb -s "$2")
fi

echo "Host time:    $(date '+%a %d-%m-%Y %H:%M:%S %Z')"
echo "Device time:  $("${ADB[@]}" shell date | tr -d '\r')"

"${ADB[@]}" shell cmd time_detector set_auto_detection_enabled true
refreshed=$("${ADB[@]}" shell cmd network_time_update_service force_refresh | tr -d '\r')
echo "NTP force_refresh: $refreshed"
sleep 1

device_epoch=$("${ADB[@]}" shell date +%s | tr -d '\r')
host_epoch=$(date +%s)
drift=$(( device_epoch - host_epoch ))
[ "$drift" -lt 0 ] && drift=$(( -drift ))

echo "Device time now: $("${ADB[@]}" shell date | tr -d '\r')"
if [ "$drift" -le 120 ]; then
  echo "OK: device clock within ${drift}s of host."
else
  echo "WARN: device clock still ${drift}s off host." >&2
  echo "Fallbacks:" >&2
  echo "  - retry once guest network is up: ${ADB[*]} shell cmd network_time_update_service force_refresh" >&2
  echo "  - cold boot the AVD: emulator -avd <name> -no-snapshot" >&2
  exit 1
fi
