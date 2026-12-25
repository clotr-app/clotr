"use strict";
/* global module, Buffer */

// ---------- SQLite databases ----------

// Every SQLite database starts with these 16 bytes.
const SQLITE_HEADER = "SQLite format 3\0";
// A table's leaf page holds its rows.
const TABLE_LEAF_PAGE = 0x0d;

function isSqlite(bytes) {
  return bytes.subarray(0, 16).toString("latin1") === SQLITE_HEADER;
}

// The text in a SQLite database's table rows, a column a line, or undefined when the bytes aren't SQLite.
// An app's settings table keeps a key's name in one column and the key in the next, with nothing between,
// so the bytes read as text run the two together and the engine can't see the key.
// A row that spills onto overflow pages is read only as far as its first page.
function sqliteText(bytes) {
  if (bytes.length < 100 || !isSqlite(bytes)) return undefined;
  const pageSize = bytes.readUInt16BE(16) === 1 ? 65536 : bytes.readUInt16BE(16);
  if (pageSize < 512) return undefined;
  // A damaged file's cells can overlap, so the types and text read are capped by the file's size.
  const reader = { texts: [], encoding: bytes.readUInt32BE(56), typesLeft: bytes.length, bytesLeft: bytes.length };
  for (let start = 0; start < bytes.length && reader.typesLeft > 0 && reader.bytesLeft > 0; start += pageSize) {
    const page = bytes.subarray(start, Math.min(start + pageSize, bytes.length));
    // The first page holds the database header before its own.
    readPage(reader, page, start === 0 ? 100 : 0);
  }
  return reader.texts.join("\n");
}

// The text columns of the rows on one page.
function readPage(reader, page, headerAt) {
  if (page[headerAt] !== TABLE_LEAF_PAGE || headerAt + 8 > page.length) return;
  const cells = page.readUInt16BE(headerAt + 3);
  for (let cell = 0; cell < cells && reader.typesLeft > 0 && reader.bytesLeft > 0; cell += 1) {
    const pointerAt = headerAt + 8 + cell * 2;
    if (pointerAt + 2 > page.length) return;
    readRow(reader, page, page.readUInt16BE(pointerAt));
  }
}

// The text columns of one row: its payload size, its row id, then a record of column types and values.
function readRow(reader, page, at) {
  const payloadSize = readVarint(page, at);
  const rowId = payloadSize && readVarint(page, payloadSize.end);
  const headerSize = rowId && readVarint(page, rowId.end);
  if (!headerSize) return;
  const recordAt = rowId.end;
  let typeAt = headerSize.end;
  let valueAt = recordAt + headerSize.value;
  while (typeAt < recordAt + headerSize.value && valueAt < page.length && reader.typesLeft > 0) {
    const type = readVarint(page, typeAt);
    if (!type) return;
    reader.typesLeft -= 1;
    typeAt = type.end;
    const size = columnSize(type.value);
    // Odd types from 13 up are text.
    if (type.value >= 13 && type.value % 2) {
      const value = page.subarray(valueAt, Math.min(valueAt + size, valueAt + reader.bytesLeft));
      reader.bytesLeft -= value.length;
      reader.texts.push(decode(value, reader.encoding));
    }
    valueAt += size;
  }
}

// How many bytes a column of this record type takes.
function columnSize(type) {
  const fixed = [0, 1, 2, 3, 4, 6, 8, 8, 0, 0, 0, 0];
  if (type < fixed.length) return fixed[type];
  return Math.floor((type - 12) / 2);
}

// The database's text encoding is 2 for UTF-16 little-endian and 3 for big-endian. Anything else is UTF-8.
function decode(bytes, encoding) {
  const pairs = bytes.subarray(0, bytes.length & ~1);
  if (encoding === 2) return pairs.toString("utf16le");
  if (encoding === 3) return Buffer.from(pairs).swap16().toString("utf16le");
  return bytes.toString("utf8");
}

// SQLite's variable-length number: up to nine bytes, seven bits each, big-endian,
// and all eight bits of the ninth.
function readVarint(bytes, at) {
  let value = 0;
  for (let index = 0; index < 9; index += 1) {
    if (at + index >= bytes.length) return null;
    const byte = bytes[at + index];
    if (index === 8) return { value: value * 256 + byte, end: at + 9 };
    value = value * 128 + (byte & 0x7f);
    if (byte < 0x80) return { value, end: at + index + 1 };
  }
  return null;
}

module.exports = {
  isSqlite,
  sqliteText,
  readVarint,
};
