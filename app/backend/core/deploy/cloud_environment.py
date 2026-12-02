"""Match Electron's provider isolation; never open credential files."""
import os
from pathlib import Path
import re
import subprocess
import sys
import threading

_DLL_LOCK = threading.Lock()


def resolve_cli(provider):
    """Discover official installations even when the desktop inherited stale PATH."""
    names = {'aws': 'aws', 'azure': 'az', 'gcp': 'gcloud'}
    name = names[provider]
    directories = []
    if os.name == 'nt':
        local = os.environ.get('LOCALAPPDATA')
        if local:
            directories += {'aws': [Path(local) / 'Programs/Amazon/AWSCLIV2'],
                            'azure': [], 'gcp': [Path(local) / 'Google/Cloud SDK/google-cloud-sdk/bin']}[provider]
        for root in filter(None, (os.environ.get(k) for k in ('ProgramW6432', 'ProgramFiles', 'ProgramFiles(x86)'))):
            directories.append(Path(root) / {'aws': 'Amazon/AWSCLIV2', 'azure': 'Microsoft SDKs/Azure/CLI2/wbin',
                                            'gcp': 'Google/Cloud SDK/google-cloud-sdk/bin'}[provider])
    directories += [Path(p.strip('"')) for p in os.environ.get('PATH', '').split(os.pathsep) if p]
    filenames = [name + ('.exe' if provider == 'aws' else '.cmd'), name + '.exe'] if os.name == 'nt' else [name]

    def search(paths):
        for directory in paths:
            if directory.is_absolute():
                for filename in filenames:
                    candidate = directory / filename
                    if candidate.is_file():
                        return str(candidate)
        return None

    found = search(directories)
    if found:
        return found
    if os.name == 'nt':
        import winreg
        # Public installation PATH only, never provider credential registry/files.
        for hive, key in ((winreg.HKEY_CURRENT_USER, 'Environment'),
                          (winreg.HKEY_LOCAL_MACHINE, r'SYSTEM\CurrentControlSet\Control\Session Manager\Environment')):
            try:
                with winreg.OpenKey(hive, key) as handle:
                    value = winreg.QueryValueEx(handle, 'Path')[0]
                found = search([Path(os.path.expandvars(p.strip('"'))) for p in value.split(';') if p])
                if found:
                    return found
            except OSError:
                pass
    return name


class _ExternalProcess(subprocess.Popen):
    """Do not lend PyInstaller's DLL directory to an independently installed CLI."""
    def __init__(self, *args, **kwargs):
        if os.name != 'nt' or not getattr(sys, 'frozen', False):
            super().__init__(*args, **kwargs)
            return
        import ctypes
        kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        kernel.SetDllDirectoryW.argtypes = [ctypes.c_wchar_p]
        kernel.GetDllDirectoryW.argtypes = [ctypes.c_ulong, ctypes.c_wchar_p]
        with _DLL_LOCK:
            size = kernel.GetDllDirectoryW(0, None)
            previous = ctypes.create_unicode_buffer(size + 1)
            kernel.GetDllDirectoryW(len(previous), previous)
            if not kernel.SetDllDirectoryW(None):
                raise OSError('Could not prepare the cloud CLI runtime')
            try:
                super().__init__(*args, **kwargs)
            finally:
                kernel.SetDllDirectoryW(previous.value or None)


def run_external(command, **kwargs):
    """subprocess.run contract needed by our transports, with sanitized creation."""
    timeout = kwargs.pop('timeout', None)
    if kwargs.pop('capture_output', False):
        kwargs.update(stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    with _ExternalProcess(command, **kwargs) as process:
        try:
            stdout, stderr = process.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            if os.name == 'nt':
                # Kill the owned .cmd -> Python process tree, not only cmd.exe.
                with _ExternalProcess(['taskkill.exe', '/pid', str(process.pid), '/T', '/F'],
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    creationflags=subprocess.CREATE_NO_WINDOW) as killer:
                    try:
                        killer.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        killer.kill()
            process.kill()
            process.communicate()
            raise
        return subprocess.CompletedProcess(command, process.returncode, stdout, stderr)


def cloud_environment(provider, profile='sentryphi-console'):
    root = os.environ.get('SENTRYPHI_CLOUD_AUTH_ROOT')
    if not root:
        raise ValueError('Cloud session directory is missing; sign in through the desktop app')
    if provider not in ('aws', 'azure', 'gcp'):
        raise ValueError('Unknown cloud provider')
    env = {key: value for key, value in os.environ.items() if not re.match(
        r'^(AWS_|AZURE_|CLOUDSDK_|GOOGLE_APPLICATION_CREDENTIALS$|GOOGLE_OAUTH_ACCESS_TOKEN$|GCLOUD_|BOTO_CONFIG$|BOTO_PATH$)', key, re.I)}
    bundle = getattr(sys, '_MEIPASS', None)
    if bundle:
        # Keep installed CLI libraries separate from our frozen scan libraries.
        for key in ('LD_LIBRARY_PATH', 'LIBPATH'):
            if key + '_ORIG' in env:
                env[key] = env[key + '_ORIG']
            else:
                env.pop(key, None)
        for key in list(env):
            if key.lower() in ('path', 'dyld_library_path'):
                env[key] = os.pathsep.join(p for p in env[key].split(os.pathsep)
                    if p and not Path(p).resolve().is_relative_to(Path(bundle).resolve()))
    directory = Path(root).resolve() / provider
    if provider == 'aws':
        if profile not in ('sentryphi-console', 'sentryphi-sso'):
            raise ValueError('Select an app-managed AWS profile')
        env.update(HOME=str(directory / 'home'), USERPROFILE=str(directory / 'home'),
                   AWS_CONFIG_FILE=str(directory / 'config'), AWS_SHARED_CREDENTIALS_FILE=str(directory / 'credentials'),
                   AWS_LOGIN_CACHE_DIRECTORY=str(directory / 'login-cache'), AWS_PROFILE=profile, AWS_DEFAULT_PROFILE=profile,
                   AWS_PAGER='', AWS_CLI_AUTO_PROMPT='off', AWS_EC2_METADATA_DISABLED='true')
    elif provider == 'azure':
        env.update(AZURE_CONFIG_DIR=str(directory), AZURE_CORE_ENABLE_BROKER_ON_WINDOWS='false',
                   AZURE_CORE_ENABLE_BROKER_ON_MAC='false', AZURE_CORE_LOGIN_EXPERIENCE_V2='off',
                   AZURE_CORE_COLLECT_TELEMETRY='false', AZURE_EXTENSION_USE_DYNAMIC_INSTALL='no')
    else:
        env.update(CLOUDSDK_CONFIG=str(directory), CLOUDSDK_CORE_DISABLE_PROMPTS='1', CLOUDSDK_CORE_DISABLE_USAGE_REPORTING='true')
    return env
