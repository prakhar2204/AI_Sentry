"""Official CLI transport. Tokens never cross IPC or enter this module."""
import json
import os
import re
import subprocess
from .cloud_environment import cloud_environment, run_external, resolve_cli


class ManagedCli:
    def __init__(self, provider, scope, region, run=None):
        if scope.get('auth_mode') != 'cli' or scope.get('env'):
            raise ValueError('Sign in through the official provider CLI in the app')
        self.provider, self.scope, self.region = provider, scope, region
        self.run_process = run or run_external
        self.executable = resolve_cli(provider) if run is None else {'aws': 'aws', 'azure': 'az', 'gcp': 'gcloud'}[provider]
        self.env = cloud_environment(provider, scope.get('profile', ''))
        if not re.fullmatch(r'[a-z][a-z0-9-]{1,40}', region or ''):
            raise ValueError('Invalid deployment region')

    def call(self, args, *, output=True, timeout=900):
        if self.provider == 'aws':
            command = ['aws', *args, '--profile', self.scope['profile'], '--region', self.region, '--no-cli-pager']
            if output:
                command += ['--output', 'json']
        elif self.provider == 'azure':
            # Extension commands are local and do not accept --subscription.
            scope = [] if args[0] in ('extension', 'version') else ['--subscription', self.scope['account_id']]
            command = ['az', *args, *scope, '--only-show-errors', '--output', 'json' if output else 'none']
        else:
            command = ['gcloud', *args, '--project', self.scope['account_id'], '--quiet', '--format=json']
        command[0] = self.executable
        if os.name == 'nt' and self.provider in ('azure', 'gcp'):
            if any(re.search(r'["&|<>^%\r\n!]', str(arg)) for arg in command):
                raise ValueError('Unsupported character in CLI arguments')
            if not command[0].lower().endswith(('.cmd', '.exe')):
                command[0] += '.cmd'
            command = 'cmd.exe /d /s /c "' + ' '.join('"' + str(arg) + '"' for arg in command) + '"'
        try:
            result = self.run_process(command, env=self.env, stdout=subprocess.PIPE if output else subprocess.DEVNULL,
                stderr=subprocess.PIPE, text=True, encoding='utf-8', shell=False, timeout=timeout,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
        except FileNotFoundError:
            raise RuntimeError('The official cloud CLI is missing. Use Install / repair tools in the cloud connection screen.') from None
        except subprocess.TimeoutExpired:
            raise RuntimeError('Cloud command timed out. Resources may still be running; inspect status before retrying.') from None
        if result.returncode:
            error = result.stderr or ''
            if re.search(r'expired|invalid_grant|reauth|login required|please run.*login', error, re.I):
                raise RuntimeError('Cloud session expired. Sign in again to resume.')
            if re.search(r'not recognized|not found', error, re.I) and 'cmd.exe' in str(command):
                raise RuntimeError('The official cloud CLI or required extension is missing. Check provider setup.')
            if re.search(r'quota|RESOURCE_EXHAUSTED|InsufficientInstanceCapacity', error, re.I):
                raise RuntimeError('Provider capacity or quota is insufficient. Review regional compute quotas in your cloud console.')
            if re.search(r'billing.*(disabled|enabled|account)|BILLING_DISABLED', error, re.I):
                raise RuntimeError('Cloud billing is unavailable. Enable billing for the selected account or project.')
            if re.search(r'permission|forbidden|AuthorizationFailed|AccessDenied|PERMISSION_DENIED', error, re.I):
                raise RuntimeError('Cloud permission denied. Ask your administrator for the deployment service permissions listed in the setup guide.')
            raise RuntimeError(f'{self.provider.upper()} command failed ({" ".join(args[:2])}). Check service permissions, regional quotas and provider activity logs.')
        if not output or not (result.stdout or '').strip():
            return {}
        try:
            return json.loads(result.stdout)
        except ValueError:
            raise RuntimeError('The cloud CLI returned an invalid structured response') from None

    def verify(self):
        if self.provider == 'aws':
            from .aws_cli import AwsCli
            return AwsCli(self.scope, self.region, self.run_process, executable=self.executable).verify()
        if self.provider == 'azure':
            identity = self.call(['account', 'show'])
            match = (identity.get('id') == self.scope['account_id']
                     and identity.get('user', {}).get('name') == self.scope['identity']
                     and identity.get('state') == 'Enabled'
                     and (not self.scope.get('tenant') or identity.get('tenantId') == self.scope['tenant']))
            if match:
                self.call(['rest', '--method', 'get', '--url',
                    'https://management.azure.com/subscriptions/' + self.scope['account_id'] + '?api-version=2020-01-01'], output=False)
        else:
            identity = self.call(['auth', 'list', '--filter=status:ACTIVE'])
            match = isinstance(identity, list) and len(identity) == 1 and identity[0].get('account') == self.scope['identity']
            if match:
                project = self.call(['projects', 'describe', self.scope['account_id']])
                match = project.get('projectId') == self.scope['account_id'] and project.get('lifecycleState') == 'ACTIVE'
        if not match:
            raise RuntimeError('Cloud identity changed. Confirm the signed-in account again.')
        return identity
