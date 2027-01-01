/** Walks through the built app in a real browser, as a household would. Run with `npm run test:browser`. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { chromium, type BrowserContextOptions, type Page } from 'playwright-core';
import { addDays, localDate, weekday } from '../shared/calendar.ts';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { longDay } from '../web/src/format.ts';

const PORT = 3123;
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SCREENSHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

let lastMail = '';
const app = createApp({ db: openDb(':memory:'), baseUrl: BASE, sendMail: async (_to, _subject, text) => { lastMail = text; } });
app.use('*', serveStatic({ root: './dist' }));
app.get('*', (c) => c.html(readFileSync(resolve('dist/index.html'), 'utf8')));
const server = serve({ fetch: app.fetch, port: PORT });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, channel: process.env.CHROMIUM_PATH ? undefined : 'chromium' });

const phone: BrowserContextOptions = { viewport: { width: 390, height: 844 }, locale: 'en-GB' };
const today = localDate();
const problems: string[] = [];
async function open(options: BrowserContextOptions = phone) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  // Always nine in the morning, because the timeline begins around now.
  await page.clock.install({ time: new Date(`${today}T09:00:00`) });
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  return page;
}
const shot = async (page: Page, name: string) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const sizes = await page.evaluate(() => [...document.querySelectorAll('.main h2, dialog h2')].filter((h) => !h.closest('.big-month, .shopping, .minor')).map((h) => getComputedStyle(h).fontSize));
  assert.ok(sizes.every((size) => size === '18px'), `${name} has headers of ${sizes.join(', ')}`);
  assert.ok(overflow <= 0, `${name} is ${overflow}px too wide`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const button = (page: Page, name: string | RegExp, exact = true) => page.getByRole('button', { name, exact });
const mailedLink = () => lastMail.match(/http\S+/)![0];
const step = (name: string) => console.log(`✓ ${name}`);

try {
  // --- signing up
  const ann = await open();
  await ann.goto(BASE);
  await shot(ann, '01-signup');
  await ann.getByLabel('Your name').fill('Ann');
  await ann.getByLabel('Email').fill('ann@example.com');
  await button(ann, 'Create account').click();
  await ann.getByText('Check your email').waitFor();
  await ann.goto(mailedLink());
  await button(ann, 'Sign in').click();
  await ann.getByLabel('Household name').fill('Our home');
  await shot(ann, '02-household');
  await button(ann, 'Start household').click();
  step('signed up and started a household');

  // --- people
  for (const [name, role] of [['Ben', 'Adult'], ['Kim', 'Child']] as const) {
    await ann.getByLabel('Add a person').fill(name);
    await button(ann, 'Add').click();
    await ann.getByText('Choose Adult or Child first').waitFor();
    await button(ann, role).click();
    await button(ann, 'Add').click();
    await ann.getByText(`${role}, not joined yet`).waitFor();
  }
  const links: string[] = [];
  for (const i of [0, 1]) {
    await button(ann, 'Invite').nth(i).click();
    const field = ann.getByLabel('Works once, for 7 days').nth(i);
    await field.waitFor();
    links.push(await field.inputValue());
  }
  await shot(ann, '03-people');
  const ben = await open({ ...phone, viewport: { width: 1440, height: 900 } });
  await ben.goto(links[0]!);
  await ben.getByLabel('Email').fill('ben@example.com');
  await button(ben, 'Join with email').click();
  await ben.getByText('Check your email').waitFor();
  await ben.goto(mailedLink());
  await button(ben, 'Sign in').click();
  await ben.getByText('All clear, Ben').waitFor();
  const kim = await open();
  await kim.goto(links[1]!);
  await button(kim, 'Join').click();
  await kim.getByText('All done, Kim!').waitFor();
  await button(ann, 'Open the app').click();
  step('invited an adult by email and a child by link');

  // --- adding things
  /** Opens one of the folded rows of a form. */
  const unfold = (page: Page, label: string) => page.locator('summary', { hasText: label }).click();
  const add = async (page: Page, title: string, taps: string[] = [], times?: [string, string?]) => {
    await button(page, 'Add anything').click();
    await page.getByLabel('What is it?').fill(title);
    for (const tap of taps) {
      const row = { 'Every day': 'Repeats', 'Adults only': 'Who can take it' }[tap];
      if (row) await unfold(page, row);
      await page.getByRole('dialog').getByRole('button', { name: tap, exact: true }).click();
    }
    if (times) { await unfold(page, 'Time'); await page.getByLabel('Starts').fill(times[0]); if (times[1]) await page.getByLabel('Ends').fill(times[1]); }
    await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
  };
  await add(ann, 'Empty the dishwasher', ['Me', 'Every day'], ['18:00']);
  await add(ann, 'Paint the hallway', ['Me', 'Ben', 'Kim'], ['10:00', '12:00']);
  await add(ann, 'Swimming', ['Event', 'Kim'], ['11:00', '12:00']);
  await add(ann, 'Clean the oven', ['Someday', 'Adults only']);
  await add(ann, 'Tidy the board games', ['Someday']);
  await shot(ann, '04-today');
  step('added chores and events');

  // --- the form itself
  const dialog = ann.getByRole('dialog');
  await button(ann, 'Add anything').click();
  // A field would open the keyboard on a phone, and Close is too easy to press by mistake.
  assert.equal(await dialog.evaluate((d) => document.activeElement === d), true, 'opening the form moves to something in it');
  for (const row of ['Time', 'Repeats', 'Who can take it']) await unfold(ann, row);
  const [send, sheet] = [await dialog.getByRole('button', { name: 'Add', exact: true }).boundingBox(), await dialog.boundingBox()];
  assert.ok(send!.y + send!.height <= sheet!.y + sheet!.height, 'Add is out of view with everything open');
  await shot(ann, '04b-add-all-open');
  const day = async (name: string) => (await dialog.getByRole('button', { name, exact: true }).boundingBox())!.y;
  assert.equal(await day('Today'), await day('Someday'), 'the days do not fit on one line');
  const body = dialog.locator('.sheet-body');
  await body.evaluate((b) => { b.scrollTop = 0; });
  const top = async () => (await button(ann, 'Close').boundingBox())!.y;
  const before = await top();
  assert.ok(await body.evaluate((b) => { b.scrollTop = b.scrollHeight; return b.scrollTop > 0; }), 'the form is too short to test scrolling');
  assert.equal(await top(), before, 'Close scrolls away');
  const [starts, ends, card] = [await ann.getByLabel('Starts').boundingBox(), await ann.getByLabel('Ends').boundingBox(), await dialog.locator('.folds').boundingBox()];
  assert.ok(starts!.x + starts!.width < ends!.x && ends!.x + ends!.width < card!.x + card!.width, 'the times overlap or do not fit');
  await ann.getByLabel('Starts').fill('22:00');
  await ann.getByLabel('Ends').fill('01:00');
  await dialog.getByText('22:00 to 01:00, 3 h').waitFor();
  await ann.getByLabel('Starts').fill('20:00');
  await dialog.getByText('20:00 to 23:00, 3 h').waitFor();
  await ann.getByLabel('What is it?').fill('Twice');
  await ann.mouse.click(200, 10);
  await button(ann, 'Keep editing').click();
  await ann.goBack();
  await shot(ann, '04c-throw-away');
  await button(ann, 'Keep editing').click();
  assert.equal(await ann.getByLabel('What is it?').inputValue(), 'Twice', 'going back lost what was typed');
  await ann.route('**/api/items', async (route) => { await new Promise((done) => setTimeout(done, 300)); await route.continue(); });
  await dialog.getByRole('button', { name: 'Add', exact: true }).dblclick();
  await dialog.waitFor({ state: 'detached' });
  await ann.unroute('**/api/items');
  assert.equal(await ann.locator('.block', { hasText: 'Twice' }).count(), 1, 'a double tap added it twice');
  await ann.locator('.block', { hasText: 'Twice' }).getByRole('button', { name: /^Twice/ }).click();
  await button(ann, 'Delete').click();
  await button(ann, 'Really delete?').click();
  await button(ann, 'Undo').click();
  await ann.locator('.block', { hasText: 'Twice' }).waitFor();
  await ann.locator('.block', { hasText: 'Twice' }).getByRole('button', { name: /^Twice/ }).click();
  await ann.goBack();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(new URL(ann.url()).pathname, '/', 'going back with a sheet open left the page');
  await ann.locator('.block', { hasText: 'Twice' }).getByRole('button', { name: /^Twice/ }).click();
  await button(ann, 'Delete').click();
  await button(ann, 'Really delete?').click();
  await ann.locator('.block', { hasText: 'Twice' }).waitFor({ state: 'detached' });
  step('the form keeps its button in view, what was typed, and one of each');

  // --- asking, live on the other screens
  await ben.getByText('Ann asks you:').waitFor();
  await shot(ben, '05-ask-desktop');
  await button(ben, 'I’ll do it').click();
  await kim.getByText('Ann asks you:').waitFor();
  await button(kim, 'Can’t this time').click();
  await ann.getByText('Ann and Ben, Kim can’t', { exact: false }).first().waitFor();
  step('asked two people: one took it, one declined, and it showed at once');

  // --- the child's view
  await kim.getByText('Tidy the board games').waitFor();
  assert.equal(await kim.getByText('Clean the oven').count(), 0, 'a child sees an adults-only job');
  await button(kim, 'I’ll take it').click();
  await button(kim, 'Mark Tidy the board games done').click();
  await kim.locator('.done', { hasText: 'Tidy the board games' }).waitFor();
  await shot(kim, '06-child');
  step('the child sees only their own view and finished a job');

  // --- notes
  await button(ann, 'Notes').click();
  await button(ann, 'New list').click();
  await ann.getByLabel('Name', { exact: true }).fill('Birthday party');
  await button(ann, 'star').click();
  await button(ann, 'Amber').click();
  await button(ann, 'Create list').click();
  await ann.getByRole('heading', { name: 'Birthday party' }).waitFor();
  for (const note of ['Order the cake', 'Make a playlist']) {
    await ann.getByLabel('Add to this list').fill(note);
    await button(ann, 'Add').click();
    await ann.getByText(note).waitFor();
  }
  await ann.getByText('Order the cake').click();
  await ann.getByRole('dialog').getByRole('button', { name: 'Today', exact: true }).click();
  await unfold(ann, 'Time');
  await ann.getByLabel('Starts').fill('10:30');
  await button(ann, 'Urgent').click();
  await shot(ann, '07-note');
  await button(ann, 'Save').click();
  await ann.getByText('Today, 10:30, urgent').waitFor();
  await shot(ann, '08-list');
  await button(ann, 'Back to all lists').click();
  await ann.getByText('Shared with everyone').first().waitFor();
  await shot(ann, '09-notes');
  step('made a list and a note with a day and time');

  // --- the day's timeline on Today
  await button(ann, 'Today').click();
  const block = (page: Page, title: string) => page.locator('.block', { hasText: title });
  await block(ann, 'Order the cake').waitFor();
  await ann.locator('.now-line time').waitFor();
  const [paint, cake] = await Promise.all([block(ann, 'Paint the hallway').boundingBox(), block(ann, 'Order the cake').boundingBox()]);
  assert.ok(paint!.x + paint!.width <= cake!.x || cake!.x + cake!.width <= paint!.x, 'overlapping entries cover each other');
  const untimed = await ann.locator('.item', { hasText: 'Tidy the board games' }).boundingBox();
  assert.ok(untimed!.y + untimed!.height < paint!.y, 'the timeline is not below the items without a time');
  assert.equal(await ann.locator('.item', { hasText: 'Paint the hallway' }).count(), 0, 'something with a time is listed twice');
  await shot(ann, '10-today-timeline');
  await button(ann, 'Add something at 20:00').click();
  await ann.getByLabel('What is it?').fill('Call Grandma');
  await shot(ann, '11-add');
  await ann.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await block(ann, 'Call Grandma').waitFor();
  await block(ann, 'Call Grandma').scrollIntoViewIfNeeded();
  await shot(ann, '10b-today-evening');
  step('the timeline is on Today, below what has no time');

  // --- calendar on a phone
  await button(ann, 'Plan').click();
  assert.equal(await button(ann, 'Day').count(), 0, 'the calendar still has a Day view');
  await button(ann, 'Week').click();
  const row = (page: Page, date: string) => page.locator('.day').nth(weekday(date));
  await row(ann, today).getByText('Order the cake').waitFor();
  assert.equal(await ann.locator('.day').count(), 7, 'the week does not show every day');
  assert.equal(await ann.locator('.days').getByText('Empty the dishwasher').count(), 0, 'what happens every day is repeated on the days');
  await ann.locator('.every-day').getByText('Empty the dishwasher').waitFor();
  assert.equal(await ann.getByText('Clean the oven').count(), 0, 'the week shows what has no day');
  const fills = async () => ann.evaluate(() => {
    const [last, dock, add, main] = ['.day:last-child', '.dock', '.add', '.main'].map((s) => document.querySelector(s)!.getBoundingClientRect());
    return { gap: Math.round(dock!.top - last!.bottom), covered: last!.top > add!.top, scrolls: document.querySelector('.main')!.scrollHeight - main!.height };
  });
  assert.deepEqual(await fills(), { gap: 12, covered: false, scrolls: 0 }, 'the days do not fill the height');
  await ann.setViewportSize({ width: 390, height: 480 });
  assert.ok((await fills()).scrolls > 0, 'a full week does not scroll');
  await ann.locator('.main').evaluate((m) => { m.scrollTop = m.scrollHeight; });
  assert.equal((await fills()).gap, 12, 'the last day does not scroll into view');
  await ann.setViewportSize(phone.viewport!);
  await row(ann, today).click();
  await shot(ann, '12b-day');
  await dialog.getByRole('button', { name: 'Mark Order the cake done' }).click();
  await dialog.locator('.done', { hasText: 'Order the cake' }).waitFor();
  await dialog.getByRole('button', { name: 'Mark Order the cake done' }).click();
  await dialog.locator('.done', { hasText: 'Order the cake' }).waitFor({ state: 'detached' });
  await button(ann, 'Add something').click();
  await ann.getByLabel('What is it?').waitFor();
  await ann.goBack();
  await dialog.waitFor({ state: 'detached' });
  assert.match(new URL(ann.url()).pathname, /^\/plan/, 'going back from a day left the page');
  await button(ann, 'Add anything').click();
  assert.equal(await dialog.getByRole('button', { name: 'Today', exact: true }).getAttribute('aria-pressed'), 'true', 'adding ignores the day that is picked');
  await button(ann, 'Close').click();
  await shot(ann, '12-week');
  for (const [view, days] of [['Week', '.period'], ['Month', '.month']] as const) {
    await button(ann, view).click();
    const top = async () => (await ann.locator(days).boundingBox())!.y;
    const before = await top();
    await button(ann, `Next ${view.toLowerCase()}`).click();
    await button(ann, `Back to this ${view.toLowerCase()}`).waitFor();
    assert.equal(await top(), before, `the ${view} view jumps when leaving today`);
    await button(ann, `Back to this ${view.toLowerCase()}`).click();
    await ann.getByText(`This ${view.toLowerCase()}`, { exact: true }).waitFor();
    assert.equal(await top(), before, `the ${view} view jumps when coming back`);
  }
  await ann.locator('.month').getByText('Order the cake').waitFor();
  await shot(ann, '13-month');
  await ann.getByRole('button', { name: `Open the week of ${longDay(today)}`, exact: false }).click();
  await row(ann, today).getByText('Order the cake').waitFor();
  await button(ann, 'Backlog 1').click();
  await ann.getByRole('heading', { name: 'Plan' }).waitFor();
  await shot(ann, '14-backlog');
  await ann.reload();
  await ann.getByText('Clean the oven').waitFor();
  step('week, month and backlog on a phone, with the note in the calendar');

  // --- calendar on a computer
  await button(ben, 'Plan').click();
  await shot(ben, '15-week-desktop');
  await button(ben, 'Backlog 1').click();
  await shot(ben, '15b-backlog-desktop');
  await button(ben, 'Plan it').click();
  await ben.getByRole('dialog').getByRole('button', { name: 'Today', exact: true }).click();
  await button(ben, 'Save').click();
  await button(ben, 'Week').click();
  await ben.locator('.pill', { hasText: 'Clean the oven' }).click();
  await ben.getByRole('dialog').getByRole('button', { name: 'Me', exact: true }).click();
  await unfold(ben, 'Time');
  await ben.getByLabel('Starts').fill('16:00');
  await button(ben, 'Save').click();
  await ben.getByRole('navigation').getByRole('button', { name: 'Today' }).click();
  await block(ben, 'Clean the oven').waitFor();
  await button(ben, 'Mark Clean the oven done').click();
  await ben.locator('.block .done', { hasText: 'Clean the oven' }).waitFor();
  await shot(ben, '16-today-desktop');
  await button(ben, 'Plan').click();
  await button(ben, 'Month').click();
  // Only four fit, and what is done gives way to what is not. Planning it was checked in the week above.
  await ben.locator('.big-month').getByText('Order the cake').waitFor();
  assert.equal(await ben.locator('.big-month').getByText('Clean the oven').count(), 0, 'something done takes the place of something to do');
  await button(ben, `Add something on ${longDay(today)}`).click();
  await button(ben, 'Close').click();
  await shot(ben, '17-month-desktop');
  step('planned something from the backlog on a computer');

  // --- repeats are ticked a day at a time
  await button(ann, 'Today').click();
  await button(ann, 'Mark Empty the dishwasher done').click();
  await ann.locator('.done', { hasText: 'Empty the dishwasher' }).waitFor();
  await button(ann, 'Plan').click();
  await ann.goto(`${BASE}/plan/week/${addDays(today, weekday(today) === 6 ? -6 : 1)}`);
  await ann.locator('.day').nth((weekday(today) + 1) % 7).click();
  await dialog.getByText('Empty the dishwasher').waitFor();
  assert.equal(await dialog.locator('.line .done').count(), 0, 'ticking one day ticked another');
  step('ticking a repeating chore only counts for that day');

  // --- food
  await ann.goto(BASE);
  await button(ann, 'Food').click();
  await button(ann, `Pick a meal for ${longDay(today)}`).click();
  await ann.getByRole('textbox', { name: 'Meal' }).fill('Salmon soup');
  await ann.getByRole('dialog').getByRole('button', { name: 'Ben', exact: true }).click();
  for (const [i, [name, amount]] of [['Potatoes', '1 kg'], ['Salmon fillet', '400 g']].entries()) {
    await ann.getByLabel(`Ingredient ${i + 1}`).fill(name!);
    await ann.getByLabel(`Amount ${i + 1}`).fill(amount!);
  }
  await shot(ann, '18-meal');
  await button(ann, 'Save').click();
  await button(ann, 'Add to list').click();
  await ann.getByText('On the list').waitFor();
  await shot(ann, '19-meals');
  await button(kim, 'Food').click();
  assert.equal(await button(kim, /^(Pick a meal|Change)/, false).count(), 0, 'a child can change meals');
  await button(kim, 'Shopping, 2').click();
  await kim.getByLabel('Add an item').fill('Ice cream');
  await button(kim, 'Add').click();
  await kim.getByRole('heading', { name: 'Frozen' }).waitFor();
  await button(ann, 'Shopping, 3').click();
  await button(ann, 'Mark Potatoes done').click();
  await ann.locator('.done', { hasText: 'Potatoes' }).waitFor();
  assert.equal(await button(ann, 'Undo').count(), 0, 'ticking offers Undo');
  await button(ann, 'Clear 1 ticked').click();
  await button(ann, 'Undo').click();
  await ann.locator('.done', { hasText: 'Potatoes' }).waitFor();
  await shot(ann, '20-shopping');
  step('planned a meal, sent it to the shopping list and shopped together');

  // --- money
  assert.equal(await button(kim, 'Money').count(), 0, 'a child sees the Money tab');
  await kim.goto(`${BASE}/money`);
  await kim.getByText(/(Hi|All done),? Kim/).waitFor();
  await button(ann, 'Money').click();
  await button(ann, 'Set a budget').click();
  await ann.getByLabel('Euros a month for Groceries').fill('700');
  await ann.getByLabel('Euros a month for Home').fill('900,00');
  await button(ann, 'Save').click();
  await ann.getByText('€1,600.00 left').waitFor();
  const clear = await ann.locator('.main').evaluate((main) => { main.scrollTop = main.scrollHeight; return main.lastElementChild!.getBoundingClientRect().bottom <= document.querySelector('.add')!.getBoundingClientRect().top; });
  assert.ok(clear, 'the add button covers the end of the page');
  await button(ann, 'Add anything').click(); // On Money this starts with an expense.
  await ann.getByLabel('What was it?').fill('Corner Market');
  await ann.getByLabel('Amount in euros').fill('1,2,3');
  await button(ann, 'Add').click();
  await ann.getByText('Write the amount as').waitFor();
  await ann.getByLabel('Amount in euros').fill('22,75');
  await button(ann, 'Add').click();
  await ann.getByText('€1,577.25 left').waitFor();
  await button(ann, 'Add a bill').click();
  await ann.getByLabel('What is it for?').fill('Electricity');
  await ann.getByLabel('Amount in euros').fill('84.20');
  await button(ann, 'Every month').click();
  await shot(ann, '21-bill');
  await button(ann, 'Add').click();
  await ann.getByText('Due today, every month').waitFor();
  await button(ann, 'Today').click();
  await ann.getByText('Bill due today').waitFor();
  await ann.getByText('Ben cooks').waitFor();
  await ann.getByText('Bill due today').scrollIntoViewIfNeeded();
  await shot(ann, '22-today');
  await button(ann, 'Money').click();
  await button(ann, 'Mark Electricity paid').click();
  await ann.getByText('€1,493.05 left').waitFor();
  assert.equal(await button(ann, 'Undo').count(), 0, 'paying a bill offers Undo');
  await shot(ann, '23-budget');
  await button(ann, 'Split costs').click();
  await button(ann, 'Add a split cost').click();
  await ann.getByLabel('Amount in euros').fill('64');
  await ann.getByLabel('What was it?').fill('Birthday gift');
  await shot(ann, '24-split-cost');
  await button(ann, 'Add').click();
  await ann.getByText('You are owed €32.00').waitFor();
  await shot(ann, '25-split');
  await button(ben, 'Money').click();
  await button(ben, 'Split costs').click();
  await ben.getByText('You owe €32.00').waitFor();
  await button(ben, 'Ben has paid Ann').click();
  await ben.getByText('You are even').waitFor();
  await shot(ben, '26-split-desktop');
  await ann.getByText('You are even').waitFor();
  await button(ben, 'Plan').click();
  await ben.locator('.dinner', { hasText: 'Salmon soup' }).waitFor();
  await shot(ben, '27-week-desktop');
  step('kept a budget, paid a bill, split a cost and settled it, out of the child’s sight');

  // --- leaving
  await button(ann, 'Today').click();
  await button(ann, 'Today').first().click();
  await ann.goto(BASE);
  await button(ann, 'Household and people').click();
  await shot(ann, '28-household');
  await button(ann, 'Sign out').click();
  await button(ann, 'Sign out here?').click();
  await ann.getByRole('heading', { name: 'Run your home together' }).waitFor();
  step('signed out');

  assert.deepEqual(problems, [], 'the browser reported errors');
  console.log('\nEverything works.');
} finally {
  await browser.close();
  server.close();
}
process.exit(0);
