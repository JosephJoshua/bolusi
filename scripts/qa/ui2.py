#!/usr/bin/env python3
# ui2.py dump [regex] | tapid <testID or part> [n] | bounds <testID or part> : uiautomator dump with bounds (px) and testIDs
import subprocess, sys, re, xml.etree.ElementTree as ET
def dump():
    subprocess.run(['adb','shell','uiautomator','dump','/sdcard/u2.xml'],capture_output=True)
    x=subprocess.run(['adb','exec-out','cat','/sdcard/u2.xml'],capture_output=True,text=True).stdout
    out=[]
    for n in ET.fromstring(x).iter('node'):
        t=(n.get('text') or '').strip(); d=(n.get('content-desc') or '').strip(); r=n.get('resource-id') or ''
        b=[int(v) for v in re.findall(r'\d+',n.get('bounds'))]
        if t or d or r or n.get('clickable')=='true':
            out.append(dict(t=t,d=d,r=r,b=b,c=n.get('class','').split('.')[-1],cl=n.get('clickable'),f=n.get('focused')))
    return out
a=sys.argv[1:]; ns=dump()
if a[0]=='dump':
    for n in ns:
        line=f"{n['b']} {n['c']} cl={n['cl']} f={n['f']} id={n['r']} | {n['t']!r} {n['d']!r}"
        if len(a)<2 or re.search(a[1],line): print(line[:220])
elif a[0] in('tapid','bounds'):
    m=[n for n in ns if n['r']==a[1]] or [n for n in ns if a[1] in n['r']]
    i=int(a[2]) if len(a)>2 else 0
    if not m: print('NOTFOUND',a[1]); sys.exit(1)
    b=m[i]['b']; x,y=(b[0]+b[2])//2,(b[1]+b[3])//2
    if a[0]=='tapid': subprocess.run(['adb','shell','input','tap',str(x),str(y)]); print('tapped',x,y,m[i]['r'],b)
    else: print(b)
