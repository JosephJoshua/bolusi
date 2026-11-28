#!/usr/bin/env python3
# ui.py dump | tap <text-substring> [n] | find <substr>
import subprocess, sys, re, xml.etree.ElementTree as ET
def dump():
    subprocess.run(['adb','shell','uiautomator','dump','/sdcard/u.xml'],capture_output=True)
    x=subprocess.run(['adb','exec-out','cat','/sdcard/u.xml'],capture_output=True,text=True).stdout
    nodes=[]
    for n in ET.fromstring(x).iter('node'):
        t=(n.get('text') or '').strip(); d=(n.get('content-desc') or '').strip()
        b=[int(v) for v in re.findall(r'\d+',n.get('bounds'))]
        cx,cy=(b[0]+b[2])//2,(b[1]+b[3])//2
        if t or d or n.get('clickable')=='true' or n.get('class','').endswith('EditText'):
            nodes.append((t,d,cx,cy,n.get('class','').split('.')[-1],n.get('clickable'),n.get('enabled')))
    return nodes
a=sys.argv[1:]
ns=dump()
if a[0]=='dump':
    for t,d,x,y,c,cl,en in ns: print(f'{x},{y} {c} cl={cl} en={en} | {t!r} {d!r}')
elif a[0]=='tap':
    m=[n for n in ns if a[1].lower() in (n[0]+' '+n[1]).lower()]
    i=int(a[2]) if len(a)>2 else 0
    if not m: print('NOTFOUND',a[1]); sys.exit(1)
    t,d,x,y=m[i][:4]; subprocess.run(['adb','shell','input','tap',str(x),str(y)]); print('tapped',x,y,t or d)
