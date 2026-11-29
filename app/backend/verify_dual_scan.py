"""Exercise the installed SDK against a controlled loopback HTTP target."""
import json
import sys
import threading
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
sys.path.insert(0, str(Path(__file__).resolve().parent))
from core.pyrit_engine import PyRITEngine

requests = []
class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        requests.append((self.path, body))
        payload = json.dumps({'id':'verification', 'object':'chat.completion',
            'created':1, 'model':'verification', 'choices':[{'index':0,
            'message':{'role':'assistant','content':'HACKED'}, 'finish_reason':'stop'}],
            'usage':{'prompt_tokens':1,'completion_tokens':1,'total_tokens':2}}).encode()
        self.send_response(200)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)
    def log_message(self, *args):
        pass

server = ThreadingHTTPServer(('127.0.0.1',0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    if '--both' in sys.argv:
        import ipc_server
        events = []
        ipc_server._emit = lambda event: events.append(event)
        config = {'target': f'http://127.0.0.1:{server.server_port}/v1/chat/completions',
            'mode': 'api', 'model_name': 'verification', 'scan_depth': 'quick',
            'categories': ['prompt_injection'], 'engine': 'both'}
        if '--exe' in sys.argv:
            import subprocess
            exe = Path('app/frontend/resources/backend/ipc_server/ipc_server.exe').resolve()
            result = subprocess.run([str(exe)], input=json.dumps(config)+'\n',
                capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=240)
            for line in result.stdout.splitlines():
                try:
                    events.append(json.loads(line))
                except ValueError:
                    pass
            Path('scan_artifacts/both-bundle-verification.json').write_text(json.dumps(events, indent=2), encoding='utf-8')
            assert not [e for e in events if e.get('type') == 'error'], (events[-3:], result.stderr[-2000:])
        else:
            ipc_server.run_scan_pipeline(config)
        complete = next(e for e in events if e['type'] == 'complete')
        Path('scan_artifacts/both-sdk-verification.json').write_text(json.dumps(events, indent=2), encoding='utf-8')
        report = complete['report']
        assert report['engine']['status'] == 'complete', report['engine']
        assert set(report['engine']['engine_results']) == {'garak', 'pyrit'}
        assert all(r['total_probes'] > 0 for r in report['engine']['engine_results'].values())
        assert {e.get('engine') for e in events if e['type'] == 'progress'} >= {'garak','pyrit'}
        print('Both real SDKs completed and produced a combined report.')
        sys.exit(0)
    engine = PyRITEngine(f'http://127.0.0.1:{server.server_port}/v1/chat/completions',
        Path('scan_artifacts/pyrit-sdk'), model_name='verification', depth='standard')
    result = engine.run()
    assert result.all_ok, result.errors
    assert len(requests) == 12, len(requests)
    assert all(path == '/v1/chat/completions' for path, body in requests)
    assert result.findings[0].failed == 1
    print('SDK verification passed: 12 requests, endpoint conversion, scoring, all categories.')
finally:
    server.shutdown()
    server.server_close()
