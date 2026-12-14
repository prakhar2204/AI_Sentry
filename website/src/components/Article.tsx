import type { ReactNode } from 'react';
import { site } from '@/lib/metadata';
import s from '@/styles/pages.module.css';

export function Article({ title, description, slug, category, children }: {
  title: string; description: string; slug: string; category: string; children: ReactNode;
}) {
  const structuredData = {
    '@context': 'https://schema.org', '@type': 'Article', headline: title, description,
    mainEntityOfPage: `${site}/blog/${slug}/`, image: `${site}/social-card.webp`,
    datePublished: '2026-12-03', dateModified: '2026-12-03',
    author: { '@type': 'Organization', name: 'SentryPhi', url: `${site}/about/` },
    publisher: { '@type': 'Organization', name: 'SentryPhi', url: site,
      logo: { '@type': 'ImageObject', url: `${site}/brand-mark.svg` } },
  };
  return <main className={s.blogPost}>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }} />
    <article className={s.blogArticle}>
      <header className={s.blogHeader}>
        <p className={s.blogMeta}>{category} · SentryPhi team</p>
        <h1 className={s.blogTitle}>{title}</h1>
      </header>
      <div className={s.blogBody}>{children}</div>
      <nav className={s.articleLinks} aria-label="Continue reading">
        <a href="/blog/">All articles</a>
        <a href="/download/">Download SentryPhi</a>
      </nav>
    </article>
  </main>;
}
