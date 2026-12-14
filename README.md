# SentryPhi

Review a language model before you put it in front of users. SentryPhi is a Windows desktop app that brings the scan, the evidence and the deployment plan into one place.

[Download for Windows](https://sentryphi.me/download/) · [Your first scan](https://sentryphi.me/blog/scan-llm-security-vulnerabilities/#scan-workflow) · [Releases](https://github.com/prakhar2204/AI_Sentry/releases)

## What a review looks like

1. **Choose a target.** Open a local model or connect to an API you have permission to test. Select the categories that matter or load a manifest.
2. **Check the estimate.** Review the expected workload before starting. Auto uses one engine. Full Scan combines evidence from both.
3. **Read the findings.** See which checks ran, inspect the evidence and export a report. A clean result only covers the checks that finished.
4. **Decide where to run it.** For a supported local model, compare AWS SageMaker, Azure Machine Learning, Vertex AI and local Docker. Adjust the estimate, review the plan and follow provisioning in the app.

Cloud deployment is optional. It uploads the selected model to your account and can incur charges even when the endpoint is idle. An API address alone does not provide deployable weights.

## Run from source

Use Python 3.12 and Node.js 22 on Windows. In PowerShell, from the repository root, run the following commands.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r app/backend/requirements-scan.txt -e "app/backend[dev]"
cd app/frontend
npm ci
cd ../..
.\start-sentryphi.cmd
```

The [desktop UI](app/frontend) uses React and Electron. The [Python backend](app/backend) handles analysis, reports and deployment. The [website](website) builds separately.

<details>
<summary>Build the Windows installer</summary>

From `app/frontend`, run these commands after completing the setup above.

```powershell
..\..\.venv\Scripts\python.exe scripts/build-python.py
npm run build
npx electron-builder --win nsis --publish never
node scripts/verify-release-update.cjs
```

Keep the installer, its matching blockmap and `latest.yml` together when publishing a release. The files are in `app/frontend/release`.

</details>

## Contributing

[Report a problem](https://github.com/prakhar2204/AI_Sentry/issues) with your app version, operating system and steps to reproduce it. Remove API keys, account details, model files and private scan evidence before sharing.

[MIT license](LICENSE) · [Third-party notices](app/backend/THIRD_PARTY_LICENSES.md)
