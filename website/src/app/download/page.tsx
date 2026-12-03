import s from './download.module.css';
import { GITHUB_REPO, LATEST_RELEASE } from '@/lib/releases';
import { WindowsDownload } from '@/components/WindowsDownload';


export default function DownloadPage() {
  return (
    <main className={s.downloadPage}>
      <div className={s.inner}>
        {/* ── Header ── */}
        <div className={s.header}>
          <h1 className={s.title}>Download Sentryɸ</h1>
          <p className={s.subtitle}>
            Free. Open source. Download the latest Windows installer.
          </p>
        </div>

        {/* ── Platform Cards ── */}
        <div className={s.platforms}>
          {/* Windows */}
          <div className={s.platformCard}>
            <h2 className={s.platformName}>Sentryɸ for Windows</h2>
            <div className={s.platformMeta}>
              <div className={s.platformMetaRow}>
                <span className={s.platformMetaLabel}>Release</span>
                <span>Latest stable</span>
              </div>
              <div className={s.platformMetaRow}>
                <span className={s.platformMetaLabel}>Format</span>
                <span>Windows installer (.exe)</span>
              </div>
              <div className={s.platformMetaRow}>
                <span className={s.platformMetaLabel}>Requires</span>
                <span>Windows 10 64-bit or later</span>
              </div>
            </div>

            <WindowsDownload />

            <div className={s.mirrorLink}>
              <a href={`${GITHUB_REPO}/releases`}>All releases on GitHub ↗</a>
            </div>
          </div>

          {/* Linux */}
          <div className={s.platformCard}>
            <h2 className={s.platformName}>Sentryɸ for Linux</h2>
            <div className={s.platformMeta}>
              <div className={s.platformMetaRow}>
                <span className={s.platformMetaLabel}>Availability</span>
                <span>Check published assets</span>
              </div>
              <div className={s.platformMetaRow}>
                <span className={s.platformMetaLabel}>Requires</span>
                <span>Ubuntu 20.04+ or equivalent glibc</span>
              </div>
            </div>

            <a href={LATEST_RELEASE} className={s.downloadBtn}>
              View available release assets
            </a>

            <div className={s.mirrorLink}>
              <a href={`${GITHUB_REPO}/releases`}>All releases on GitHub ↗</a>
            </div>
          </div>
        </div>

        {/* ── System Requirements ── */}
        <div className={s.reqSection}>
          <h2 className={s.reqTitle}>System Requirements</h2>
          <div className={s.reqGrid}>
            <div className={s.reqCard}>
              <h3 className={s.reqCardTitle}>Minimum Requirements</h3>
              <table className={s.reqTable}>
                <tbody>
                  <tr>
                    <td>OS</td>
                    <td>Windows 10 64-bit or Ubuntu 20.04+</td>
                  </tr>
                  <tr>
                    <td>RAM</td>
                    <td>8 GB minimum (16 GB recommended)</td>
                  </tr>
                  <tr>
                    <td>Disk</td>
                    <td>Space for the installer, extracted app, model files and reports</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className={s.reqCard}>
              <h3 className={s.reqCardTitle}>Local GGUF Model Scanning</h3>
              <table className={s.reqTable}>
                <tbody>
                  <tr>
                    <td>Up to 7B</td>
                    <td>Depends on quantization, context length and scan settings</td>
                  </tr>
                  <tr>
                    <td>Up to 13B</td>
                    <td>16 GB RAM recommended</td>
                  </tr>
                  <tr>
                    <td>Up to 30B</td>
                    <td>32 GB RAM or dedicated GPU</td>
                  </tr>
                  <tr>
                    <td>Over 30B</td>
                    <td>Use API mode (local not recommended)</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* ── What's Included ── */}
        <div className={s.trustBlock}>
          <h3 className={s.trustTitle}>What the download includes</h3>
          <div className={s.trustList}>
            <div className={s.trustItem}>
              <span className={s.trustCheck}>✓</span>
              AI security scanning engine with multi-layer probing
            </div>
            <div className={s.trustItem}>
              <span className={s.trustCheck}>✓</span>
              Cloud account sign-in through provider tools
            </div>
            <div className={s.trustItem}>
              <span className={s.trustCheck}>✓</span>
              One-click cloud deployment with infrastructure-as-code
            </div>
            <div className={s.trustItem}>
              <span className={s.trustCheck}>✓</span>
              Full source code available on GitHub
            </div>
          </div>
          <div className={s.engineVersions}>
            Includes multi-layer probing, adversarial checks, and evidence-based reporting. Review the compute estimate before scanning a local model.
          </div>
        </div>

        {/* ── Post Download ── */}
        <div className={s.postDownload}>
          <h2 className={s.postTitle}>After Downloading</h2>
          <div className={s.postSteps}>
            <div className={s.postStep}>
              <span className={s.postStepNum}>1.</span>
              Run the installer (no terminal required)
            </div>
            <div className={s.postStep}>
              <span className={s.postStepNum}>2.</span>
              Launch Sentryɸ from your desktop shortcut
            </div>
            <div className={s.postStep}>
              <span className={s.postStepNum}>3.</span>
              Point it at your AI model and start scanning
            </div>
          </div>
          <div className={s.postLinks}>
            <a href="/docs/">Getting Started Guide →</a>
            <a href={`${GITHUB_REPO}/issues`}>Open an Issue on GitHub →</a>
          </div>
        </div>
      </div>
    </main>
  );
}
