# SentryPhi

SentryPhi is a desktop tool for reviewing language-model security, interpreting
scan evidence and preparing cloud deployment. The public website is
[sentryphi.me](https://sentryphi.me/). Installers are published in
[GitHub Releases](https://github.com/prakhar2204/AI_Sentry/releases).

## Repository

- `app/frontend`: Electron, React and TypeScript desktop application.
- `app/backend`: Python scan engines, normalization, reporting and deployment code.
- `website`: Next.js public website and static hosting configuration.

Auto Scan uses the primary probe engine. Full Scan runs both configured engines
and combines matching evidence. Reports retain scope and execution status;
heuristic confidence values are not guarantees of model safety.

## Desktop development

Use Python 3.12 and a supported Node.js LTS release. From the repository root on Windows:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r app/backend/requirements-scan.txt
.\.venv\Scripts\python.exe -m pip install -e "app/backend[dev]"
cd app/frontend
npm ci
cd ../..
.\start-sentryphi.cmd
```

See the [backend README](app/backend/README.md) for backend details and
[third-party notices](app/backend/THIRD_PARTY_LICENSES.md) for bundled dependencies.
Do not commit credentials, local model files or scan evidence.

## Build a Windows installer

Install the build dependencies in the same Python environment as the scan engines.
From `app/frontend`:

```powershell
..\..\.venv\Scripts\python.exe scripts/build-python.py
npm run build:electron
```

Output is in `app/frontend/release/`. Publish the installer, matching blockmap and
`latest.yml` together for desktop auto-updates. Review and test artifacts before
publishing. Provider CLI tools, account access, quotas and billing prerequisites
still apply to cloud deployment.

## Website

See [website setup](website/README.md) for development, static export, download
resolution and analytics. The website is deployed separately from the desktop app.

Internal planning (`docs/`, `context/`), caches, dependencies and verification
artifacts stay local and are excluded from Git. Source, tests, package lockfiles,
required runtime assets and third-party notices remain tracked.
