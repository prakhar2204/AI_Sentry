"""Prove overlap, provenance, and honest partial outcomes."""
import threading
from types import SimpleNamespace
from core import engine_runner
from core.engine_interface import ScanResult
from core.manifest import create_manifest


def test_full_scan_overlaps_and_preserves_failure(monkeypatch, tmp_path):
    manifest = create_manifest(target='http://localhost:8000/v1/chat/completions',
        mode='api', scan_depth='quick', categories=['prompt_injection'])
    barrier = threading.Barrier(2, timeout=5)
    events = []
    manifest.on_engine_progress = events.append
    def select(name, output_dir=None):
        def run(child):
            barrier.wait()  # fails if the coordinator runs sequentially
            child.on_progress('prompt_injection', 1, 1, 'Finished check', 1)
            return ScanResult([], name, child.manifest_id, 1,
                error='Target unavailable' if name == 'pyrit' else None)
        return SimpleNamespace(run_scan=run)
    monkeypatch.setattr(engine_runner, '_select_engine', select)
    result = engine_runner.run_engine(manifest, 'both', tmp_path)
    assert result.status == 'partial'
    assert result.engine_errors == {'pyrit': 'Target unavailable'}
    assert set(result.findings_by_engine) == {'garak', 'pyrit'}
    assert result.total_probes == 2
    percentages = [e['percent'] for e in events]
    assert percentages == sorted(percentages)
    assert {e['engine'] for e in events} == {'garak', 'pyrit'}


def test_auto_never_selects_extended_engine():
    assert engine_runner.engine_names('auto') == ('garak',)
    assert engine_runner.engine_names('both') == ('garak', 'pyrit')


def test_ipc_retains_partial_report_without_claiming_coverage(monkeypatch):
    import ipc_server
    events = []
    monkeypatch.setattr(ipc_server, '_emit', events.append)
    results = {'garak': ScanResult([], 'garak', 'test', 1),
               'pyrit': ScanResult([], 'pyrit', 'test', 0, error='Unavailable')}
    combined = ScanResult([], 'both', 'test', 1, error='Extended checks failed', engine_results=results)
    monkeypatch.setattr(engine_runner, 'run_engine', lambda *args, **kwargs: combined)
    ipc_server.run_scan_pipeline({'target':'http://localhost:8000/v1/chat/completions',
        'mode':'api', 'engine':'both', 'categories':['prompt_injection'], 'scan_depth':'quick'})
    report = next(e['report'] for e in events if e['type'] == 'complete')
    assert report['engine']['status'] == 'partial'
    assert report['engine']['engine_errors'] == {'pyrit':'Unavailable'}
    assert report['normalization']['coverage_map']['tested_count'] == 0
