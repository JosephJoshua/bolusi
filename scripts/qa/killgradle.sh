#!/bin/bash
# kill leaked gradle workers/daemons and kotlin daemons owned by this user (by pid scan, never pkill -f)
for d in /proc/[0-9]*; do
  p=${d#/proc/}; [ "$(stat -c %U $d 2>/dev/null)" = "$USER" ] || continue
  c=$(tr "\0" " " < $d/cmdline 2>/dev/null)
  case "$c" in *GradleWorkerMain*|*GradleDaemon*|*KotlinCompileDaemon*|*gradle-worker*|*GradleWrapperMain*) kill -9 $p 2>/dev/null && n=$((n+1));; esac
done
echo "killed ${n:-0}"
