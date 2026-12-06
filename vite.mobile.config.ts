import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { payrollBuildDefines, payrollBuildModeFromArguments } from "./vite.build-environment.ts";

export default defineConfig({
  vite: { define: payrollBuildDefines(payrollBuildModeFromArguments()) },
  tanstackStart: {
    server: { entry: "server" },
    prerender: {
      enabled: true,
      autoStaticPathsDiscovery: false,
      crawlLinks: false,
    },
  },
});
