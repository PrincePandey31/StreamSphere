const api = process.env.STREAMSPHERE_API_ORIGIN || "http://127.0.0.1:5218";
const config = {
  poweredByHeader: false,
  experimental: { cpus: 2 },
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: api + "/api/v1/:path*" }];
  },
};
export default config;
