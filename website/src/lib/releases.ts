export const GITHUB_REPO = 'https://github.com/prakhar2204/AI_Sentry';
export const LATEST_RELEASE = `${GITHUB_REPO}/releases/latest`;
export const RELEASE_API = 'https://api.github.com/repos/prakhar2204/AI_Sentry/releases/latest';

/** Resolve an uploaded Windows installer from the latest stable release only. */
export function windowsInstaller(release: unknown): string | null {
  if (!release || typeof release !== 'object') return null;
  const data = release as Record<string, unknown>;
  if (data.draft !== false || data.prerelease !== false || !Array.isArray(data.assets)) return null;
  const installers = data.assets.filter((asset: Record<string, unknown> | null) => {
    if (!asset || typeof asset.name !== 'string' || typeof asset.browser_download_url !== 'string') return false;
    if (!/^Sentryphi-Setup-(?:\d+\.){2}\d+\.exe$/i.test(asset.name)) return false;
    if (asset.state !== 'uploaded' || typeof asset.size !== 'number' || asset.size <= 0) return false;
    try {
      const url = new URL(asset.browser_download_url);
      return url.origin === 'https://github.com' && !url.username && !url.password &&
        url.pathname.startsWith('/prakhar2204/AI_Sentry/releases/download/') &&
        decodeURIComponent(url.pathname.split('/').at(-1) || '') === asset.name;
    } catch { return false; }
  });
  // Do not guess which binary to use if a release contains ambiguous assets.
  return installers.length === 1 ? installers[0].browser_download_url as string : null;
}

export async function latestWindowsInstaller(fetcher: typeof fetch = fetch): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetcher(RELEASE_API, {
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-store', signal: controller.signal,
    });
    if (!response.ok) throw new Error('Release lookup unavailable');
    const installer = windowsInstaller(await response.json());
    if (!installer) throw new Error('Windows installer unavailable');
    return installer;
  } finally { clearTimeout(timeout); }
}
