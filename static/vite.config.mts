// SPDX-FileCopyrightText: 2025 Trust Logic / Vasyl Zakharchenko
// SPDX-License-Identifier: BUSL-1.1

import { ConfigEnv, defineConfig, UserConfig } from "vite";
import react from "@vitejs/plugin-react";
import { config } from "dotenv";
import { resolve } from "path";

const manualChunks = (id: string) => {
  if (id.includes("node_modules")) {
    if (id.includes("client-core/src")) {
      return "client-core-vendor";
    }
    if (id.includes("lodash")) {
      return "lodash-vendor";
    }
    if (id.includes("antlr4")) {
      return "antlr4-vendor";
    }
    if (id.includes("react-dom")) {
      return "react-dom-vendor";
    }
    if (id.includes("rxjs") || id.includes("prosemirror")) {
      return "vendor";
    }
  }
};

export default defineConfig(async (env: ConfigEnv): Promise<UserConfig> => {
  const envPath = "./.env";

  const envVars = config({ path: envPath }).parsed || {};
  const envKeys = Object.keys(envVars).reduce((acc, key) => {
    // @ts-ignore
    acc[`process.env.${key}`] = JSON.stringify(envVars[key]);
    return acc;
  }, {});
  const buildPath = resolve(import.meta.dirname, envVars["BUILD_PATH"] || "./site");
  return {
    define: envKeys,
    base: "./",
    plugins: [react()],
    oxc: {
      // class-validator DTOs from ../shared use legacy (experimental) decorators
      decorator: { legacy: true },
    },
    resolve: {
      alias: {
        "@shared": resolve(import.meta.dirname, "../shared"),
        "@src": resolve(import.meta.dirname, "src"),
        "@popperjs/core": "@popperjs/core/dist/cjs/popper.js",
      },
    },
    server: {
      port: 3099,
    },
    build: {
      outDir: buildPath,
      emptyOutDir: true,
      rollupOptions: {
        output: {
          manualChunks,
        },
      },
    },
  };
});
