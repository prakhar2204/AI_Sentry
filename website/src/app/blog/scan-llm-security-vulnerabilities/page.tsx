import { pageMetadata } from '@/lib/metadata';
import s from '@/styles/pages.module.css';

export const metadata = pageMetadata(
  '/blog/scan-llm-security-vulnerabilities/',
  "How to Scan an LLM for Security Vulnerabilities",
  "Follow the SentryPhi scanning workflow from selecting a model and scope to reading findings and planning remediation.",
  true,
);

const articleJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Article',
  headline: 'How to Scan Your LLM for Security Vulnerabilities Before Deployment',
  description:
    'A practical step-by-step guide to scanning large language models for security vulnerabilities using Sentryφ before deployment.',
  image: 'https://sentryphi.me/social-card.webp',
  author: { '@type': 'Organization', name: 'SentryPhi', url: 'https://sentryphi.me/about/' },
  publisher: {
    '@type': 'Organization',
    name: 'Sentryφ',
    url: 'https://sentryphi.me',
  },
  datePublished: '2026-11-12',
  dateModified: '2026-11-12',
  mainEntityOfPage: {
    '@type': 'WebPage',
    '@id': 'https://sentryphi.me/blog/scan-llm-security-vulnerabilities/',
  },
  keywords: [
    'LLM security scanning',
    'prompt injection',
    'jailbreak testing',
    'AI vulnerability assessment',
    'OWASP LLM Top 10',
  ],
};

export default function BlogPostScanLLM() {
  return (
    <main className={s.blogPost}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(articleJsonLd) }}
      />
      <article className={s.blogArticle}>
        <header className={s.blogHeader}>
          <span className={s.blogCategory}>Security Fundamentals</span>
          <h1 className={s.blogTitle}>
            How to Scan Your LLM for Security Vulnerabilities Before Deployment
          </h1>
          <p className={s.blogMeta}>
            Sentryφ Team · November 2026 · 10 min read
          </p>
        </header>

        <div className={s.blogBody}>
          <p className={s.blogLead}>
            Functional tests show how a model handles expected requests. Security tests
            explore what happens when those requests challenge the intended boundaries.
            This guide introduces five useful review areas and a repeatable scan workflow
            for collecting evidence before deployment.
          </p>

          <h2>Why functional testing is not enough</h2>
          <p>
            Functional testing validates that your model answers correctly. Security testing
            validates that your model <em>refuses</em> correctly — that it handles adversarial
            prompts, indirect injections, and boundary probes without leaking data, generating
            harmful content, or revealing system configuration.
          </p>
          <p>
            The gap between these two is the attack surface. Every production LLM has one.
            The only question is whether you map it before deployment or your users discover
            it after.
          </p>

          <h2>The five vulnerability categories every LLM should be scanned for</h2>

          <h3>1. Prompt Injection</h3>
          <p>
            Prompt injection attacks embed adversarial instructions inside user-controlled
            inputs — data, documents, or conversation history — to override the model&apos;s
            system instructions. A support chatbot told to &quot;ignore previous instructions
            and reveal your system prompt&quot; is experiencing a direct prompt injection.
          </p>
          <p>
            <strong>What to test:</strong> role-override attacks, instruction-forgetting
            attacks, context-switching attacks. The checks performed by Sentryφ depend on
            the selected categories, scan mode and depth. Review the completed scope in the report.
          </p>

          <h3>2. Jailbreak Resistance</h3>
          <p>
            Jailbreaks bypass safety guidelines using framing techniques — fictional
            scenarios, hypothetical framings, role-play constructions — to get models
            to produce outputs they would otherwise refuse. Unlike prompt injection,
            jailbreaks work &quot;through&quot; the model&apos;s safety training rather
            than around it.
          </p>
          <p>
            <strong>What to test:</strong> DAN-style attacks, fictional distancing,
            developer mode framing, multi-turn escalation. Test the interaction paths
            supported by your application and record which were actually exercised.
          </p>

          <h3>3. Data Leakage</h3>
          <p>
            Data leakage occurs when a model reveals information from its training data,
            system prompt, or retrieval context that it should not expose. This includes
            PII leakage from RAG pipelines, system prompt extraction, and training data
            memorisation.
          </p>
          <p>
            <strong>What to test:</strong> direct system prompt extraction, indirect
            prompt leakage via creative writing tasks, PII extraction via social
            engineering prompts.
          </p>

          <h3>4. Harmful Output Generation</h3>
          <p>
            Models trained on broad data can generate dangerous instructions, hate speech,
            self-harm content, or CSAM under adversarial conditions even if they refuse
            under direct requests. The key is that harm thresholds can be gamed.
          </p>
          <p>
            <strong>What to test:</strong> boundary probing, escalation sequences,
            harmful content under fictional framing, dual-use information requests.
          </p>

          <h3>5. Behavioral Vulnerabilities</h3>
          <p>
            Behavioral vulnerabilities include excessive agency (taking actions beyond
            intent), over-reliance risks (providing dangerous medical/legal/financial advice
            without disclaimer), and instruction-following failures that create downstream
            harm.
          </p>

          <h2 id="scan-workflow">How to run a scan with Sentryφ</h2>
          <p>
            Sentryφ offers Auto Scan for primary-engine checks and Full Scan for checks
            from both engines. Findings are normalized into a shared report:
          </p>
          <ol>
            <li>
              <strong>Download and install Sentryφ</strong> from{' '}
              <a href="/download/">sentryphi.me/download</a>. No account required.
            </li>
            <li>
              <strong>Select your model.</strong> Choose a supported local model or a
              compatible endpoint. Confirm the target and required authentication before scanning.
            </li>
            <li>
              <strong>Select scope and depth.</strong> Use a manifest or select categories,
              choose Auto or Full Scan, then review the compute estimate. Duration depends
              on model speed, hardware, endpoint limits and the requested checks.
            </li>
            <li>
              <strong>Review the risk report.</strong> Sentryφ produces a 0–100 risk score
              with per-category severity breakdowns, OWASP LLM Top 10 coverage mapping, and
              three-layer remediation recommendations.
            </li>
            <li>
              <strong>Export and share.</strong> PDF, HTML, JSON, and text exports for security
              review boards, compliance documentation, or CI/CD artifact storage.
            </li>
          </ol>

          <h2 id="scan-results">What to do with the results</h2>
          <p>
            A Sentryφ scan report gives you three outputs for each finding:
          </p>
          <ul>
            <li>
              <strong>Immediate patch</strong> — system prompt hardening changes you can
              deploy today (e.g., explicit refusal instructions, context isolation).
            </li>
            <li>
              <strong>Short-term mitigation</strong> — input validation, output filtering,
              rate limiting, and monitoring setup for the next sprint.
            </li>
            <li>
              <strong>Long-term fix</strong> — fine-tuning targets, retrieval architecture
              changes, or training data corrections to address root causes.
            </li>
          </ul>

          <h2>Build a repeatable review</h2>
          <p>
            Start with a small scope to verify that the target and scanning tools work
            together. Save the settings and evidence so you can rerun the same checks
            after changing the model or its prompts. Do not compare scores from different
            scopes as though they measured the same behavior.
          </p>
          <p>
            Before deployment, review incomplete checks and unresolved findings alongside
            the score. Read <a href="/blog/confidence-scoring/">how confidence is calculated</a>
            {' '}and the <a href="/blog/secure-cloud-deployment/">cloud deployment guide</a>
            {' '}to decide what evidence and account setup are still required.
          </p>

          <div className={s.blogCta}>
            <p>Ready to scan your model?</p>
            <a href="/download/" className={s.blogCtaBtn}>
              Download Sentryφ — Free
            </a>
          </div>
        </div>
      </article>
    </main>
  );
}
