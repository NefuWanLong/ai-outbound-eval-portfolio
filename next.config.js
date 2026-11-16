/** @type {import("next").NextConfig} */
const nextConfig = {
  devIndicators: false,
  allowedDevOrigins: ["*.rush.zhenguanyu.com", "*.rush-dev.zhenguanyu.com"],
  // 「单次调试」已改为「模型配置」，旧地址 HTTP 层 307 跳转
  async redirects() {
    return [
      {
        source: "/debug",
        destination: "/models",
        permanent: false,
      },
    ];
  },
  // 允许外部访问（用于 HMR Bridge）
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Access-Control-Allow-Origin",
            value: "*",
          },
          {
            key: "Access-Control-Allow-Methods",
            value: "GET, POST, PUT, DELETE, OPTIONS",
          },
          {
            key: "Access-Control-Allow-Headers",
            value: "Content-Type, Authorization",
          },
        ],
      },
      {
        // 对所有 HTML 页面和 API（排除带哈希的静态资源）禁用缓存，
        // 避免浏览器一直抓着旧的 bundle 不放，导致数据加载不出来
        source: "/((?!_next/static|_next/image|favicon.ico).*)",
        headers: [
          {
            key: "Cache-Control",
            value: "no-store, no-cache, must-revalidate, max-age=0",
          },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
