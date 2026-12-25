"use strict";
/* global module */

// Tells an add-on tool call that only mentions a password. Read as one line of JSON, an element like "Password input"
// takes the setting after it as the password. So a call where Guard finds only that can still go through, but only
// when its shape shows there's no password in it. One shape does: a click on a page. Every other call keeps its
// answer, issues and pull requests too, since a plain word in their text can be the password.

// Longer calls keep their answer, which also keeps this check short.
const LONGEST_CALL = 10000;

function onlyMentionsPassword(args) {
  if (JSON.stringify(args).length > LONGEST_CALL) return false;
  return isPageClick(args);
}

// ---------- Plain words ----------

// A small-letter word with or without a capital first ("sign-in", "Doesn't"), a short abbreviation ("API") or an issue
// number ("#123"), with the marks a sentence puts around one.
const PLAIN_WORD = /^\(?(?:\p{Lu}?\p{Ll}{1,15}(?:['’-]\p{Ll}{1,15})?|\p{Lu}{1,4}|#\d{1,5})[.,;?)]{0,2}$/u;

function isPlainWords(text) {
  return text.split(/\s+/).every((word) => PLAIN_WORD.test(word));
}

// ---------- A click on a page ----------

const PAGE_REF = /^(?:[sf]\d{1,4})?e\d{1,5}$/;
const QUOTE_MARKS = /["'“”‘’](?!\p{L})|(?<!\p{L})["'“”‘’]/gu;
const MOUSE_BUTTONS = ["left", "right", "middle"];
const HELD_KEYS = ["Alt", "Control", "ControlOrMeta", "Meta", "Shift"];

// What's clicked, in plain words, and how. Nothing is typed.
function isPageClick(args) {
  const { element, ref, button = "left", doubleClick = false, modifiers = [], ...others } = args;
  if (typeof element !== "string" || typeof ref !== "string" || Object.keys(others).length) return false;
  return (
    isPlainWords(element.replace(QUOTE_MARKS, "").trim()) &&
    PAGE_REF.test(ref) &&
    MOUSE_BUTTONS.includes(button) &&
    typeof doubleClick === "boolean" &&
    Array.isArray(modifiers) &&
    modifiers.every((key) => HELD_KEYS.includes(key))
  );
}

module.exports = { onlyMentionsPassword };
