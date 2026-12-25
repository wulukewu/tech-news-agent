// Polyfill 'self' for SSR compatibility
if (typeof global.self === 'undefined') {
  global.self = global;
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Use 'standalone' for Docker only, disable for Netlify
  // Automatically detect Docker environment
  ...(process.env.DOCKER_BUILD === 'true' && { output: 'standalone' }),
  reactStrictMode: true,

  // `next dev` refuses its own scripts on any host but localhost, which leaves the
  // page on its loading spinner. APP_URL is the address the dev server is opened at.
  allowedDevOrigins: [
    '127.0.0.1',
    ...(URL.canParse(process.env.APP_URL ?? '') ? [new URL(process.env.APP_URL).hostname] : []),
  ],

  // Enable type checking during build (but ignore in Docker to prevent build failures)
  typescript: {
    ignoreBuildErrors: process.env.DOCKER_BUILD === 'true',
  },

  // `next dev` would otherwise write an AGENTS.md here; the repo has its own.
  agentRules: false,

  // Enable App Router and experimental features
  experimental: {
    agentUpgrade: false,
    optimizePackageImports: ['lucide-react', '@radix-ui/react-icons'],
  },

  // Environment variables
  env: {
    NEXT_PUBLIC_API_BASE_URL: process.env.NEXT_PUBLIC_API_BASE_URL,
  },

  // Nothing here needs the optimizer, and its endpoint has had remote code
  // execution advisories, so it stays off.
  images: { unoptimized: true },

  // Compiler optimizations
  compiler: {
    removeConsole: process.env.NODE_ENV === 'production',
  },

  // Security headers
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
          {
            key: 'Content-Security-Policy',
            value:
              process.env.NODE_ENV === 'development'
                ? `default-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' http://localhost:* http: https: ${process.env.API_BASE_URL || ''} ${process.env.NEXT_PUBLIC_API_BASE_URL || ''}; manifest-src 'self';`
                : "default-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https:; manifest-src 'self';",
          },
        ],
      },
      // PWA manifest headers
      {
        source: '/manifest.json',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/manifest+json',
          },
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      // Service worker headers
      {
        source: '/sw.js',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/javascript',
          },
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
          {
            key: 'Service-Worker-Allowed',
            value: '/',
          },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
