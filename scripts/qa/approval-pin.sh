#!/bin/bash
# approval-pin.sh [PIN] : set the owner's approval PIN once on a fresh lane (Pengaturan > PIN persetujuan:
# account password, then the PIN twice), so later owner decisions ask for it instead of stopping on
# "Belum ada PIN persetujuan". Needs the owner signed in on a tab screen. Default PIN 482915.
# Prints "APPROVAL_PIN set" or "APPROVAL_PIN already set" (then the screen asks for the current PIN).
source ~/qa-helpers/env.sh >/dev/null
PIN=${1:-482915}; PASSWORD=${QA_PASSWORD:-harness-otp-password-201b}
bash $H/t.sh ui.avatarButton 0 2 >/dev/null
bash $H/t.sh shell-open-settings 0 3 >/dev/null
bash $H/t.sh settings-approval-pin 0 3 >/dev/null || { echo "APPROVAL_PIN: no settings entry"; exit 1; }
adb exec-out screencap -p > /tmp/qa-x.png
if python3 $H/ui2.py dump approval-setup-proof-current | grep -q proof-current; then
  echo "APPROVAL_PIN already set"; bash $H/t.sh approval-setup-screen.back 0 2 >/dev/null
  bash $H/t.sh settings-screen.back 0 2 >/dev/null; exit 0
fi
bash $H/fill.sh "Kata sandi akun" "$PASSWORD"
bash $H/t.sh approval-setup-password-next 0 5 >/dev/null
bash $H/keys.sh approval-setup-pad $PIN >/dev/null; sleep 3
bash $H/keys.sh approval-setup-pad $PIN >/dev/null; sleep 8
bash $H/t.sh approval-setup-finish 0 3 >/dev/null 2>&1   # only on versions that end with a button
adb exec-out screencap -p > /tmp/qa-x.png
if python3 $H/ui2.py dump "approval-setup-pad|approval-setup-password" | grep -q approval-setup; then
  echo "APPROVAL_PIN: setup did not finish"; python3 $H/ui2.py dump "approval|error" | cut -c1-160; exit 1
fi
bash $H/t.sh settings-screen.back 0 2 >/dev/null
echo "APPROVAL_PIN set ($PIN)"
