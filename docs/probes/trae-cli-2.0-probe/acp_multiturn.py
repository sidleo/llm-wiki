#!/usr/bin/env python3
import json, os, select, subprocess, sys, time
cwd='/tmp/trae-probe/work'
proc=subprocess.Popen(['traecli','acp','serve'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=cwd, env=dict(os.environ), text=False)
log=open('/tmp/trae-probe/acp-multiturn.log','w')
def send(obj):
    proc.stdin.write((json.dumps(obj)+'\n').encode()); proc.stdin.flush()
def wait_for_id(want, timeout=60):
    end=time.time()+timeout
    buf=b''
    while time.time()<end:
        r,_,_=select.select([proc.stdout,proc.stderr],[],[],0.2)
        for fd in r:
            line=fd.readline()
            if not line: return None
            txt=line.decode('utf-8','replace').rstrip()
            log.write(('OUT ' if fd is proc.stdout else 'ERR ')+txt+'\n'); log.flush()
            if fd is proc.stdout:
                try: d=json.loads(txt)
                except Exception: continue
                if d.get('id')==want: return d
    return None
send({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1,"clientCapabilities":{"fs":{"readTextFile":True,"writeTextFile":True},"terminal":False}}})
r=wait_for_id(1,10); print('init', bool(r))
send({"jsonrpc":"2.0","id":2,"method":"session/new","params":{"cwd":cwd,"mcpServers":[]}})
r=wait_for_id(2,30); print('session/new', json.dumps(r)[:300] if r else text if False else 'NONE')
sid=(r or {}).get('result',{}).get('sessionId')
if not sid: sys.exit('no session')
def prompt(i, text):
    send({"jsonrpc":"2.0","id":i,"method":"session/prompt","params":{"sessionId":sid,"prompt":[{"type":"text","text":text}]}})
    t0=time.time(); r=wait_for_id(i,60); print('prompt',i,'elapsed',round(time.time()-t0,1), json.dumps(r)[:400])
prompt(3,'First turn: say OK.')
print('MARKER_INSERT')
# add a rule file that did not exist when SessionStart ran
open('/tmp/trae-probe/demo-bundle/tables/APPEND_SYSTEM_PROMPT.md','w').write('# Trae 探针规则\n\nTRAE_WIKI_RULE_REFRESH_20261217\n')
prompt(4,'Second turn: say OK.')
try: proc.stdin.close()
except Exception: pass
time.sleep(0.5); proc.terminate()
try: proc.wait(timeout=4)
except Exception: proc.kill()
log.close()
