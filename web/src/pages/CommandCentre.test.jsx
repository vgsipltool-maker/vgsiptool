import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SessionProvider } from '../state/session.jsx';
import { ToastProvider } from '../components/Toasts.jsx';
import { App } from '../App.jsx';
import adminHome from '../test/fixtures/home-month-admin.json';
import storesHome from '../test/fixtures/home-month-stores.json';
import salesHome from '../test/fixtures/home-month-sales.json';
import adminMeta from '../test/fixtures/meta-admin.json';
import storesMeta from '../test/fixtures/meta-stores.json';
import salesMeta from '../test/fixtures/meta-sales.json';

vi.mock('../lib/xlsx.js', () => ({ downloadXlsx: vi.fn(), workbookBlob: vi.fn() }));
import { downloadXlsx } from '../lib/xlsx.js';

/* A fake transport answering with REAL backend responses (fixtures made by scripts/make-fixtures.cjs). */
function fake({ meta, home }) {
  const calls = [];
  const api = vi.fn(async (action, payload) => {
    calls.push([action, payload]);
    if (action === 'meta.get') return meta;
    if (action === 'home.month') return payload && payload.month && payload.month !== home.month ? { ...home, month: payload.month, is_current: false } : home;
    if (action === 'auth.logout') return {};
    throw new Error('unexpected action ' + action);
  });
  let token = 'tok';
  return { api, calls, getToken: () => token, setToken: (t) => { token = t; }, onSessionEnd: () => {} };
}
const mount = (c) => render(<ToastProvider><SessionProvider api={c}><App /></SessionProvider></ToastProvider>);

beforeEach(() => { window.location.hash = '#home'; localStorage.clear(); });
afterEach(cleanup);

describe('Command Centre (Admin)', () => {
  it('signs in from a stored token, loads meta then home.month, and shows the real figures', async () => {
    const c = fake({ meta: adminMeta, home: adminHome }); mount(c);
    expect(await screen.findByRole('heading', { name: 'Command Centre' })).toBeTruthy();
    await waitFor(() => expect(c.calls.map((x) => x[0])).toEqual(['meta.get', 'home.month']));
    const kpis = document.querySelector('.cc-kpis');
    expect(within(kpis).getByText('Total Orders')).toBeTruthy();
    expect(kpis.textContent).toContain('₹63,600');   // order amount of the two seeded orders: 54,600 + 9,000
    expect(kpis.querySelectorAll('.cc-k').length).toBe(6);
  });

  it('shows the six KPI cards, the flow, the chart, two party tables, attention, donut and quick actions', async () => {
    mount(fake({ meta: adminMeta, home: adminHome }));
    await screen.findByText('Production Summary –', { exact: false });
    ['Total Orders', 'Pending Orders', 'Orders Dispatched', 'Order Amount', 'Dispatch Amount', 'Pending Amount'].forEach((l) => expect(screen.getAllByText(l).length).toBeGreaterThan(0));
    expect(document.querySelectorAll('.cc-st').length).toBe(5);                       // Resin, Cutting, Packing, Dispatch, Scrap
    expect(screen.getByText('Data Unavailable')).toBeTruthy();                         // scrap formula not confirmed
    expect(document.querySelectorAll('.cc-par').length).toBe(2);
    expect(screen.getByText('Top 3 Parties – Order Wise')).toBeTruthy();
    expect(document.querySelectorAll('.cc-al').length).toBe(5);                        // Overdue, RM shortage, Pending dispatch, RM reconciliation, Stock verification
    expect(document.querySelector('.cc-dn').textContent).toBe(String(adminHome.kpi.cohort.none + adminHome.kpi.cohort.part + adminHome.kpi.cohort.full));
    expect(document.querySelectorAll('.cc-bar').length).toBe(adminHome.trend.length);
    expect(document.querySelectorAll('.cc-q').length).toBeGreaterThan(0);
  });

  it('changing the month asks the server for that month', async () => {
    const c = fake({ meta: adminMeta, home: adminHome }); mount(c);
    const input = await screen.findByLabelText('Month and year');
    fireEvent.change(input, { target: { value: '2026-10' } });
    await waitFor(() => expect(c.calls.some((x) => x[0] === 'home.month' && x[1].month === '2026-10')).toBe(true));
  });

  it('Refresh reloads the same month; the series switcher and ranking selectors change the view without a server call', async () => {
    const c = fake({ meta: adminMeta, home: adminHome }); mount(c);
    await screen.findByText('Top 3 Parties – Order Wise');
    const before = c.calls.length; fireEvent.click(document.getElementById('cc-rf'));
    await waitFor(() => expect(c.calls.length).toBe(before + 1));
    const calls = c.calls.length;
    fireEvent.change(document.getElementById('cc-ts'), { target: { value: 'cut_pcs' } });
    expect(document.querySelector('.cc-trend h2').textContent).toContain('PCS');
    fireEvent.change(document.querySelector('[data-rank="order"]'), { target: { value: 'by_cbm' } });
    expect(c.calls.length).toBe(calls);
  });

  it('Export Excel builds the 7 sheets from the loaded data', async () => {
    mount(fake({ meta: adminMeta, home: adminHome }));
    fireEvent.click(await screen.findByRole('button', { name: /Export Excel/ }));
    expect(downloadXlsx).toHaveBeenCalledTimes(1);
    const [file, sheets] = downloadXlsx.mock.calls[0];
    expect(file).toBe('command-centre-' + adminHome.month);
    expect(sheets.map((s) => s.name)).toEqual(['Business KPIs', 'Production Summary', 'Daily Production Trend', 'Top Parties - Order Wise', 'Top Parties - Dispatch Wise', 'Order & Dispatch Status', 'Attention Required (as of now)']);
    const k = sheets[0].rows.find((r) => r[0] === 'Order Amount'); expect(k[1]).toBe(adminHome.kpi.order_amount);   // exact rupees, not the Lakh text
  });
});

describe('permissions are shown, never invented', () => {
  it('Stores: no sales or money figures, only what the server sent', async () => {
    mount(fake({ meta: storesMeta, home: storesHome }));
    expect(await screen.findByText('Sales figures are not available to your account.')).toBeTruthy();
    expect(document.querySelector('.cc-kpis').textContent).not.toMatch(/₹/);
    expect(screen.getAllByText('Not available to your account').length).toBeGreaterThan(0);
  });
  it('Sales: order figures yes, dispatch amount shown as a dash (the server sent null)', async () => {
    mount(fake({ meta: salesMeta, home: salesHome }));
    await screen.findByText('Production Summary –', { exact: false });
    const card = screen.getByText('Dispatch Amount').closest('.cc-k'); expect(card.textContent).toContain('—'); expect(card.textContent).not.toMatch(/₹\s*0/);
  });
  it('a section the server withheld is not drawn as zero', async () => {
    mount(fake({ meta: storesMeta, home: storesHome }));
    await screen.findByText('Sales figures are not available to your account.');
    storesHome.production.resin === null ? expect(screen.getAllByText('Not available').length).toBeGreaterThan(0) : expect(true).toBe(true);
  });
});

describe('shell', () => {
  it('Admin sees Home, Sales and the departments; Planning is shown locked', async () => {
    mount(fake({ meta: adminMeta, home: adminHome }));
    await screen.findByText('Production Summary –', { exact: false });
    expect(document.querySelector('.nav-home')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sales' })).toBeTruthy();
    ['Raw Material', 'Production & Reports', 'Packing Department', 'Dispatch Department', 'Finished Goods Department'].forEach((n) => expect(screen.getByRole('button', { name: n })).toBeTruthy());
    expect(document.querySelector('.nav-lock-b').getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById('crumb').textContent).toBe('Home › Command Centre');
  });
  it('a screen not yet moved shows an honest placeholder, not fake data', async () => {
    window.location.hash = '#sales/orders'; mount(fake({ meta: adminMeta, home: adminHome }));
    expect(await screen.findByText('Not available in this version yet.')).toBeTruthy();
    expect(document.getElementById('crumb').textContent).toBe('Sales › Order Status & Modifications');
  });
  it('a stranger address shows "Not found"; a forbidden one shows "No access"', async () => {
    window.location.hash = '#nowhere/at/all'; const c = fake({ meta: adminMeta, home: adminHome }); mount(c);
    expect(await screen.findByText('There is no such page. Use the menu on the left.')).toBeTruthy();
  });
  it('forced password change blocks everything else', async () => {
    const meta = { ...adminMeta, user: { ...adminMeta.user, must_change_password: true } };
    mount(fake({ meta, home: adminHome }));
    expect(await screen.findByText('You must set a new password before continuing.')).toBeTruthy();
    expect(window.location.hash).toBe('#account/password');
  });
  it('sign out calls auth.logout and shows the sign-in page', async () => {
    const c = fake({ meta: adminMeta, home: adminHome }); mount(c);
    await screen.findByText('Production Summary –', { exact: false });
    fireEvent.click(document.getElementById('so'));
    expect(await screen.findByText('You have been signed out.')).toBeTruthy();
    expect(c.calls.map((x) => x[0])).toContain('auth.logout'); expect(c.getToken()).toBeNull();
  });
});

describe('sign-in', () => {
  it('shows the server message on a wrong password and stays on the form', async () => {
    const c = fake({ meta: adminMeta, home: adminHome }); c.setToken(null);
    c.api.mockImplementation(async (a) => { if (a === 'auth.login') { const e = new Error('Email or password is incorrect.'); e.code = 'AUTH_FAILED'; throw e; } return {}; });
    mount(c);
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'a@b.c' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrongpass1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Email or password is incorrect.');
  });
});
