import { pageMetadata } from '@/lib/metadata';

export const metadata = pageMetadata(
  '/download/',
  "Download SentryPhi for Windows",
  "Get the Windows installer, and review system requirements before your first model security scan.",
);

export default function DownloadLayout({ children }: { children: React.ReactNode }) {
  return children;
}
