"""Full Scan shares weights while retaining a context per concurrent request."""
from unittest.mock import MagicMock

import pytest
from core import local_model_server as runtime


@pytest.mark.parametrize('slots', [1, 2])
def test_server_launch_preserves_context_per_slot(tmp_path, monkeypatch, slots):
    model = tmp_path / 'model.gguf'
    model.write_bytes(b'fixture')
    monkeypatch.setattr(runtime, 'detect_gpu', lambda: {'available': False})
    monkeypatch.setattr(runtime, '_ensure_server_binary', lambda **kw: tmp_path / 'server.exe')
    monkeypatch.setattr(runtime, '_find_free_port', lambda port: 11500)
    process = MagicMock()
    process.poll.return_value = None
    launch = MagicMock(return_value=process)
    monkeypatch.setattr(runtime.subprocess, 'Popen', launch)
    monkeypatch.setattr(runtime.threading, 'Thread', MagicMock())
    response = MagicMock()
    response.__enter__.return_value.status = 200
    monkeypatch.setattr(runtime.urllib.request, 'urlopen', lambda *a, **kw: response)
    server = runtime.LocalModelServer()
    try:
        endpoint = server.start(str(model), context_size=4096, parallel_slots=slots)
        args = launch.call_args.args[0]
        assert args[args.index('--parallel') + 1] == str(slots)
        assert args[args.index('-c') + 1] == str(4096 * slots)
        assert args.count('--model') == 1
        assert endpoint.endswith('/v1/chat/completions')
    finally:
        server.stop()
