export type CloudProvider = 'aws' | 'azure' | 'gcp';
export interface CloudIdentity {
  provider: CloudProvider;
  account: string;
  identity: string;
  user_id?: string;
  region: string;
  profile?: string;
  tenant?: string;
  notice?: string;
}
export interface CloudScope { id: string; name: string; tenant?: string; }
export interface CliStatus {
  provider: CloudProvider;
  available: boolean;
  implemented: boolean;
  version?: string;
  minimum_version?: string;
  install_url?: string;
  can_install?: boolean;
  executable_path?: string;
  code: string;
  message: string;
}
export interface LoginOptions {
  region: string;
  mode?: 'console' | 'sso';
  remote?: boolean;
  start_url?: string;
  sso_region?: string;
  account?: string;
  role?: string;
  tenant?: string;
}
export interface CloudAuth {
  check_cli(force?: boolean): Promise<CliStatus>;
  install_cli(): Promise<CliStatus>;
  login(options: LoginOptions): Promise<CloudIdentity>;
  whoami(region: string): Promise<CloudIdentity>;
  list_scopes(): Promise<CloudScope[]>;
  prepare_deployment(): Promise<{ ready: boolean; message: string }>;
  select_scope(identity: CloudIdentity): Promise<CloudIdentity>;
  logout(): Promise<void>;
  cancel(): Promise<void>;
}

export function cloudAuth(provider: CloudProvider): CloudAuth {
  async function invoke<T>(action: string, options: unknown = {}): Promise<T> {
    if (!window.electronAPI?.cloudAuth) throw new Error('Cloud sign-in requires the desktop app');
    const response = await window.electronAPI.cloudAuth({ provider, action, options });
    if (!response.ok) throw Object.assign(new Error(response.message || 'Cloud authentication failed'), {code:response.code});
    return response.result as T;
  }
  return {
    check_cli: force => invoke('check_cli', force ? {force:true} : {}),
    install_cli: () => invoke('install_cli'),
    login: options => invoke('login', options),
    whoami: region => invoke('whoami', { region }),
    list_scopes: () => invoke('list_scopes'),
    prepare_deployment: () => invoke('prepare_deployment'),
    select_scope: identity => invoke('select_scope', identity),
    logout: () => invoke('logout'),
    cancel: () => invoke('cancel'),
  };
}
