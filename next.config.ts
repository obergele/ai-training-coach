import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // garmin-auth is CommonJS and require()s pg lazily inside its Postgres
  // token store (which this app does not use). Left to the bundler, the lazy
  // require produces warnings and can break at runtime; as an external
  // package it is loaded from node_modules like any Node module.
  serverExternalPackages: ["garmin-auth", "pg"],
};

export default nextConfig;
