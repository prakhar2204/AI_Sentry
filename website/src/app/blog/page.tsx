import { pageMetadata } from '@/lib/metadata';
import s from '@/styles/pages.module.css';

export const metadata = pageMetadata(
  '/blog/',
  "LLM Security Research and Tutorials | SentryPhi",
  "Read practical guides to reviewing language models, understanding OWASP risks and interpreting evidence before deployment.",
);

const POSTS = [
  {
    title: 'How to Scan Your LLM for Security Vulnerabilities Before Deployment',
    excerpt: 'Choose a model, define the scan scope, inspect findings and plan a repeatable security review before deployment.',
    date: 'November 2026',
    category: 'Security Fundamentals',
    readTime: '10 min read',
    href: '/blog/scan-llm-security-vulnerabilities/',
  },
  {
    title: 'AI Red Teaming Risks Based on OWASP GenAI Top 10',
    excerpt: 'The OWASP LLM Top 10 defines the most critical security risks for large language models. Review the 2025 categories, the controls they involve, and the evidence worth collecting.',
    date: 'November 2026',
    category: 'OWASP',
    readTime: '4 min read',
    href: '/blog/owasp-llm-top-10-guide/',
  },
  {
    title: 'Why use two scan engines?',
    excerpt: 'Understand Auto and Full scans, how matching evidence is combined, and what multiple engines can and cannot establish.',
    date: 'December 2026',
    category: 'Architecture',
    readTime: '4 min read',
    href: '/blog/multi-layer-security-analysis/',
  },
  {
    title: 'What confidence scores mean',
    excerpt: 'See how severity weights, evidence heuristics and coverage contribute to a report, with a worked scoring example.',
    date: 'December 2026',
    category: 'Deep Dive',
    readTime: '4 min read',
    href: '/blog/confidence-scoring/',
  },
  {
    title: 'Review prompt injection risks',
    excerpt: 'Trace untrusted inputs, build harmless test fixtures and check the permissions and application boundaries around a model.',
    date: 'December 2026',
    category: 'Research',
    readTime: '4 min read',
    href: '/blog/prompt-injection-defenses/',
  },
  {
    title: 'From scan to cloud deployment',
    excerpt: 'Review serving settings, estimated costs, official cloud sign-in and the prerequisites for AWS, Azure and Google Cloud.',
    date: 'December 2026',
    category: 'Deployment',
    readTime: '4 min read',
    href: '/blog/secure-cloud-deployment/',
  },
];

export default function BlogPage() {
  return (
    <main className={s.pageContainer}>
      <div className={s.pageInner}>
        <div className={s.pageHeader}>
          <span className={s.pageLabel}>Blog</span>
          <h1 className={s.pageTitle}>LLM Security Research &amp; Tutorials</h1>
          <p className={s.pageSubtitle}>
            Deep dives into AI security, vulnerability research, and practical
            guides for securing language models in production.
          </p>
        </div>

        <div className={s.cardGridWide}>
          {POSTS.map((post) => {
            return (
              <a
                key={post.title}
                href={post.href}
                className={s.hoverCardLg}
                style={{ display: 'flex', flexDirection: 'column' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
                  <span className={s.categoryTag}>{post.category}</span>
                  <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>{post.readTime}</span>
                </div>
                <h2 style={{
                  fontSize: '17px', fontWeight: 600,
                  color: 'var(--text-primary)', lineHeight: 1.35,
                  marginBottom: '12px',
                }}>{post.title}</h2>
                <p style={{
                  fontSize: '14px', lineHeight: 1.6,
                  color: 'var(--text-secondary)', margin: 0, flex: 1,
                }}>{post.excerpt}</p>
                <div style={{
                  marginTop: '20px', paddingTop: '16px',
                  borderTop: '1px solid var(--border-subtle)',
                  fontSize: '13px', color: 'var(--text-muted)',
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                }}>
                  <span>{post.date}</span>
                    <span style={{ color: 'var(--accent)', fontSize: '13px', fontWeight: 600 }}>
                      Read article →
                    </span>
                </div>
              </a>
            );
          })}
        </div>
      </div>
    </main>
  );
}
