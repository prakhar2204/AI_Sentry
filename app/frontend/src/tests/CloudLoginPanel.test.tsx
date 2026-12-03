import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudLoginPanel } from '../components/deploy/CloudLoginPanel';

const identity = { provider: 'aws', account: '123456789012', identity: 'arn:aws:iam::123456789012:user/test', region: 'us-east-1', profile: 'sentryphi-console' };
const ready = { provider: 'aws', available: true, implemented: true, code: 'READY', message: 'AWS CLI is ready' };
let command: ReturnType<typeof vi.fn>;
beforeEach(() => {
  command = vi.fn(async ({ action }) => ({ ok: true, result: action === 'check_cli' ? ready : action === 'list_scopes' ? [] : identity }));
  window.electronAPI = { cloudAuth: command, onCloudAuthProgress: vi.fn(() => () => {}), openExternal: vi.fn() } as any;
});

describe('current browser cloud sign-in', () => {
  it('offers official terminal recovery after AWS callback timeout without requesting a code in the app', async () => {
    command.mockImplementation(async ({action,options}) => {
      if(action === 'login' && !options.remote) return {ok:false,code:'BROWSER_CALLBACK_TIMEOUT',message:'AWS callback did not finish.'};
      return {ok:true,result:action === 'check_cli'?ready:action === 'list_scopes'?[]:identity};
    });
    render(<CloudLoginPanel provider="aws" onConfirmed={()=>{}} onBack={()=>{}}/>);
    await waitFor(()=>expect(screen.getByRole('button',{name:'Sign in with AWS (opens browser)'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button',{name:'Sign in with AWS (opens browser)'}));
    fireEvent.click(await screen.findByRole('button',{name:'Use official CLI recovery'}));
    await screen.findByText(identity.identity);
    expect(command.mock.calls.filter(([c])=>c.action==='login').slice(-1)[0]?.[0].options.remote).toBe(true);
    expect(document.querySelector('input[type=password]')).toBeNull();
  });
  it('installs missing tools and enables sign-in without a restart or automatic login', async () => {
    command.mockImplementation(async ({action}) => ({ok:true,result:action === 'check_cli'
      ? {...ready,available:false,can_install:true,message:'CLI missing'} : {...ready,version:'2.38.0'}}));
    render(<CloudLoginPanel provider="aws" onConfirmed={() => {}} onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button',{name:'Install / repair AWS tools'}));
    await waitFor(()=>expect(screen.getByRole('button',{name:'Sign in with AWS (opens browser)'})).toBeEnabled());
    expect(command).toHaveBeenCalledWith({provider:'aws',action:'install_cli',options:{}});
    expect(command.mock.calls.some(([c])=>c.action==='login')).toBe(false);
  });
  it('retains setup retry and blocks login if installation fails', async () => {
    command.mockImplementation(async ({action})=>action==='install_cli'?{ok:false,message:'Windows permission was declined'}:
      {ok:true,result:{...ready,available:false,can_install:true,message:'CLI missing'}});
    render(<CloudLoginPanel provider="azure" onConfirmed={()=>{}} onBack={()=>{}} />);
    fireEvent.click(await screen.findByRole('button',{name:'Install / repair Azure tools'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Windows permission was declined');
    expect(screen.getByRole('button',{name:'Sign in with Azure (opens browser)'})).toBeDisabled();
    expect(screen.getByRole('button',{name:'Install / repair Azure tools'})).toBeEnabled();
  });
  it('blocks login and offers official guidance when the CLI is missing', async () => {
    command.mockResolvedValue({ ok: true, result: { ...ready, available: false, message: 'CLI missing', install_url: 'https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html' } });
    render(<CloudLoginPanel provider="aws" onConfirmed={() => {}} onBack={() => {}} />);
    await screen.findByText('CLI missing');
    expect(screen.getByRole('button', { name: 'Sign in with AWS (opens browser)' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Official installation guide' }));
    expect(window.electronAPI!.openExternal).toHaveBeenCalled();
    expect(command.mock.calls.some(([c]) => c.action === 'login')).toBe(false);
  });

  it('confirms the selected Azure subscription and prepares the ML extension', async () => {
    const azure = { ...identity, provider: 'azure', account: '11111111-1111-1111-1111-111111111111', region: 'eastus', identity: 'person@example.test' };
    command.mockImplementation(async ({ action, options }) => ({ ok: true, result: action === 'check_cli' ? ready
      : action === 'list_scopes' ? [{ id: azure.account, name: 'First subscription' }]
      : action === 'select_scope' ? options : azure }));
    const confirmed = vi.fn();
    render(<CloudLoginPanel provider="azure" initialRegion="eastus" onConfirmed={confirmed} onBack={() => {}} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in with Azure (opens browser)' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Azure (opens browser)' }));
    await screen.findByText(azure.identity);
    fireEvent.change(screen.getByLabelText('Azure subscription ID'), { target: { value: '22222222-2222-2222-2222-222222222222' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm account and continue' }));
    await waitFor(() => expect(confirmed).toHaveBeenCalledWith(expect.objectContaining({ account: '22222222-2222-2222-2222-222222222222' })));
    expect(command.mock.calls.some(([c]) => c.action === 'prepare_deployment')).toBe(true);
  });
  it('does not automatically log in and requires identity/account/region confirmation', async () => {
    const confirmed = vi.fn();
    render(<CloudLoginPanel provider="aws" onConfirmed={confirmed} onBack={() => {}} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in with AWS (opens browser)' })).toBeEnabled());
    expect(command).toHaveBeenCalledWith({ provider: 'aws', action: 'check_cli', options: {} });
    expect(command.mock.calls.some(([c]) => c.action === 'login')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with AWS (opens browser)' }));
    await screen.findByText(identity.identity);
    expect(screen.getByText(identity.account)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm account and continue' })).toBeDisabled();
    expect(confirmed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(/Use account .* for deployment/));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm account and continue' }));
    await waitFor(() => expect(confirmed).toHaveBeenCalledWith(identity));
    expect(command.mock.calls[command.mock.calls.length - 1]?.[0]).toMatchObject({ action: 'select_scope', options: identity });
    expect(document.querySelector('input[type="password"]')).toBeNull();
  });

  it('cancel invokes the adapter and shows the cancellation result', async () => {
    let finish: (result: any) => void = () => {};
    command.mockImplementation(({ action }) => {
      if (action === 'login') return new Promise(resolve => { finish = resolve; });
      if (action === 'cancel') finish({ ok: false, message: 'Sign-in cancelled' });
      return Promise.resolve({ ok: true, result: ready });
    });
    render(<CloudLoginPanel provider="aws" onConfirmed={() => {}} onBack={() => {}} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in with AWS (opens browser)' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with AWS (opens browser)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel sign-in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in cancelled');
    expect(screen.getByRole('button', { name: 'Sign in with AWS (opens browser)' })).toBeEnabled();
  });

  it('shows browser authentication errors without allowing account confirmation', async () => {
    const confirmed = vi.fn();
    command.mockImplementation(async ({ action }) => action === 'check_cli' ? { ok: true, result: ready }
      : { ok:false, message:'Sign-in window closed before authentication completed' });
    render(<CloudLoginPanel provider="aws" onConfirmed={confirmed} onBack={() => {}} />);
    await waitFor(() => expect(screen.getByRole('button', {name:'Sign in with AWS (opens browser)'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button', {name:'Sign in with AWS (opens browser)'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in window closed');
    expect(screen.queryByRole('button', {name:'Confirm account and continue'})).toBeNull();
    expect(confirmed).not.toHaveBeenCalled();
    expect(command).toHaveBeenCalledWith({provider:'aws',action:'login',options:expect.objectContaining({region:'us-east-1'})});
  });

  it('does not continue when the identity expires during confirmation', async () => {
    const confirmed = vi.fn();
    command.mockImplementation(async ({ action }) => action === 'select_scope'
      ? { ok: false, message: 'Session expired; sign in again' }
      : { ok: true, result: action === 'check_cli' ? ready : action === 'list_scopes' ? [] : identity });
    render(<CloudLoginPanel provider="aws" onConfirmed={confirmed} onBack={() => {}} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in with AWS (opens browser)' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with AWS (opens browser)' }));
    await screen.findByText(identity.identity);
    fireEvent.click(screen.getByLabelText(/Use account .* for deployment/));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm account and continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Session expired');
    expect(confirmed).not.toHaveBeenCalled();
  });

  it('unmounting an active sign-in cancels it', async () => {
    command.mockImplementation(({ action }) => action === 'login' ? new Promise(() => {}) : Promise.resolve({ ok: true, result: ready }));
    const view = render(<CloudLoginPanel provider="aws" onConfirmed={() => {}} onBack={() => {}} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in with AWS (opens browser)' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with AWS (opens browser)' }));
    view.unmount();
    expect(command).toHaveBeenLastCalledWith({ provider: 'aws', action: 'cancel', options: {} });
  });
});
