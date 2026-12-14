"""Provider contracts without real authentication or resource creation."""
import json
import subprocess
import os
import sys
from types import SimpleNamespace
from unittest.mock import Mock
import pytest
from core.deploy.cloud_environment import cloud_environment, run_external
from core.deploy.managed_cli import ManagedCli


@pytest.fixture
def session(monkeypatch, tmp_path):
    monkeypatch.setenv('SENTRYPHI_CLOUD_AUTH_ROOT', str(tmp_path))
    return tmp_path


@pytest.mark.parametrize('provider', ['aws', 'azure', 'gcp'])
def test_raw_credentials_are_rejected(provider, session):
    with pytest.raises(ValueError, match='official provider CLI'):
        ManagedCli(provider, {'auth_mode': 'token', 'env': {'SECRET': 'SENTINEL'}}, 'eastus')


@pytest.mark.parametrize('provider', ['aws', 'azure', 'gcp'])
def test_environment_strips_ambient_credentials_and_endpoint_overrides(provider, session, monkeypatch):
    for key in ('AWS_ACCESS_KEY_ID', 'aws_endpoint_url', 'AZURE_CLIENT_SECRET', 'CLOUDSDK_AUTH_ACCESS_TOKEN', 'GOOGLE_APPLICATION_CREDENTIALS'):
        monkeypatch.setenv(key, 'SENTINEL')
    env = cloud_environment(provider)
    assert 'SENTINEL' not in env.values()
    assert env.get({'aws': 'AWS_CONFIG_FILE', 'azure': 'AZURE_CONFIG_DIR', 'gcp': 'CLOUDSDK_CONFIG'}[provider]).startswith(str(session))


def test_azure_extension_command_has_no_invalid_subscription_flag(session):
    run = Mock(return_value=SimpleNamespace(returncode=0, stdout='{}'))
    cli = ManagedCli('azure', {'auth_mode': 'cli', 'account_id': 'subscription'}, 'eastus', run)
    cli.call(['extension', 'show', '--name', 'ml'])
    assert '--subscription' not in str(run.call_args.args[0])


def test_azure_checks_real_arm_access_after_cached_identity(session):
    scope = {'auth_mode': 'cli', 'account_id': 'subscription', 'identity': 'person@example.test', 'tenant': 'tenant'}
    run = Mock(side_effect=[SimpleNamespace(returncode=0, stdout=json.dumps({'id': 'subscription', 'state': 'Enabled',
        'user': {'name': scope['identity']}, 'tenantId': 'tenant'})), SimpleNamespace(returncode=1, stderr='invalid_grant SENTINEL')])
    with pytest.raises(RuntimeError, match='session expired'):
        ManagedCli('azure', scope, 'eastus', run).verify()
    assert 'management.azure.com' in str(run.call_args.args[0])


def test_gcp_requires_active_selected_project(session):
    scope = {'auth_mode': 'cli', 'account_id': 'project-one', 'identity': 'person@example.test'}
    run = Mock(side_effect=[SimpleNamespace(returncode=0, stdout=json.dumps([{'account': scope['identity']} ])),
                           SimpleNamespace(returncode=0, stdout=json.dumps({'projectId': 'project-one', 'lifecycleState': 'DELETE_REQUESTED'}))])
    with pytest.raises(RuntimeError, match='identity changed'):
        ManagedCli('gcp', scope, 'us-central1', run).verify()


@pytest.mark.parametrize('error,message', [('PERMISSION_DENIED SENTINEL', 'permission denied'), ('RESOURCE_EXHAUSTED SENTINEL', 'quota'), ('BILLING_DISABLED SENTINEL', 'billing')])
def test_provider_failures_are_actionable_without_raw_diagnostics(session, error, message):
    run = Mock(return_value=SimpleNamespace(returncode=1, stderr=error))
    cli = ManagedCli('gcp', {'auth_mode': 'cli', 'account_id': 'project-one'}, 'us-central1', run)
    with pytest.raises(RuntimeError) as caught:
        cli.call(['ai', 'models', 'list'])
    assert message in str(caught.value)
    assert 'SENTINEL' not in str(caught.value)


def test_timeout_does_not_claim_resources_were_removed(session):
    run = Mock(side_effect=subprocess.TimeoutExpired('gcloud', 900))
    cli = ManagedCli('gcp', {'auth_mode': 'cli', 'account_id': 'project-one'}, 'us-central1', run)
    with pytest.raises(RuntimeError, match='Resources may still be running'):
        cli.call(['builds', 'submit', 'model'])


@pytest.mark.skipif(os.name != 'nt', reason='Windows launcher contract')
def test_real_windows_cmd_transport(session, monkeypatch):
    # These launchers only print fixed JSON: no provider account or network access.
    tools = session / 'test tools'
    tools.mkdir()
    for command in ('az', 'gcloud'):
        (tools / (command + '.cmd')).write_text('@echo off\necho {"fixture":true}\n', encoding='utf-8')
    monkeypatch.setenv('PATH', str(tools) + os.pathsep + os.environ['PATH'])
    monkeypatch.setattr('core.deploy.managed_cli.resolve_cli', lambda provider: str(tools / ({'azure': 'az', 'gcp': 'gcloud'}[provider] + '.cmd')))
    for provider in ('azure', 'gcp'):
        cli = ManagedCli(provider, {'auth_mode': 'cli', 'account_id': 'example'}, 'eastus')
        assert cli.call(['version']) == {'fixture': True}


def test_frozen_library_paths_are_not_inherited_by_provider_cli(session, monkeypatch):
    bundle = session / 'bundle'
    monkeypatch.setattr(sys, '_MEIPASS', str(bundle), raising=False)
    monkeypatch.setenv('PATH', str(bundle / 'torch') + os.pathsep + str(session / 'provider'))
    monkeypatch.setenv('LD_LIBRARY_PATH', str(bundle))
    monkeypatch.setenv('LD_LIBRARY_PATH_ORIG', '/system/lib')
    env = cloud_environment('azure')
    assert str(bundle) not in env['PATH']
    assert env['LD_LIBRARY_PATH'] == '/system/lib'


@pytest.mark.skipif(os.name != 'nt', reason='Windows DLL directory contract')
def test_frozen_external_spawn_restores_parent_dll_search(session, monkeypatch):
    import ctypes
    monkeypatch.setattr(sys, 'frozen', True, raising=False)
    def dll_directory():
        buffer = ctypes.create_unicode_buffer(32768)
        ctypes.windll.kernel32.GetDllDirectoryW(len(buffer), buffer)
        return buffer.value
    before = dll_directory()
    result = run_external(['cmd.exe', '/d', '/c', 'echo verified'], capture_output=True, text=True, timeout=5)
    assert result.returncode == 0 and result.stdout.strip() == 'verified'
    assert dll_directory() == before
    with pytest.raises(FileNotFoundError):
        run_external([str(session / 'not-installed.exe')], capture_output=True, timeout=5)
    assert dll_directory() == before


@pytest.mark.skipif(os.name != 'nt', reason='Windows discovery')
@pytest.mark.parametrize('provider,relative', [('aws', 'Programs/Amazon/AWSCLIV2/aws.exe'),
    ('gcp', 'Google/Cloud SDK/google-cloud-sdk/bin/gcloud.cmd')])
def test_new_user_install_is_found_without_restarting_worker(session, monkeypatch, provider, relative):
    from core.deploy.cloud_environment import resolve_cli
    monkeypatch.setenv('LOCALAPPDATA', str(session))
    monkeypatch.setenv('PATH', '')
    target = session / relative
    target.parent.mkdir(parents=True)
    target.write_text('fixture', encoding='utf-8')
    assert resolve_cli(provider) == str(target)
