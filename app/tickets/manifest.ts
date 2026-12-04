import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/tickets', name: 'TimeFilm 취소표 알림', short_name: '취소표 알림',
    start_url: '/tickets', scope: '/tickets', display: 'standalone',
    icons: [192, 512].map(size => ({
      src: `/tickets/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png',
    })),
  };
}
