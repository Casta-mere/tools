---
allowed-tools: Bash(bash:*), Bash(adb:*)
description: Sync the Android emulator clock to real time (fixes stale quickboot-snapshot clock that blocks POS boot)
---

## Your task

The user invoked `/emulator-time` with the following arguments: $ARGUMENTS

Sync the Android emulator's clock to real time using `{{REPO_ROOT}}/emulator/fix-time.sh`.

### Command

```bash
bash {{REPO_ROOT}}/emulator/fix-time.sh
bash {{REPO_ROOT}}/emulator/fix-time.sh -s <serial>
```

### Behavior

1. If `$ARGUMENTS` contains a device serial (e.g. `emulator-5556`), pass it with `-s <serial>`. Otherwise run without arguments.
2. If the script fails because multiple devices are connected, run `adb devices` and pick the emulator (serial starts with `emulator-`), or ask the user if several emulators are running.
3. On success, report the before/after device time from the script output.
4. If the script warns the clock is still off, the guest likely has no network — suggest cold-booting the AVD: `emulator -avd <name> -no-snapshot`.
5. If FeedMe POS is currently showing the "This Device has incorrect time" error screen, tell the user to tap **Restart POS** after the sync (the app only re-checks time on restart).

### Notes

- Root cause: quickboot snapshots restore the guest clock from when the snapshot was saved; POS validates device time against the backend at boot.
- Production emulator images refuse `adb root` and shell lacks `SUGGEST_MANUAL_TIME_AND_ZONE`, so the clock cannot be set directly — the script forces an NTP refresh instead, which works in ~2s without restarting the emulator.
