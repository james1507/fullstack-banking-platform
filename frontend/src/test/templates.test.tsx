import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { SaveTemplate, TemplatesPage, templateLink } from '../TemplatesPage';
import { api, templatesApi, type Template } from '../lib/api';

vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof import('../lib/api')>()),
  api: { accounts: vi.fn() },
  templatesApi: { list: vi.fn(), create: vi.fn(), remove: vi.fn() },
}));
const SOURCE = '00000000-0000-4000-8000-000000000001';
const DEST = '00000000-0000-4000-8000-000000000002';
const rent: Template = {
  id: '00000000-0000-4000-8000-0000000000d1',
  name: 'Rent',
  source_account_id: SOURCE,
  destination_account_id: DEST,
  amount_vnd: 9007199254740991,
  memo: 'Rent & bills',
  created_at: '2026-12-11T02:00:00+00:00',
};
function wrap(element: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>{element}</MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.accounts).mockResolvedValue([]);
  vi.mocked(templatesApi.list).mockResolvedValue([rent]);
});
it('builds a prefill link that keeps the exact amount and escapes the memo', () => {
  const url = new URL(templateLink(rent), 'http://x');
  expect(url.pathname).toBe('/transfers/new');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    source: SOURCE,
    recipient: DEST,
    amount: '9007199254740991',
    memo: 'Rent & bills',
  });
  expect(templateLink({ ...rent, memo: null })).not.toContain('memo');
});
it('lists templates, links to a prefilled transfer and deletes', async () => {
  const user = userEvent.setup();
  vi.mocked(templatesApi.remove).mockResolvedValue(undefined);
  wrap(<TemplatesPage />);
  const use = await screen.findByRole('link', { name: 'Use template' });
  expect(use.getAttribute('href')).toBe(templateLink(rent));
  await user.click(screen.getByRole('button', { name: 'Delete Rent' }));
  await waitFor(() => expect(vi.mocked(templatesApi.remove).mock.calls[0][0]).toBe(rent.id));
});
it('saves a receipt as a named template', async () => {
  const user = userEvent.setup();
  vi.mocked(templatesApi.create).mockResolvedValue(rent);
  wrap(
    <SaveTemplate
      transfer={{
        id: '00000000-0000-4000-8000-0000000000f1',
        reference: 'TX',
        status: 'SUCCEEDED',
        currency: 'VND',
        source_account_id: SOURCE,
        destination_account_id: DEST,
        amount_vnd: 150000,
        memo: null,
        created_at: rent.created_at,
      }}
    />,
  );
  await user.type(screen.getByLabelText('Save as template'), '  Rent ');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(templatesApi.create).toHaveBeenCalledWith({
      name: 'Rent',
      source_account_id: SOURCE,
      destination_account_id: DEST,
      amount_vnd: 150000,
      memo: null,
    }),
  );
  expect(await screen.findByRole('status')).toHaveTextContent('Saved as “Rent”');
});
