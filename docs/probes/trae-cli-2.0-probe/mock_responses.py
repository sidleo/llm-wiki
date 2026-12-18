#!/usr/bin/env python3
"""Local mock OpenAI Responses API for Trae CLI verification. Captures every request body."""
import json, os, time, itertools
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BASE = '/tmp/trae-probe/mock'
os.makedirs(BASE, exist_ok=True)
counter = itertools.count(1)

def mode():
    try:
        return open('/tmp/trae-probe/mock-mode.txt').read().strip()
    except Exception:
        return 'text'

def sse(events):
    out = []
    for ev in events:
        out.append('event: %s\ndata: %s\n\n' % (ev['type'], json.dumps(ev, ensure_ascii=False)))
    return ''.join(out).encode('utf-8')

class H(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a):
        pass
    def _send(self, code, body, ctype='application/json'):
        if isinstance(body, str): body = body.encode()
        self.send_response(code)
        self.send_header('content-type', ctype)
        self.send_header('content-length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        if self.path.endswith('/models'):
            self._send(200, json.dumps({'object':'list','data':[{'id':'mock-model','object':'model','created':0,'owned_by':'mock'}]}))
        else:
            self._send(404, json.dumps({'error':'not found'}))
    def do_POST(self):
        n = int(self.headers.get('content-length') or 0)
        raw = self.rfile.read(n) if n else b''
        idx = next(counter)
        open(f'{BASE}/req-{idx:03d}.json', 'wb').write(raw)
        try: req = json.loads(raw or b'{}')
        except Exception: req = {}
        open(f'{BASE}/req-{idx:03d}.meta.json','w').write(json.dumps({'path':self.path,'headers':dict(self.headers)}))
        m = mode()
        resp_id = 'resp_mock_%d' % idx
        msg_id = 'msg_mock_%d' % idx
        created = int(time.time())
        # Detect whether this turn follows a tool output.
        items = req.get('input') or []
        has_tool_output = any(isinstance(it, dict) and (it.get('type') == 'function_call_output' or it.get('type') == 'custom_tool_call_output') for it in items)
        tool_name = None
        tool_args = '{}'
        if m.startswith('call:') and not has_tool_output:
            parts = m.split(':', 2)
            tool_name = parts[1]
            tool_args = parts[2] if len(parts) > 2 else '{}'
        if tool_name:
            call_id = 'call_mock_%d' % idx
            out_items = [{'type':'function_call','id':'fc_%d' % idx,'call_id':call_id,'name':tool_name,'arguments':tool_args,'status':'completed'}]
            output_text = None
        else:
            output_text = 'MOCK_RESPONSE_OK_%d' % idx
            out_items = [{'type':'message','id':msg_id,'role':'assistant','status':'completed','content':[{'type':'output_text','text':output_text,'annotations':[]}]}]
        resp_obj = {
            'id': resp_id, 'object':'response', 'created_at': created, 'status':'completed',
            'error': None, 'incomplete_details': None, 'instructions': req.get('instructions'),
            'max_output_tokens': None, 'model': req.get('model') or 'mock-model', 'output': out_items,
            'parallel_tool_calls': True, 'previous_response_id': req.get('previous_response_id'),
            'reasoning': {'effort': None, 'summary': None}, 'store': False, 'temperature': 1.0,
            'text': {'format': {'type':'text'}}, 'tool_choice': req.get('tool_choice') or 'auto',
            'tools': req.get('tools') or [], 'top_p': 1.0, 'truncation': 'disabled',
            'usage': {'input_tokens': 100, 'input_tokens_details': {'cached_tokens': 0}, 'output_tokens': 10, 'output_tokens_details': {'reasoning_tokens': 0}, 'total_tokens': 110},
            'user': None, 'metadata': {},
        }
        if not req.get('stream'):
            self._send(200, json.dumps(resp_obj))
            return
        events = []
        events.append({'type':'response.created','response':{**resp_obj,'status':'in_progress','output':[]}})
        events.append({'type':'response.in_progress','response':{**resp_obj,'status':'in_progress','output':[]}})
        if tool_name:
            item = out_items[0]
            events.append({'type':'response.output_item.added','output_index':0,'item':{**item,'arguments':'','status':'in_progress'}})
            events.append({'type':'response.function_call_arguments.delta','item_id':item['id'],'output_index':0,'delta':tool_args})
            events.append({'type':'response.function_call_arguments.done','item_id':item['id'],'output_index':0,'name':tool_name,'arguments':tool_args})
            events.append({'type':'response.output_item.done','output_index':0,'item':item})
        else:
            item = {'type':'message','id':msg_id,'role':'assistant','status':'in_progress','content':[]}
            events.append({'type':'response.output_item.added','output_index':0,'item':item})
            events.append({'type':'response.content_part.added','item_id':msg_id,'output_index':0,'content_index':0,'part':{'type':'output_text','text':'','annotations':[]}})
            events.append({'type':'response.output_text.delta','item_id':msg_id,'output_index':0,'content_index':0,'delta':output_text})
            events.append({'type':'response.output_text.done','item_id':msg_id,'output_index':0,'content_index':0,'text':output_text})
            events.append({'type':'response.content_part.done','item_id':msg_id,'output_index':0,'content_index':0,'part':{'type':'output_text','text':output_text,'annotations':[]}})
            events.append({'type':'response.output_item.done','output_index':0,'item':out_items[0]})
        events.append({'type':'response.completed','response':resp_obj})
        body = sse(events)
        self.send_response(200)
        self.send_header('content-type','text/event-stream')
        self.send_header('cache-control','no-cache')
        self.send_header('connection','close')
        self.end_headers()
        self.wfile.write(body)
        self.wfile.flush()
        self.close_connection = True

if __name__ == '__main__':
    srv = ThreadingHTTPServer(('127.0.0.1', 8799), H)
    print('mock listening 127.0.0.1:8799', flush=True)
    srv.serve_forever()
