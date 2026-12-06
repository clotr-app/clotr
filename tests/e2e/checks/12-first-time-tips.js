// E2E checks: First-time tips and "Why am I seeing this?". Run in order by ../run.js with one shared env
// (helpers from ../lib.js).
"use strict";

module.exports = async function (env) {
  const {
    DIALOG_WAIT,
    answerOnClotrPage,
    check,
    clearEditor,
    clickDialogButton,
    ctx,
    evalInClotr,
    expect,
    openPopup,
    readNotice,
    resetState,
    shot,
    sleep,
    store,
    typeText,
    waitFor,
    waitForNotice,
    withSite,
  } = env;
  await check(
    "GD1",
    'First time a kind of data shows up, the notice asks how to treat it; "Just count it" sets Log only; shown once',
    () =>
      withSite(ctx, "chatgpt", async (page) => {
        await resetState(ctx, {});
        await store.set(ctx, { guided: {} });
        await typeText(page, "call me at 555-555-0123");
        const n = await waitForNotice(page);
        expect(n?.text.includes("How should Clotr handle a Phone Number from now on?"), `notice: ${n?.text}`);
        await typeText(page, " soon"); // the notice is rebuilt as you type: the tip stays
        await sleep(DIALOG_WAIT);
        expect((await readNotice(page))?.text.includes("How should Clotr handle"), "the tip vanished while typing");
        await shot(page, "notice-first-time.png");
        await clickDialogButton(page, "Just count it", readNotice);
        expect((await readNotice(page))?.text.includes("say yes on the Clotr page that just opened"), "no pointer");
        await answerOnClotrPage(ctx, page); // warning less on every site takes a yes on Clotr's own page
        const stored = () => store.get(ctx, ["responses", "guided"]);
        const after =
          (await waitFor(async () => {
            const s = await stored();
            return s.responses?.phone_number ? s : null;
          }, 2000)) || (await stored());
        expect(
          after.responses?.phone_number === "log" && after.guided?.phone_number,
          `stored: ${JSON.stringify(after)}`,
        );
        await clearEditor(page);
        await typeText(page, "and email ann.lee@example.com");
        const next = await waitForNotice(page);
        expect(next?.text.includes("How should Clotr handle an Email Address"), `second kind: ${next?.text}`);
        await clickDialogButton(page, "Leave it alone", readNotice);
        await clearEditor(page);
        await typeText(page, "again ann.lee@example.com");
        const again = await waitForNotice(page);
        expect(again && !again.text.includes("How should Clotr handle"), `tip showed twice: ${again?.text}`);
      }),
  );

  await check("GD2", 'First-time tip: "It\'s fine to share" saves this phone as OK to share (fingerprint only)', () =>
    withSite(ctx, "chatgpt", async (page) => {
      await resetState(ctx, {});
      await store.set(ctx, { guided: {} });
      await typeText(page, "call me at 555-555-0199");
      expect(await waitForNotice(page), "no notice");
      await clickDialogButton(page, "It's fine to share", readNotice);
      await answerOnClotrPage(ctx, page); // a lasting "fine to share" takes a yes on Clotr's own page
      const vault = await waitFor(
        async () =>
          ((await store.get(ctx, "vault")).vault || []).length ? (await store.get(ctx, "vault")).vault : null,
        2000,
      );
      expect(
        vault?.length === 1 &&
          vault[0].mode === "allow" &&
          vault[0].type === "phone_number" &&
          /^[0-9a-f]{16}$/.test(vault[0].fp),
        `vault: ${JSON.stringify(vault)}`,
      );
    }),
  );

  await check(
    "GD3",
    '"Why am I seeing this?" explains in plain words; Settings → Show first-time tips again',
    async () => {
      await withSite(ctx, "chatgpt", async (page) => {
        await resetState(ctx, {});
        await typeText(page, "call me at 555-555-0123");
        expect(await waitForNotice(page), "no notice");
        await clickDialogButton(page, "Why?", readNotice);
        const n = await readNotice(page);
        expect(n.text.includes("Nothing has left your computer yet"), `why: ${n.text}`);
      });
      const popup = await openPopup(ctx);
      await popup.click("#tab-settings");
      await popup.click("#tips-again");
      await sleep(300);
      await popup.close();
      const { guided } = await store.get(ctx, "guided");
      expect(!guided, `tips not reset: ${JSON.stringify(guided)}`);
    },
  );

  await check(
    "GD4",
    '"Why am I seeing this?" for a password or a card adds that real support never asks for it (not for a phone number); a code a scammer asks for gets What to do instead',
    () =>
      withSite(ctx, "chatgpt", async (page) => {
        await resetState(ctx, {});
        await typeText(page, "password: Fluffy123!");
        expect(await waitForNotice(page), "no notice");
        await clickDialogButton(page, "Why?", readNotice);
        const n = await readNotice(page);
        expect(/help line will ever ask/.test(n.text), `why: ${n.text}`);
        // A remote-access code gets its own specific advice here instead of the general sentence above.
        await withSite(ctx, "chatgpt", async (code) => {
          await typeText(code, "the AnyDesk code is 123 456 789");
          expect(await waitForNotice(code), "no notice");
          await clickDialogButton(code, "Why?", readNotice);
          const c = await readNotice(code);
          expect(/What to do/.test(c.text) && !/help line will ever ask/.test(c.text), `code why: ${c.text}`);
        });
        await withSite(ctx, "chatgpt", async (other) => {
          await typeText(other, "call me at 555-555-0123");
          expect(await waitForNotice(other), "no notice");
          await clickDialogButton(other, "Why?", readNotice);
          const p = await readNotice(other);
          expect(!/help line will ever ask/.test(p.text), `phone why mentions scams: ${p.text}`);
        });
      }),
  );

  await check(
    "RPT1",
    '"Report a false alarm" opens a prefilled issue with only the kind of data (never the value or the site)',
    () =>
      withSite(ctx, "chatgpt", async (page) => {
        await resetState(ctx, {});
        await typeText(page, "call me at 555-555-0123");
        expect(await waitForNotice(page), "no notice");
        await evalInClotr(
          page,
          "globalThis.__opened = []; window.open = (u) => { globalThis.__opened.push(u); return null; }, true",
        );
        await clickDialogButton(page, "Why?", readNotice);
        await clickDialogButton(page, "Wrong? Report a false alarm", readNotice);
        const [url] = await evalInClotr(page, "globalThis.__opened");
        expect(
          url?.startsWith("https://github.com/clotr-app/clotr/issues/new?template=false-alarm.yml"),
          `url: ${url}`,
        );
        const decoded = decodeURIComponent(url || "");
        expect(decoded.includes("False alarm: Phone Number"), `title: ${decoded}`);
        expect(!/555|0123|chatgpt/.test(decoded), `the report carries the value or the site: ${decoded}`);
      }),
  );
};
