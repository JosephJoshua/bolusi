#!/bin/bash
# keys.sh <pad testID> <digits> : tap a PIN pad by its key testIDs (<pad>.key.N), e.g. keys.sh approval-ask-pad 482915
source ~/qa-helpers/env.sh >/dev/null
python3 - "$1" "$2" <<'PY'
import subprocess,sys,re,xml.etree.ElementTree as ET
subprocess.run(['adb','shell','uiautomator','dump','/sdcard/k.xml'],capture_output=True)
x=subprocess.run(['adb','exec-out','cat','/sdcard/k.xml'],capture_output=True,text=True).stdout
pos={}
for n in ET.fromstring(x).iter('node'):
    r=n.get('resource-id') or ''
    m=re.match(re.escape(sys.argv[1])+r'\.key\.(\d)$',r)
    if m:
        b=[int(v) for v in re.findall(r'\d+',n.get('bounds'))]; pos[m.group(1)]=((b[0]+b[2])//2,(b[1]+min(b[3],b[1]+120))//2+30)
import time
for d in sys.argv[2]:
    if d not in pos: print('NOKEY',d); sys.exit(1)
    subprocess.run(['adb','shell','input','tap',str(pos[d][0]),str(pos[d][1])]); time.sleep(0.35)
print('keys ok')
PY
