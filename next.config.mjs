/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ["@huggingface/transformers", "onnxruntime-node", "pg", "unpdf"],
  poweredByHeader: false,
};

export default nextConfig;
