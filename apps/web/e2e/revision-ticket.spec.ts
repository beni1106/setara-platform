import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { expect, test, type Page } from '@playwright/test';

const customerOrigin = process.env.PW_CUSTOMER_ORIGIN || 'http://localhost:3000';
const cashierOrigin = process.env.PW_CASHIER_ORIGIN || 'http://localhost:3000';
test.use({
  baseURL: customerOrigin,
  channel: process.env.PW_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chromium'),
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  trace: 'off',
});

async function submit(page: Page, text: string, expected: string) {
  await page.getByRole('button', { name: 'Ketik Pesanan', exact: true }).click();
  await page.getByLabel('Ketik pesanan Anda').fill(text);
  const turn = page.waitForResponse('**/api/agent/turns', { timeout: 185000 });
  await page.getByRole('button', { name: 'Kirim pesanan', exact: true }).click();
  const response = await turn;
  expect(response.status()).toBe(200);
  const { data } = await response.json();
  expect(data.action, data.message?.body).toBe(expected);
  expect(data.tools).toContain('search_catalog');
  return data.order;
}

async function approve(page: Page, button: string, versionId: string, status: string) {
  const response = page.waitForResponse(r =>
    r.url().endsWith('/approvals') && r.request().method() === 'POST');
  await page.getByRole('button', { name: button, exact: true }).click();
  const result = await response;
  expect(result.status()).toBe(201);
  expect((await result.json()).data).toMatchObject({
    order_version_id: versionId, decision: 'approved', order_status: status,
  });
}

for (const first of ['kasir', 'pelanggan']) {
  test('dua Americano menjadi satu, persetujuan v3 dimulai oleh ' + first, async ({ page, browser }, info) => {
    test.setTimeout(420000);
    const env = (file: string) => parseEnv(readFileSync(file, 'utf8'));
    expect(env('../ai-runtime/.env').AI_PROVIDER).toBe('ollama');
    expect(env('.env.local').NEXT_PUBLIC_CORE_API_URL).toBe('/core');
    expect(env('.env.local').CORE_API_BASE_URL).toBe('http://127.0.0.1:8081');
    const code = env('../../.env').CASHIER_ACCESS_CODE;
    if (!code) throw new Error('CASHIER_ACCESS_CODE belum disetel');
    const cashier = await browser.newPage({
      baseURL: cashierOrigin, viewport: { width: 1366, height: 900 },
      isMobile: false, hasTouch: false,
    });
    expect(cashier.context()).not.toBe(page.context());
    await page.goto('/pelanggan');
    await cashier.goto('/kasir');
    await cashier.getByPlaceholder('Masukkan kode akses').fill(code);
    await cashier.getByRole('button', { name: 'Masuk Konsol Kasir' }).click();
    const customerCard = page.getByRole('region', { name: 'Ringkasan pesanan tervalidasi' });
    const cashierCard = cashier.getByRole('region', { name: 'Kartu pesanan kasir' });
    await expect(cashierCard).toBeVisible();

    async function checkCards(version: number, qty: number, total: string) {
      for (const card of [customerCard, cashierCard]) {
        await expect(card).toContainText('· v' + version);
        const row = card.getByRole('listitem');
        await expect(row).toHaveCount(1);
        await expect(row.getByText('Americano', { exact: true })).toBeVisible();
        await expect(row.getByText(String(qty), { exact: true })).toBeVisible();
        await expect(card).toContainText(total);
      }
      console.log('Kedua layar v' + version, qty + ' × Americano', total);
    }

    const initial = await submit(page, 'Dua Americano', 'draft_created');
    const customerCode = page.getByLabel('Kode sesi');
    await expect(customerCode).toHaveText(/^[A-F0-9]{8}$/);
    const codeText = await customerCode.innerText();
    const picker = cashier.getByLabel('Sesi pelanggan', { exact: true });
    await expect(picker).toHaveValue('');
    const option = picker.locator('option').filter({ hasText: codeText });
    await expect(option).toHaveCount(1, { timeout: 10000 });
    const id = await option.getAttribute('value');
    expect(id?.slice(0, 8).toUpperCase()).toBe(codeText);
    await picker.selectOption(id!);
    console.log('Sesi', codeText, 'pelanggan', new URL(page.url()).origin, 'kasir', new URL(cashier.url()).origin);
    await checkCards(1, 2, 'Rp 36.000');
    const cashierFirst = first === 'kasir';
    const nextCustomer = cashierFirst ? await browser.newPage({
      baseURL: customerOrigin, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    }) : null;
    let nextId: string | null = null;
    if (nextCustomer) {
      await nextCustomer.goto('/pelanggan');
      const nextOrder = await submit(nextCustomer, 'Satu Americano', 'draft_created');
      expect(nextOrder.order_id).not.toBe(initial.order_id);
      const nextCode = nextCustomer.getByLabel('Kode sesi');
      await expect(nextCode).toHaveText(/^[A-F0-9]{8}$/);
      const nextOption = picker.locator('option').filter({ hasText: await nextCode.innerText() });
      await expect(nextOption).toHaveCount(1, { timeout: 10000 });
      nextId = await nextOption.getAttribute('value');
      expect(nextId).toBeTruthy();
      await expect(picker).toHaveValue(id!);
      await checkCards(1, 2, 'Rp 36.000');
    }
    const orderUrl = customerOrigin + '/core/api/v1/orders/' + initial.order_id;
    const servicePage = cashierFirst ? cashier : page;
    const serviceCard = cashierFirst ? cashierCard : customerCard;
    if (cashierFirst) await page.context().setOffline(true);
    const service = servicePage.waitForResponse(r =>
      r.url().endsWith('/orders/' + initial.order_id + '/versions') && r.request().method() === 'POST');
    await serviceCard.getByRole('button', { name: 'Bawa Pulang' }).click();
    const update = await service;
    expect(update.status()).toBe(201);
    const v2 = (await update.json()).data;
    if (cashierFirst) {
      await expect(cashierCard).toContainText('· v2');
      await expect(customerCard).toContainText('· v1');
      await page.context().setOffline(false);
    }
    await checkCards(2, 2, 'Rp 36.000');
    await expect(customerCard.getByRole('button', { name: 'Bawa Pulang' })).toHaveAttribute('aria-pressed', 'true');
    const [firstPage, lastPage] = cashierFirst ? [cashier, page] : [page, cashier];
    const firstButton = cashierFirst ? 'Setujui Kasir' : 'Setujui Pesanan';
    const lastButton = cashierFirst ? 'Setujui Pesanan' : 'Setujui Kasir';
    await approve(lastPage, lastButton + ' (v2)', v2.order_version_id, 'pending_approval');
    await expect(cashierCard).toContainText(cashierFirst ? 'Pelanggan OK' : 'Kasir OK');
    await expect(customerCard).toContainText('OK v2');

    if (cashierFirst) await cashier.context().setOffline(true);
    const detail = page.waitForResponse(r => r.url() === orderUrl && r.request().method() === 'GET', { timeout: 185000 });
    const revised = await submit(page, cashierFirst ? 'Ubah jumlah Americano jadi satu saja' : 'Ubah dari dua Americano jadi satu', 'draft_revised');
    expect(revised.order_id).toBe(initial.order_id);
    expect(revised.order_version_id).not.toBe(v2.order_version_id);
    if (cashierFirst) {
      await expect(customerCard).toContainText('· v3');
      await expect(cashierCard).toContainText('· v2');
      await cashier.context().setOffline(false);
    }
    await checkCards(3, 1, 'Rp 18.000');
    await expect(cashier.getByRole('region', { name: 'Ringkasan maksud pelanggan terbaru' })).toContainText(/jadi satu/);
    expect((await (await detail).json()).data).toMatchObject({
      order_version_id: revised.order_version_id, total_amount_idr: 18000,
      items: [{ product_name: 'Americano', quantity: 1, customization: { fulfillment_type: 'takeaway' } }],
    });
    await expect(customerCard).toContainText('Persetujuan lama dibatalkan');
    await expect(cashierCard).not.toContainText('Pelanggan OK');
    await expect(cashierCard).not.toContainText('Kasir OK');
    await expect(customerCard.getByText('Menunggu', { exact: true })).toHaveCount(2);
    await expect(customerCard.getByRole('button', { name: 'Bawa Pulang' })).toHaveAttribute('aria-pressed', 'true');
    await cashier.reload();
    await expect(picker).toHaveValue(id!);
    await checkCards(3, 1, 'Rp 18.000');
    await customerCard.screenshot({ path: info.outputPath('revisi-pelanggan.png'), animations: 'disabled' });
    await cashierCard.screenshot({ path: info.outputPath('revisi-kasir.png'), animations: 'disabled' });

    await approve(firstPage, firstButton + ' (v3)', revised.order_version_id, 'pending_approval');
    await expect(customerCard).toContainText('OK v3');
    await expect(cashierCard).toContainText(cashierFirst ? 'Kasir OK' : 'Pelanggan OK');
    const customerTicket = page.getByRole('region', { name: 'Tiket pesanan final' });
    const cashierTicket = cashier.getByRole('region', { name: 'Tiket pesanan terbit' });
    await expect(customerTicket).toHaveCount(0);
    await expect(cashierTicket).toHaveCount(0);
    await firstPage.context().setOffline(true);
    const issued = lastPage.waitForResponse(r =>
      r.url().endsWith('/orders/' + initial.order_id + '/ticket') && r.request().method() === 'GET');
    await approve(lastPage, lastButton + ' (v3)', revised.order_version_id, 'confirmed');
    const ticket = (await (await issued).json()).data;
    expect(ticket).toMatchObject({
      order_id: initial.order_id, order_version_id: revised.order_version_id, status: 'issued',
    });
    await expect(cashierFirst ? customerTicket : cashierTicket).toContainText(ticket.ticket_number);
    await expect(cashierFirst ? cashierTicket : customerTicket).toHaveCount(0);
    await firstPage.context().setOffline(false);
    await expect(cashierTicket).toContainText(ticket.ticket_number);
    const restored = cashier.waitForResponse(r =>
      r.url().endsWith('/orders/' + initial.order_id + '/ticket') && r.request().method() === 'GET');
    await cashier.reload();
    expect((await restored).status()).toBe(200);
    await expect(picker).toHaveValue(id!);
    await expect(lastPage.getByLabel('Tutup notifikasi')).toBeHidden({ timeout: 6000 });
    for (const [name, card] of [['pelanggan', customerTicket], ['kasir', cashierTicket]] as const) {
      await expect(card).toContainText(ticket.ticket_number);
      await expect(card).toContainText('Bawa Pulang');
      await expect(card.getByRole('listitem')).toContainText('1× Americano');
      await expect(card).toContainText('Rp 18.000');
      const number = card.getByText(ticket.ticket_number, { exact: true });
      expect(await number.evaluate(el => {
        const bounds = el.getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= window.innerWidth && el.scrollWidth <= el.clientWidth;
      })).toBe(true);
      await card.screenshot({ path: info.outputPath('tiket-' + name + '.png'), animations: 'disabled' });
    }
    console.log('Tiket Core API di kedua layar', ticket.ticket_number);
    if (cashierFirst) {
      await cashier.getByRole('button', { name: 'Layani Pelanggan Berikutnya' }).click();
      await cashier.reload();
      await expect(picker).toHaveValue('');
      const nextCard = nextCustomer!.getByRole('region', { name: 'Ringkasan pesanan tervalidasi' });
      await expect(nextCard).toContainText('· v1');
      await picker.selectOption(nextId!);
      await expect(cashierCard).toContainText('Rp 18.000');
      await expect(cashierCard).toContainText('· v1');
      const reply = 'Pesanan pelanggan kedua sedang kami periksa.';
      const replyInput = cashier.getByLabel('Tulis pesan balasan khusus ke pelanggan');
      await replyInput.fill(reply);
      await replyInput.press('Enter');
      await expect(nextCustomer!.getByText(reply, { exact: true })).toBeVisible();
      await expect(page.getByText(reply, { exact: true })).toHaveCount(0);

      // The second customer may cancel without touching the first customer's ticket.
      const newSession = nextCustomer!.getByRole('button', { name: 'Mulai sesi baru', exact: true });
      const cancelPrompt = nextCustomer!.waitForEvent('dialog');
      await Promise.all([
        cancelPrompt.then(dialog => dialog.dismiss()),
        newSession.click(),
      ]);
      await expect(picker).toHaveValue(nextId!);
      await expect(nextCard).toContainText('· v1');
      const closePrompt = nextCustomer!.waitForEvent('dialog');
      const closed = nextCustomer!.waitForResponse(r => r.url().endsWith('/sessions/' + nextId + '/close'));
      await Promise.all([
        closePrompt.then(dialog => dialog.accept()),
        newSession.click(),
      ]);
      expect((await closed).status()).toBe(200);
      await expect(picker).toHaveValue('');
      await expect(cashier.getByRole('alert').filter({ hasText: 'Pilih sesi lain' })).toBeVisible();
      await expect(picker.locator('option[value="' + nextId + '"]')).toHaveCount(0);
      await expect(customerTicket).toContainText(ticket.ticket_number);
      await nextCustomer!.close();
    } else {
      await cashier.getByRole('button', { name: 'Keluar', exact: true }).click();
      await cashier.getByPlaceholder('Masukkan kode akses').fill(code);
      await cashier.getByRole('button', { name: 'Masuk Konsol Kasir' }).click();
      await expect(picker).toHaveValue('');
    }
    await cashier.close();
  });
}
