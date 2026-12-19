"use strict";

// Fixed sets of everyday camelCase config whose values name a thing: a key file's path, a cluster object's
// generated name, and big configs full of names. The camelCase step adds nothing on them, the way 1.6.5 keeps
// them quiet. Every value is made up. Used by tests/engine/camel-name-values.test.js.

// ---------- Key files ----------

// Common key-file names under camelCase key settings, as one line each.
const KEY_FILE_ROWS = [
  "privateKey: keys/jwtRS256.key",
  "publicKey: keys/jwtRS256.key.pub",
  "signingKey: keys/jwt-rs256.pem",
  "privateKey: .ssh/id_ed25519",
  "sshKey: keys/id_ed25519",
  "deployKey: keys/id_ed25519",
  "privateKey: certs/server-2025.key",
  "tlsKey: certs/tls.key",
  "privateKey: certs/privkey.pem",
  "privateKey: secrets/es256-private.pem",
  '  "privateKey": "keys/jwtRS256.key",',
  '  signingKey = "keys/rs256-signing.pem"',
  "SIGNING_KEY=keys/jwtRS256.key",
  "signingKey=keys/jwtRS256.key",
  "serviceAccountKey: secrets/sa-key-7f3b9.json",
  "serviceAccountKey: secrets/gcp-sa.json",
  "encryptionKey: keys/aes256.key",
  "privateKey: wallets/keystore-v3.json",
  "sshKey: id_rsa4096",
  "privateKey: rsa2048.pem",
];

// ---------- Names and values, crossed ----------

const SETTING_NAMES = [
  "sshKey",
  "deployKey",
  "signingKey",
  "privateKey",
  "tlsKey",
  "serverKey",
  "serviceAccountKey",
  "jwtSecret",
  "tlsSecret",
  "imagePullSecret",
  "clientSecret",
  "dbPassword",
  "authToken",
  "SigningKey",
  "PrivateKey",
  "commitKey",
  "BuildToken",
];

const PATH_VALUES = [
  "keys/deploy_ed25519.pub",
  "keys/deploy_ed25519",
  "certs/server.key",
  "secrets/jwt.pem",
  "config/gcp-sa-key.json",
  "id_ed25519.pub",
  "deploy_key.pub",
  "server.key",
  "tls.key",
  "jwt-signing.pem",
  "certs/tls-2024.crt",
  "keys/rsa4096.pem",
  "keys/app_v2.key",
  "secrets/sa-key-7f3b9.json",
  "ssl/acme-web-2024.key",
  String.raw`C:\keys\deploy.pem`,
];

// A Secret or a Pod's name with the random suffix Kubernetes or Kustomize puts on a generated object.
const GENERATED_NAMES = [
  "registry-creds-m4t7h2k9bc",
  "orders-web-tls-8g2k5c7m9t",
  "db-creds-5k7m2h9t4b",
  "regcred-g2c8tk6b9m",
  "app-secrets-2d4f6h8k9t",
  "orders-api-7d9f8b6c5-x2k4p",
  "web-tls-b7m2k9",
  "orders-db-0",
  "pg-creds-hk25t9mbc8",
];

// The ways a config writes one setting on its line.
const FORMS = [
  (name, value) => `${name}: ${value}`,
  (name, value) => `  ${name}: "${value}"`,
  (name, value) => `  "${name}": "${value}",`,
  (name, value) => `${name}=${value}`,
  (name, value) => `  ${name} = "${value}"`,
];

function crossed(values) {
  const lines = [];
  for (const value of values) {
    for (const name of SETTING_NAMES) {
      for (const form of FORMS) lines.push(form(name, value));
    }
  }
  return lines;
}

// ---------- Everyday files ----------

const EVERYDAY_FILES = {
  "helm values.yaml": `
image:
  repository: registry.example.test/orders-api
  tag: 1.4.2-alpine3.19
  digest: sha256:2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae
imagePullSecret: registry-creds-m4t7h2k9bc
tlsSecret: orders-web-tls-8g2k5c7m9t
auth:
  existingSecret: orders-db-creds
  secretKey: postgres-password
  adminPasswordKey: admin-password
  jwtSecret: orders-jwt-5k7m2h9t4b
redis:
  authToken: redis-auth-7f3b9
podAnnotations:
  checksumSecret: 9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f8e
  configHash: 3f2a9c1e4b7d4e2a9f1c8d3e5a7b2c4f
`,
  "k8s deployment.yaml": `
spec:
  template:
    metadata:
      annotations:
        checksum/config: 0beec7b5ea3f0fdbc95d0dd47f3c5bc275da8a33
    spec:
      serviceAccountName: orders-api
      imagePullSecrets:
        - name: regcred
      containers:
        - name: api
          image: registry.example.test/orders-api@sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
          env:
            - name: DB_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: orders-db-creds-5k7m2h9t4b
                  key: password
`,
  "spring application.yml": `
spring:
  datasource:
    url: jdbc:postgresql://db.internal:5432/orders
    username: orders
    password: \${DB_PASSWORD}
app:
  jwtSecret: \${JWT_SECRET:changeme}
  signingKey: classpath:keys/jwt-signing.pem
  encryptionKey: keys/app-encryption.jwk
  apiKeyHeader: X-Api-Key
  resetPasswordToken: reset-password-token
  cacheKey: orders-v2
  storageKey: avatars/7f3b9c2e1a4d.jpg
`,
  ".env": `
NODE_ENV=production
databaseUrl=postgres://db.internal:5432/orders
signingKey=certs/jwt-signing.pem
sshKey=keys/deploy_ed25519
tlsSecret=web-tls-prod
sentryAuthToken=\${SENTRY_AUTH_TOKEN}
buildToken=build-20241209-1a2b3c4d
releaseToken=v2.14.3
commitKey=0beec7b5ea3f0fdbc95d0dd47f3c5bc275da8a33
`,
  "appsettings.json": `
{
  "ConnectionStrings": { "DefaultConnection": "Server=db;Database=orders;Trusted_Connection=True;" },
  "Jwt": { "Issuer": "orders-api", "SigningKey": "Development", "SecretKeyName": "jwt-signing" },
  "ApplicationInsights": { "InstrumentationKey": "00000000-0000-0000-0000-000000000000" },
  "KeyVault": { "MasterKey": "https://acme-kv.vault.azure.net/keys/master-key/3f2a9c1e4b7d4e2a" },
  "Storage": { "StorageKey": "AzureWebJobsStorage", "BlobKey": "uploads/2024/12/report-q4.pdf" },
  "Cache": { "CacheKey": "orders-3f9c2b71", "BuildKey": "20241209.3" },
  "ClientSecret": "UseUserSecrets",
  "AdminPassword": "SeeKeyVault"
}
`,
  "variables.tf": `
variable "kmsKey" { default = "projects/acme/locations/global/keyRings/app/cryptoKeys/db" }
  kmsKey        = "alias/orders-db-key"
  encryptionKey = "arn:aws:kms:eu-west-1:123456789012:key/3f2a9c1e-4b7d-4e2a-9f1c-8d3e5a7b2c4f"
  sshKey        = "~/.ssh/id_ed25519.pub"
  deployKey     = "keys/deploy_ed25519.pub"
  tlsSecret     = "orders-web-tls"
  cacheKey      = "node-modules-9f8e7d6c5b4a"
  imageDigestKey = "sha256-LCa0a2j/xo/5m0U8HTBBNBNCLXBkg7+g+YpeiGJm564="
`,
  "package/ci yaml": `
cacheKey: deps-\${{ hashFiles('package-lock.json') }}
cacheKey: deps-9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e
restoreKey: deps-
integrityKey: sha512-z4PhNX7vuL3xVChQ1m2AB9Yg5AULVxXcg/SpIdNs6c5H0NE8XYXysP+DGNKHfuwvY7kxvUdBeoGlODJ6+SfaPg==
buildToken: 4bf92f3577b34da6a3ce929d0e0e4736
nextPageToken: eyJsYXN0SWQiOjEyMzQ1fQ==
pageToken: CAoQAA
`,
};

// A commit id and an SRI digest under a key's name are still found, as their snake_case twins are on 1.6.5.
// That can wait, so they're the only values the step adds on the everyday files.
const EVERYDAY_STILL_FOUND = [
  "0beec7b5ea3f0fdbc95d0dd47f3c5bc275da8a33",
  "sha256-LCa0a2j/xo/5m0U8HTBBNBNCLXBkg7+g+YpeiGJm564=",
];

// ---------- Big configs whose values are names ----------

const SERVICE_WORDS = ["orders", "billing", "auth", "search", "cache", "queue", "media", "users", "audit", "report"];
const PASSWORD_PAGE_WORDS = ["reset", "confirm", "change", "forgot"];

// A Helm-like values file: 300 services, 2,400 lines.
function helmValues() {
  const services = [];
  for (let index = 0; index < 300; index++) {
    const word = SERVICE_WORDS[index % 10];
    services.push(
      [
        `${word}${index}:`,
        `  image: registry.example.test/${word}:1.${index}.0`,
        "  replicas: 2",
        `  existingSecret: ${word}-creds`,
        `  tlsSecret: ${word}-tls`,
        `  cacheKey: ${word}-v${index}`,
        `  host: ${word}.internal`,
        `  port: ${8000 + index}`,
      ].join("\n"),
    );
  }
  return services.join("\n");
}

// An appsettings.json with 1,000 services, each naming its connection string and a development key.
function appSettings() {
  const services = [];
  for (let index = 0; index < 1000; index++) {
    const keys = `"ConnectionStringKey": "Db${index}Connection", "SigningKey": "Development"`;
    services.push(`  "Service${index}": { ${keys}, "BaseUrl": "https://svc${index}.example.test" },`);
  }
  return "{\n" + services.join("\n") + "\n}";
}

// An i18n file of 2,000 phrases, each with a number in it.
function translations() {
  const phrases = [];
  for (let index = 0; index < 2000; index++) {
    const token = index % 2 ? "Token" : "";
    const key = `${PASSWORD_PAGE_WORDS[index % 4]}Password${token}`;
    phrases.push(`  "${key}": "Enter your new password ${index}",`);
  }
  return "{\n" + phrases.join("\n") + "\n}";
}

const NAME_VALUED_CONFIGS = {
  "Helm-like values": helmValues(),
  appsettings: appSettings(),
  "i18n phrases": translations(),
};

module.exports = {
  KEY_FILE_ROWS,
  PATH_LINES: crossed(PATH_VALUES),
  GENERATED_NAME_LINES: crossed(GENERATED_NAMES),
  EVERYDAY_FILES,
  EVERYDAY_STILL_FOUND,
  NAME_VALUED_CONFIGS,
};
