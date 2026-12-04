// /app/tickets/layout.tsx
// Section layout — assumes the parent layout already provides an AuthProvider
// that exposes Firebase Auth state. If you need a stricter login gate, render
// a sign-in prompt here when there's no user.
import type { ReactNode } from 'react';
import { ForegroundAlert } from '@/components/tickets/ForegroundAlert';

export const metadata = {
  title: '취소표 모니터', manifest: '/tickets/manifest.webmanifest',
  appleWebApp: { capable: true, title: '취소표 알림' },
  icons: { apple: '/tickets/icon-192.png' },
};

export default function TicketsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="max-w-4xl mx-auto p-4 sm:p-6">
      <header className="mb-6">
        <h1 className="text-2xl font-bold">🎫 취소표 모니터</h1>
        <p className="text-sm text-gray-600 mt-1">
          등록한 공연을 순서대로 확인하고, 선택한 좌석이 새로 열리면 푸시로 알려드립니다.
        </p>
        <p className="text-xs text-gray-500 mt-2">
          지원 공연장: 예술의전당 콘서트홀 · IBK챔버홀 · 롯데콘서트홀
        </p>
      </header>
      <ForegroundAlert />
      {children}
    </div>
  );
}
