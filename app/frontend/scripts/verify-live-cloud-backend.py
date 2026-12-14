"""Approved login verification only. No deployment or resource commands."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))
from core.deploy.managed_cli import ManagedCli

identity = json.load(sys.stdin)
try:
    scope = {'auth_mode': 'cli', 'account_id': identity['account'],
             'identity': identity['identity'], 'profile': identity['profile']}
    client = ManagedCli('aws', scope, identity['region'])
    client.verify()
    print(json.dumps({'verified': True, 'transport': 'ManagedCli -> AwsCli -> STS',
                      'absoluteExecutable': Path(client.executable).is_absolute(), 'resourceCreation': False}))
except Exception as error:
    # Transport errors are sanitized; never emit raw subprocess output.
    print(json.dumps({'verified': False, 'code': getattr(error, 'code', type(error).__name__), 'message': str(error)}))
