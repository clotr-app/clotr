// Cloud keys whose names use a lookup word (routing, search, primary), and everyday text with the same words
// that holds no secret. Every value comes from a seeded generator, so none is a working key.
"use strict";

// ---------- Made-up values ----------

const HEX = "0123456789abcdef";
const LOWER_AND_DIGITS = "abcdefghijklmnopqrstuvwxyz0123456789";
const LETTERS_AND_DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const BASE64 = LETTERS_AND_DIGITS + "+/";

function valueMaker(seed) {
  let state = seed >>> 0;
  function nextNumber() {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state;
  }
  function pick(characters, length) {
    let out = "";
    for (let i = 0; i < length; i++) out += characters[(nextNumber() >>> 16) % characters.length];
    return out;
  }
  return {
    hex32: () => pick(HEX, 32),
    routing32: () => pick(LOWER_AND_DIGITS, 32),
    search52: () => pick(LETTERS_AND_DIGITS, 52),
    base64of44: () => pick(BASE64, 43) + "=",
    base64of88: () => pick(BASE64, 86) + "==",
  };
}

// ---------- How a setting is written ----------

function writtenAs(format, name, value) {
  if (format === "env") return `${name}=${value}`;
  if (format === "env-quoted") return `${name}="${value}"`;
  if (format === "export") return `export ${name}=${value}`;
  if (format === "json") return `{"${name}": "${value}"}`;
  if (format === "yaml") return `${name}: ${value}`;
  throw new Error(`unknown format ${format}`);
}

const FORMATS = ["env", "env-quoted", "export", "json", "yaml"];

// Every name in every format, each with a fresh value.
function settings(names, makeValue) {
  const texts = [];
  for (const name of names) {
    for (const format of FORMATS) {
      const value = makeValue();
      texts.push({ text: writtenAs(format, name, value), value });
    }
  }
  return texts;
}

// ---------- The shapes ----------

function cloudKeyShapes() {
  const make = valueMaker(20261207);

  const routing = settings(["PAGERDUTY_ROUTING_KEY", "PD_ROUTING_KEY", "routing_key", "routingKey"], () =>
    make.hex32(),
  );
  routing.push(...settings(["pagerduty_routing_key"], () => make.routing32()));

  const search = settings(["AZURE_SEARCH_KEY", "AZURE_AI_SEARCH_KEY", "search_key", "azureSearchKey"], () =>
    make.search52(),
  );
  search.push(...settings(["AZURE_SEARCH_KEY"], () => make.hex32().toUpperCase()));

  const cosmos = settings(
    ["COSMOS_PRIMARY_KEY", "COSMOSDB_PRIMARY_KEY", "cosmos_primary_key", "cosmosPrimaryKey"],
    () => make.base64of88(),
  );

  const primaryKey = settings(["primaryKey", "PrimaryKey", "primary_key"], () => make.base64of44());
  primaryKey.push(...settings(["primaryKey"], () => make.base64of88()));
  for (let i = 0; i < 2; i++) {
    const value = make.base64of88();
    primaryKey.push({ text: `{"keyName": "key1", "primaryKey": "${value}", "secondaryKey": null}`, value });
  }

  const portal = [];
  const PORTAL_COPIES = [
    (value) => `Primary key\t${value}`,
    (value) => `Primary Key\t${value}`,
    (value) => `PRIMARY KEY\t${value}`,
    (value) => `Primary key\n${value}`,
    (value) => `Primary Key\r\n${value}`,
    (value) => `Primary key \n  ${value}`,
    (value) => `Storage account name\tdemostore\nPrimary key\t${value}`,
    (value) => `Keys\nPrimary Key\n${value}\nSecondary Key\n(hidden)`,
    (value) => `here are my keys\n\nPrimary key\t${value}\n`,
    (value) => `URI\thttps://demo.documents.azure.test:443/\nPRIMARY KEY\n${value}`,
  ];
  for (const copy of PORTAL_COPIES) {
    for (const value of [make.base64of44(), make.base64of88()]) portal.push({ text: copy(value), value });
  }

  return { routing, search, cosmos, primaryKey, portal };
}

// ---------- Everyday text with the same words ----------

const EVERYDAY_TEXTS = [
  "CREATE TABLE users (id INT PRIMARY KEY, email TEXT);",
  "ALTER TABLE orders ADD PRIMARY KEY (order_id);",
  "id SERIAL PRIMARY KEY,",
  "ERROR: duplicate key value violates unique constraint, Duplicate primary key: 4182",
  "The primary key of this table is customer_id.",
  "Every row needs a primary key, so add one before you insert.",
  "primary_key: id",
  "primaryKey: 'id'",
  '{"primaryKey": "user_id"}',
  '{"primaryKey": ["tenant_id", "order_id"]}',
  "primary_key = models.AutoField(primary_key=True)",
  "Primary key\tid",
  "Primary Key\nuser_id",
  "Primary key\n",
  "The primary key and the secondary key are both on the Keys page in the portal.",
  "Rotate the primary key first, then update the app, then rotate the secondary key.",
  "routing_key: orders.created",
  "ROUTING_KEY=logs.info",
  '{"routing_key": "order.paid", "exchange": "events"}',
  "channel.basic_publish(exchange='logs', routing_key='', body=message)",
  "Set the routing key in the PagerDuty service's integration settings.",
  "Event rules route alerts by severity; the routing key decides which service gets them.",
  "routing_key: ${PAGERDUTY_ROUTING_KEY}",
  "PAGERDUTY_ROUTING_KEY=",
  "routingKey: process.env.PD_ROUTING_KEY",
  "search_key: title",
  "SEARCH_KEY=name",
  '{"searchKey": "product_name", "sortKey": "price"}',
  "Type a search key and press Enter to filter the list.",
  "The search engine indexes every page, so the search key can be any field.",
  "searchKey = query.trim().toLowerCase()",
  "AZURE_SEARCH_KEY=<your-admin-key>",
  "AZURE_SEARCH_ENDPOINT=https://demo.search.windows.test",
  "search:\n  index: products\n  key_field: id\n  analyzer: en.lucene",
  "partition_key: /tenantId",
  "COSMOS_PRIMARY_KEY=your-key-here",
  "cosmos_primary_key: ${COSMOS_KEY}",
  "Copy the primary key from the portal and paste it into your .env file.",
  "A table can only have one primary key, but it can span columns.",
  "In Cosmos DB the partition key is not the primary key.",
  "routing number 021000021 is on the bottom of the check",
  "My search history shows the routing rules I set last week.",
  "primary keys, foreign keys and indexes are all covered in chapter 4",
  "| Column | Type | Primary key |\n| id | int | yes |",
];

module.exports = { valueMaker, cloudKeyShapes, EVERYDAY_TEXTS };
