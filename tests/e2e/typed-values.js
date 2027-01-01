// Runs the browser suite's sections and, after each one, looks through Clotr's storage for anything typed so far.
// Most checks clear the storage before they start, so one look at the end would miss what an earlier section left.
// run.js reports what this finds as Z1, in a full run and in every shard.
"use strict";

// The part of a longer typed message that matters most, like the key in "my key is AKIA...".
const DETAIL_IN_TEXT = /AKIA[0-9A-Z]{16}|\d{3}-\d{3}-\d{4}|\S+ at gmail dot com/g;

// Anything shorter turns up in storage by chance, inside a time or an id.
const MIN_LENGTH = 8;

function typedValuesIn(stored, typed) {
  return [...typed]
    .flatMap((value) => [value, ...(value.match(DETAIL_IN_TEXT) || [])])
    .filter((value) => value.length >= MIN_LENGTH && stored.includes(value));
}

async function runSections(names, { runSection, readStorage, typed }) {
  const problems = [];
  let size = 0; // the most the storage held at one time, in characters
  for (const name of names) {
    await runSection(name);
    try {
      const stored = await readStorage();
      size = Math.max(size, stored.length);
      const found = [...new Set(typedValuesIn(stored, typed))];
      if (found.length) problems.push(`found in storage after ${name}: ${found.join(", ")}`);
    } catch (err) {
      problems.push(`couldn't read the storage after ${name}: ${err.message}`);
    }
  }
  return { problems, size };
}

module.exports = { runSections, typedValuesIn };
