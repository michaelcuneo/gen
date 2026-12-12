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

    const users = new sst.aws.CognitoUserPool("GenUsers", {
      usernames: ["email"],
      transform: {
        userPool: { adminCreateUserConfig: { allowAdminCreateUserOnly: true } }
      }
    });
    const client = users.addClient("GenBrowser", {
      transform: {
        client: {
          generateSecret: false,
          explicitAuthFlows: ["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"],
          preventUserExistenceErrors: "ENABLED"
        }
      }
    });
    const limits = new sst.aws.Dynamo("GenLimits", {
      fields: { pk: "string" },
      primaryIndex: { hashKey: "pk" },
      ttl: "expiresAt",
      deletionProtection: $app.stage === "production"
    });

    const web = new sst.aws.SvelteKit("GenWeb", {
      link: [url, token, users, client, limits],
      server: { timeout: "60 seconds" },
      dev: { command: "npm run dev -- --host 0.0.0.0", autostart: true },
      ...( $app.stage === "production"
        ? { domain: { name: "gen.michaelcuneo.com.au", dns: sst.aws.dns() } }
        : {})
    });

    return { url: web.url, userPoolId: users.id, clientId: client.id };
  }
});
