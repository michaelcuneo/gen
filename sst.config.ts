/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  app(input) {
    return {
      name: "gen",
      home: "aws",
      region: "ap-southeast-2",
      removal: input?.stage === "production" ? "retain" : "remove"
    };
  },
  async run() {
    const url = new sst.Secret("ModalUrl");
    const token = new sst.Secret("ModalToken");

    const web = new sst.aws.SvelteKit("GenWeb", {
      link: [url, token],
      server: { timeout: "60 seconds" },
      dev: { command: "npm run dev -- --host 0.0.0.0", autostart: true },
      ...( $app.stage === "production"
        ? { domain: { name: "gen.michaelcuneo.com.au", dns: sst.aws.dns() } }
        : {})
    });

    return { url: web.url };
  }
});
