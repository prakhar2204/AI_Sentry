"""Pass this script path to ipc_server to verify frozen cloud modules without accounts."""
import json
import os
import tempfile
import sys
from pathlib import Path
from types import SimpleNamespace
from core.deploy.managed_cli import ManagedCli
from core.deploy.managed_engine import MANAGED_ENGINES
from core.deploy.managed_templates import bootstrap_template, endpoint_template
from core.deploy.cloud_environment import cloud_environment
from core.deploy.cloud_environment import run_external
from core.report_document import APP_VERSION

assert APP_VERSION == '2.0.1', APP_VERSION
assert {'aws', 'azure', 'gcp'} <= MANAGED_ENGINES.keys()
real_versions = {}
with tempfile.TemporaryDirectory(prefix='sentryphi-frozen-cloud-') as directory:
    os.environ['SENTRYPHI_CLOUD_AUTH_ROOT'] = directory
    if os.name == 'nt':
        fixture = Path(directory) / 'provider.cmd'
        fixture.write_text('@echo off\necho provider-launch-verified\n', encoding='utf-8')
        result = run_external('cmd.exe /d /s /c ""' + str(fixture) + '""',
            capture_output=True, text=True, timeout=10, env=cloud_environment('azure'))
        assert result.returncode == 0 and 'provider-launch-verified' in result.stdout
    for provider in ('aws', 'azure', 'gcp'):
        scope = {'auth_mode': 'cli', 'account_id': '123456789012' if provider == 'aws' else 'example-project',
                 'identity': 'arn:aws:iam::123456789012:user/test' if provider == 'aws' else 'test@example.test',
                 'profile': 'sentryphi-console', 'region': 'us-east-1'}
        commands = []
        def run(command, **kwargs):
            commands.append(command)
            assert kwargs['shell'] is False
            text = str(command)
            value = {}
            if '--version' in text:
                return SimpleNamespace(returncode=0, stdout='aws-cli/2.32.0', stderr='')
            if 'get-caller-identity' in text:
                value = {'Account': scope['account_id'], 'Arn': scope['identity']}
            elif 'account' in text and 'show' in text:
                value = {'id': scope['account_id'], 'state': 'Enabled', 'user': {'name': scope['identity']}}
            elif 'auth' in text and 'list' in text:
                value = [{'account': scope['identity']}]
            elif 'projects' in text:
                value = {'projectId': scope['account_id'], 'lifecycleState': 'ACTIVE'}
            return SimpleNamespace(returncode=0, stdout=json.dumps(value), stderr='')
        client = ManagedCli(provider, scope, scope['region'], run)
        client.verify()
        assert commands
        assert any(value.startswith(directory) for value in cloud_environment(provider).values())
    assert bootstrap_template('sp-verification')['Resources']['Build']['Type'] == 'AWS::CodeBuild::Project'
    assert endpoint_template('sp-verification', {'replicas': 1, 'instance_type': 'ml.m5.xlarge'}, 'test/image', 'test/role')['Resources']
    if '--real-tools' in sys.argv:
        from core.deploy.aws_cli import AwsCli
        for provider in ('aws', 'azure', 'gcp'):
            Path(directory, provider).mkdir(exist_ok=True)
            scope = {'auth_mode': 'cli', 'profile': 'sentryphi-console', 'account_id': 'example-project'}
            if provider == 'aws':
                Path(directory, provider, 'home').mkdir(exist_ok=True)
                real_versions[provider] = AwsCli(scope, 'us-east-1')._invoke(['--version']).strip()
                # Exercise the production ManagedCli -> AwsCli handoff. Identity
                # transport is mocked: this never contacts STS or an account.
                scope.update(account_id='123456789012', identity='arn:aws:iam::123456789012:user/test')
                client = ManagedCli('aws', scope, 'us-east-1')
                expected_executable = client.executable
                commands.clear()
                client.run_process = run
                client.verify()
                assert len(commands) == 2
                assert all(command[0] == expected_executable for command in commands)
            else:
                real_versions[provider] = ManagedCli(provider, scope, 'eastus').call(['version'])
            assert real_versions[provider]
print(json.dumps({'status': 'passed', 'version': APP_VERSION, 'providers': ['aws', 'azure', 'gcp'],
                  'liveCloud': False, 'frozen': bool(getattr(sys, 'frozen', False)),
                  'transport': 'official CLI', 'credentialsRead': False, 'realCliVersions': real_versions}))
