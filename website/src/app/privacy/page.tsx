import { pageMetadata } from '@/lib/metadata';

export const metadata = pageMetadata(
  '/privacy/',
  "SentryPhi Privacy Policy",
  "Read about desktop scan data, website analytics, cookies and third-party model providers.",
);

export default function PrivacyPage() {
  const sectionStyle = { marginBottom: '48px' };
  const h2Style = {
    fontSize: '20px', fontWeight: 700 as const, letterSpacing: '-0.3px',
    color: 'var(--text-primary)', marginBottom: '16px',
  };
  const pStyle = {
    fontSize: '15px', lineHeight: 1.7,
    color: 'var(--text-secondary)', marginBottom: '12px',
  };
  const liStyle = {
    fontSize: '15px', lineHeight: 1.7,
    color: 'var(--text-secondary)', marginBottom: '8px',
    paddingLeft: '16px',
  };

  return (
    <main style={{ paddingTop: 'calc(var(--nav-height) + 48px)', paddingBottom: '96px', minHeight: '100vh' }}>
      <div style={{ maxWidth: '720px', margin: '0 auto', padding: '0 var(--space-lg)' }}>
        <span style={{
          display: 'inline-block', fontSize: '11px', fontWeight: 600,
          letterSpacing: '1.5px', textTransform: 'uppercase',
          color: 'var(--accent)', marginBottom: '16px',
        }}>Legal</span>
        <h1 style={{
          fontSize: 'clamp(28px, 3vw, 36px)', fontWeight: 700,
          letterSpacing: '-1px', lineHeight: 1.15,
          color: 'var(--text-primary)', marginBottom: '8px',
        }}>Privacy Policy</h1>
        <p style={{ fontSize: '14px', color: 'var(--text-muted)', marginBottom: '48px' }}>
          Last updated December 3, 2026
        </p>

        <div style={sectionStyle}>
          <h2 style={h2Style}>1. Desktop Application</h2>
          <p style={pStyle}>
            Sentryɸ runs on your machine and does not require a SentryPhi account. Scan reports are not sent to a SentryPhi telemetry service. Network access is used for remote model requests, downloads, update checks and cloud operations when those features are used.
          </p>
        </div>

        <div style={sectionStyle}>
          <h2 style={h2Style}>2. Local Processing</h2>
          <p style={pStyle}>Scan orchestration and report generation take place locally. Remote scans send requests to the selected model endpoint. Cloud deployment sends the model artifact and configuration to the selected provider. Reports can contain model responses and other sensitive evidence; review them before sharing.</p>
          <div style={{ ...liStyle }}>• API credentials are supplied to the selected endpoint for authenticated requests. Cloud CLI tools manage their own authentication caches in isolated provider configuration.</div>
          <div style={{ ...liStyle }}>• Scan reports are saved to the output directory you specify</div>
          <div style={{ ...liStyle }}>• No cookies are set by the desktop application</div>
        </div>

        <div style={sectionStyle}>
          <h2 style={h2Style}>3. Website Analytics</h2>
          <p style={pStyle}>When enabled, the website offers optional Google Analytics. Accepting it allows Google to use analytics cookies and measure page views and installer clicks. Use the analytics control at the bottom of any page to change your choice.</p>
        </div>

        <div style={sectionStyle}>
          <h2 style={h2Style}>4. Third-Party API Interactions</h2>
          <p style={pStyle}>When you run a scan against a remote API endpoint, Sentryɸ sends adversarial probes directly to the target model&apos;s API. These requests may be logged by the model provider (e.g., OpenAI, Anthropic, Azure) according to their own privacy policies. You are responsible for ensuring this is acceptable under your agreements with those providers.</p>
          <p style={pStyle}>The website checks GitHub for the latest installer when you click the Windows download button. GitHub, cloud providers and download services receive the network requests needed for their features. Official provider tools may retain authentication state on your device until it expires or you sign out.</p>
        </div>

        <div style={sectionStyle}>
          <h2 style={h2Style}>5. Open Source Transparency</h2>
          <p style={pStyle}>Sentryɸ is open source under the MIT license. You can audit the complete source code to verify these privacy claims independently.</p>
        </div>

        <div style={sectionStyle}>
          <h2 style={h2Style}>6. Contact</h2>
          <p style={pStyle}>For privacy-related questions, use the <a href="https://github.com/prakhar2204/AI_Sentry/issues">project issue tracker</a> for general questions and avoid posting personal information.</p>
        </div>
      </div>
    </main>
  );
}
