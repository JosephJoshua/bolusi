#!/bin/bash
# seed-q.sh <queue> <step> [KEY=VAL ...] : run one step on a seed-serve.sh device and wait for it.
# Prints the step's QA_ log lines, then OK or the error. "seed-q.sh <queue> stop" ends the device.
Q=$1; D=~/qa-seed-queue-$Q; [ -d $D ] || { echo "no queue $Q"; exit 1; }
if [ "$2" = stop ]; then touch $D/stop; echo stopping; exit 0; fi
n=$(date +%s%N); L=~/qa-seed-$Q.log; from=$(wc -l < $L)
python3 -c 'import json,sys; d={"QA_STEP":sys.argv[1]}; d.update(a.split("=",1) for a in sys.argv[2:]); print(json.dumps(d))' "${@:2}" > $D/$n.tmp
mv $D/$n.tmp $D/$n.json
for i in $(seq 1 600); do [ -e $D/$n.ok ] || [ -e $D/$n.err ] && break; sleep 1; done
tail -n +$((from+1)) $L | grep -aoE "QA_[A-Z]+ .*" | cut -c1-300
if [ -e $D/$n.ok ]; then echo OK; rm -f $D/$n.ok; else echo "ERR $(cat $D/$n.err 2>/dev/null || echo timeout)"; rm -f $D/$n.err; exit 1; fi
