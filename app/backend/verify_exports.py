"""Exercise every export through the source or frozen backend command protocol."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

from pypdf import PdfReader
from tests.render_sample_pdf import sample_report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--exe', type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    output = root / 'scan_artifacts' / 'v2.0.0-export-verification'
    output.mkdir(parents=True, exist_ok=True)
    report = sample_report()
    report['report_version'] = '1.0.0'  # Schema version is distinct from app version.
    report['app_version'] = '2.0.0'
    report['meta']['scan_id'] = 'sim-export-verification'
    commands = [dict(command='report:export', report=report, format=fmt,
                     output_path=str(output / f'assessment.{fmt}')) for fmt in ('pdf', 'html', 'txt', 'json')]
    launch = [str(args.exe.resolve()), '--commands'] if args.exe else [sys.executable, '-m', 'ipc_server', '--commands']
    result = subprocess.run(launch, input=''.join(json.dumps(c) + '\n' for c in commands),
                            text=True, encoding='utf-8', capture_output=True, timeout=90,
                            cwd=Path(__file__).parent)
    events = []
    for line in result.stdout.splitlines():
        try:
            events.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    exports = [e['result'] for e in events if e.get('type') == 'export_result']
    assert len(exports) == 4, (result.returncode, result.stdout[-3000:], result.stderr[-1000:])
    assert all(e['success'] and not e.get('fallback') for e in exports), exports
    assert sum(e.get('type') == 'command_done' for e in events) == 4
    pdf = output / 'assessment.pdf'
    assert pdf.read_bytes().startswith(b'%PDF-')
    reader = PdfReader(pdf)
    text = '\n'.join(p.extract_text() for p in reader.pages)
    assert 'SIMULATION' in text and 'SAMPLE-ALPHA' in text and '87%' in text
    assert b'/FontFile2' in pdf.read_bytes(), 'Portable font was not embedded in frozen PDF'
    html = (output / 'assessment.html').read_text(encoding='utf-8')
    plain = (output / 'assessment.txt').read_text(encoding='utf-8')
    assert 'SIMULATION MODE' in html and 'SIMULATION MODE' in plain
    assert '&lt;b&gt;untrusted&lt;/b&gt;' in html and '<b>untrusted</b>' in plain
    assert json.loads((output / 'assessment.json').read_text(encoding='utf-8')) == report
    evidence = {'status':'passed','bundled':bool(args.exe),'formats':['pdf','html','txt','json'],
                'pdf_pages':len(reader.pages),'embedded_fonts':True,'simulation_disclosure':True,
                'paths':[e['path'] for e in exports]}
    (output / 'verification.json').write_text(json.dumps(evidence, indent=2), encoding='utf-8')
    print(json.dumps(evidence, indent=2))


if __name__ == '__main__':
    main()
