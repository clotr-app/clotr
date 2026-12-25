// Phone and card numbers, written in digits or number words, and the everyday numbers around them.
// Each topic has its own block below, so its helpers keep their short names.
"use strict";

const { assertWorkLinear } = require("../work.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// ---------- Numbers in everyday prose ----------
// Everyday prose in other languages is full of numbers: dates with times, prices, populations, ISBNs, bus lines,
// lottery draws and order numbers. None of them is a phone or a card, and the phones and cards written next to
// them still are. All values are made up.
{
  require("../load-engine.js")("rules", "detect");

  const detect = (text) => Object.fromEntries(globalThis.Clotr.detect(text).map((r) => [r.id, r.matches]));

  function expectQuiet(messages) {
    const loud = messages.map((m) => [m, detect(m)]).filter(([, found]) => Object.keys(found).length);
    assert.deepEqual(
      loud.map(([m, found]) => `${JSON.stringify(found)} <- ${m}`),
      [],
    );
  }

  test("a date with its hour isn't a phone, in any order of year, month and day", () => {
    expectQuiet([
      "截止日期：2025-03-22 22:04，请按时提交。",
      "締切は2025/03/22 22:04です。",
      "Am 22.04.2026 07 Uhr 45 geht es los.",
      "The upload window closes 2025-03-22 22:04 sharp.",
    ]);
  });

  test("a dated reference (year, month, then a counter) isn't a phone", () => {
    expectQuiet([
      "Die Rechnung 2025-10-0471 über 1.234,56 € ist bis zum 30.11.2025 fällig.",
      "Invoice 2026-10-1485 is due next week.",
    ]);
  });

  test("an amount written with thousands groups and decimals isn't a phone", () => {
    expectQuiet([
      "Das kostet 23.392.382,41 € inkl. MwSt.",
      "Preço: R$ 123.456.789,00 à vista.",
      "It costs $23,392,382.41 in total.",
    ]);
  });

  test("an amount or a count right next to its currency or noun isn't a phone", () => {
    expectQuiet([
      "Budget : 712 345 678 € sur cinq ans.",
      "Im Jahr 2028 wurden 610.692.216 Fahrgäste gezählt.",
      "La ciudad pasó a 712 345 678 habitantes según la proyección.",
    ]);
  });

  test("an ISBN isn't a phone", () => {
    expectQuiet(["El libro tiene ISBN 978-99-574-6437-8.", "Le roman (978-2-07-036024-8) est en rupture de stock."]);
  });

  test("numbers listed with commas aren't a phone", () => {
    expectQuiet(["Linhas 681, 646, 943 e 145 passam lá.", "Bus routes 201, 555, 0136 and 145 stop there."]);
  });

  test("a lottery draw or a row of small numbers isn't a phone", () => {
    expectQuiet(["Los números de la lotería: 4 8 16 14 44 14.", "Die Lottozahlen waren 18 15 46 3 31 35."]);
  });

  test("an order number grouped 3-7-7 isn't a phone", () => {
    expectQuiet([
      "Bestellnummer 302-4471882-1190245, bitte bis 10.11.2025 zurücksenden.",
      "मेरा ऑर्डर नंबर 403-5512378-9921034 है, डिलीवरी 05/11/2025 तक होनी थी।",
      "302-4471882-1190245 hasn't arrived yet.",
    ]);
  });

  test("a number named as an order, invoice, booking or tracking number isn't a phone, in eight languages", () => {
    expectQuiet([
      "Meine Bestellnummer 715-3425577 ist noch nicht angekommen.",
      "Rechnungsnummer 3489635250, bitte prüfen.",
      "Meine Sendungsnummer 8602-907878 hängt seit Tagen fest.",
      "Ma commande n° 837.140.668 n'est toujours pas arrivée.",
      "Le numéro de suivi 910-8833885 ne donne rien.",
      "Facture n° 5756-435743 réglée hier.",
      "Meu código de rastreio 54 75 60 85 97 não atualiza.",
      "A nota fiscal 930-694-1790 veio errada.",
      "Mi número de seguimiento 0736 5171 2450 sigue sin moverse.",
      "Il mio ordine n. 675-506-8315 non è ancora arrivato.",
      "注文番号353-447-8371の荷物がまだ届きません。",
      "ご予約番号881.343.593でお願いします。",
      "运单号687.358.449的包裹还没到。",
      "快递单号619 462 669显示已签收。",
      "मेरा ट्रैकिंग नंबर 3197-401257 है।",
      "मेरा PNR नंबर 660.613.394 है।",
      "رقم الطلب 8653-978734 لم يصل بعد.",
      "رقم الحجز 882.633.972 مؤكد.",
      "رقم العضوية 69 29 68 14 27 لم يتغير.",
      "我的会员号391-249-1858还能用吗？",
    ]);
  });

  test("an unbroken order number that happens to pass the card check isn't a card", () => {
    expectQuiet([
      "订单号6558568867488107还没发货。",
      "Order number 6558568867488107 hasn't shipped.",
      "Il mio numero di tracking 5684227892460636 non è ancora arrivato.",
      "Il mio ordine n. 5684227892460636 non è ancora arrivato.",
    ]);
  });

  // What stays: the same numbers next to a phone, card or phone word.
  test("phones and cards next to these numbers are still found", () => {
    const cases = [
      ["Llámame al 612 345 678 cuando puedas.", "phone_number", "612 345 678"],
      ["call me at 202, 555, 0136", "phone_number", "202, 555, 0136"],
      ["Llámame al 612, 345, 678", "phone_number", "612, 345, 678"],
      ["Bizum de 20 € al 612 345 678", "phone_number", "612 345 678"],
      ["12/04/2026 202-555-0136", "phone_number", "202-555-0136"],
      ["2025-11-03 202-555-0136 called", "phone_number", "202-555-0136"],
      ["ISBN 978-1-4028-9462-6, questions to 978-555-0136", "phone_number", "978-555-0136"],
      ["the numbers 2 0 2 5 5 5 0 1 3 6 are my cell", "phone_number", "2 0 2 5 5 5 0 1 3 6"],
      ["Bestellnummer 302-4471882, ruf mich an unter 0171 2345678", "phone_number", "0171 2345678"],
      ["Order 123, call me at 202-555-0136", "phone_number", "202-555-0136"],
      ["电话：注文番号の件は090-1234-5678まで", "phone_number", "090-1234-5678"],
      ["my card for order 4111 1111 1111 1111", "credit_card", "4111 1111 1111 1111"],
      ["Bestellnummer 4111 1111 1111 1111", "credit_card", "4111 1111 1111 1111"],
      ["Bestellnummer: Visa 4111111111111111", "credit_card", "4111111111111111"],
    ];
    for (const [text, kind, value] of cases) {
      const found = detect(text);
      assert.ok((found[kind] || []).includes(value), `${text} → ${JSON.stringify(found)}`);
    }
  });

  // Everyday messages in eight more languages, heavy on numbers, must not warn at all. Unlike the English and Spanish
  // corpora there's no list of accepted warnings, so any warning fails.
  const EVERYDAY = [
    ["normal-messages-es-numbers.txt", 25],
    ["normal-messages-fr.txt", 40],
    ["normal-messages-de.txt", 38],
    ["normal-messages-pt.txt", 38],
    ["normal-messages-ja.txt", 25],
    ["normal-messages-zh.txt", 25],
    ["normal-messages-hi.txt", 20],
    ["normal-messages-ar.txt", 20],
  ];
  function readCorpus(file) {
    return fs
      .readFileSync(path.join(__dirname, "..", "corpus", file), "utf8")
      .split(/\r?\n---\r?\n/)
      .slice(1)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  for (const [file, min] of EVERYDAY) {
    test(`no wrong warnings in the everyday messages (${file})`, () => {
      const msgs = readCorpus(file);
      assert.ok(msgs.length >= min, `corpus has only ${msgs.length} messages`);
      expectQuiet(msgs);
    });
  }

  // The checks around a phone-shaped number look only at a short stretch of text around it, so a long paste of
  // grouped numbers, dates and amounts makes linear work, counted by tests/work.js. The phone and card readers run on the whole paste here,
  // not on detect()'s 40 KB windows, so a quadratic check would show.
  const finder = (id) => globalThis.Clotr.PATTERNS.find((p) => p.id === id).find;
  // About n characters of the unit repeated.
  const repeated = (unit, n) => unit.repeat(Math.ceil(n / unit.length));
  test("the date, amount, ISBN and list checks stay linear on a long paste", () => {
    const phones = finder("phone_number");
    const cards = finder("credit_card");
    const scan = (text) => phones(text).length + cards(text).length;
    const units = [
      "22.04.2026 07 ",
      "712 345 678 € ",
      "23.392.382,41 ",
      "978-99-574-6437-8 ",
      "4 8 16 14 44 14 ",
      "Bestellnummer 715-3425577 ",
      "订单号6558568867488107 ",
      "注文の件、注文番号：353-447-8371 ",
      "Jane Doe\t415-555-0136\t$120.00\n",
      "Te envío mi número: 612 345 678 ",
    ];
    assertWorkLinear(scan, repeated, units, 75000);
  });

  // The reference labels above must not reach past the number they name. A verb or a loose word that only shares a
  // stem with one ("Te envío…", "Suivi de…", "Im Auftrag von…"), a label further back in a CJK sentence, or a label
  // with "call me" between it and the number leaves the phone, ID or card found.
  const expectFound = (cases) => {
    const missed = cases
      .map(([text, kind, value]) => [text, kind, value, detect(text)])
      .filter(([, kind, value, found]) => !(found[kind] || []).includes(value));
    assert.deepEqual(
      missed.map(([text, kind, value, found]) => `${kind} ${value} missed in ${text} → ${JSON.stringify(found)}`),
      [],
    );
  };

  test("a phone after a verb or word that shares a reference label's stem is still found", () => {
    expectFound([
      ["Te envío mi número: 612 345 678", "phone_number", "612 345 678"],
      ["Envío mi contacto: 612 345 678", "phone_number", "612 345 678"],
      ["Suivi de notre échange : 06 12 34 56 78", "phone_number", "06 12 34 56 78"],
      ["Dossier Martin, joignable au 06 12 34 56 78", "phone_number", "06 12 34 56 78"],
      ["Billet pris, mon numéro 06 12 34 56 78", "phone_number", "06 12 34 56 78"],
      ["Pratica chiusa. Mio numero: 345 678 9012", "phone_number", "345 678 9012"],
      ["Spedizione ok, il mio numero 345 678 9012", "phone_number", "345 678 9012"],
      ["Seguimiento: mi número es 612 345 678", "phone_number", "612 345 678"],
      ["Im Auftrag von Herrn Müller: 0171 2345678", "phone_number", "0171 2345678"],
      ["Bestellung angekommen, erreichbar unter 0171 2345678", "phone_number", "0171 2345678"],
      ["Handyvertrag Rechnung 0171 2345678", "phone_number", "0171 2345678"],
      ["Handy Nr. 0171 2345678", "phone_number", "0171 2345678"],
      ['{"pedido":"envío","contacto":"612 345 678"}', "phone_number", "612 345 678"],
    ]);
  });

  test("a phone in a CJK sentence that mentions an order or booking further back is still found", () => {
    expectFound([
      ["订单有问题请联系我：13812345678", "phone_number", "13812345678"],
      ["预订请联系 13812345678", "phone_number", "13812345678"],
      ["予約の件で連絡ください 090-1234-5678", "phone_number", "090-1234-5678"],
      ["注文の件、090-1234-5678まで連絡ください", "phone_number", "090-1234-5678"],
      ["追跡できない場合は 090-1234-5678 へ", "phone_number", "090-1234-5678"],
    ]);
  });

  // A made-up resident ID with its check digit worked out, as the national ID tests do.
  function cnResidentId(first17) {
    const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
    const sum = [...first17].reduce((a, d, i) => a + Number(d) * weights[i], 0);
    return first17 + "10X98765432"[sum % 11];
  }

  test("a resident ID in a sentence that mentions a booking or membership is still found", () => {
    const id = cnResidentId("1101011990" + "0307123");
    expectFound([
      ["预订人身份证号：" + id, "national_id", id],
      ["办理会员需要身份证号：" + id, "national_id", id],
      ["会员身份证号：" + id, "national_id", id],
      ["身份证号：" + id, "national_id", id],
    ]);
  });

  test("a card number with a card network's prefix after an order or payment word is still a card", () => {
    const card = "4111" + "1111" + "1111" + "1111";
    expectFound([
      ["订单付款 " + card, "credit_card", card],
      ["订单付款用的这张 " + card, "credit_card", card],
      ["Envío: " + card, "credit_card", card],
      ["Je t'envoie le suivi: " + card, "credit_card", card],
      ["Protocolo n " + card, "credit_card", card],
      ["Bestellung: " + card, "credit_card", card],
    ]);
  });

  test("a phone in a table row next to an amount, or before a word that starts with a counter, is still found", () => {
    expectFound([
      ["Jane Doe\t415-555-0136\t$120.00", "phone_number", "415-555-0136"],
      ["Jane Doe 415-555-0136 $120 owed", "phone_number", "415-555-0136"],
      ["Tanaka\t090-1234-5678\t¥5,000", "phone_number", "090-1234-5678"],
      ["Müller\t0171 2345678\t€ 45", "phone_number", "0171 2345678"],
      ["連絡先：090-1234-5678 名古屋市中区栄1-2-3", "phone_number", "090-1234-5678"],
      ["連絡先 090-1234-5678 件名：見積もり", "phone_number", "090-1234-5678"],
      ["联系方式 13812345678 个人号", "phone_number", "13812345678"],
    ]);
  });

  test("everyday words that look like phone words don't turn a labelled number into a phone", () => {
    expectQuiet([
      "Have your order number handy: 415 555 0136",
      "Keep your ticket number handy: 415-555-0136",
      "Keep the confirmation code handy, it's 415 555 0136",
      "Portable build, case 415-555-0136",
      "Appellate case no. 415-555-0136",
      "Über Telefon beitreten, Meeting-ID: 845 2931 7710",
      "Telefonkonferenz: Meeting-ID 845 2931 7710",
    ]);
  });

  test("a label that says number right before it wins over a contact word further back", () => {
    expectQuiet([
      "注文の件でご連絡します。注文番号：353-447-8371",
      "请联系客服，订单号 3534478371",
      "Ruf mich an wegen Bestellnummer 715-3425577",
      "Join by phone, Meeting ID: 845 2931 7710",
      "会议号：845 2931 7710",
    ]);
    expectFound([
      ["订单号查不到，请联系我：13812345678", "phone_number", "13812345678"],
      ["Meeting ID 845 2931 7710 or call 415-555-0136", "phone_number", "415-555-0136"],
    ]);
  });

  // A phone line's label names the line, not a number: a plural ("Reservations", "Buchungen"), a compound with a
  // phone word in it ("Bestellhotline", "Buchungstelefonnummer") or a contact word ("お問い合わせ") leaves the
  // phone found, and so does a phone word before a stem word that only ends in "n" ("für Bestellungen").
  test("a phone after a booking, order or billing line's name is still found", () => {
    const cases = [
      ["Telefon für Buchungen: 030 12345678", "030 12345678"],
      ["Telefon für Bestellungen: 030 12345678", "030 12345678"],
      ["Rufen Sie uns an für Bestellungen: 030 12345678", "030 12345678"],
      ["Telefonisch bestellen: 030 1234567", "030 1234567"],
      ["Llámanos, facturación: 912 345 678", "912 345 678"],
      ["Telefon für Buchung: 030 12345678", "030 12345678"],
      ["Reservations: 415-555-0136", "415-555-0136"],
      ["Réservations : 01 42 34 56 78", "01 42 34 56 78"],
      ["Prenotazioni: 06 1234 5678", "06 1234 5678"],
      ["Commandes : 01 42 34 56 78", "01 42 34 56 78"],
      ["Facturation : 01 42 34 56 78", "01 42 34 56 78"],
      ["Encomendas: 912 345 678", "912 345 678"],
      ["Bestellhotline: 0800 1234567", "0800 1234567"],
      ["Bestelltelefon: 030 1234567", "030 1234567"],
      ["Buchungshotline 089 1234567", "089 1234567"],
      ["Rechnungsabteilung: 030 1234567", "030 1234567"],
      ["Bestellannahme: 0171 2345678", "0171 2345678"],
      ["Buchungen: 030 12345678", "030 12345678"],
      ["Bestelltelefonnummer: 030 1234567", "030 1234567"],
      ["Buchungstelefonnummer 030 1234567", "030 1234567"],
      ["Bestellfaxnummer: 030 1234567", "030 1234567"],
      ["Bestellfax: 030 1234567", "030 1234567"],
      ["お問い合わせ：03-1234-5678", "03-1234-5678"],
      ["お問い合わせ 0120-123-456", "0120-123-456"],
      ["お問合せ：03-1234-5678", "03-1234-5678"],
      ["ご予約・お問い合わせ：03-1234-5678", "03-1234-5678"],
      ["ご注文・お問い合わせ：03-1234-5678", "03-1234-5678"],
      ["予約：03-1234-5678", "03-1234-5678"],
      ["注文：03-1234-5678", "03-1234-5678"],
      ["請求：03-1234-5678", "03-1234-5678"],
      ["预订：13812345678", "13812345678"],
      ["预订 13812345678", "13812345678"],
      ["快递：13812345678", "13812345678"],
      ["订单 13812345678", "13812345678"],
      ["会员：13812345678", "13812345678"],
      ["发票：13812345678", "13812345678"],
      ["बुकिंग: 98765 43210", "98765 43210"],
    ];
    expectFound(cases.map(([text, value]) => [text, "phone_number", value]));
  });

  // "n°" with "my" before it is "my number", and a bare "n°" with no word for what it numbers names nothing.
  test("a phone after my n° or a bare n° is still found", () => {
    expectFound([
      ["Mon n° : 06 12 34 56 78", "phone_number", "06 12 34 56 78"],
      ["Mon n°: 06 12 34 56 78", "phone_number", "06 12 34 56 78"],
      ["Il mio n°: 345 678 9012", "phone_number", "345 678 9012"],
      ["N° : 06 12 34 56 78", "phone_number", "06 12 34 56 78"],
      ["Mi nº: 612 345 678", "phone_number", "612 345 678"],
    ]);
  });

  // The order-number exception for cards is narrow: an expiry date or a security code next to the number makes it a
  // card, and a transaction, ticket, refund or booking reference, or any ID, doesn't vouch for a card-length number.
  test("a card after an order number with its expiry or code, or after an ID or reference, is still a card", () => {
    const card = "4111" + "1111" + "1111" + "1111";
    expectFound(
      [
        "Order no. " + card + " CVV 123",
        "Order no. " + card + " exp 12/27 cvv 123",
        "Order number " + card + " valid thru 12/27",
        "Order no. " + card + ", 12/27, 123",
        "Transaction ID: " + card,
        "Ticket ID: " + card,
        "Refund number: " + card,
        "Booking ref no " + card,
        "मेरा बुकिंग आईडी " + card + " है।",
      ].map((text) => [text, "credit_card", card]),
    );
  });

  // English words that share letters with a phone word ("mobility", "telephony", "Mobilfunk"), or a contact word
  // that isn't introducing a number ("contacto de soporte"), don't turn a ticket or order number into a phone.
  test("words that only look like phone words don't override a ticket or order label", () => {
    expectQuiet([
      "Mobility ticket #415-555-0136",
      "Mobilization order 415-555-0136",
      "Contacto de soporte, ticket #415-555-0136",
      "Telephony case #415-555-0136",
      "Mobilfunk ticket #415-555-0136",
    ]);
    expectFound([
      ["Envío mi contacto: 612 345 678", "phone_number", "612 345 678"],
      ["Contacto: 612 345 678", "phone_number", "612 345 678"],
      ["Mobil: 0171 2345678", "phone_number", "0171 2345678"],
      ["Mobilnummer 0171 2345678", "phone_number", "0171 2345678"],
    ]);
  });

  // Phone words with an everyday sense count only in their phone sense, so a server that isn't reachable, a call for
  // tenders, a laptop or a file's name doesn't turn a ticket number into a phone.
  test("phone words in their everyday sense don't override a ticket label", () => {
    expectQuiet([
      "Réparation du portable, ticket #415-555-0136",
      "Server nicht erreichbar, Ticket #415-555-0136",
      "Serveur non joignable, ticket #415-555-0136",
      "Appel d'offres, ticket #415-555-0136",
      "Il file chiamato ticket #415-555-0136",
      "Anrufliste Ticket #415-555-0136",
      "Ruf des Hauses, Ticket #415-555-0136",
      "Telephones ticket #415-555-0136",
    ]);
    expectFound([
      ["Appelez-moi, commande 06 12 34 56 78", "phone_number", "06 12 34 56 78"],
      ["Chiamami, ordine 345 678 9012", "phone_number", "345 678 9012"],
      ["Ruf mich an wegen Bestellung 0171 2345678", "phone_number", "0171 2345678"],
      ["Rufen Sie an, Bestellung 0171 2345678", "phone_number", "0171 2345678"],
      ["Mon portable, commande 06 12 34 56 78", "phone_number", "06 12 34 56 78"],
    ]);
  });

  test("the narrowed labels, phone words and card checks stay linear on a long paste", () => {
    const phones = finder("phone_number");
    const cards = finder("credit_card");
    const scan = (text) => phones(text).length + cards(text).length;
    const card = "4111" + "1111" + "1111" + "1111";
    const units = [
      "Telefon für Buchungen: 030 12345678 ",
      "Bestellfaxnummer: 030 1234567 ",
      "Mon n° : 06 12 34 56 78 ",
      "Mon billet de train n° 2157239274 ",
      "お問い合わせ：03-1234-5678 ",
      "Order no. " + card + " CVV 123 ",
      "Server nicht erreichbar, Ticket #415-555-0136 ",
      "Bestellungsbestellungsbestellungs",
    ];
    assertWorkLinear(scan, repeated, units, 75000);
  });

  // Amounts and counts aren't written with a "+" country code, an area code in brackets or dashes, so a phone written
  // that way stays a phone with "Visitors" or "Members" after it, as on a flyer copied onto one line.
  test("a formatted phone followed by a count or currency word is still a phone", () => {
    expectFound(
      [
        ["Reservas: +34 612 345 678 Personas con movilidad reducida, avisen", "+34 612 345 678"],
        ["Questions? 415-555-0136 Visitors welcome!", "415-555-0136"],
        ["Info: (415) 555-0136 Members $10, guests $15", "(415) 555-0136"],
        ["RSVP to Jane at +1 415 555 0136 Members only", "+1 415 555 0136"],
        ["Kontakt: Frau Meier +49 30 1234567 Besucher melden sich am Empfang", "+49 30 1234567"],
        ["Infos : +33 6 12 34 56 78 Visiteurs bienvenus", "+33 6 12 34 56 78"],
        ["Dúvidas: +55 11 91234-5678 Visitantes são bem-vindos", "+55 11 91234-5678"],
        ["Zelle $ 415-555-0136", "415-555-0136"],
      ].map(([text, phone]) => [text, "phone_number", phone]),
    );
  });

  // The engine's own card code label knows CCV, CSC, CV2, "código de seguridad" and PIN, and a card word in German,
  // French, Japanese or Chinese names a card too, so a card after an order number with any of these is still a card.
  test("a card after an order number with its code under another name or a card word is still a card", () => {
    const card = "4111" + "1111" + "1111" + "1111";
    expectFound(
      [
        "Order no. " + card + " CCV 123",
        "Order no. " + card + " CSC: 123",
        "Order number " + card + " CV2: 123",
        "Número de pedido: " + card + " código de seguridad: 123",
        "Order number " + card + " PIN 1234",
        "Order number " + card + " Kreditkarte",
        "Numéro de commande " + card + " carte bleue",
        "注文番号 " + card + " セキュリティコード 123",
        "订单号 " + card + " 安全码 123",
      ].map((text) => [text, "credit_card", card]),
    );
  });

  // "Mi chiamo" is "my name is" and "si chiama" is "is called", and a handyman isn't a phone ("Handy"), so neither
  // turns an order or ticket number into a phone.
  test("an Italian name or a handyman doesn't turn an order or ticket number into a phone", () => {
    expectQuiet([
      "Ciao, mi chiamo Sara. Order #3456789012 non è arrivato",
      "Buongiorno, mi chiamo Luca. Ticket 3456789012 ancora aperto",
      "Mi chiamo Luca, case 3456789012",
      "Mi chiamo Luca, booking ref 3456789012",
      "Salve, mi chiamo Anna. Pedido 3456789012",
      "Il prodotto si chiama Foo, order #3456789012",
      "Handyman order #4155550136",
      "Handyman service, order #415-555-0136",
    ]);
    expectFound([["Ti chiamo per l'ordine #3456789012", "phone_number", "3456789012"]]);
  });

  // A "+" dials a country code, and no order, customer or tracking number starts with one, so a phone written that way
  // right after one of these labels is still a phone. Shops and carriers often use the phone as the customer number.
  // Written the national way it stays quiet, since order numbers come in the same shapes.
  test("a phone with a + country code right after a reference label is still found", () => {
    const labels = [
      "Kundennummer",
      "Bestellnummer",
      "Rechnungsnummer",
      "Sendungsnummer",
      "Aktenzeichen",
      "Buchungsnummer",
      "Vorgangsnummer",
      "Ticketnummer",
      "número de cliente",
      "número de seguimiento",
      "numéro de commande",
      "numéro de suivi",
      "nota fiscal",
      "código de rastreio",
    ];
    const phones = [
      "+49 151 23456789",
      "+34 612 345 678",
      "+33 6 12 34 56 78",
      "+55 11 91234-5678",
      "+1 415 555 0136",
      "+44 7700 900123",
    ];
    expectFound(
      labels.flatMap((label) =>
        phones.flatMap((phone) => [
          [`${label} ${phone}`, "phone_number", phone],
          [`${label}: ${phone}`, "phone_number", phone],
        ]),
      ),
    );
    expectFound([
      ["Mi número de cliente es +34 612 345 678, llámame", "phone_number", "+34 612 345 678"],
      ["Kundennummer +49 151 23456789 bitte zurückrufen", "phone_number", "+49 151 23456789"],
    ]);
    expectQuiet([
      "Kundennummer 0151 2345 6789",
      "Mi número de cliente 0038 5512 7790",
      "Numéro de suivi 06 12 34 56 78",
    ]);
  });

  // The same goes for a "+" with a space after it, of any kind, and for the plus written out before a country code.
  // After "plus" a number starting with 0 is national, and an amount ("plus 19 % MwSt.") isn't a phone either.
  test("a phone dialled with a spaced or spelled + right after a reference label is still found", () => {
    const labels = [
      "Kundennummer",
      "Bestellnummer",
      "Rechnungsnummer",
      "Sendungsnummer",
      "Aktenzeichen",
      "Buchungsnummer",
      "Vorgangsnummer",
      "Ticketnummer",
      "número de cliente",
      "número de seguimiento",
      "numéro de commande",
      "numéro de suivi",
      "facture n°",
      "référence",
      "colis",
      "nota fiscal",
      "código de rastreio",
      "encomenda nº",
      "fatura",
      "ordine n.",
      "fattura",
      "prenotazione",
      "注文番号",
      "订单号",
      "会員番号",
      "ऑर्डर नंबर",
      "رقم الطلب",
      "Customer number",
    ];
    const phones = [
      ["+ 1 415 555 0136", "1 415 555 0136"],
      ["+ 1 415 555 0136", "1 415 555 0136"],
      ["+ 1 415 555 0136", "1 415 555 0136"],
      ["+ 1 (415) 555-0136", "1 (415) 555-0136"],
      ["+ 1-415-555-0136", "1-415-555-0136"],
      ["plus 49 151 23456789", "plus 49 151 23456789"],
      ["plus 34 612 345 678", "plus 34 612 345 678"],
      ["plus 33 6 12 34 56 78", "plus 33 6 12 34 56 78"],
      ["plus 55 11 98765-4321", "plus 55 11 98765-4321"],
      ["plus 1 415 555 0136", "1 415 555 0136"],
      ["plus 44 7700 900123", "plus 44 7700 900123"],
      ["Plus 44 7700 900123", "Plus 44 7700 900123"],
    ];
    expectFound(
      labels.flatMap((label) =>
        phones.flatMap(([phone, found]) => [
          [`${label} ${phone}`, "phone_number", found],
          [`${label}: ${phone}`, "phone_number", found],
        ]),
      ),
    );
    expectQuiet([
      "Kundennummer plus 0151 2345678",
      "Bestellnummer plus 0049 171 2345678",
      "Rechnungsnummer plus 19 % MwSt.",
      "Rechnungsnummer 12345678 plus 19 % MwSt.",
      "Bestellnummer plus 15 € Versand",
      "Kundennummer plus 1 234 567 €",
      "Numéro de suivi plus 06 12 34 56 78",
    ]);
  });

  // A card after an order label is still a card with its security code named in any language beside it, whichever
  // language the label is in.
  test("a card after an order label with its code named in another language is still a card", () => {
    const labels = [
      "Order no.",
      "Order number",
      "Invoice number",
      "Tracking number",
      "Bestellnummer",
      "Rechnungsnummer",
      "Sendungsnummer",
      "numéro de commande",
      "numéro de suivi",
      "número de pedido",
      "numero di spedizione",
      "número de rastreio",
      "fattura n.",
    ];
    const codes = [
      "Prüfnummer",
      "Kartenprüfnummer",
      "Sicherheitscode",
      "cryptogramme",
      "code de sécurité",
      "codice di sicurezza",
      "código de segurança",
      "CVV",
      "CVC",
      "CCV",
      "CSC",
      "CV2",
      "PIN",
      "código de seguridad",
      "exp",
      "gültig bis",
      "セキュリティコード",
      "安全码",
    ];
    const cards = ["4111" + "1111" + "1111" + "1111", "5555" + "5555" + "5555" + "4444"];
    expectFound(
      labels.flatMap((label) =>
        codes.flatMap((code) => cards.map((card) => [`${label} ${card} ${code} 123`, "credit_card", card])),
      ),
    );
  });

  // A card after an order label is still a card with its expiry written in words beside it, in any language.
  test("a card after an order label with its expiry written in words is still a card", () => {
    const labels = [
      "Order no.",
      "número de pedido",
      "numéro de commande",
      "ordine n.",
      "nota fiscal",
      "Bestellnummer",
      "ऑर्डर नंबर",
      "注文番号",
      "订单号",
      "رقم الطلب",
    ];
    const expiries = [
      "expires April 2029",
      "valid until April 2029",
      "exp April 2029",
      "vence en abril de 2029",
      "válida hasta abril de 2029",
      "caduca en abril",
      "caduca en abril de 2029",
      "expire en avril 2029",
      "valable jusqu'en avril 2029",
      "date d'expiration avril 2029",
      "scade ad aprile 2029",
      "valida fino ad aprile 2029",
      "scadenza aprile 2029",
      "válido até abril de 2029",
      "vence em abril de 2029",
      "validade abril de 2029",
      "expira em abril de 2029",
      "läuft im April 2029 ab",
      "gültig bis April 2029",
      "Ablauf April 2029",
      "समाप्ति अप्रैल 2029",
      "समाप्ति तिथि अप्रैल 2029",
      "एक्सपायरी अप्रैल 2029",
      "वैधता अप्रैल 2029 तक",
      "有効期限 2029年4月",
      "期限 2029年4月",
      "有效期 2029年4月",
      "到期 2029年4月",
      "تنتهي في أبريل 2029",
      "صالحة حتى أبريل 2029",
      "تاريخ الانتهاء أبريل 2029",
    ];
    const cards = ["4539" + "1488" + "0343" + "6467", "5425" + "2334" + "3010" + "9903"];
    expectFound(
      labels.flatMap((label) =>
        expiries.flatMap((expiry) => cards.map((card) => [`${label} ${card} ${expiry}`, "credit_card", card])),
      ),
    );
  });

  // Each language with an order label in the engine, with its labels, its names for a card's security code and the
  // ways it writes a card's expiry. The engine keeps its order labels in a table by language, and a language added
  // there has to come here too, with names that keep a card found beside one of its labels. Its shop deadlines, which
  // name a day where a card's expiry names only the month, keep a card-shaped order number quiet.
  const ORDER_LABEL_LANGUAGES = {
    en: {
      labels: ["Order no.", "Order number", "Invoice number", "Tracking number"],
      codes: ["CVV", "CVC", "CCV", "CSC", "CV2", "PIN", "security code"],
      expiries: ["expires April 2029", "valid until April 2029", "exp April 2029", "valid thru 04/29"],
      deadlines: ["return by April 30"],
    },
    es: {
      labels: ["Número de pedido", "Factura nº", "número de seguimiento", "número de envío", "número de guía"],
      codes: ["código de seguridad"],
      expiries: [
        "vence en abril de 2029",
        "fecha de vencimiento abril de 2029",
        "caducidad abril de 2029",
        "válida hasta abril de 2029",
        "caduca en abril",
        "caduca a finales de abril de 2029",
        "expira en abril de 2029",
      ],
      deadlines: ["el cupón caduca el 15 de abril", "oferta válida hasta el 30 de abril"],
    },
    fr: {
      labels: ["Numéro de commande", "numéro de suivi", "Commande n°", "Facture n°"],
      codes: ["cryptogramme", "cryptogramme visuel", "code de sécurité", "code sécurité"],
      expiries: [
        "date d'expiration avril 2029",
        "expire en avril 2029",
        "valable jusqu'en avril 2029",
        "valable jusqu’à fin avril 2029",
        "fin de validité avril 2029",
      ],
      deadlines: ["offre valable jusqu'au 30 avril", "retour valable jusqu'au 30 avril 2029"],
    },
    it: {
      labels: ["Ordine n.", "Fattura n.", "Numero di spedizione", "Numero ordine"],
      codes: ["codice di sicurezza", "codice sicurezza"],
      expiries: [
        "data di scadenza aprile 2029",
        "scadenza aprile 2029",
        "scade ad aprile 2029",
        "scade a fine aprile 2029",
        "valida fino ad aprile 2029",
      ],
      deadlines: ["il coupon scade il 30 aprile", "reso valido fino al 30 aprile 2029"],
    },
    pt: {
      labels: ["Encomenda nº", "Fatura nº", "Número de rastreio", "Código de rastreamento"],
      codes: ["código de segurança", "codigo de seguranca"],
      expiries: [
        "validade abril de 2029",
        "data de validade abril de 2029",
        "vence em abril de 2029",
        "válido até abril de 2029",
        "expira em abril de 2029",
        "vencimento em abril de 2029",
      ],
      deadlines: ["cupom válido até 30 de abril", "o boleto tem vencimento em 30 de abril"],
    },
    de: {
      labels: ["Bestellnummer", "Rechnungsnummer", "Sendungsnummer", "Lieferscheinnummer", "Bestellnr."],
      codes: ["Prüfnummer", "Kartenprüfnummer", "Pruefnummer", "Sicherheitscode", "Sicherheits-Code"],
      expiries: [
        "gültig bis April 2029",
        "Ablaufdatum April 2029",
        "Ablauf April 2029",
        "läuft im April 2029 ab",
        "läuft Ende April 2029 ab",
      ],
      deadlines: ["Rückgabe läuft am 30. April ab", "Ablauf der Bestellung: am 30. April"],
    },
    hi: {
      labels: ["ऑर्डर नंबर", "ट्रैकिंग नंबर", "इनवॉइस नंबर", "बिल नंबर"],
      codes: ["सीवीवी", "सुरक्षा कोड"],
      expiries: ["समाप्ति तिथि अप्रैल 2029", "एक्सपायरी अप्रैल 2029", "समाप्ति अप्रैल 2029", "वैधता अप्रैल 2029 तक"],
      deadlines: ["ऑफ़र की वैधता 30 अप्रैल तक"],
    },
    ja: {
      labels: ["注文番号", "追跡番号", "伝票番号", "請求番号"],
      codes: ["セキュリティコード", "セキュリティーコード"],
      expiries: ["有効期限 2029年4月", "期限 2029年4月", "期限：2029年4月"],
      deadlines: ["返品期限 2029年4月30日"],
    },
    zh: {
      labels: ["订单号", "訂單號碼", "运单号", "快递单号", "发票号码"],
      codes: ["安全码", "安全碼"],
      expiries: ["有效期 2029年4月", "有效期至 2029年4月", "到期 2029年4月", "到期日 2029年4月"],
      deadlines: ["退货到期 2029年4月30日", "优惠券到期日 2029年4月30日"],
    },
    ar: {
      labels: ["رقم الطلب", "رقم الفاتورة", "رقم الشحنة", "رقم التتبع"],
      codes: ["رمز الأمان", "رمز امان"],
      expiries: [
        "تاريخ الانتهاء أبريل 2029",
        "تاريخ انتهاء الصلاحية أبريل 2029",
        "تنتهي في أبريل 2029",
        "صالحة حتى أبريل 2029",
      ],
      deadlines: ["العرض صالح حتى 30 أبريل"],
    },
  };

  test("each order label's language names a card's security code and expiry too", () => {
    const source = require("../load-engine.js").source("rules");
    const table = source.match(/const ORDER_LABELS = \{\n([\s\S]*?)\n {2}\};/)[1];
    const entries = Object.fromEntries(
      table
        .split(/^ {4}(?=\w+: \{)/m)
        .filter(Boolean)
        .map((entry) => [entry.match(/^(\w+):/)[1], entry]),
    );
    assert.deepEqual(Object.keys(entries).sort(), Object.keys(ORDER_LABEL_LANGUAGES).sort());
    for (const [language, entry] of Object.entries(entries)) {
      for (const field of ["code", "expiry"]) {
        assert.match(entry, new RegExp(String.raw`\b${field}: `), `${language} has no ${field}`);
        assert.doesNotMatch(
          entry,
          new RegExp(String.raw`\b${field}: [^\n]*?(["'\`])\1`),
          `${language} has an empty ${field}`,
        );
      }
    }

    // Every label with every hint, from its own language or another, and a written date.
    const hints = [
      ...Object.values(ORDER_LABEL_LANGUAGES).flatMap(({ codes }) => codes.map((code) => ` ${code} 123`)),
      ...Object.values(ORDER_LABEL_LANGUAGES).flatMap(({ expiries }) => expiries.map((expiry) => ` ${expiry}`)),
      ", 04/29",
    ];
    const cardsIn = (text) => detect(text).credit_card || [];
    const missed = [];
    for (const [language, { labels, deadlines }] of Object.entries(ORDER_LABEL_LANGUAGES)) {
      for (const label of labels) {
        for (const card of ["4111" + "1111" + "1111" + "1111", "5555" + "5555" + "5555" + "4444"]) {
          assert.deepEqual(cardsIn(`${label} ${card}`), [], `${language}: "${label}" isn't an order label`);
          for (const deadline of deadlines) {
            const text = `${label} ${card}, ${deadline}`;
            assert.deepEqual(cardsIn(text), [], `${language}: a shop deadline keeps the card in ${text}`);
          }
          for (const hint of hints) {
            const text = `${label} ${card}${hint}`;
            if (!cardsIn(text).includes(card)) missed.push(`${language}: ${text}`);
          }
        }
      }
    }
    assert.deepEqual(missed, []);
  });
}

// ---------- Number words with gaps ----------
// Number words with two spaces or a spaced hyphen between them ("fifty  three", "fifty - three") read like
// "fifty-three", so the whole phone number is found, not just its start. The numbers are made up (415 555 …).
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const phones = (text) =>
    detect(text)
      .filter((result) => result.id === "phone_number")
      .flatMap((result) => result.matches);

  test("extra spaces or a spaced hyphen between number words keep the number whole", () => {
    for (const gap of [" ", "  ", " - ", "-"]) {
      const number = `four one five, five fifty${gap}three, twelve thirty four`;
      assert.deepEqual(phones(`call me at ${number}`), [number], JSON.stringify(gap));
    }
  });
}

// ---------- Number word typos ----------
// "nought" and "naught" read as zero, and "ninty" and "nintey" as ninety, so a phone number spelled with them is
// read like one spelled right. The numbers are made up (415 555 …).
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const phones = (text) =>
    detect(text)
      .filter((result) => result.id === "phone_number")
      .flatMap((result) => result.matches);

  test("nought, naught, ninty and nintey are read as number words", () => {
    for (const [word, rest] of [
      ["ninety", " one twenty three"],
      ["ninty", " one twenty three"],
      ["nintey", " one twenty three"],
      ["zero", " one two three"],
      ["nought", " one two three"],
      ["naught", " one two three"],
    ]) {
      const number = `four one five, five five five, ${word}${rest}`;
      assert.deepEqual(phones(`call me at ${number}`), [number], word);
    }
  });

  // A UK mobile said with nought and no phone word near it. Read whole, 07… isn't a phone here, so the ten words
  // after nought are read on their own. After a phone word the whole
  // number is found, nought too.
  test("a number after a leading nought or naught is still found with no phone word near it", () => {
    for (const zero of ["nought", "naught", "Nought"]) {
      const rest = "seven four five nine one seven two nine nine eight";
      assert.deepEqual(phones(`it is ${zero} ${rest}`), [rest], zero);
      const grouped = "seven four five nine, one seven two nine nine eight";
      assert.deepEqual(phones(`it is ${zero} ${grouped}`), [grouped], zero);
      assert.deepEqual(phones(`call me on ${zero} ${rest}`), [`${zero} ${rest}`], zero);
    }
  });
}

// ---------- Long runs of decimal digits ----------
{
  require("../load-engine.js")("rules");
  const { bestOfPair, grewMoreThan, grewEveryTime } = require("../timing.js");

  const findPhones = globalThis.Clotr.PATTERNS.find((p) => p.id === "phone_number").find;
  const repeat = (unit, n) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);

  // 16 times the input, so growth that is only a little faster than linear shows well above the timer's noise.
  // Linear work grows about 16 times; the limit is twice that.
  test("the phone check stays linear on one long run of dotted digits", () => {
    for (const unit of ["0.1234567", "1.2345678."]) {
      const small = repeat(unit, 75 * 1024);
      const big = repeat(unit, 1200 * 1024);
      const slow = grewEveryTime(
        () =>
          bestOfPair(
            () => findPhones(small),
            () => findPhones(big),
          ),
        (s, b) => grewMoreThan(s, b, 32),
      );
      const ratio = slow ? (slow[1].wall / slow[0].wall).toFixed(1) : "";
      assert.ok(!slow, `phone_number on ${JSON.stringify(unit)} repeated: time grew ${ratio}× for 16× the input`);
    }
  });

  // Building the digits once must not change what is found.
  test("a phone in a long run of dotted digits is still read the same way", () => {
    const filler = repeat("0.1234567", 9 * 1000);
    assert.deepEqual(findPhones(filler), []);
    assert.deepEqual(findPhones(`${filler} call me at 415-555-0134`), ["415-555-0134"]);
    assert.deepEqual(findPhones("call 415.555.0134 tonight"), ["415.555.0134"]);
  });
}

// ---------- UK and Australian numbers after "reach me on", "ring me on" and "my number is" ----------
// A local number after a lead-in a person uses is found run together or with its usual spaces, the UK 0800
// numbers and Australian 03, 07 and 08 landlines too, and said aloud with nought. Dates, prices and order
// numbers after the same words aren't phones. The numbers are made up.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  const phones = (text) =>
    detect(text)
      .filter((result) => result.id === "phone_number")
      .flatMap((result) => result.matches);

  const LEAD_INS = ["you can reach me on", "ring me on", "my number is", "You can reach me on:"];
  const NUMBERS = [
    "07700900417",
    "07700 900417",
    "02079460958",
    "0491570156",
    "0491 570 156",
    "0370101234",
    "07 5550 1234",
    "0855501234",
    "0800553276",
    "0800 553 276",
    "08005877638",
    "0800 587 7638",
  ];

  test("a UK or Australian number after a person's lead-in is found and covered", () => {
    for (const lead of LEAD_INS) {
      for (const number of NUMBERS) {
        const text = `${lead} ${number}`;
        assert.deepEqual(phones(text), [number], text);
        assert.doesNotMatch(redact(text, detect(text)), /\d{3}/, text);
      }
    }
  });

  test("a number said with nought or naught as its first or last zero is found after a lead-in", () => {
    for (const spoken of [
      "nought four nine one five seven zero one five six",
      "naught seven nine zero five five eight five zero one",
      "zero eight seven seven nine nine seven six two nought",
      "Nought four five one zero one seven zero six Nought",
    ]) {
      for (const lead of ["you can reach me on", "text me at", "my mobile is"]) {
        assert.deepEqual(phones(`${lead} ${spoken}`), [spoken], `${lead} ${spoken}`);
      }
    }
  });

  test("other spellings of the lead-ins and of the number are found too", () => {
    for (const text of [
      "reach us at 0800 553 276",
      "you can reach me at 0370101234",
      "My number's 0370101234",
      "Ring us on 0800 553 276",
      "you can reach me on 0800-553-276",
      "you can reach me on 0800.553.276.",
      "ring me on nought eight double nine triple two one four five",
    ]) {
      assert.equal(phones(text).length, 1, text);
      assert.doesNotMatch(redact(text, detect(text)), /\d{3}/, text);
    }
  });

  test("a customer number, a stand-in or a nearer order label after a phone word stays quiet", () => {
    for (const text of [
      "customer number 0370101234",
      "my customer number is 0800553276",
      "my number is below. Invoice 0855501234",
      "ring me on 0800 000 000",
      "you can reach me on 0123456789",
      "ring me on 0898765432",
      "it will reach 0370101234 by next week",
    ]) {
      assert.deepEqual(phones(text), [], text);
    }
  });

  test("dates, prices and order numbers after the same lead-ins stay quiet", () => {
    for (const lead of ["you can reach me on", "ring me on", "my number is"]) {
      for (const rest of [
        "03/12/2026",
        "2026-12-03",
        "£1,250.00",
        "order 0800553276",
        "order #0370101234",
        "about order #0370101234",
        "08005",
        "080055327612345",
      ]) {
        assert.deepEqual(detect(`${lead} ${rest}`), [], `${lead} ${rest}`);
      }
    }
  });
}

// ---------- Ranges, links, times, codes and barcodes that look like a phone or a card ----------
// "a 500-1000 word essay", a job link's ID, a log's time zone, a Windows error code and a barcode all hold the digits
// of a phone or a card. The real ones beside them, in the same shapes, are still found. All values are made up.
{
  require("../load-engine.js")("rules", "detect");
  const { assertWorkLinear: assertLinear } = require("../work.js");

  const detect = (text) => Object.fromEntries(globalThis.Clotr.detect(text).map((r) => [r.id, r.matches]));
  function expectQuiet(messages) {
    const loud = messages.map((m) => [m, detect(m)]).filter(([, found]) => Object.keys(found).length);
    assert.deepEqual(
      loud.map(([m, found]) => `${JSON.stringify(found)} <- ${m}`),
      [],
    );
  }
  // Each case is [text, value], and the value has to be inside something found as that kind.
  function expectFound(kind, cases) {
    const missed = cases.filter(([text, value]) => !(detect(text)[kind] || []).some((match) => match.includes(value)));
    assert.deepEqual(missed, []);
  }

  test("a local number beside a name, a phone word or a count that isn't its own is still a phone", () => {
    expectFound("phone_number", [
      ["Mom 555-5636", "555-5636"],
      ["Dentist: 555-0142", "555-0142"],
      ["555-0142 is my cell", "555-0142"],
      ["Pizza place: 555 5636", "555 5636"],
      ["the office line, 555-0199, is open till 5", "555-0199"],
      ["Jake (555-0142) is picking up the kids", "(555-0142"],
      ["John Smith, 42 Maple Street, 555-0142", "555-0142"],
      ["Llame al 555-0134", "555-0134"],
      ["Bizum al 555 0178", "555 0178"],
      ["call 555-5636", "555-5636"],
      ["call me at 555-0136", "555-0136"],
      ["call me at 500-1000", "500-1000"],
      ["my number is 555 2004", "555 2004"],
      ["text 555 2019", "555 2019"],
      ["3 people, 555-0142", "555-0142"],
      ["555.0142 is the front desk", "555.0142"],
      ["my cell is 212-555-1900", "212-555-1900"],
      ["415-555-0136", "415-555-0136"],
      ["415 555 0136", "415 555 0136"],
      ["(415) 555-0136", "(415) 555-0136"],
      ["415*555*0136", "415*555*0136"],
      ["Dentist 415-555-1000, open 900-1700", "415-555-1000"],
      ["see https://example.com or 415-555-0134", "415-555-0134"],
      ["tel:+14155550134", "+14155550134"],
      ["tel:4155550134", "4155550134"],
      ["2024-03-01 10:00:00 INFO callback number 415-555-0134", "415-555-0134"],
      ["12:22:33 call +44 20 7946 0958", "+44 20 7946 0958"],
      ["phone -2146551234", "2146551234"],
      ["Phone: 2147483699", "2147483699"],
      ["Mom -2145559876", "2145559876"],
      ["Row 978 4155550136", "4155550136"],
      ["978-555-0136", "978-555-0136"],
      ["9785550136", "9785550136"],
      ["ISBN 978-3497404934, call 415-555-0136", "415-555-0136"],
      ["0044 20 7946 0958", "0044 20 7946 0958"],
      ["call 0044207946958", "0044207946958"],
      ["555-0136 pages me", "555-0136"],
      ["555*0136", "555*0136"],
      ["555/0142 or 555/0143", "555/0142"],
      ["Questions? 555-5636 Visitors welcome!", "555-5636"],
    ]);
  });

  test("a local number that ends like a range, a time or a year is still a phone", () => {
    expectFound("phone_number", [
      ["I called 480-2500 twice and nobody picked up", "480-2500"],
      ["I called the pharmacy 640-2200", "640-2200"],
      ["I called the dentist (480-2500) and nobody answered", "480-2500"],
      ["I called the vet, 480-2500, but it just rings", "480-2500"],
      ["How do I block 480-2500 from calling me", "480-2500"],
      ["el cel de mi hermano es 640-2200", "640-2200"],
      ["Voicemail: 480-2500", "480-2500"],
      ["Reservations: 480-2500", "480-2500"],
      ["Message 480-2500 if you're late", "480-2500"],
      ["480-2500 is a scam caller", "480-2500"],
      ["my number is 555 2004", "555 2004"],
      ["txt 555 2019", "555 2019"],
      ["250-3400", "250-3400"],
      ["555 2004", "555 2004"],
      ["Office: 480-2500", "480-2500"],
      ['{"name":"Jane Smith","homePhone":"480-2500"}', "480-2500"],
    ]);
  });

  test("a local number stays a phone beside something that only looks like proof", () => {
    expectFound("phone_number", [
      ["480-2500 pages me every night", "480-2500"],
      ["555-5636 Visitors welcome", "555-5636"],
      ["Give 480-2500 to people at work", "480-2500"],
      ["After hours 630-2200", "630-2200"],
      ["After office hours, 630-2200", "630-2200"],
      ["Outside our usual business hours 830-2100", "830-2100"],
      ["Mon-Fri 480-2500", "480-2500"],
      ["Office hours 480-2500", "480-2500"],
      ["Open SAT 480-2500", "480-2500"],
      ["She moved to the U.S. 480-2500", "480-2500"],
      ["Jane at IEEE 480-2500", "480-2500"],
      ["(480) 2500", "(480) 2500"],
      ["call 555 * 5636", "555 * 5636"],
      ["my cell is 555/5636", "555/5636"],
      ["Fax 480/2500", "480/2500"],
      ["Mom 555/0142", "555/0142"],
      ["name,phone\nJane,480/2500", "480/2500"],
      ["name\tcell\nJane\t480 2500", "480 2500"],
      ["Our U.S. office 480-2004", "480-2004"],
      ["Bike $300 480-2500", "480-2500"],
      ["The clinic is 480-2136 people say it's good", "480-2136"],
      ["Jane (Mon-Fri), 830-1700", "830-1700"],
      ["480/2500 or 415-555-0136", "415-555-0136"],
      ["text me at 480-2500 words fail me", "480-2500"],
      ["415 * 555 * 0136", "415 * 555 * 0136"],
    ]);
    expectFound("us_ssn", [
      ["ssn 219 * 09 * 9999", "219 * 09 * 9999"],
      ["219 * 09 * 9999 is my social", "219 * 09 * 9999"],
      ["219*09*9999", "219*09*9999"],
    ]);
  });

  test("a phone in a link that says it's one, or right after a link, is still found", () => {
    expectFound("phone_number", [
      ["https://wa.me/14155550134", "14155550134"],
      ["https://api.whatsapp.com/send?phone=14155550134", "14155550134"],
      ["https://example.com/contact?phone=4155550134", "4155550134"],
      ["https://example.com/signup?tel=415-555-0134", "415-555-0134"],
      ["https://example.com/call/4155550134", "4155550134"],
      ["https://example.com/u?name=sam&mobile=4155550134", "4155550134"],
      ["site,https://example.com/shop,4155550134", "4155550134"],
      ["[our shop](https://example.com/shop) 4155550134", "4155550134"],
      ["https://example.com/phones/4155550134", "4155550134"],
      ["https://example.com/dial/4155550134", "4155550134"],
      ["Phone: https://example.com/dial/4155550134", "4155550134"],
      ["https://example.com/v10.2026/phone/415-555-0134", "415-555-0134"],
      ["https://example.com/u?userPhone=4155550134", "4155550134"],
      ["https://signal.me/#p/+14155550134", "+14155550134"],
    ]);
  });

  test("a phone after a log's time, an error code's minus or an ISBN is still found", () => {
    expectFound("phone_number", [
      ["2024-03-01 10:00:00.590 415-555-0134", "415-555-0134"],
      ["12:22:33,415-555-0136", "415-555-0136"],
      ["12:22:33,4155550136", "4155550136"],
      ["12:22:33,555-0136", "555-0136"],
      ["03/01/2024 12:22:33,555-0136", "555-0136"],
      ["-2147551234", "2147551234"],
      ["ISBN 3497404933, 415-555-0136", "415-555-0136"],
      ["the ISBN is missing, 4155550136", "4155550136"],
    ]);
  });

  test("a 00 number in pieces, under a phone header or near a phone word is still a phone", () => {
    expectFound("phone_number", [
      ["Jane,0044 7700 900123,34", "0044 7700 900123"],
      ["0044207946 0958", "0044207946 0958"],
      ["name,phone,age\nJane,00447700900123,34", "00447700900123"],
      ["name,cellular,age\nJane,00447700900123,34", "00447700900123"],
      ["name\tMobile number\tage\nJane\t00447700900123\t34\nSam\t00447700900124\t35", "00447700900124"],
      ["name,cell_phone,notes\nJane,00447700900123,phone her\nSam,00447700900124,12", "00447700900124"],
      ['name,phone,age\n"Smith, Jane",00447700900123,34', "00447700900123"],
      ["Phones: 00447700900123, 00447700900124", "00447700900123"],
      ["00447700900123,34 is my mobile", "00447700900123"],
    ]);
  });

  test("a 00 number that doesn't fill a cell of a table is still a phone", () => {
    expectFound("phone_number", [
      ["I sent it to 00447700900123, 34 minutes ago", "00447700900123"],
      ["Jane, 00447700900123, 34", "00447700900123"],
      ["Reach Jane 00447700900123,34 Oak Street", "00447700900123"],
      ["Jane's is 00447700900123, +447700900124 is mine", "00447700900123"],
      ["Jane's is 00447700900123, 00447700900124 is mine", "00447700900123"],
      ["0044207946095 8", "0044207946095 8"],
    ]);
  });

  // Every row counts: the first one sits close enough to the heading to be found without reading the column.
  const PEOPLE = ["Jane Smith", "Sam Jones", "Ana Lopez", "Kim Lee", "Raj Patel", "Tom Reed"];
  const RANGE_LIKE = ["250-3400", "340-1200", "480-2500", "220-1700", "760-4300", "930-5500"];
  const abroad = (i) => `004477009001${20 + i}`;
  const table = (heading, row) => [heading, ...PEOPLE.map(row)].join("\n");
  function expectEveryRow(tables) {
    const missed = tables.flatMap(([text, phones]) => {
      const found = (detect(text).phone_number || []).join(" ");
      return phones.filter((phone) => !found.includes(phone)).map((phone) => `${phone} <- ${text.split("\n")[0]}`);
    });
    assert.deepEqual(missed, []);
  }

  test("a 00 number is found in every row under a phone heading with a number in it", () => {
    const one = PEOPLE.map((_, i) => abroad(i));
    const two = PEOPLE.map((_, i) => abroad(i + 10));
    expectEveryRow([
      [table("Name,Phone 1,Phone 2", (name, i) => `${name},${one[i]},${two[i]}`), one],
      [table("Name,Phone 1 - Value,Phone 2 - Value", (name, i) => `${name},${one[i]},${two[i]}`), one],
      [table("phone_1,address", (_, i) => `${one[i]},${i + 1} Oak Street`), one],
      [table("phone1,phone2", (_, i) => `${one[i]},${two[i]}`), one],
      [table("Name\tMobile 1\tMobile 2", (name, i) => `${name}\t${one[i]}\t${two[i]}`), one],
      [table("name        phone           age", (name, i) => `${name.padEnd(12)}${one[i]}  ${30 + i}`), one],
      [table("name,customer phone (E164),age", (name, i) => `${name},${one[i]},${30 + i}`), one],
    ]);
  });

  test("a 00 number is found in every row under a WhatsApp heading", () => {
    const headings = ["name,WhatsApp,year", "name,WhatsAppNumber,year", "name,userWhatsApp,year", "name,homeTel,year"];
    const phones = PEOPLE.map((_, i) => abroad(i));
    expectEveryRow(headings.map((heading) => [table(heading, (name, i) => `${name},${phones[i]},2026`), phones]));
  });

  test("a local number that ends like a range is found in every row of a table", () => {
    const local = (heading, mark) => [
      table(heading, (name, i) => [name, RANGE_LIKE[i], "Reno"].join(mark)),
      RANGE_LIKE,
    ];
    expectEveryRow([
      local("name,phone,city", ","),
      local("name\tcell\tcity", "\t"),
      local("name;reach;city", ";"),
      local("| name | phone | city |", " | "),
    ]);
  });

  test("a foreign phone right after an ID that starts with 00 is found whole", () => {
    expectFound("phone_number", [
      ["0071420093,+44 7700 900123", "+44 7700 900123"],
      ["0071420093,+447700900123", "+447700900123"],
      ["0041234567,+34 612 345 678", "+34 612 345 678"],
      ["Customer 0071420093, +44 7700 900123", "+44 7700 900123"],
      ["0071420093 +44 7700 900123", "+44 7700 900123"],
      ["0071420093\t+44 7700 900123", "+44 7700 900123"],
      ["0071420093,34,+44 7700 900123", "+44 7700 900123"],
      ["0071420093,0071420094,+44 7700 900123", "+44 7700 900123"],
      ["0071420093,07700 900123", "07700 900123"],
      ["00447700900123,+447700900124", "+447700900124"],
      ["Phones: 00447700900123, +447700900124", "00447700900123"],
      ["Phones: 00447700900123, +447700900124", "+447700900124"],
      ["0044+7700+900123", "0044+7700+900123"],
    ]);
    const rows = (heading, phone) => [
      table(heading, (_, i) => `007142009${i},${phone(i)}`),
      PEOPLE.map((_, i) => phone(i)),
    ];
    expectEveryRow([
      rows("id,phone", (i) => `+44 7700 90012${i}`),
      rows("id,phone", (i) => `+4477009001${20 + i}`),
      rows("id,phone", (i) => `07700 90012${i}`),
      rows("id,reach", (i) => `+44 7700 90012${i}`),
    ]);
  });

  test("a phone in a table too long for one look is still found past the header", () => {
    const row = (i) => `Jane Smith,0044770090${String(1000 + i)},34\n`;
    const text = "name,phone,age\n" + Array.from({ length: 2500 }, (_, i) => row(i)).join("");
    const found = detect(text).phone_number.join(" ");
    for (const i of [0, 1200, 2499]) assert.ok(found.includes(`0044770090${1000 + i}`), `row ${i}`);
  });

  test("a card with 13 digits is still found by its card word, or when it isn't a barcode", () => {
    expectFound("credit_card", [
      ["card 4222222222222", "4222222222222"],
      ["my card is 4222222222222", "4222222222222"],
      ["4222222222222", "4222222222222"],
      ["4111 1111 1111 1111", "4111 1111 1111 1111"],
      ["4111111111111111", "4111111111111111"],
      ["6759 6498 2643 8453", "6759 6498 2643 8453"],
      ["visa 4005259658909", "4005259658909"],
      ["4005259658909 is my card", "4005259658909"],
    ]);
  });

  test("a sum, a fraction, a table's cells or a citation isn't a phone", () => {
    expectQuiet([
      "I got 780/1000",
      "Score: 850 / 1000",
      "const FIVE_MIN = 300 * 1000;",
      "const KB = 256 * 1024;",
      "size = 512*1024",
      "325 * 12 * 1500",
      "780 | 1000",
      "week\tsteps\n200\t3000\n300\t4000",
      "347 U.S. 483 (1954)",
      "500 F.2d 432 (1974)",
    ]);
  });

  test("a range of money or of something counted isn't a phone", () => {
    expectQuiet([
      "$500-1000",
      "Laptops from $899-1299",
      "500-1000 €",
      "Budget: 800-1200 dollars",
      "Write a 500-1000 word essay on climate change.",
      "companies with 500-1000 employees",
      "501-1000 employees",
      "500-1000 mg",
      "take 500-1000 mg twice a day",
      "about 250-1000 pages",
      "The hall fits 200-1000 people",
      "Entre 500-1000 palabras",
    ]);
  });

  test("opening hours after a range of days or the word hours aren't a phone", () => {
    expectQuiet([
      "Office hours are Mon-Fri 900-1700",
      "Mon-Fri 900-1700",
      "Monday to Friday: 830-1730",
      "Office hours 900-1700",
      "Our store hours are 900-2100",
      "Hours: 700-2200",
    ]);
  });

  test("a number after the name of a scale or a standard isn't a phone", () => {
    expectQuiet([
      "ISO 200-6400",
      "ISO 216 2007",
      "SAT range 900-1600",
      "font-weight: 300 1000",
      "347 U.S. 483 1954",
      "IEEE 754 2019",
      "IEEE 754-2019",
    ]);
  });

  test("a phone in a web link is found when its label says it's one", () => {
    expectFound("phone_number", [
      ["Phone: https://example.org/p/4155550136", "4155550136"],
      ["[Phone](https://example.org/4155550136)", "4155550136"],
      ["https://example.org/call/4155550136", "4155550136"],
    ]);
  });

  test("a log's time and zone aren't a phone", () => {
    expectQuiet([
      "2022-06-20 12:22:33.385260+00",
      "2023-12-06 02:51:55.590 +0530 INFO Server started",
      "[16/Jan/2026:17:39:52.311 -0500] GET /",
      "12:22:33.385260-05",
      "2022/06/20 12:22:33.385 +0000",
      "20-06-2022 12:22:33.385 +0530",
      "2022-06-20T12:22:33.385 -05 done",
      "20.06.2022 12:22:33.385 +05:30",
    ]);
  });

  test("an error code, a largest number and an ISBN aren't a phone", () => {
    expectQuiet([
      '"HResult": -2146233088',
      "Run-time error '-2147467259 (80004005)'",
      "#define INT_MIN -2147483648",
      "The largest int is 2147483647.",
      "exit code -2146232797",
      "ISBN-13: 978-3497404934",
      "ISBN-10 : 3423143568",
      "ISBN-10: 3497404933",
      "Err.Number = -2147217900",
      "ISBN 3-497-40493-3",
    ]);
    assert.deepEqual(detect("ISBN 978-3497404934, call 415-555-0136"), { phone_number: ["415-555-0136"] });
  });

  test("an item code that starts with 00 isn't a phone", () => {
    expectQuiet([
      "CK-12,Cola 12 pack,0049000028904,6.99",
      "item_id,qty\n0071420093,12",
      "00483921,40,22.50",
      "sku\tname\n0049000028904\t12 pack",
      "sku,phone_model\n0049000028904,12",
    ]);
    assert.deepEqual(detect("0071420093,415-555-0136"), { phone_number: ["415-555-0136"] });
  });

  test("a list of codes doesn't turn into phones after one that starts 000", () => {
    expectQuiet([
      "Orders 0001234567, 0071420093, 0071420094",
      "Can you check orders 0001234567, 0071420093?",
      "Compare these barcodes: 0001234567, 0049000028904",
      "id, sku, qty\n0001234567, 0049000028904, 4",
      "SELECT * FROM t WHERE id IN (0001234567,0071420093,0071420094)",
      "Orders 0001-234567, 0071-420093",
      "Accounts 0001 234 567, 0071 420 093",
      "id,ref\n0001-234567,0071-420093",
      "Codes 0087.467.400, 0009.131.096, 0078.233.944",
    ]);
  });

  test("a heading with a phone word in it doesn't turn a 00 number into a phone", () => {
    expectQuiet([
      "Please contact these accounts:\n0071420093\n0071420094",
      "Which of these customers need a phone call?\n0071420093",
      "Can you look up these phone case barcodes?\n0049000028904",
      "Headphones\n0049000028904",
      "SMS campaign IDs\n0071420093",
      "Item,Number\nCola,0049000028904",
      "Name,Contact\nCola,0049000028904",
      "id,name,address,postcode,country,notes,mobile\n0071420093,,,,,,0049000028904",
    ]);
    // The item code in front is close to the heading, so it's reported. The one after it isn't.
    assert.deepEqual(detect("SKU,Number\n0071420093,0049000028904"), { phone_number: ["0071420093"] });
  });

  test("a barcode isn't a card", () => {
    expectQuiet([
      "Barcode: 4005259658909",
      "Barcode: 4013030961063",
      "Barcode: 4717193460875",
      "Barcode: 4805429949918",
      "Barcode: 4895573100426",
      "Barcode: 4902527691920",
      "Barcode: 5007091900696",
      "Barcode: 5609894104242",
      "Barcode: 5701167817863",
      "sku,ean\nA1,4005259658909,12",
    ]);
  });

  test("the code, range, table and barcode checks stay linear on a long paste", () => {
    const find = (id) => globalThis.Clotr.PATTERNS.find((p) => p.id === id).find;
    const scan = (text) => find("phone_number")(text).length + find("credit_card")(text).length;
    const units = [
      "error -2146233088 ",
      "12:22:33.385 +0530 ",
      "ISBN 978-3497404934 ",
      "item,0049000028904,6.99\n",
      "4005259658909 ",
      'phone 1,"0049000028904\n',
      "0071420093,+44 7700 900123,",
      "0071420093,0071420094,",
      "phone,0071420093,34,",
      "500-1000 words, ",
      "300 * 1000 ",
      "250\t1000\n",
    ];
    assertLinear(scan, (unit, kb) => unit.repeat(Math.ceil((kb * 1024) / unit.length)), units, 40);
  });
}
