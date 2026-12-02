/** @type {import('next').NextConfig} */
/* global process */
const onnxTraceIncludes = [
  "./node_modules/onnxruntime-node/package.json",
  "./node_modules/onnxruntime-node/dist/**",
  "./node_modules/onnxruntime-node/lib/**",
  "./node_modules/onnxruntime-node/bin/napi-v6/linux/x64/**",
  "./node_modules/onnxruntime-common/**",
  "./node_modules/@huggingface/tokenizers/package.json",
  "./node_modules/@huggingface/tokenizers/dist/**",
  "./node_modules/@huggingface/jinja/package.json",
  "./node_modules/@huggingface/jinja/dist/**",
];

const nextConfig = {
  serverExternalPackages: ["@huggingface/transformers", "onnxruntime-node", "pg", "unpdf"],
  outputFileTracingIncludes: {
    "/api/ask": onnxTraceIncludes,
    "/api/documents": onnxTraceIncludes,
  },
  outputFileTracingExcludes: {
    "*": [
      "./node_modules/onnxruntime-node/bin/napi-v6/win32/**",
      "./node_modules/onnxruntime-node/bin/napi-v6/darwin/**",
      "./node_modules/onnxruntime-node/bin/napi-v6/linux/arm64/**",
      "./node_modules/onnxruntime-web/**",
      "./.cache/**",
      "./data/*.pdf",
    ],
  },
  poweredByHeader: false,
  async headers() {
    const dev = process.env.NODE_ENV !== "production";
    const csp = [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; ");
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Content-Security-Policy", value: csp },
        ],
      },
    ];
  },
};

export default nextConfig;
