// Made-up AWS Secrets Manager texts from a seed: CLI output and commands, Go and Java SDK calls, XML, escaped JSON,
// CloudFormation and a query string. `loud` texts each hold one password (`value`), and `quiet` texts hold none:
// placeholders, templates, a file the CLI reads, a variable, a secret's name or ARN, and docs naming the field.
// Every value is made up.
"use strict";

// ---------- Made-up values ----------

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const DIGITS = "23456789";
const HEX = "0123456789abcdef";

function seededRandom(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function makeTexts(seed, count) {
  const random = seededRandom(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const chars = (set, length) => Array.from({ length }, () => pick(set)).join("");

  // Letters, two digits and sometimes a symbol, shuffled. A shuffle can leave no digit in front, so some are letters
  // and digits and some read as random letters at the start.
  function password() {
    const symbol = random() < 0.4 ? pick("!#%*+") : "";
    const pieces = (chars(LETTERS, 6 + Math.floor(random() * 8)) + chars(DIGITS, 2) + symbol + chars(LETTERS, 2)).split(
      "",
    );
    pieces.sort(() => random() - 0.5);
    return pieces.join("").replace(/^[^A-Za-z]+/, "Q");
  }
  const secretName = () =>
    `${pick(["prod", "staging", "dev"])}/${pick(["orders", "billing", "auth"])}/${pick(["db", "api"])}`;
  const region = () => pick(["us-east-1", "eu-west-2", "ap-south-1"]);
  const secretArn = (name) =>
    `arn:aws:secretsmanager:${region()}:${chars(DIGITS, 12)}:secret:${name}-${chars(LETTERS, 6)}`;

  // ---------- Texts with a password ----------
  function loudShapes(value, name, arn, day) {
    const escapedJson = `{\\"username\\":\\"app_user\\",\\"password\\":\\"${value}\\",\\"port\\":5432}`;
    return [
      `{\n    "ARN": "${arn}",\n    "Name": "${name}",\n    "VersionId": "${chars(HEX, 8)}-${chars(HEX, 4)}",\n` +
        `    "SecretString": "${escapedJson}",\n    "VersionStages": [\n        "AWSCURRENT"\n    ],\n` +
        `    "CreatedDate": "2026-11-${day}T10:22:31.123000-08:00"\n}`,
      `aws secretsmanager put-secret-value --secret-id ${name} --secret-string ${value}`,
      `aws secretsmanager create-secret --name ${name} --secret-string '${value}' --region ${region()}`,
      `input := &secretsmanager.PutSecretValueInput{\n\tSecretId:     aws.String("${name}"),\n` +
        `\tSecretString: aws.String(\`${value}\`),\n}`,
      `\tSecretString: aws.String("${value}"),`,
      `client.putSecretValue(PutSecretValueRequest.builder()\n    .secretId("${name}")\n` +
        `    .secretString("${value}")\n    .build());`,
      `<PutSecretValueRequest>\n  <SecretId>${name}</SecretId>\n  <SecretString>${value}</SecretString>\n</PutSecretValueRequest>`,
      `{\\"SecretId\\":\\"${name}\\",\\"SecretString\\":\\"${value}\\"}`,
      `Resources:\n  DbSecret:\n    Type: AWS::SecretsManager::Secret\n    Properties:\n      Name: ${name}\n` +
        `      SecretString: '${value}'`,
      `SecretString:${value}`,
      `?SecretString=${value}&SecretId=arn:aws:secretsmanager:us-east-1:123456789012:secret:${name}-AbCdEf`,
    ];
  }

  // ---------- Texts with no password ----------
  function quietShapes(name, arn) {
    return [
      `{\n    "ARN": "${arn}",\n    "Name": "${name}",\n    "VersionId": "${chars(HEX, 8)}",\n` +
        `    "VersionStages": ["AWSCURRENT"]\n}`,
      `aws secretsmanager put-secret-value --secret-id ${name} --secret-string file://secret.json`,
      `aws secretsmanager put-secret-value --secret-id ${name} --secret-string fileb://secret.bin`,
      `aws secretsmanager put-secret-value --secret-id ${name} --secret-string "$DB_SECRET"`,
      `aws secretsmanager get-secret-value --secret-id ${name} --query SecretString --output text`,
      `\tSecretString: aws.String(secretValue),`,
      `\tSecretString: aws.String(string(payload)),`,
      `    .secretString(secretJson)`,
      `<SecretString>CHANGE_ME</SecretString>`,
      `<SecretString>\${DB_PASSWORD}</SecretString>`,
      `SecretString: \${DB_PASSWORD}`,
      `"SecretString": "{{resolve:secretsmanager:${name}:SecretString:password}}"`,
      `Password: '{{resolve:secretsmanager:${arn}:SecretString:password}}'`,
      `{\\"SecretString\\":\\"<your-password>\\"}`,
      `{\\"SecretString\\":\\"\${DB_PASSWORD}\\"}`,
      `{\\"SecretString\\":\\"\\"}`,
      `SecretString=test_pass_42`,
      `The SecretString field holds the secret as text, and SecretBinary holds bytes.`,
      `fmt.Println(*resp.SecretString)`,
      `secret = client.get_secret_value(SecretId="${name}")["SecretString"]`,
      arn,
      `sm.update_secret(SecretId=arn, SecretString=creds_json)`,
      `.secretString("CHANGE_ME")`,
      `SecretString: aws.String("REPLACE_ME"),`,
    ];
  }

  const loud = [];
  const quiet = [];
  for (let i = 0; i < count; i++) {
    const value = password();
    const name = secretName();
    const arn = secretArn(name);
    const shapes = loudShapes(value, name, arn, 10 + (i % 18));
    loud.push({ shape: i % shapes.length, text: shapes[i % shapes.length], value });
    const quietOnes = quietShapes(name, arn);
    quiet.push({ shape: i % quietOnes.length, text: quietOnes[i % quietOnes.length] });
  }
  return { loud, quiet };
}

module.exports = { makeTexts };
