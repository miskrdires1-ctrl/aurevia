import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Hosted demo: proxy API calls through the web origin so auth cookies stay first-party.
  async rewrites() {
    const origin = process.env.API_PROXY_ORIGIN;
    if (!origin) return [];
    return [
      { source: '/api/v1/:path*', destination: `${origin}/api/v1/:path*` },
      { source: '/api/docs', destination: `${origin}/api/docs` },
      { source: '/api/docs/:path*', destination: `${origin}/api/docs/:path*` },
    ];
  },
};

export default nextConfig;
