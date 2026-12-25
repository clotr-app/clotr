// National ID and tax numbers, in prose and in table columns, and seed phrases that are really word lists.
// Each topic has its own block below, so its helpers keep their short names.
"use strict";

const { COUNTED, meter, assertCounted } = require("../work-child.js");
const work = meter(); // before the engine, so the meter counts its steps
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

// ---------- EU and EEA IDs ----------
{
  const { bestOfPair, grewMoreThan, grewEveryTime } = require("../timing.js");

  require("../load-engine.js")("rules", "detect");

  function detect(text) {
    return Object.fromEntries(globalThis.Clotr.detect(text).map((r) => [r.id, r.matches]));
  }

  function expectOnly(text, id, match) {
    const found = detect(text);
    assert.deepEqual(Object.keys(found), [id], `${JSON.stringify(text)} → ${JSON.stringify(found)}`);
    if (match !== undefined) assert.deepEqual(found[id], [match], JSON.stringify(text));
  }

  function expectNoKind(text, id) {
    assert.equal(detect(text)[id], undefined, `${JSON.stringify(text)} should not be ${id}`);
  }

  const sumOf = (digits, weights) => weights.reduce((s, w, i) => s + w * Number(digits[i]), 0);
  const luhnCheck = (body) => {
    let sum = 0;
    for (let i = 0; i < body.length; i++) {
      let d = Number(body[body.length - 1 - i]);
      if (i % 2 === 0) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
    }
    return String((10 - (sum % 10)) % 10);
  };
  // The last digit changed to another, so the check no longer holds (the other ID rules must not read it either).
  const broken = (value) => value.slice(0, -1) + ((Number(value.slice(-1)) + 1) % 10);

  // Each maker returns the value with its check digit, or fails when the made-up body can't take one.
  const make = {
    belgium(body) {
      const check = 97 - (Number(body) % 97);
      return body + String(check).padStart(2, "0");
    },
    sweden: (body) => body + luhnCheck(body.slice(-9)),
    norway(body) {
      const k = (digits, weights) => {
        const r = 11 - (sumOf(digits, weights) % 11);
        return r === 11 ? 0 : r;
      };
      const k1 = k(body, [3, 7, 6, 1, 8, 9, 4, 5, 2]);
      assert.ok(k1 < 10, "first Norwegian check must be a digit");
      const k2 = k(body + k1, [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]);
      assert.ok(k2 < 10, "second Norwegian check must be a digit");
      return body + k1 + k2;
    },
    finland: (date, sign, serial) =>
      date + sign + serial + "0123456789ABCDEFHJKLMNPRSTUVWXY"[Number(date + serial) % 31],
    iceland(body, century) {
      const r = sumOf(body, [3, 2, 7, 6, 5, 4, 3, 2]) % 11;
      const check = r === 0 ? 0 : 11 - r;
      assert.ok(check < 10, "kennitala check must be a digit");
      return body + check + century;
    },
    portugal(body) {
      const r = sumOf(body, [9, 8, 7, 6, 5, 4, 3, 2]) % 11;
      return body + (r < 2 ? 0 : 11 - r);
    },
    romania(body) {
      const r = sumOf(body, [2, 7, 9, 1, 4, 6, 3, 5, 8, 2, 7, 9]) % 11;
      return body + (r === 10 ? 1 : r);
    },
    bulgaria(body) {
      const r = sumOf(body, [2, 4, 8, 5, 10, 9, 7, 3, 6]) % 11;
      return body + (r === 10 ? 0 : r);
    },
    czech(body) {
      const check = Number(body) % 11;
      assert.ok(check < 10, "rodné číslo check must be a digit");
      return body + check;
    },
    croatia(body) {
      let product = 10;
      for (const ch of body) {
        const s = (Number(ch) + product) % 10 || 10;
        product = (s * 2) % 11;
      }
      return body + ((11 - product) % 10);
    },
    amka: (body) => body + luhnCheck(body),
    afm: (body) => body + (([...body].reduce((s, ch, i) => s + Number(ch) * 2 ** (8 - i), 0) % 11) % 10),
    austria(serial, date) {
      const digits = serial + "0" + date;
      const check = sumOf(digits, [3, 7, 9, 0, 5, 8, 4, 2, 1, 6]) % 11;
      assert.ok(check < 10, "SV-Nummer check must be a digit");
      return serial + check + date;
    },
    germanPension(area, date, letter, serial) {
      const digits = area + date + String(letter.charCodeAt(0) - 64).padStart(2, "0") + serial;
      const weights = [2, 1, 2, 5, 7, 1, 2, 1, 2, 1, 2, 1];
      const sum = weights.reduce((s, w, i) => {
        const p = w * Number(digits[i]);
        return s + Math.floor(p / 10) + (p % 10);
      }, 0);
      return { area, date, letter, serial, check: String(sum % 10) };
    },
    estonia(body) {
      let r = sumOf(body, [1, 2, 3, 4, 5, 6, 7, 8, 9, 1]) % 11;
      if (r === 10) r = (sumOf(body, [3, 4, 5, 6, 7, 8, 9, 1, 2, 3]) % 11) % 10;
      return body + r;
    },
    latvia(body) {
      const check = (1101 - sumOf(body, [1, 6, 3, 7, 9, 10, 5, 8, 4, 2])) % 11;
      assert.ok(check < 10, "personas kods check must be a digit");
      return body + check;
    },
    slovenia(body) {
      const r = sumOf(body, [7, 6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2]) % 11;
      const check = r === 0 ? 0 : 11 - r;
      assert.ok(check < 10, "EMŠO check must be a digit");
      return body + check;
    },
    taj: (body) => body + (sumOf(body, [3, 7, 3, 7, 3, 7, 3, 7]) % 10),
    hungaryTax(body) {
      const check = sumOf(body, [1, 2, 3, 4, 5, 6, 7, 8, 9]) % 11;
      assert.ok(check < 10, "adóazonosító jel check must be a digit");
      return body + check;
    },
    nip(body) {
      const check = sumOf(body, [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11;
      assert.ok(check < 10, "NIP check must be a digit");
      return body + check;
    },
  };

  test("Belgium's national register number: labelled in each language, dotted or not", () => {
    const id = make.belgium("850101" + "123");
    const dotted = `${id.slice(0, 2)}.${id.slice(2, 4)}.${id.slice(4, 6)}-${id.slice(6, 9)}.${id.slice(9)}`;
    expectOnly(`Rijksregisternummer: ${id}`, "national_id", id);
    expectOnly(`numéro de registre national ${id}`, "national_id", id);
    expectOnly(`my NISS is ${id}`, "national_id", id);
    expectOnly(`INSZ ${dotted}`, "national_id", dotted);
    expectNoKind(`see you, it's ${dotted} on the card`, "national_id");
    // Born in 2000 or later: the check is taken with a 2 in front.
    const young = (() => {
      const body = "050101" + "123";
      return body + String(97 - (Number("2" + body) % 97)).padStart(2, "0");
    })();
    expectOnly(`rijksregisternummer ${young}`, "national_id", young);
    expectNoKind(`Rijksregisternummer: ${id.slice(0, 9)}${id.slice(9) === "01" ? "02" : "01"}`, "national_id");
    expectNoKind(id, "national_id");
    expectNoKind(`Order ${dotted}`, "national_id");
  });

  test("Nordic personal numbers: Sweden, Denmark, Norway, Finland and Iceland after their labels", () => {
    const se = make.sweden("850101" + "123");
    const seDashed = `${se.slice(0, 6)}-${se.slice(6)}`;
    expectOnly(`personnummer: ${seDashed}`, "national_id", seDashed);
    expectOnly(`Mitt personnummer är 19${seDashed}`, "national_id", `19${seDashed}`);
    expectOnly(`samordningsnummer ${make.sweden("850161" + "123")}`, "national_id", make.sweden("850161" + "123"));
    expectNoKind(`personnummer: ${broken(seDashed)}`, "national_id");

    // Denmark has no check digit on newer numbers, so the birth date and its century digit are what's checked.
    expectOnly("CPR-nr.: 010185-1234", "national_id", "010185-1234");
    expectOnly("mit CPR nummer er 0101851234", "national_id", "0101851234");
    expectNoKind("CPR-nr.: 320185-1234", "national_id");

    const no = make.norway("010185" + "123");
    expectOnly(`fødselsnummer ${no}`, "national_id", no);
    expectOnly(`Fodselsnummer: ${no.slice(0, 6)} ${no.slice(6)}`, "national_id", `${no.slice(0, 6)} ${no.slice(6)}`);
    expectNoKind(`fødselsnummer ${broken(no)}`, "national_id");

    const fi = make.finland("010185", "-", "123");
    expectOnly(`henkilötunnus ${fi}`, "national_id", fi);
    expectOnly(`HETU: ${fi}`, "national_id", fi);
    const fiNew = make.finland("010105", "A", "123");
    expectOnly(`personbeteckning ${fiNew}`, "national_id", fiNew);
    // A letter check is read after the label, and even with a letter in it a HETU needs its label.
    const fiLetter = ["124", "125", "126", "127", "128", "129", "130"]
      .map((s) => make.finland("010185", "-", s))
      .find((v) => /[A-Z]$/.test(v));
    expectOnly(`henkilötunnus ${fiLetter}`, "national_id", fiLetter);
    expectNoKind(`it's ${fiLetter}`, "national_id");
    expectNoKind(`hers is ${make.finland("010110", "A", "123")}`, "national_id");
    const wrongFi = fiLetter.slice(0, -1) + (fiLetter.endsWith("Y") ? "X" : "Y");
    expectNoKind(`henkilötunnus ${wrongFi}`, "national_id");
    expectNoKind(wrongFi, "national_id");

    const kt = make.iceland("010185" + "23", "9");
    expectOnly(`kennitala ${kt.slice(0, 6)}-${kt.slice(6)}`, "national_id", `${kt.slice(0, 6)}-${kt.slice(6)}`);
    expectNoKind(`kennitala ${kt.slice(0, 8)}${(Number(kt[8]) + 1) % 10}${kt[9]}`, "national_id");

    // Bare digits of these shapes are dates and times in file names and logs.
    for (const text of [`backup-19${seDashed}.tar`, `log ${seDashed}`, `build ${no}`, `${kt}`, "0101851234"]) {
      expectNoKind(text, "national_id");
    }
  });

  test("Southern and western EU tax and personal numbers: Portugal, Greece", () => {
    const nif = make.portugal("12345678");
    expectOnly(`NIF: ${nif}`, "national_id", nif);
    expectOnly(
      `número de contribuinte ${nif.slice(0, 3)} ${nif.slice(3, 6)} ${nif.slice(6)}`,
      "national_id",
      `${nif.slice(0, 3)} ${nif.slice(3, 6)} ${nif.slice(6)}`,
    );
    expectNoKind(`NIF: ${broken(nif)}`, "national_id");

    const amka = make.amka("010185" + "1234");
    expectOnly(`ΑΜΚΑ: ${amka}`, "national_id", amka);
    expectOnly(`my AMKA is ${amka}`, "national_id", amka);
    expectNoKind(`AMKA ${broken(amka)}`, "national_id");
    const afm = make.afm("12345678");
    expectOnly(`ΑΦΜ ${afm}`, "national_id", afm);
    expectOnly(`AFM: ${afm}`, "national_id", afm);
    expectNoKind(`AFM: ${broken(afm)}`, "national_id");
    for (const text of [nif, amka, afm, `Order ${nif}`]) expectNoKind(text, "national_id");
  });

  test("Central and eastern EU personal numbers: Romania, Bulgaria, Czechia and Slovakia, Croatia, Slovenia", () => {
    const cnp = make.romania("1850101" + "40" + "123");
    expectOnly(`CNP: ${cnp}`, "national_id", cnp);
    expectOnly(`codul numeric personal ${cnp}`, "national_id", cnp);
    expectNoKind(`CNP: ${broken(cnp)}`, "national_id");
    expectNoKind(`CNP: ${make.romania("1851301" + "40" + "123")}`, "national_id");

    const egn = make.bulgaria("850101" + "123");
    expectOnly(`ЕГН ${egn}`, "national_id", egn);
    expectOnly(`EGN: ${egn}`, "national_id", egn);
    const egn2000 = make.bulgaria("054101" + "123");
    expectOnly(`ЕГН: ${egn2000}`, "national_id", egn2000);
    expectNoKind(`EGN: ${broken(egn)}`, "national_id");

    const rc = make.czech("855101" + "123");
    const rcSlash = `${rc.slice(0, 6)}/${rc.slice(6)}`;
    expectOnly(`rodné číslo: ${rcSlash}`, "national_id", rcSlash);
    expectOnly(`rodne cislo ${rc}`, "national_id", rc);
    // An account and its bank code are written with the same slash, so the slash alone isn't enough.
    expectNoKind(`moje je ${rcSlash}`, "national_id");
    expectNoKind(`/archive/${rcSlash}/index`, "national_id");
    expectNoKind(`rodné číslo ${rc.slice(0, 6)}/${broken(rc).slice(6)}`, "national_id");
    expectNoKind(`${rc.slice(0, 6)}/${broken(rc).slice(6)}`, "national_id");

    const oib = make.croatia("1234567890");
    expectOnly(`OIB: ${oib}`, "national_id", oib);
    expectNoKind(`OIB: ${broken(oib)}`, "national_id");

    const emso = make.slovenia("0101985" + "50" + "123");
    expectOnly(`EMŠO ${emso}`, "national_id", emso);
    expectOnly(`emso: ${emso}`, "national_id", emso);
    expectNoKind(`EMŠO ${broken(emso)}`, "national_id");
    for (const text of [cnp, egn, oib, emso, rc]) expectNoKind(text, "national_id");
  });

  test("Austria's and Germany's social insurance numbers", () => {
    const svnr = make.austria("123", "010185");
    expectOnly(`SVNR: ${svnr}`, "national_id", svnr);
    expectOnly(
      `Sozialversicherungsnummer ${svnr.slice(0, 4)} ${svnr.slice(4)}`,
      "national_id",
      `${svnr.slice(0, 4)} ${svnr.slice(4)}`,
    );
    expectNoKind(`SVNR: ${svnr.slice(0, 3)}${(Number(svnr[3]) + 1) % 10}${svnr.slice(4)}`, "national_id");
    expectNoKind(svnr, "national_id");

    const rv = make.germanPension("12", "010185", "M", "12");
    const compact = rv.area + rv.date + rv.letter + rv.serial + rv.check;
    const spaced = `${rv.area} ${rv.date} ${rv.letter} ${rv.serial}${rv.check}`;
    expectOnly(`Rentenversicherungsnummer: ${compact}`, "national_id", compact);
    expectOnly(`meine Sozialversicherungsnummer ist ${spaced}`, "national_id", spaced);
    // Part codes put a letter between digits and a date too, so without its label it stays quiet.
    expectNoKind(`die Nummer ${spaced}`, "national_id");
    const wrong = compact.slice(0, -1) + ((Number(rv.check) + 1) % 10);
    expectNoKind(`Versicherungsnummer ${wrong}`, "national_id");
    expectNoKind(wrong, "national_id");
  });

  test("Baltic and Hungarian and Polish numbers", () => {
    const ee = make.estonia("3850101" + "123");
    expectOnly(`isikukood ${ee}`, "national_id", ee);
    expectOnly(`asmens kodas: ${ee}`, "national_id", ee);
    expectNoKind(`isikukood ${broken(ee)}`, "national_id");

    const lv = make.latvia("010185" + "1" + "234");
    const lvDashed = `${lv.slice(0, 6)}-${lv.slice(6)}`;
    expectOnly(`personas kods ${lvDashed}`, "national_id", lvDashed);
    expectNoKind(`personas kods ${broken(lvDashed)}`, "national_id");

    const taj = make.taj("12345678");
    expectOnly(
      `TAJ szám: ${taj.slice(0, 3)} ${taj.slice(3, 6)} ${taj.slice(6)}`,
      "national_id",
      `${taj.slice(0, 3)} ${taj.slice(3, 6)} ${taj.slice(6)}`,
    );
    expectNoKind(`TAJ szám: ${broken(taj)}`, "national_id");
    const ado = make.hungaryTax("8" + "4321" + "0123");
    expectOnly(`adóazonosító jel: ${ado}`, "national_id", ado);
    expectNoKind(`adóazonosító jel: ${broken(ado)}`, "national_id");

    const nip = make.nip("123456780");
    const nipDashed = `${nip.slice(0, 3)}-${nip.slice(3, 6)}-${nip.slice(6, 8)}-${nip.slice(8)}`;
    expectOnly(`NIP: ${nipDashed}`, "national_id", nipDashed);
    expectOnly(`NIP ${nip}`, "national_id", nip);
    expectNoKind(`NIP: ${broken(nip)}`, "national_id");
    for (const text of [ee, lvDashed, taj, ado, nip]) expectNoKind(text, "national_id");
  });

  test("the new IDs are read as JSON keys and table columns named for them", () => {
    const cnp = make.romania("2850101" + "40" + "123");
    const egn = make.bulgaria("850101" + "124");
    const oib = make.croatia("1234567891");
    expectOnly(`{"cnp": "${cnp}"}`, "national_id", cnp);
    expectOnly(`egn=${egn}`, "national_id", egn);
    expectOnly(`name,oib\nAna,${oib}`, "national_id", oib);
    expectOnly(`name;Personnummer\nEva;${make.sweden("850101" + "123")}`, "national_id", make.sweden("850101" + "123"));
  });

  test("the new labels stay quiet on everyday words and wrong numbers", () => {
    for (const text of [
      "I took a CPR class on 12 March, room 214.",
      "Visited the Taj Mahal in 2019, ticket 1234567890.",
      "Mon NIP de carte est 1234.",
      "The AFM scan took 120 minutes at 512 x 512.",
      "Please send the kennitala and the IBAN by Friday.",
      "Our personal code review is on 2026-11-02.",
    ]) {
      expectNoKind(text, "national_id");
    }
  });

  // About n characters of the unit repeated.
  const repeated = (unit, n) => unit.repeat(Math.ceil(n / unit.length));

  // 4 times the input may take at most 10 times as long. Run with CLOTR_WORK=1 (assertCounted), it may make at most
  // WORK_GROWTH times the work instead. The ID labels are read by regexes whose spaces can backtrack inside one run,
  // which only the clock sees, and a pass or a loop too many hides under the clock's limit, which the count sees.
  function assertLinear(fn, makeInput, units, n) {
    if (work) {
      work.assertWorkLinear(fn, makeInput, units, n, undefined, [__filename]);
      return;
    }
    for (const unit of units) {
      const small = makeInput(unit, n);
      const big = makeInput(unit, n * 4);
      const slow = grewEveryTime(
        () =>
          bestOfPair(
            () => fn(small),
            () => fn(big),
            4,
            3,
          ),
        (s, b) => grewMoreThan(s, b, 10),
      );
      assert.ok(!slow, `${JSON.stringify(unit)}: time grew too much for 4× the input`);
    }
  }

  test("the new ID readers stay linear on long hostile text", () => {
    const find = globalThis.Clotr.PATTERNS.find((p) => p.id === "national_id").find;
    const units = [
      "CNP ",
      "personnummer ",
      "rodné číslo ",
      "85.01.01-",
      "850101/",
      "12 010185 M ",
      "010185A",
      "1",
      "1 ",
      "1-",
      "NIP 123-",
      "CPR-nr. ",
      "cpr is ",
      "TAJ ",
      "AFM: ",
    ];
    assertLinear(find, repeated, units, 75000);
  });

  test("a data cell that is an ID's name doesn't take over the table's columns", () => {
    // Fake BSNs, each passing the 11-check.
    const bsns = ["123456782", "234567892", "345678916", "456789121"];
    const found = (text) => (detect(text).national_id || []).slice().sort();
    const all = bsns.slice().sort();
    assert.deepEqual(found(`name,bsn\nAnna,${bsns[0]}\nTaj,${bsns[1]}\nPiet,${bsns[2]}\nMila,${bsns[3]}`), all);
    assert.deepEqual(
      found(`naam,bsn,certificaat\nJan,${bsns[0]},BHV\nEva,${bsns[1]},CPR\nKees,${bsns[2]},EHBO\nLot,${bsns[3]},none`),
      all,
    );
    for (const word of [
      "CPR",
      "Taj",
      "Nip",
      "NIF",
      "AFM",
      "OIB",
      "CNP",
      "NISS",
      "personnummer",
      "Versicherungsnummer",
    ]) {
      assert.deepEqual(
        found(`name,bsn\nAnna,${bsns[0]}\n${word},${bsns[1]}\nPiet,${bsns[2]}\nMila,${bsns[3]}`),
        all,
        `a row named ${word}`,
      );
    }
    // A row with no digits in it that only names a kind ("CPR" in a certificates column, with no BSN given) adds
    // that column but keeps the ones above it.
    assert.deepEqual(
      found(`naam,bsn,certificaat\nJan,${bsns[0]},BHV\nEva,onbekend,CPR\nKees,${bsns[2]},EHBO\nLot,${bsns[3]},none`),
      [bsns[0], bsns[2], bsns[3]].sort(),
    );
    // A header with a digit in it still reads as the header at the top of the table.
    assert.deepEqual(
      found(`naam,bsn,adres 2\nJan,${bsns[0]},Straat 1\nEva,${bsns[1]},Laan 3`),
      bsns.slice(0, 2).sort(),
    );
    // A new table after a blank line has its own columns.
    assert.deepEqual(found(`naam,bsn\nJan,${bsns[0]}\n\nbsn,naam\n${bsns[1]},Eva`), bsns.slice(0, 2).sort());
  });

  test("CPR as the English first-aid word doesn't turn the phone number after it into a Danish ID", () => {
    for (const text of [
      "Babysitter, CPR certified, call 3105551234",
      "Need CPR? call 2105550199",
      "Completed CPR training 1203851234",
      "CPR and first aid certified, text 3105551234",
    ]) {
      expectNoKind(text, "national_id");
    }
    assert.deepEqual(detect("Babysitter, CPR certified, call 3105551234").phone_number, ["3105551234"]);
    // US phones from area codes that read as a day of the month: none becomes a Danish ID after the word.
    for (let area = 201; area <= 319; area += 3) {
      for (const rest of ["5551234", "5550199", "4441010", "7778888"]) {
        expectNoKind(`Babysitter, CPR certified, call ${area}${rest}`, "national_id");
      }
    }
    // Right after the label, the Danish number still counts, in each way it's written.
    expectOnly("CPR: 0101901234", "national_id", "0101901234");
    expectOnly("CPR-nr. 0101901234", "national_id", "0101901234");
    expectOnly("cpr-nummer: 010190-1234", "national_id", "010190-1234");
    expectOnly("my CPR number is 0101901234", "national_id", "0101901234");
    expectOnly("mit cpr er 010190-1234", "national_id", "010190-1234");
    expectOnly("cpr 0101901234", "national_id", "0101901234");
    expectOnly("CPR\n0101901234", "national_id", "0101901234");
  });

  test("TAJ and AFM count in capitals, not as a first name or a lab's microscope", () => {
    for (const text of [
      "Taj: 512 345 673",
      "Call Taj at 512 345 673",
      "AFM sample 202403153 imaged",
      "taj 512345673",
    ]) {
      expectNoKind(text, "national_id");
    }
    assert.deepEqual(detect("Call Taj at 512 345 673").phone_number, ["512 345 673"]);
    const taj = make.taj("51234567");
    expectOnly(`TAJ: ${taj.slice(0, 3)} ${taj.slice(3, 6)} ${taj.slice(6)}`, "national_id");
    expectOnly(`TAJ ${taj}`, "national_id", taj);
    expectOnly(`taj szám ${taj}`, "national_id", taj);
    expectOnly(`TAJ-szám: ${taj}`, "national_id", taj);
    const afm = make.afm("20240315");
    expectOnly(`AFM: ${afm}`, "national_id", afm);
    expectOnly(`ΑΦΜ μου ${afm}`, "national_id", afm);
    expectOnly(`{"afm": "${afm}"}`, "national_id", afm);
    expectOnly(`{"taj": "${taj}"}`, "national_id", taj);
  });

  test("a header with a digit in it starts new columns under a line that already named one", () => {
    const bsns = ["123456782", "234567892"];
    const found = (text) => (detect(text).national_id || []).slice().sort();
    // A comma line in prose right above the table, then the table's own header with "Adres 1" in it.
    assert.deepEqual(found(`Stuur naam, BSN\nNaam,Adres 1,BSN\nJan,Straat 1,${bsns[0]}\nEva,Laan 2,${bsns[1]}`), bsns);
    // Two tables back to back, the second with "tel 2" in its header.
    assert.deepEqual(found(`naam,bsn\nJan,${bsns[0]}\nnaam,tel 2,bsn\nEva,0612345678,${bsns[1]}`), bsns);
    assert.deepEqual(found(`naam,bsn\nJan,${bsns[0]}\nQ1 2024,naam,bsn\nx,Eva,${bsns[1]}`), bsns);
    // A data row whose ID cell names another kind keeps the column's first kind too.
    assert.deepEqual(found(`naam,bsn\nJan,${bsns[0]}\nAnna,NIF\nEva,${bsns[1]}`), bsns);
  });

  test("CPR, AFM and TAJ count with the words people write between the label and the number", () => {
    for (const text of [
      "Cpr.nr. 010190-1234",
      "cpr.nr. 0101901234",
      "CPR no. 010190-1234",
      "CPR No: 010190-1234",
      "Patientens CPR-nummeret er 010190-1234",
    ]) {
      assert.deepEqual(detect(text).national_id, [text.match(/\d[\d-]+$/)[0]], text);
    }
    const afm = make.afm("12345678");
    for (const text of [`AFM number: ${afm}`, `Greek AFM no. ${afm}`, `AFM (tax id): ${afm}`]) {
      expectOnly(text, "national_id", afm);
    }
    const taj = make.taj("12345678");
    const tajSpaced = `${taj.slice(0, 3)} ${taj.slice(3, 6)} ${taj.slice(6)}`;
    for (const text of [`TAJ no. ${tajSpaced}`, `TAJ számát: ${tajSpaced}`, `taj számom ${tajSpaced}`]) {
      expectOnly(text, "national_id", tajSpaced);
    }
    // The words alone don't make a label: a lab's AFM, a sentence after CPR, "for Taj" in Hungarian.
    for (const text of [
      `AFM sample no ${afm}`,
      "CPR. No pets. Call 3105551234",
      "CPR no pets, call 3105551234",
      `Taj számára ${tajSpaced}`,
      `Taj no. ${tajSpaced}`,
    ]) {
      expectNoKind(text, "national_id");
    }
  });

  test("a US phone after CPR set off by punctuation stays a phone number", () => {
    for (let area = 201; area <= 319; area++) {
      for (const rest of ["5551234", "2345678", "9871234"]) {
        const phone = `${area}${rest}`;
        for (const text of [
          `Babysitter (CPR) ${phone}`,
          `Lifeguard, first aid, CPR, ${phone}`,
          `Nanny - CPR - ${phone}`,
          ` cpr: ${phone}`,
          `Cpr ${phone}`,
        ]) {
          const found = detect(text);
          assert.equal(found.national_id, undefined, `${JSON.stringify(text)} → ${JSON.stringify(found)}`);
          assert.deepEqual(found.phone_number, [phone], `${JSON.stringify(text)} is still flagged`);
        }
      }
    }
    // A Danish number that can't be a US phone (or is written with its dash) still counts after the same words.
    for (const text of [
      "Babysitter (CPR) 0101901234",
      "CPR, 0101901234",
      "Nanny - CPR - 2505901234".replace("2505901234", "250590-1234"),
      "CPR (010190-1234)",
      "cpr: 0101901234",
      "cpr 1503801234",
    ]) {
      assert.deepEqual(detect(text).national_id, [text.match(/\d[\d-]+/)[0]], text);
    }
    // Written as a form's field in capitals, the label is the Danish one whatever the digits.
    expectOnly("CPR: 2505901234", "national_id", "2505901234");
  });

  test("table columns stay linear when one wide header is followed by many short rows", () => {
    const find = globalThis.Clotr.PATTERNS.find((p) => p.id === "national_id").find;
    const table = (_unit, size) => "bsn,".repeat(size / 8) + "\n" + "a,1\n".repeat(size / 8);
    assertLinear(find, table, ["one wide header"], 75000);
    const units = ["Cpr.nr. ", "CPR no. ", "cpr-nummeret er ", "AFM (tax id) ", "AFM no. ", "TAJ számát ", "CPR, "];
    assertLinear(find, repeated, units, 75000);
  });

  test("the ID readers' growth tests also pass on a count of work", { skip: COUNTED }, () => {
    assertCounted(__filename, [
      "the new ID readers stay linear on long hostile text",
      "table columns stay linear when one wide header is followed by many short rows",
    ]);
  });

  // Made-up values for the table checks below, each passing its own check: TAJ, AFM and NIP numbers, Danish CPR
  // numbers that can't be dialled as a US phone (a day before the 20th), and US phones that are also a Danish date
  // (310 555 1234 reads as 31 May 1955).
  const many = (count, makeOne) => {
    const out = [];
    for (let i = 0; out.length < count; i++) {
      const value = makeOne(i);
      if (value) out.push(value);
    }
    return out;
  };
  const tajs = many(60, (i) => make.taj(String(20000000 + i * 654321).slice(-8)));
  const afms = many(60, (i) => make.afm(String(10000000 + i * 765431).slice(-8)));
  const nips = many(60, (i) => {
    const body = String(100000000 + i * 8765431).slice(-9);
    return sumOf(body, [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11 < 10 && make.nip(body);
  });
  const cprs = many(60, (i) => {
    const date = String((i % 19) + 1).padStart(2, "0") + String((i % 12) + 1).padStart(2, "0") + String(50 + (i % 50));
    return date + String(1000 + ((i * 377) % 3000));
  });
  const usPhones = many(60, (i) => `${20 + (i % 12)}0${2 + (i % 8)}${50 + ((i * 7) % 50)}${1000 + ((i * 377) % 3000)}`);

  test("a first name, a skill, a microscope or a product's name in a table doesn't make its column an ID column", () => {
    const quiet = [
      [tajs, (v) => `| Name | Taj Patel |\n| Account | ${v} |`],
      [tajs, (v) => `| Name | Taj |\n| Account | ${v} |`],
      [tajs, (v) => `Contact,Details\nName,Taj Singh\nMember ID,${v}`],
      [tajs, (v) => `Hi Taj, here is the order\n${v}, 4 units`],
      [cprs, (v) => `Skills | CPR, First Aid\nMember no | ${v}`],
      [afms, (v) => `Ana | AFM sample prep\nSample | ${v}`],
      [nips, (v) => `| Product | Nip and tuck serum |\n| Order | ${v} |`],
      [nips, (v) => `| Product | Nip |\n| Order | ${v} |`],
      [nips, (v) => `Nip: ${v}`],
    ];
    for (const [values, template] of quiet) {
      for (const value of values) expectNoKind(template(value), "national_id");
    }
  });

  test("a US phone in a column headed by the bare word CPR stays a phone number", () => {
    for (const phone of usPhones) {
      for (const text of [
        `Amy Smith\nCPR, First Aid\n${phone}, amy@example.com`,
        `First aid | CPR\nPhone | ${phone}`,
        `name,CPR\nAmy,${phone}`,
      ]) {
        const found = detect(text);
        assert.equal(found.national_id, undefined, `${JSON.stringify(text)} → ${JSON.stringify(found)}`);
        assert.deepEqual(found.phone_number, [phone], `${JSON.stringify(text)} is still flagged`);
      }
    }
  });

  test("a column headed by an ID's short name still reads its numbers", () => {
    const reads = (text, value) => assert.deepEqual(detect(text).national_id, [value], JSON.stringify(text));
    for (const cpr of cprs.slice(0, 20)) {
      reads(`name,CPR\nAmy,${cpr}`, cpr);
      reads(`name,cpr_nr\nAmy,${cpr}`, cpr);
      reads(`navn,Cpr-nr.\nEva,${cpr}`, cpr);
      reads(`name,Patient CPR\nAmy,${cpr}`, cpr);
      reads(`navn,Cpr\nEva,${cpr}`, cpr);
      reads(`firstName,patientCpr\nAmy,${cpr}`, cpr);
      reads(`name,CPR #\nAmy,${cpr}`, cpr);
    }
    // With the number word after it, the label is the Danish one whatever the digits, as in prose.
    reads("navn;CPR-nummer\nEva;2505901234", "2505901234");
    reads("navn;personnummer\nEva;2505901234", "2505901234");
    for (const taj of tajs.slice(0, 20)) {
      reads(`nev,TAJ szám\nAnna,${taj}`, taj);
      reads(`| Név | TAJ |\n| Anna | ${taj} |`, taj);
    }
    for (const afm of afms.slice(0, 20)) {
      reads(`name,ΑΦΜ\nEleni,${afm}`, afm);
      reads(`name,AFM\nEleni,${afm}`, afm);
      reads(`name,afm\nEleni,${afm}`, afm);
      reads(`name,Afm\nEleni,${afm}`, afm);
    }
    for (const nip of nips.slice(0, 20)) {
      reads(`firma,NIP\nKowalski,${nip}`, nip);
      reads(`firma,nip\nKowalski,${nip}`, nip);
      reads(`faktura;NIP nabywcy\nFV/1;${nip}`, nip);
      reads(`NIP: ${nip}`, nip);
      reads(`{"nip": "${nip}"}`, nip);
    }
  });

  test("Belgium's dotted number, a rodné číslo with its slash, a German pension number and a HETU need their label", () => {
    // Everyday text takes these layouts too (a part code with a date in it, an account and its bank code, a number
    // and a year), and up to 1 in 13 of them passes the check by chance. Each value here passes its check.
    const label = {
      be: "Rijksregisternummer",
      rc: "rodné číslo",
      rv: "Rentenversicherungsnummer",
      fi: "henkilötunnus",
    };
    const seen = [
      ["be", "Zie 53.26.20-621.06 voor details.", "53.26.20-621.06"],
      ["be", "See 17.09.01-862.42 please.", "17.09.01-862.42"],
      ["rc", "Siehe 602107/0077, danke.", "602107/0077"],
      ["rc", "Kontoauszug: 891015/2010 EUR", "891015/2010"],
      ["rc", "126017/2023", "126017/2023"],
      ["rv", "See 18 190116 P 883 please.", "18 190116 P 883"],
      ["rv", "See 49 170135 I 053 please.", "49 170135 I 053"],
      ["fi", "Viz 050942W6775.", "050942W6775"],
    ];
    const frames = [(v) => `See ${v} please.`, (v) => `Siehe ${v}, danke.`, (v) => `Zie ${v} voor details.`, (v) => v];
    for (const [kind, text, value] of seen) {
      assert.deepEqual(detect(text), {}, JSON.stringify(text));
      for (const frame of frames) expectNoKind(frame(value), "national_id");
      expectOnly(`${label[kind]}: ${value}`, "national_id", value);
      assert.deepEqual(detect(`name;${label[kind]}\nAnna;${value}`).national_id, [value], `${label[kind]} column`);
    }
  });
}

// ---------- Seed phrases and IDs from outside the US ----------
// Crypto seed phrases that are really everyday word lists, and national ID numbers from outside the US.
// Every value here is made up: seeds come from a seeded random generator with the BIP-39 checksum worked out
// below, and every ID number from its own country's public check-digit rule, so none belongs to anyone.
{
  require("../load-engine.js")("rules", "detect");

  function detect(text) {
    return Object.fromEntries(globalThis.Clotr.detect(text).map((r) => [r.id, r.matches]));
  }
  function expectOnly(text, id, match) {
    const found = detect(text);
    assert.deepEqual(Object.keys(found), [id], `"${text}" → ${JSON.stringify(found)}`);
    if (match !== undefined) assert.deepEqual(found[id], [match], `"${text}" → ${JSON.stringify(found)}`);
  }
  function expectNoKind(text, id) {
    const found = detect(text);
    assert.ok(!found[id], `"${text}" should not be ${id} → ${JSON.stringify(found)}`);
  }

  // mulberry32: the same numbers every run, so a failure can be replayed.
  function makeRand(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const pick = (rand, list) => list[Math.floor(rand() * list.length)];
  const pad2 = (n) => String(n).padStart(2, "0");
  const digits = (rand, n) => Array.from({ length: n }, () => Math.floor(rand() * 10)).join("");

  // ---------- Seed phrases ----------

  const WORDS = require("../load-engine.js")
    .source("rules")
    .match(/const BIP39 = new Set\(\s*`([\s\S]*?)`/)[1]
    .trim()
    .split(/\s+/);
  assert.equal(WORDS.length, 2048);

  // A phrase with a real BIP-39 checksum: random entropy, then the first n/3 bits of its SHA-256.
  function makeSeed(rand, n) {
    const entropy = Buffer.from(Array.from({ length: (n * 32) / 24 }, () => Math.floor(rand() * 256)));
    const hash = crypto.createHash("sha256").update(entropy).digest();
    const bits =
      [...entropy].map((b) => b.toString(2).padStart(8, "0")).join("") +
      hash[0]
        .toString(2)
        .padStart(8, "0")
        .slice(0, n / 3);
    return Array.from({ length: n }, (_, i) => WORDS[parseInt(bits.slice(i * 11, i * 11 + 11), 2)]);
  }
  // A list of different list words, the way a shopping or vocabulary list would use them.
  function randomWords(rand, n) {
    const chosen = new Set();
    while (chosen.size < n) chosen.add(pick(rand, WORDS));
    return [...chosen];
  }
  const SHAPES = {
    comma: (w) => w.join(", "),
    newline: (w) => w.join("\n"),
    bullet: (w) => w.map((x) => `- ${x}`).join("\n"),
    semicolon: (w) => w.join("; "),
  };
  const flagged = (text) => Boolean(detect(text).crypto_secret);
  const coversSeed = (text, seed) => {
    const found = detect(text).crypto_secret || [];
    const joined = found.join(" ").toLowerCase();
    return found.length > 0 && seed.every((w) => joined.includes(w));
  };

  test("seed phrases: everyday word lists longer than a phrase aren't read as one", () => {
    const rand = makeRand(7);
    for (const [shape, join] of Object.entries(SHAPES)) {
      for (const n of [13, 16, 20, 22, 25, 30, 36, 40]) {
        let hits = 0;
        for (let trial = 0; trial < 40; trial++) if (flagged(join(randomWords(rand, n)))) hits++;
        assert.equal(hits, 0, `${shape} list of ${n} words flagged ${hits} of 40 times`);
      }
    }
    // The grocery list shape, with a short intro line.
    for (let trial = 0; trial < 40; trial++) {
      const text = `Shopping list for the weekend:\n${randomWords(rand, 22).join(", ")}`;
      assert.ok(!flagged(text), text);
    }
  });

  test("seed phrases: a long run of list words typed with spaces needs a seed word nearby", () => {
    const rand = makeRand(11);
    // Every 12- to 24-word window used to be checked, and most 24- and 30-word runs passed somewhere.
    for (const n of [20, 24, 30]) {
      let hits = 0;
      for (let trial = 0; trial < 200; trial++) if (flagged(randomWords(rand, n).join(" "))) hits++;
      assert.ok(hits <= 3, `${n} space-separated list words flagged ${hits} of 200 times`);
    }
    // A real phrase in the middle of a long run still counts when the message says what it is.
    const seed = makeSeed(rand, 12);
    const mid = [...randomWords(rand, 9), ...seed, ...randomWords(rand, 9)].join(" ");
    assert.ok(coversSeed(`my wallet recovery phrase: ${mid}`, seed));
  });

  test("seed phrases: real phrases in common paste shapes are still found", () => {
    const rand = makeRand(3);
    const shapes = {
      bareSpace: (s) => s.join(" "),
      labelled: (s) => `seed phrase: ${s.join(" ")}`,
      sentence: (s) => `here is my recovery phrase ${s.join(" ")} please keep it safe`,
      mnemonicEnv: (s) => `MNEMONIC="${s.join(" ")}"`,
      mnemonicJson: (s) => `{"mnemonic": "${s.join(" ")}"}`,
      numbered: (s) => s.map((w, i) => `${i + 1}. ${w}`).join(" "),
      numberedLines: (s) => s.map((w, i) => `${i + 1}. ${w}`).join("\n"),
      numberedParen: (s) => s.map((w, i) => `${i + 1}) ${w}`).join("\n"),
      numberedPlain: (s) => s.map((w, i) => `${i + 1} ${w}`).join(" "),
      newlineLabelled: (s) => `Wallet backup words\n${s.join("\n")}`,
      commaLabelled: (s) => `My MetaMask secret recovery phrase: ${s.join(", ")}`,
      bulletLabelled: (s) => `Ledger backup:\n${s.map((w) => `- ${w}`).join("\n")}`,
      spanish: (s) => `mi frase semilla es ${s.join(" ")}`,
      spanishWords: (s) => `estas son mis ${s.length} palabras de recuperación:\n${s.join("\n")}`,
      labelledFarAway: (s) =>
        `Writing down the seed phrase for the new wallet today.\n${"We went to the market and then walked home along the river. ".repeat(8)}\n${s.join(" ")}`,
      wrapped: (s) => `${s.slice(0, s.length / 2).join(" ")}\n${s.slice(s.length / 2).join(" ")}`,
      newlineExact: (s) => s.join("\n"),
      commaExact: (s) => s.join(", "),
      afterOtherListWords: (s) => `${randomWords(rand, 3).join(" ")} ${s.join(" ")}`,
      beforeOtherListWords: (s) => `${s.join(" ")} ${randomWords(rand, 3).join(" ")}`,
      // Two lines run together into one long run; each line is still read on its own.
      twoLines: (s) =>
        `${randomWords(rand, 2).join(" ")} ${s.join(" ")}\r\n${randomWords(rand, 2).join(" ")} ${s.join(" ")}`,
      labelledInsideList: (s) =>
        `keep this wallet seed safe: ${[...randomWords(rand, 5), ...s, ...randomWords(rand, 5)].join(", ")}`,
    };
    for (const n of [12, 24]) {
      for (const [name, make] of Object.entries(shapes)) {
        for (let trial = 0; trial < 5; trial++) {
          const seed = makeSeed(rand, n);
          const text = make(seed);
          assert.ok(
            coversSeed(text, seed),
            `${name} (${n} words) missed in "${text}": ${JSON.stringify(detect(text))}`,
          );
        }
      }
    }
  });

  // The BIP-39 checksum of a 12- or 24-word list, worked out the same way as makeSeed.
  function checksumOk(words) {
    const bits = words.map((w) => WORDS.indexOf(w).toString(2).padStart(11, "0")).join("");
    const n = words.length;
    const entropyBits = bits.slice(0, (n * 32) / 3);
    const entropy = Buffer.from(entropyBits.match(/.{8}/g).map((b) => parseInt(b, 2)));
    const hash = crypto.createHash("sha256").update(entropy).digest();
    return (
      hash[0]
        .toString(2)
        .padStart(8, "0")
        .slice(0, n / 3) === bits.slice((n * 32) / 3)
    );
  }

  test("seed phrases: a lucky window of the other list words doesn't hide the real phrase next to it", () => {
    const rand = makeRand(17);
    for (const n of [12, 24]) {
      for (const where of ["after", "before"]) {
        let tried = 0;
        for (let trial = 0; trial < 3; trial++) {
          // Keep drawing until the first (or last) n words, mostly the phrase plus the other words, pass the
          // checksum by chance too: 1 time in 16 for 12 words, 1 in 256 for 24.
          let seed, others, words;
          do {
            assert.ok(tried++ < 20000);
            seed = makeSeed(rand, n);
            others = randomWords(rand, 3);
            words = where === "after" ? [...others, ...seed] : [...seed, ...others];
          } while (!checksumOk(where === "after" ? words.slice(0, n) : words.slice(3)));
          const text = words.join(" ");
          assert.ok(
            coversSeed(text, seed),
            `${where} (${n} words) missed in "${text}": ${JSON.stringify(detect(text))}`,
          );
        }
      }
    }
  });

  test("seed phrases: a numbered grid copied column by column is read in its numbered order", () => {
    const rand = makeRand(5);
    for (let trial = 0; trial < 10; trial++) {
      const seed = makeSeed(rand, 12);
      const rows = [0, 1, 2, 3].map((r) => [0, 1, 2].map((c) => `${c * 4 + r + 1}. ${seed[c * 4 + r]}`).join("   "));
      const text = rows.join("\n");
      assert.ok(coversSeed(text, seed), `grid missed:\n${text}`);
    }
  });

  test("seed phrases: a numbered list of everyday words longer or shorter than a phrase stays quiet", () => {
    const rand = makeRand(13);
    for (const n of [10, 14, 20, 30]) {
      for (let trial = 0; trial < 40; trial++) {
        const text = randomWords(rand, n)
          .map((w, i) => `${i + 1}. ${w}`)
          .join("\n");
        assert.ok(!flagged(text), text);
      }
    }
  });

  test("seed phrases: a phrase inside a sentence of everyday words is found without a seed word", () => {
    // "can", "you", "check", "this", "please", "right", "still", "old", "one" are all BIP-39 words, so the sentence
    // and the phrase make one long run with more than a few other words on both sides.
    const rand = makeRand(19);
    const shapes = {
      checkThisPlease: (p) => `can you check this ${p} please`,
      checkThis: (p) => `can you check this ${p}`,
      pleaseHelp: (p) => `please help ${p} what is wrong`,
      whatAbout: (p) => `what about this one ${p} right`,
      isThisReal: (p) => `is this real ${p} please check`,
      stillWorks: (p) => `old one ${p} still works?`,
      testWith: (p) => `you can test with ${p} again`,
      rightAfter: (p) => `${p} right`,
    };
    for (const n of [12, 24]) {
      for (const [name, make] of Object.entries(shapes)) {
        for (let trial = 0; trial < 8; trial++) {
          const seed = makeSeed(rand, n);
          const text = make(seed.join(" "));
          assert.ok(
            coversSeed(text, seed),
            `${name} (${n} words) missed in "${text}": ${JSON.stringify(detect(text))}`,
          );
        }
      }
    }
  });

  test("seed phrases: quoted, JSON-array, pipe and slash shapes", () => {
    const rand = makeRand(23);
    const shapes = {
      emailQuote: (s) => `> ${s.slice(0, s.length / 2).join(" ")}\n> ${s.slice(s.length / 2).join(" ")}\n>\n> thanks`,
      jsonArray: (s) => `["${s.join('","')}"]`,
      jsonArraySpaced: (s) => `[ "${s.join('", "')}" ]`,
      pipes: (s) => s.join(" | "),
      slashes: (s) => s.join(" / "),
      numberColon: (s) => s.map((w, i) => `${i + 1}:${w}`).join(" "),
      numberHash: (s) => s.map((w, i) => `#${i + 1} ${w}`).join("\n"),
    };
    for (const n of [12, 24]) {
      for (const [name, make] of Object.entries(shapes)) {
        for (let trial = 0; trial < 5; trial++) {
          const seed = makeSeed(rand, n);
          const text = make(seed);
          assert.ok(
            coversSeed(text, seed),
            `${name} (${n} words) missed in "${text}": ${JSON.stringify(detect(text))}`,
          );
        }
      }
    }
    // Longer pipe or slash lists are list-shaped: a table row of everyday words stays quiet.
    for (let trial = 0; trial < 40; trial++) {
      assert.ok(!flagged(randomWords(rand, 20).join(" | ")));
      assert.ok(!flagged(randomWords(rand, 20).join(" / ")));
    }
  });

  // ---------- National ID numbers ----------

  // Brazil CPF: 9 digits and two mod-11 check digits.
  function cpfCheck(body) {
    const dv = (s) => {
      let sum = 0;
      for (let i = 0; i < s.length; i++) sum += Number(s[i]) * (s.length + 1 - i);
      const r = sum % 11;
      return r < 2 ? 0 : 11 - r;
    };
    const d1 = dv(body);
    return `${d1}${dv(body + d1)}`;
  }
  function makeCpf(rand) {
    const body = digits(rand, 9);
    return body + cpfCheck(body);
  }
  const cpfDotted = (c) => `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
  // Brazil CNPJ: 12 digits and two mod-11 check digits with weights 2-9 from the right.
  function cnpjDigit(s) {
    let sum = 0;
    for (let i = s.length - 1, w = 2; i >= 0; i--, w = w === 9 ? 2 : w + 1) sum += Number(s[i]) * w;
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  }
  function makeCnpj(rand) {
    const body = digits(rand, 8) + "0001";
    const d1 = cnpjDigit(body);
    return body + d1 + cnpjDigit(body + d1);
  }
  const cnpjDotted = (c) => `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
  // France NIR: sex, year, month, department, town, order, then a key of 97 minus the number mod 97.
  function makeNir(rand) {
    const sex = pick(rand, ["1", "2"]);
    const month = String(1 + Math.floor(rand() * 12)).padStart(2, "0");
    const dept = pick(rand, ["75", "69", "13", "2A", "2B", "33"]);
    const body = `${sex}${digits(rand, 2)}${month}${dept}${digits(rand, 6)}`;
    const n = BigInt(body.replace("2A", "19").replace("2B", "18"));
    const key = String(97n - (n % 97n)).padStart(2, "0");
    return body + key;
  }
  const nirSpaced = (v) =>
    [v.slice(0, 1), v.slice(1, 3), v.slice(3, 5), v.slice(5, 7), v.slice(7, 10), v.slice(10, 13), v.slice(13)].join(
      " ",
    );
  // Netherlands BSN: the 11-test (9×d1 + 8×d2 + … + 2×d8 − d9 is a multiple of 11).
  function makeBsn(rand) {
    for (;;) {
      const body = digits(rand, 8);
      if (body[0] === "0") continue;
      let sum = 0;
      for (let i = 0; i < 8; i++) sum += Number(body[i]) * (9 - i);
      const check = sum % 11;
      if (check < 10) return body + check;
    }
  }
  // Poland PESEL: birth date (century in the month), serial, weighted check digit.
  function makePesel(rand) {
    const year = 1950 + Math.floor(rand() * 70);
    const month = 1 + Math.floor(rand() * 12) + (year >= 2000 ? 20 : 0);
    const day = 1 + Math.floor(rand() * 28);
    const body = `${String(year % 100).padStart(2, "0")}${String(month).padStart(2, "0")}${String(day).padStart(2, "0")}${digits(rand, 4)}`;
    const w = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3];
    const sum = [...body].reduce((s, d, i) => s + Number(d) * w[i], 0);
    return body + ((10 - (sum % 10)) % 10);
  }
  // Italy codice fiscale: odd and even position values, sum mod 26 as the check letter.
  const CF_ODD = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23];
  function cfValue(ch, odd) {
    const i = /\d/.test(ch) ? Number(ch) : ch.charCodeAt(0) - 65;
    return odd ? CF_ODD[i] : i;
  }
  function cfCheck(body) {
    let sum = 0;
    for (let i = 0; i < 15; i++) sum += cfValue(body[i], i % 2 === 0);
    return String.fromCharCode(65 + (sum % 26));
  }
  function makeCf(rand) {
    const L = () => String.fromCharCode(65 + Math.floor(rand() * 26));
    const body =
      Array.from({ length: 6 }, L).join("") +
      digits(rand, 2) +
      pick(rand, [..."ABCDEHLMPRST"]) +
      String(1 + Math.floor(rand() * 28) + (rand() < 0.5 ? 40 : 0)).padStart(2, "0") +
      L() +
      digits(rand, 3);
    return body + cfCheck(body);
  }
  // Singapore NRIC/FIN: S/T (citizens) or F/G (foreigners), 7 digits, check letter from weights 2,7,6,5,4,3,2.
  function nricCheck(prefix, d) {
    const w = [2, 7, 6, 5, 4, 3, 2];
    let sum = [...d].reduce((s, ch, i) => s + Number(ch) * w[i], 0);
    if (prefix === "T" || prefix === "G") sum += 4;
    return ("ST".includes(prefix) ? "JZIHGFEDCBA" : "XWUTRQPNMLK")[sum % 11];
  }
  function makeNric(rand) {
    const prefix = pick(rand, ["S", "T", "F", "G"]);
    // A T number starts with its holder's birth year, 2000 or later.
    const d = prefix === "T" ? pad2(Math.floor(rand() * 26)) + digits(rand, 5) : digits(rand, 7);
    return prefix + d + nricCheck(prefix, d);
  }
  // South Africa ID: YYMMDD, 4-digit serial, citizenship (0/1), 8, then a Luhn digit.
  function luhnDigit(body) {
    let sum = 0;
    for (let i = body.length - 1, dbl = true; i >= 0; i--, dbl = !dbl) {
      let d = Number(body[i]);
      if (dbl) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
      sum += d;
    }
    return (10 - (sum % 10)) % 10;
  }
  function makeSaId(rand) {
    const yy = String(Math.floor(rand() * 100)).padStart(2, "0");
    const mm = String(1 + Math.floor(rand() * 12)).padStart(2, "0");
    const dd = String(1 + Math.floor(rand() * 28)).padStart(2, "0");
    const body = `${yy}${mm}${dd}${digits(rand, 4)}${pick(rand, ["0", "1"])}8`;
    return body + luhnDigit(body);
  }
  // Germany Steuer-ID: 11 digits, first not 0, one digit repeated in the first ten, ISO 7064 MOD 11,10 check.
  function steuerCheck(d10) {
    let product = 10;
    for (const ch of d10) {
      let sum = (Number(ch) + product) % 10;
      if (sum === 0) sum = 10;
      product = (sum * 2) % 11;
    }
    const check = 11 - product;
    return check === 10 ? 0 : check;
  }
  function makeSteuerId(rand) {
    for (;;) {
      const pool = [..."0123456789"].sort(() => rand() - 0.5).slice(0, 9);
      const list = [...pool, pool[Math.floor(rand() * 9)]].sort(() => rand() - 0.5);
      if (list[0] === "0") continue;
      const d10 = list.join("");
      if (/(\d)\1\1/.test(d10)) continue;
      return d10 + steuerCheck(d10);
    }
  }
  // Korea RRN: YYMMDD-G + 5 digits + check, weights 2..9,2..5. G is 1 or 2 for people born in the 1900s (here
  // 1930-1999), 3 or 4 for the 2000s (here 2000-2014).
  function makeRrn(rand) {
    const g = pick(rand, ["1", "2", "3", "4"]);
    const yy = String(g < "3" ? 30 + Math.floor(rand() * 70) : Math.floor(rand() * 15)).padStart(2, "0");
    const mm = String(1 + Math.floor(rand() * 12)).padStart(2, "0");
    const dd = String(1 + Math.floor(rand() * 28)).padStart(2, "0");
    const body = `${yy}${mm}${dd}${g}${digits(rand, 5)}`;
    const w = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
    const sum = [...body].reduce((s, d, i) => s + Number(d) * w[i], 0);
    const v = body + ((11 - (sum % 11)) % 10);
    return `${v.slice(0, 6)}-${v.slice(6)}`;
  }
  // Japan My Number: 11 digits and a check digit, weights 2-7 then 2-6 counted from the right.
  function makeMyNumber(rand) {
    const body = digits(rand, 11);
    let sum = 0;
    for (let n = 1; n <= 11; n++) sum += Number(body[11 - n]) * (n <= 6 ? n + 1 : n - 5);
    const r = sum % 11;
    return body + (r <= 1 ? 0 : 11 - r);
  }
  // China resident ID: 6-digit region, birth date, 3-digit serial, ISO 7064 MOD 11-2 check (X for 10).
  function makeChinaId(rand) {
    const year = 1950 + Math.floor(rand() * 60);
    const mm = String(1 + Math.floor(rand() * 12)).padStart(2, "0");
    const dd = String(1 + Math.floor(rand() * 28)).padStart(2, "0");
    const body = `${pick(rand, ["110101", "310104", "440305", "510107"])}${year}${mm}${dd}${digits(rand, 3)}`;
    const w = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
    const sum = [...body].reduce((s, d, i) => s + Number(d) * w[i], 0);
    return body + "10X98765432"[sum % 11];
  }
  // India PAN: 3 letters, a holder-type letter, the surname's first letter, 4 digits, a letter.
  function makePan(rand) {
    const L = () => String.fromCharCode(65 + Math.floor(rand() * 26));
    return `${L()}${L()}${L()}${pick(rand, [..."PCHFATBLJG"])}${L()}${digits(rand, 4)}${L()}`;
  }
  // Changes the last digit (or letter) so the check no longer holds.
  function breakCheck(v, good) {
    for (const ch of "0123456789ABCDEFGHJKLMNPQRSTUVWXYZ") {
      const bad = v.slice(0, -1) + ch;
      if (bad !== v && !good(bad) && /\d/.test(ch) === /\d/.test(v.slice(-1))) return bad;
    }
    throw new Error(`no broken form for ${v}`);
  }

  const ID_TRIALS = 25;

  test("national IDs: Brazil CPF and CNPJ by their check digits", () => {
    const rand = makeRand(101);
    for (let i = 0; i < ID_TRIALS; i++) {
      const cpf = makeCpf(rand);
      expectOnly(`CPF: ${cpfDotted(cpf)}`, "national_id", cpfDotted(cpf));
      expectOnly(`meu CPF é ${cpf}`, "national_id", cpf);
      expectOnly(`Cliente ${cpfDotted(cpf)} cadastrado`, "national_id", cpfDotted(cpf));
      const badCpf = breakCheck(cpf, (v) => v === cpf);
      expectNoKind(`CPF: ${cpfDotted(badCpf)}`, "national_id");
      // 11 bare digits are too common (phones, order numbers) to count without the label.
      expectNoKind(`order ${cpf} shipped`, "national_id");
      const cnpj = makeCnpj(rand);
      expectOnly(`CNPJ ${cnpjDotted(cnpj)}`, "national_id", cnpjDotted(cnpj));
      expectOnly(`Empresa ${cnpjDotted(cnpj)} ativa`, "national_id", cnpjDotted(cnpj));
      expectOnly(`CNPJ: ${cnpj}`, "national_id", cnpj);
      const badCnpj = breakCheck(cnpj, (v) => v === cnpj);
      expectNoKind(`CNPJ ${cnpjDotted(badCnpj)}`, "national_id");
      expectNoKind(`ref ${cnpj}`, "national_id");
    }
    expectNoKind("CPF: 111.111.111-11", "national_id");
  });

  test("national IDs: India PAN after its label", () => {
    const rand = makeRand(102);
    for (let i = 0; i < ID_TRIALS; i++) {
      const pan = makePan(rand);
      expectOnly(`PAN: ${pan}`, "national_id", pan);
      expectOnly(`my PAN card number is ${pan}`, "national_id", pan);
      expectOnly(`Permanent Account Number ${pan}`, "national_id", pan);
      expectNoKind(`batch code ${pan} printed`, "national_id");
    }
    // The fourth letter says who holds it; X isn't a holder type.
    expectNoKind("PAN: ABCXE1234F", "national_id");
  });

  test("national IDs: France NIR by its key", () => {
    const rand = makeRand(103);
    for (let i = 0; i < ID_TRIALS; i++) {
      const nir = makeNir(rand);
      expectOnly(`numéro de sécurité sociale : ${nir}`, "national_id", nir);
      expectOnly(`NIR ${nirSpaced(nir)}`, "national_id", nirSpaced(nir));
      expectOnly(`carte vitale ${nirSpaced(nir)} à jour`, "national_id", nirSpaced(nir));
      expectOnly(`le numéro ${nirSpaced(nir)} est le sien`, "national_id", nirSpaced(nir));
      const bad = breakCheck(nir, (v) => v === nir);
      expectNoKind(`NIR ${nirSpaced(bad)}`, "national_id");
      expectNoKind(`id ${nir.replace(/[AB]/, "0")}`, "national_id");
    }
  });

  test("national IDs: Netherlands BSN (11-test) and Poland PESEL after their label", () => {
    const rand = makeRand(104);
    for (let i = 0; i < ID_TRIALS; i++) {
      const bsn = makeBsn(rand);
      expectOnly(`BSN: ${bsn}`, "national_id", bsn);
      expectOnly(`mijn burgerservicenummer is ${bsn}`, "national_id", bsn);
      expectNoKind(`BSN: ${breakCheck(bsn, (v) => v === bsn)}`, "national_id");
      expectNoKind(`invoice ${bsn}`, "national_id");
      const pesel = makePesel(rand);
      expectOnly(`PESEL: ${pesel}`, "national_id", pesel);
      expectOnly(`numer PESEL ${pesel}`, "national_id", pesel);
      expectNoKind(`PESEL: ${breakCheck(pesel, (v) => v === pesel)}`, "national_id");
      expectNoKind(`tracking ${pesel}`, "national_id");
    }
  });

  test("national IDs: Italy codice fiscale and Singapore NRIC by their check letter", () => {
    const rand = makeRand(105);
    for (let i = 0; i < ID_TRIALS; i++) {
      const cf = makeCf(rand);
      expectOnly(`codice fiscale: ${cf}`, "national_id", cf);
      expectOnly(`Il mio CF è ${cf}`, "national_id", cf);
      expectNoKind(`codice fiscale: ${breakCheck(cf, (v) => v === cf)}`, "national_id");
      const nric = makeNric(rand);
      expectOnly(`NRIC ${nric}`, "national_id", nric);
      expectOnly(`please update ${nric} on the form`, "national_id", nric);
      expectNoKind(`NRIC ${breakCheck(nric, (v) => v === nric)}`, "national_id");
    }
  });

  test("national IDs: South Africa, Germany, Korea, Japan and China", () => {
    const rand = makeRand(106);
    for (let i = 0; i < ID_TRIALS; i++) {
      const sa = makeSaId(rand);
      expectOnly(`SA ID number: ${sa}`, "national_id", sa);
      expectOnly(`identity number ${sa}`, "national_id", sa);
      expectNoKind(`SA ID number: ${breakCheck(sa, (v) => v === sa)}`, "national_id");
      expectNoKind(`created ${sa}`, "national_id");
      const st = makeSteuerId(rand);
      expectOnly(`Steuer-ID: ${st}`, "national_id", st);
      expectOnly(`meine Steueridentifikationsnummer ist ${st}`, "national_id", st);
      expectNoKind(`Steuer-ID: ${breakCheck(st, (v) => v === st)}`, "national_id");
      expectNoKind(`Kundennummer ${st}`, "national_id");
      const rrn = makeRrn(rand);
      expectOnly(`주민등록번호 ${rrn}`, "national_id", rrn);
      expectOnly(`RRN: ${rrn}`, "national_id", rrn);
      expectOnly(`her number ${rrn} is on file`, "national_id", rrn);
      expectNoKind(`ref ${breakCheck(rrn, (v) => v === rrn)} sent`, "national_id");
      const my = makeMyNumber(rand);
      expectOnly(`マイナンバー: ${my}`, "national_id", my);
      expectOnly(`My Number ${my}`, "national_id", my);
      expectNoKind(`マイナンバー: ${breakCheck(my, (v) => v === my)}`, "national_id");
      expectNoKind(`order ${my}`, "national_id");
      const cn = makeChinaId(rand);
      expectOnly(`身份证号码 ${cn}`, "national_id", cn);
      expectOnly(`resident ID ${cn}`, "national_id", cn);
      expectOnly(`${cn}`, "national_id", cn);
      expectNoKind(`${breakCheck(cn, (v) => v === cn)}`, "national_id");
    }
  });

  test("national IDs: order numbers, timestamps, phone numbers and long ids stay quiet", () => {
    const rand = makeRand(107);
    for (let i = 0; i < 300; i++) {
      const ms = String(1600000000000 + Math.floor(rand() * 200000000000));
      expectNoKind(`created_at: ${ms}`, "national_id");
      expectNoKind(`Order #${digits(rand, 11)} has shipped`, "national_id");
      expectNoKind(`ticket ${digits(rand, 9)} closed`, "national_id");
      expectNoKind(`call me on +55 11 9${digits(rand, 4)}-${digits(rand, 4)}`, "national_id");
      expectNoKind(`"id": "${digits(rand, 18)}"`, "national_id");
      // A Korean-shaped number needs a real date and a gender digit as well as its check digit.
      expectNoKind(`build 99${13 + Math.floor(rand() * 87)}01-${digits(rand, 7)}`, "national_id");
    }
  });

  // The ID numbers that only count after their label, each with a value, its label and a key or column name.
  function labelOnlyIds(rand) {
    const pesel = makePesel(rand);
    return [
      ["CPF", makeCpf(rand), "cpf", "cpfNumber", "numero_cpf"],
      ["CNPJ", makeCnpj(rand), "cnpj", "cnpjEmpresa", "cnpj_cliente"],
      ["PAN", makePan(rand), "PAN", "panNumber", "pan_no"],
      ["NIR", makeNir(rand), "NIR", "numeroSecu", "nir_patient"],
      ["BSN", makeBsn(rand), "BSN", "bsnNummer", "klant_bsn"],
      ["PESEL", pesel, "PESEL", "peselNumber", "nr_pesel"],
      ["SA ID", makeSaId(rand), "ID number", "saIdNumber", "sa_id_number"],
      ["Steuer-ID", makeSteuerId(rand), "Steuer-ID", "steuerIdNr", "steuer_id"],
      ["RRN", makeRrn(rand), "RRN", "rrnNo", "resident_registration_number"],
      ["My Number", makeMyNumber(rand), "My Number", "myNumber", "my_number"],
    ];
  }

  test("national IDs: label-only numbers in a CSV column, a table or a camelCase or snake_case key", () => {
    const rand = makeRand(108);
    for (let trial = 0; trial < 10; trial++) {
      for (const [name, v, label, camel, snake] of labelOnlyIds(rand)) {
        const shapes = {
          csv: `nome,${label.toLowerCase()},email\nAna Silva,${v},ana@example.com`,
          csvSecondRow: `name;${label};city\nBruno Lima;000;Recife\nAna Silva;${v};Lisboa`,
          tsv: `name\t${label}\nAna\t${v}`,
          mdTable: `| Nome | ${label} |\n|---|---|\n| Ana | ${v} |`,
          camelJson: `{"${camel}":"${v}","nome":"Ana"}`,
          snakeJson: `{"${snake}": "${v}"}`,
          snakeYaml: `${snake}: ${v}`,
          query: `https://api.example.com/users?${camel}=${v}&page=2`,
          labelAbove: `${label}:\n${v}`,
        };
        for (const [shape, text] of Object.entries(shapes)) {
          const found = detect(text).national_id || [];
          assert.ok(
            found.includes(v),
            `${name} ${shape} missed in ${JSON.stringify(text)}: ${JSON.stringify(detect(text))}`,
          );
        }
        // A number that fails its check stays quiet in the same column. PAN has no check to fail, and a labelled
        // RRN needs only its date (newer ones have no check digit).
        if (name !== "PAN" && name !== "RRN") {
          const bad = breakCheck(v, (x) => x === v);
          expectNoKind(`nome,${label.toLowerCase()},email\nAna Silva,${bad},ana@example.com`, "national_id");
        }
      }
    }
    // A spaced CPF or PESEL after its label.
    for (let trial = 0; trial < 10; trial++) {
      const cpf = makeCpf(rand);
      const cpfSpaced = `${cpf.slice(0, 3)} ${cpf.slice(3, 6)} ${cpf.slice(6, 9)} ${cpf.slice(9)}`;
      expectOnly(`CPF: ${cpfSpaced}`, "national_id", cpfSpaced);
      const pesel = makePesel(rand);
      const peselSpaced = `${pesel.slice(0, 3)} ${pesel.slice(3, 6)} ${pesel.slice(6, 9)} ${pesel.slice(9)}`;
      expectOnly(`PESEL: ${peselSpaced}`, "national_id", peselSpaced);
    }
    // A column whose header isn't an ID label says nothing, and neither does a key that only contains the letters.
    const cpf = makeCpf(rand);
    expectNoKind(`order_id,total\n${cpf},49.90`, "national_id");
    expectNoKind(`{"companyNumber":"${cpf}"}`, "national_id");
    expectNoKind(`{"spanId":"${cpf}"}`, "national_id");
  });

  // A Korean RRN with a chosen birth date and sex/century digit, and a valid check digit.
  function rrnWith(rand, yy, mm, dd, g) {
    const body = `${yy}${mm}${dd}${g}${digits(rand, 5)}`;
    const w = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
    const sum = [...body].reduce((s, d, i) => s + Number(d) * w[i], 0);
    const v = body + ((11 - (sum % 11)) % 10);
    return `${v.slice(0, 6)}-${v.slice(6)}`;
  }
  // A China-ID-shaped number with a chosen start and date, and a valid check character.
  function cnWith(rand, start, ymd) {
    const body = `${start}${ymd}${digits(rand, 3)}`;
    const w = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
    const sum = [...body].reduce((s, d, i) => s + Number(d) * w[i], 0);
    return body + "10X98765432"[sum % 11];
  }
  const recentDate = (rand) => [
    2017 + Math.floor(rand() * 10),
    1 + Math.floor(rand() * 12),
    1 + Math.floor(rand() * 28),
  ];

  test("national IDs: order and reference numbers shaped like bare IDs stay quiet", () => {
    const rand = makeRand(109);
    for (let i = 0; i < 100; i++) {
      // A dashed reference dated in the last ten years, checksum and all: a child born then, or someone over 100.
      const [y, m, d] = recentDate(rand);
      const ref = rrnWith(rand, pad2(y % 100), pad2(m), pad2(d), pick(rand, ["1", "2", "3", "4"]));
      expectNoKind(`Commande: ${ref}`, "national_id");
      expectNoKind(`your reference ${ref} is confirmed`, "national_id");
      // A store number, a recent order date and a sequence number: an order number, not a resident ID.
      const order = cnWith(rand, digits(rand, 6).replace(/^0/, "1"), `${y}${pad2(m)}${pad2(d)}`);
      expectNoKind(`Order ${order} shipped`, "national_id");
      // Born in 2091.
      expectNoKind(`user ${cnWith(rand, "110101", `2091${pad2(m)}${pad2(d)}`)} joined`, "national_id");
      // A region code no province has.
      expectNoKind(`id ${cnWith(rand, "291234", `1985${pad2(m)}${pad2(d)}`)}`, "national_id");
      // A SKU or reference after its own label.
      const nric = makeNric(rand);
      expectNoKind(`Bestellung: ${nric}`, "national_id");
      expectNoKind(`SKU ${nric} back in stock`, "national_id");
      expectNoKind(`ref ${cpfDotted(makeCpf(rand))}`, "national_id");
      expectNoKind(`Pedido nº ${cpfDotted(makeCpf(rand))}`, "national_id");
    }
    // A column of references where most fail the check: the few that pass are chance, not IDs.
    for (let trial = 0; trial < 10; trial++) {
      const rows = [];
      for (let r = 0; r < 30; r++) {
        const yy = pad2(60 + Math.floor(rand() * 40));
        rows.push(
          `${r + 1},${yy}${pad2(1 + Math.floor(rand() * 12))}${pad2(1 + Math.floor(rand() * 28))}-1${digits(rand, 6)},ok`,
        );
        rows.push(
          `${r + 1},110101${1960 + Math.floor(rand() * 40)}0${1 + Math.floor(rand() * 9)}1${digits(rand, 5)},ok`,
        );
        rows.push(`${r + 1},${digits(rand, 3)}.${digits(rand, 3)}.${digits(rand, 3)}-${digits(rand, 2)},ok`);
      }
      expectNoKind(`n,ref,status\n${rows.join("\n")}`, "national_id");
    }
  });

  test("national IDs: bare IDs still count in a list of real ones and in ordinary sentences", () => {
    const rand = makeRand(110);
    for (let trial = 0; trial < 10; trial++) {
      const cpfs = Array.from({ length: 6 }, () => cpfDotted(makeCpf(rand)));
      assert.deepEqual(detect(cpfs.join("\n")).national_id, cpfs);
      const cns = Array.from({ length: 6 }, () => makeChinaId(rand));
      assert.deepEqual(detect(cns.map((c) => `Ana,${c},ok`).join("\n")).national_id, cns);
      // Adults: born 1930-2010.
      const yy = 30 + Math.floor(rand() * 70);
      const rrn = rrnWith(
        rand,
        pad2(yy),
        pad2(1 + Math.floor(rand() * 12)),
        pad2(1 + Math.floor(rand() * 28)),
        pick(rand, ["1", "2"]),
      );
      expectOnly(`her number ${rrn} is on file`, "national_id", rrn);
      const t = rrnWith(rand, pad2(Math.floor(rand() * 10)), "05", "17", pick(rand, ["3", "4"]));
      expectOnly(`his number is ${t}`, "national_id", t);
    }
  });
}

// ---------- Irish and New Zealand IDs ----------
{
  require("../load-engine.js")("rules", "detect");

  function detect(text) {
    return Object.fromEntries(globalThis.Clotr.detect(text).map((r) => [r.id, r.matches]));
  }

  function expectOnly(text, id, match) {
    const found = detect(text);
    assert.deepEqual(Object.keys(found), [id], `${JSON.stringify(text)} → ${JSON.stringify(found)}`);
    if (match !== undefined) assert.deepEqual(found[id], [match]);
  }

  function expectNoKind(text, id) {
    assert.equal(detect(text)[id], undefined, `${JSON.stringify(text)} should not be ${id}`);
  }

  const PPS_CHECKS = "WABCDEFGHIJKLMNOPQRSTUV";
  const NHI_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const IRD_PRIMARY = [3, 2, 7, 6, 5, 4, 3, 2];
  const IRD_SECONDARY = [7, 4, 3, 2, 5, 2, 7, 6];

  function makePps(base, second = "") {
    const weighted = [...base].reduce((sum, digit, i) => sum + Number(digit) * [8, 7, 6, 5, 4, 3, 2][i], 0);
    const extra = second ? (second.charCodeAt(0) - 64) * 9 : 0;
    return base + PPS_CHECKS[(weighted + extra) % 23] + second;
  }

  function makeIrd(base) {
    const padded = base.padStart(8, "0");
    const checkFor = (weights) => {
      const remainder = [...padded].reduce((sum, digit, i) => sum + Number(digit) * weights[i], 0) % 11;
      return remainder === 0 ? 0 : 11 - remainder;
    };
    const primary = checkFor(IRD_PRIMARY);
    const secondary = primary === 10;
    const check = secondary ? checkFor(IRD_SECONDARY) : primary;
    assert.ok(check < 10, `synthetic IRD base ${base} must have a valid check digit`);
    return { value: base + check, secondary };
  }

  function makeNhi(body, modulus) {
    const sum = [...body].reduce((total, char, i) => {
      const value = /[A-Z]/.test(char) ? NHI_LETTERS.indexOf(char) + 1 : Number(char);
      return total + value * (7 - i);
    }, 0);
    if (modulus === 11) {
      const remainder = sum % 11;
      const check = 11 - remainder;
      assert.ok(remainder !== 0 && check <= 9, "synthetic old-format NHI must have a numeric check digit");
      return body + check;
    }
    return body + NHI_LETTERS[23 - (sum % 23) - 1];
  }

  test("Irish PPS numbers: English and Irish labels, separators and bare checked values", () => {
    const pps = makePps("1234" + "567");
    const ppsWithSuffix = makePps("1234" + "568", "A");
    for (const text of [
      `my PPS number is ${pps}`,
      `PPSN: ${ppsWithSuffix}`,
      `Uimhir phearsanta seirbhíse poiblí: ${pps}`,
      `Uimhir PSP ${ppsWithSuffix}`,
    ]) {
      const expected = text.includes(ppsWithSuffix) ? ppsWithSuffix : pps;
      expectOnly(text, "national_id", expected);
    }

    const spaced = `${pps.slice(0, 3)} ${pps.slice(3, 7)}-${pps.slice(7)}`;
    expectOnly(`My PPSN is ${spaced}`, "national_id", spaced);
    expectOnly(spaced, "national_id", spaced);
    expectOnly(pps, "national_id", pps);

    const wrongCheck = pps.slice(0, 7) + (pps[7] === "A" ? "B" : "A");
    expectNoKind(`my PPS number is ${wrongCheck}`, "national_id");
    expectNoKind(wrongCheck, "national_id");
  });

  test("New Zealand IRD numbers: 8 and 9 digits, both weight sets, labels and separators", () => {
    const eightDigits = makeIrd("1234" + "567");
    const nineDigits = makeIrd("1234" + "5684");
    assert.equal(eightDigits.secondary, false);
    assert.equal(nineDigits.secondary, true);

    expectOnly(`my IRD number is ${eightDigits.value}`, "national_id", eightDigits.value);
    const grouped = `${nineDigits.value.slice(0, 3)}-${nineDigits.value.slice(3, 6)}-${nineDigits.value.slice(6)}`;
    expectOnly(`New Zealand IRD: ${grouped}`, "national_id", grouped);
    expectOnly(`Inland Revenue number ${nineDigits.value}`, "national_id", nineDigits.value);

    const wrongCheck = nineDigits.value.slice(0, -1) + ((Number(nineDigits.value.at(-1)) + 1) % 10);
    expectNoKind(`my IRD number is ${wrongCheck}`, "national_id");
    expectNoKind(`IRD number: ${grouped.slice(0, -1)}${(Number(grouped.at(-1)) + 1) % 10}`, "national_id");
    const aboveRange = makeIrd("2000" + "0000");
    assert.ok(Number(aboveRange.value) > 200_000_000);
    expectNoKind(`IRD number ${aboveRange.value}`, "national_id");
    // IRD digits share too much with order numbers, phone numbers and dates for bare detection.
    for (const text of [
      `Order ${eightDigits.value}`,
      `Call ${eightDigits.value}`,
      "The event is on 2026-11-02",
      "Order 12-345-678",
    ]) {
      expectNoKind(text, "national_id");
    }
  });

  test("New Zealand NHI numbers: old mod-11 and expanded mod-23 checks, labelled and bare", () => {
    const oldNhi = makeNhi("ZZZ" + "000", 11);
    const newNhi = makeNhi("ZZZ" + "00" + "A", 23);
    assert.equal(oldNhi, "ZZZ0008");
    assert.equal(newNhi, "ZZZ00AC");

    for (const value of [oldNhi, newNhi]) {
      expectOnly(`my NHI number is ${value}`, "national_id", value);
      expectOnly(value, "national_id", value);
      const invalid = value.slice(0, -1) + (value.at(-1) === "A" ? "B" : "A");
      expectNoKind(`NHI: ${invalid}`, "national_id");
      expectNoKind(invalid, "national_id");
    }

    for (const text of ["Order ABC1234", "Call me on 0211234567", "The date is 2026-11-02"]) {
      expectNoKind(text, "national_id");
    }
  });

  test("New Zealand driver licence numbers use the existing labelled licence kind", () => {
    const fakeLicence = "AB" + "123456";
    expectOnly(`my New Zealand driver licence number is ${fakeLicence}`, "drivers_license", fakeLicence);
    expectOnly(`NZ driver's license: ${fakeLicence}`, "drivers_license", fakeLicence);
    expectNoKind(fakeLicence, "drivers_license");
  });
}

// ---------- ID column headers ----------
{
  require("../load-engine.js")("rules", "detect");

  const ids = (text) => globalThis.Clotr.detect(text).find((r) => r.id === "national_id")?.matches || [];

  const belgium = (body) => body + String(97 - (Number(body) % 97)).padStart(2, "0");
  const czech = (body) => {
    const check = Number(body) % 11;
    assert.ok(check < 10, "rodné číslo check must be a digit");
    return body + check;
  };

  const BE = ["850730123", "920214456", "770911088"].map(belgium);
  const RC = ["855101123", "905203321", "760412001"].map(czech);
  const RC_SLASHED = RC.map((v) => `${v.slice(0, 6)}/${v.slice(6)}`);
  const NAMES = ["Anna Novak", "Marc Dupont", "Eva Horak"];

  // A header row, then one row per number, with the name first and the number second.
  const table = (sep, header, values) =>
    [["Nom", header].join(sep), ...values.map((v, i) => [NAMES[i], v].join(sep))].join("\n");
  const SEPARATORS = { comma: ",", tab: "\t", pipe: " | " };

  test("the headers' words already find these numbers in prose", () => {
    assert.deepEqual(ids(`Numéro national : ${BE[0]}`), [BE[0]]);
    assert.deepEqual(ids(`r. č. ${RC_SLASHED[0]}`), [RC_SLASHED[0]]);
  });

  for (const [name, sep] of Object.entries(SEPARATORS)) {
    test(`a "Numéro national" column finds its numbers (${name} separated)`, () => {
      for (const header of ["Numéro national", "Numero national", "NUMÉRO NATIONAL", "numero_national"]) {
        assert.deepEqual(ids(table(sep, header, BE)), BE, header);
      }
    });

    test(`an "r. č." column finds its numbers (${name} separated)`, () => {
      for (const header of ["r. č.", "r.č.", "R. Č."]) {
        assert.deepEqual(ids(table(sep, header, RC)), RC, header);
        assert.deepEqual(ids(table(sep, header, RC_SLASHED)), RC_SLASHED, `${header} with slashes`);
      }
    });
  }

  test("headers that worked before still find their numbers", () => {
    assert.deepEqual(ids(table(",", "Rijksregisternummer", BE)), BE);
    assert.deepEqual(ids(table(",", "Registre national", BE)), BE);
    assert.deepEqual(ids(table(",", "NISS", BE)), BE);
    assert.deepEqual(ids(table("\t", "rodné číslo", RC)), RC);
    assert.deepEqual(ids(table(" | ", "Rodne cislo", RC_SLASHED)), RC_SLASHED);
  });

  test("the same numbers under an unrelated header stay quiet", () => {
    for (const sep of Object.values(SEPARATORS)) {
      for (const header of ["Référence", "Numéro", "Code national", "national", "r.", "Numéro de commande"]) {
        assert.deepEqual(ids(table(sep, header, BE)), [], `${header} over Belgian numbers`);
        assert.deepEqual(ids(table(sep, header, RC_SLASHED)), [], `${header} over Czech numbers`);
      }
    }
  });

  test("numbers that fail their check stay quiet under the new headers", () => {
    const broken = (v) => v.slice(0, -1) + ((Number(v.slice(-1)) + 1) % 10);
    assert.deepEqual(ids(table(",", "Numéro national", BE.map(broken))), []);
    assert.deepEqual(ids(table(",", "r. č.", RC.map(broken))), []);
  });
}

// ---------- Years, help lines, money and other sites' account IDs ----------
{
  require("../load-engine.js")("rules", "detect");

  function detect(text) {
    return Object.fromEntries(globalThis.Clotr.detect(text).map((r) => [r.id, r.matches]));
  }

  // Each case is [line, kind, the values found].
  function expectFound(cases) {
    const wrong = [];
    for (const [line, kind, ...values] of cases) {
      const found = detect(line);
      if (JSON.stringify(found[kind]) !== JSON.stringify(values)) {
        wrong.push(`${JSON.stringify(line)} → ${JSON.stringify(found)}`);
      }
    }
    assert.deepEqual(wrong, [], "these should still be found");
  }

  test("New Zealand health numbers count on their own, beside a health word and under a column or key", () => {
    const row = "Sam,ZZZ0016,seen by the night team and sent home with a follow-up in two weeks";
    expectFound([
      ["NHI: ZZZ0016", "national_id", "ZZZ0016"],
      ["my NHI number is ZZZ0016", "national_id", "ZZZ0016"],
      ["patient ZZZ0016 was seen today", "national_id", "ZZZ0016"],
      ["National Health Index ZZZ0016", "national_id", "ZZZ0016"],
      ["ZZZ0016 was moved to another hospital", "national_id", "ZZZ0016"],
      ["ZZZ0016", "national_id", "ZZZ0016"],
      ["ZZZ0016.\n", "national_id", "ZZZ0016"],
      ["ZZZ0016, ZZZ0024", "national_id", "ZZZ0016", "ZZZ0024"],
      ['{"nhi":"ZZZ0016"}', "national_id", "ZZZ0016"],
      ['{"patientId":"ZZZ0016"}', "national_id", "ZZZ0016"],
      ['{"NHINumber":"ZZZ0016"}', "national_id", "ZZZ0016"],
      ['{"NHIIdentifier":"ZZZ0016"}', "national_id", "ZZZ0016"],
      ['{"NHIValue":"ZZZ0016"}', "national_id", "ZZZ0016"],
      ['{"patientNHIValue":"ZZZ0016"}', "national_id", "ZZZ0016"],
      ["name,NHIValue\nSam,ZZZ0016\nAna,ZZZ0024", "national_id", "ZZZ0016", "ZZZ0024"],
      ["name,NHINumber\nSam,ZZZ0016\nAna,ZZZ0024", "national_id", "ZZZ0016", "ZZZ0024"],
      ["name,NHI\nSam,ZZZ0016\nAna,ZZZ0024", "national_id", "ZZZ0016", "ZZZ0024"],
      ["name,patient_nhi\nSam,ZZZ0016", "national_id", "ZZZ0016"],
      // A row too long for the header to be close to the next one.
      [`name,NHI,seen,notes\n${row}\n${row.replace("ZZZ0016", "ZZZ0024")}`, "national_id", "ZZZ0016", "ZZZ0024"],
      [`Patients seen today\n${row}\n${row.replace("ZZZ0016", "ZZZ0024")}`, "national_id", "ZZZ0016", "ZZZ0024"],
    ]);
  });

  test("passport, license, Medicare and insurance numbers count when they start like a year or a help line", () => {
    expectFound([
      ["passport A12345678", "passport", "A12345678"],
      ["passport number 123456789", "passport", "123456789"],
      ["my passport is 20261234", "passport", "20261234"],
      ["driver's license: D1234567", "drivers_license", "D1234567"],
      ["DL# 20251234", "drivers_license", "20251234"],
      ["Medicare 1EG4-TE5-MK73", "medicare_id", "1EG4-TE5-MK73"],
      ["medicare number 123456789A", "medicare_id", "123456789A"],
      ["health card 1234-567-897-AB", "medicare_id", "1234-567-897-AB"],
      ["health card 2012-654-321-AB", "medicare_id", "2012-654-321-AB"],
      ["insurance id 2026ABC451", "insurance_id", "2026ABC451"],
      ["policy number 2023-0712-4458", "insurance_id", "2023-0712-4458"],
      ["member ID 800-ABC1234", "insurance_id", "800-ABC1234"],
      // Written in groups, the first group is what's read.
      ["health card 1987 654 321 AB", "medicare_id", "1987"],
      ["policy number 2023 0712 4458", "insurance_id", "2023"],
      ["policy number 2023/4458/991", "insurance_id", "2023"],
      ["policy number 2023/HLT/44581", "insurance_id", "2023"],
      // Medical records can be this short, so a year counts there.
      ["MRN 20231187", "medical_record", "20231187"],
      ["MRN 2023", "medical_record", "2023"],
      ["patient id 1987", "medical_record", "1987"],
      ["medical record number 2001", "medical_record", "2001"],
    ]);
  });

  test("bank accounts count with an ID or number word, in groups, and with an amount written after them", () => {
    expectFound([
      ["bank account 48291736", "bank_account", "48291736"],
      ["checking account: 12345678901", "bank_account", "12345678901"],
      ["savings account 250000", "bank_account", "250000"],
      ["account 45 000 123", "bank_account", "45 000 123"],
      ["account number is 1234 5678 9012", "bank_account", "1234 5678 9012"],
      ["bank account ID 48291736", "bank_account", "48291736"],
      ["checking account ID 48291736", "bank_account", "48291736"],
      ["savings account ID: 48291736", "bank_account", "48291736"],
      ["Please wire funds to Account ID 48291736.", "bank_account", "48291736"],
      ["Our bank is Example Trust, account ID: 48291736", "bank_account", "48291736"],
      ["routing 021000021, account ID 48291736", "bank_account", "48291736", "021000021"],
      ["Please send an ACH payment to Account ID 48291736", "bank_account", "48291736"],
      ["SWIFT transfer to Account ID 48291736", "bank_account", "48291736"],
      ["account 48291736", "bank_account", "48291736"],
      ["account number 48291736", "bank_account", "48291736"],
      ["acct # 48291736", "bank_account", "48291736"],
      ["acct no. 48291736", "bank_account", "48291736"],
      ["account 482917 pending review", "bank_account", "482917"],
      ["transfer from account 482917 $500", "bank_account", "482917"],
      ["wire to account 482917 USD 500", "bank_account", "482917"],
      ["Account: 48291736 USD", "bank_account", "48291736"],
      ["account 4829173 requests a password reset", "bank_account", "4829173"],
      ["bank account 4820-1937-5564 pays the AWS bill", "bank_account", "4820-1937-5564"],
    ]);
  });

  test("an account number counts when the currency after it belongs to the next amount or column", () => {
    expectFound([
      ["wire to account 482917 USD $500", "bank_account", "482917"],
      ["wire to account 482917 USD 500 monthly", "bank_account", "482917"],
      ["wire to account 482917 USD 500. Months later it bounced", "bank_account", "482917"],
      ["Account 482917\tUSD\t500.00", "bank_account", "482917"],
      ["Account 482917     USD              500.00", "bank_account", "482917"],
      ["Account 482917 USD -500.00", "bank_account", "482917"],
      ["Account 482917 USD (500.00)", "bank_account", "482917"],
      ["Account: 482917\nUSD\n500", "bank_account", "482917"],
      ["Account: 4829173\nDollars: 500", "bank_account", "4829173"],
      ["número de cuenta 1234567890 GBP", "bank_account", "1234567890"],
      ["número de cuenta 48291736 £500", "bank_account", "48291736"],
      ["número de cuenta 48291736            USD", "bank_account", "48291736"],
    ]);
  });

  function expectQuiet(lines) {
    const loud = [];
    for (const line of lines) {
      const found = detect(line);
      if (Object.keys(found).length) loud.push(`${JSON.stringify(line)} → ${JSON.stringify(found)}`);
    }
    assert.deepEqual(loud, [], "these should stay quiet");
  }

  test("a standard, a lint rule or a course code that passes the New Zealand check stays quiet", () => {
    expectQuiet([
      "import json  # noqa: PLC0415",
      "see RFC8259 for JSON",
      "as RFC5322 says",
      "PHY2049 homework",
      "ruff check --select PLC0415",
    ]);
  });

  test("a year or a help line after passport, Medicare, a license or a policy stays quiet", () => {
    expectQuiet([
      "What are the Medicare 2026 Part B premiums?",
      "Medicare 2025 2026 premiums",
      "Medicare 2026 202.90 a month",
      "US passport 2026 fees",
      "passport 2025/26 fees",
      "Honda Passport 2026 towing capacity",
      "driver's license 2025 REAL ID deadline",
      "DL: 2025-26 rules",
      "health card 2026 renewal Ontario",
      "Call Medicare 800-633-4227",
      "Medicare: 1-800-633-4227",
      "Medicare: 1-800-MEDICARE",
      "HR Policy No. 2023-07: remote work",
      "HR policy number 2023-2024",
    ]);
  });

  test("a currency still makes an amount with a list, a percent or a count after it", () => {
    expectQuiet([
      "1. Cuenta de ahorros: 850000 CLP\n2. Cuenta corriente: 320000 CLP\n3. Efectivo: 40000 CLP",
      "1. Cuenta de ahorros: 150000 €\n2. Fondo: 20000 €",
      "1. Cuenta de ahorros: 150000 USD\r\n2. Fondo: 20000 USD",
      "Cuenta de ahorros: 150000€\n3 meses de sueldo",
      "Cuenta corriente 250000 MXN\n2 tarjetas de crédito",
      "Cuenta corriente: 250000 ARS\n\n15/03 transferencia",
      "Tengo en mi cuenta de ahorros 250000 MXN 10% anual, ¿conviene?",
      "Tengo en mi cuenta de ahorros 250000 $ 10% anual",
      "Tengo en mi cuenta de ahorros 250000 COP 12 meses",
      "Tengo en mi cuenta de ahorros 250000 USD 2 hijos y una hipoteca",
      "Tengo en mi cuenta de ahorros 250000 USDT",
      "Tengo en mi cuenta de ahorros 250000 euritos",
      "1. Savings account: 150000 USD\n2. Checking account: 120000 USD",
      "1. Savings account: 150000 €\n2. Checking account: 120000 €",
      "1. Savings account: 150000 USD\r\n2. Cash: 900 USD",
      "Savings account: 150000$\n3 months of pay",
      "I have a savings account, 250000 USD 4.5% APY",
      "savings account 250000 USD 4.5% APY",
      "savings account 250000 € 10 % a year",
      "savings account 250000 USD (4.5% APY)",
      "savings account 250000 GBP 12 months",
      "savings account 250000 USD 12-month CD",
    ]);
  });

  test("money in an account and an AWS account ID stay quiet", () => {
    expectQuiet([
      "Savings account: 45,000.00",
      "Checking account 3,245.67",
      "Checking account 3245.67",
      "savings account 45.000,00",
      "savings account 1,50,000.00",
      "my bank account is 150000 euros",
      "savings account 150000€",
      "Free account: 100,000 requests per month",
      "cuenta de ahorros 45.000,00",
      "AWS account ID: 4820-1937-5564",
      "AWS account 4820-1937-5564",
      "AWS account ID: 482019375564",
    ]);
  });
}
