import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Baileys (WhatsApp) usa módulos nativos/opcionales: se carga desde node_modules, sin empaquetar.
  serverExternalPackages: ['baileys'],
};

export default nextConfig;
