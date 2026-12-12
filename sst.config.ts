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

    const sessionKey = new sst.Secret("SessionKey");
    const mailFrom = new sst.Secret("MailFrom");
    const accounts = new sst.aws.Dynamo("GenAccounts", {
      fields: { pk: "string" },
      primaryIndex: { hashKey: "pk" },
      ttl: "expiresAt",
      deletionProtection: $app.stage === "production"
    });
    const gallery = new sst.aws.Dynamo("GenGallery", {
      fields: { pk: "string", sk: "string" },
      primaryIndex: { hashKey: "pk", rangeKey: "sk" },
      deletionProtection: $app.stage === "production"
    });
    const images = new sst.aws.Bucket("GenImages");

    const limits = new sst.aws.Dynamo("GenLimits", {
      fields: { pk: "string" },
      primaryIndex: { hashKey: "pk" },
      ttl: "expiresAt",
      deletionProtection: $app.stage === "production"
    });

    const web = new sst.aws.SvelteKit("GenWeb", {
      link: [url, token, sessionKey, mailFrom, accounts, limits, gallery, images],
      permissions: [{ actions: ["ses:SendEmail"], resources: ["*"] }],
      server: { timeout: "60 seconds" },
      dev: { command: "npm run dev -- --host 0.0.0.0", autostart: true },
      ...( $app.stage === "production"
        ? { domain: { name: "gen.michaelcuneo.com.au", dns: sst.aws.dns() } }
        : {})
    });

    return { url: web.url, accountsTable: accounts.name, galleryTable: gallery.name, imageBucket: images.name };
  }
});
