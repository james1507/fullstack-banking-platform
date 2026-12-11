import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SupportPage, TicketPage } from '../SupportPages';

const calls = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  reply: vi.fn(),
  close: vi.fn(),
  open: vi.fn(),
  bases: [] as string[],
}));
vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof import('../lib/api')>()),
  supportApi: (base: string) => {
    calls.bases.push(base);
    return calls;
  },
}));
const TRANSFER = '00000000-0000-4000-8000-0000000000f1';
const at = '2026-12-11T02:00:00+00:00';
const ticket = {
  id: '00000000-0000-4000-8000-0000000000e1',
  subject: 'Where is my money?',
  category: 'TRANSFER' as const,
  transfer_id: TRANSFER,
  status: 'ANSWERED' as const,
  created_at: at,
  updated_at: at,
  messages: [
    { id: '00000000-0000-4000-8000-0000000000a1', from_staff: false, body: 'Help', created_at: at },
    {
      id: '00000000-0000-4000-8000-0000000000a2',
      from_staff: true,
      body: 'Posted.',
      created_at: at,
    },
  ],
};
function wrap(url: string, element: React.ReactNode, path = '*') {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path={path} element={element} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  calls.bases.length = 0;
  calls.list.mockResolvedValue([]);
  calls.get.mockResolvedValue(ticket);
});
it('opens a request about the transfer linked from a receipt', async () => {
  const user = userEvent.setup();
  calls.open.mockResolvedValue(ticket);
  wrap(`/support?transfer=${TRANSFER}`, <SupportPage />);
  expect(screen.getByText(/Attached transfer/)).toBeVisible();
  await user.type(screen.getByLabelText('Subject'), 'Where is my money?');
  await user.type(screen.getByLabelText('Message'), 'Help');
  await user.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() =>
    expect(calls.open.mock.calls[0]?.[0]).toEqual({
      subject: 'Where is my money?',
      category: 'TRANSFER',
      body: 'Help',
      transfer_id: TRANSFER,
    }),
  );
  expect(await screen.findByRole('status')).toHaveTextContent('Request sent');
  expect(calls.bases).toContain('/support/tickets');
});
it('ignores a malformed transfer parameter', async () => {
  wrap('/support?transfer=../../x', <SupportPage />);
  expect(await screen.findByText('No requests yet')).toBeVisible();
  expect(screen.queryByText(/Attached transfer/)).not.toBeInTheDocument();
});
it('shows the thread with roles and lets staff reply on the staff path', async () => {
  const user = userEvent.setup();
  calls.reply.mockResolvedValue({ ...ticket, status: 'ANSWERED' });
  wrap(`/ops/support/${ticket.id}`, <TicketPage staff />, '/ops/support/:id');
  const thread = within(await screen.findByRole('list', { name: 'Messages' }));
  expect(thread.getByText(/^Customer ·/)).toBeVisible();
  expect(thread.getByText(/^Support ·/)).toBeVisible();
  await user.type(screen.getByLabelText('Reply'), '  Fixed now  ');
  await user.click(screen.getByRole('button', { name: 'Send reply' }));
  await waitFor(() => expect(calls.reply).toHaveBeenCalledWith(ticket.id, 'Fixed now'));
  expect(calls.bases.every((base) => base === '/ops/support/tickets')).toBe(true);
});
it('hides reply and close on a closed request', async () => {
  calls.get.mockResolvedValue({ ...ticket, status: 'CLOSED' });
  wrap(`/support/${ticket.id}`, <TicketPage />, '/support/:id');
  expect(await screen.findByText('This request is closed.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Send reply' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: /•••• / })).toHaveAttribute(
    'href',
    `/transfers/${TRANSFER}`,
  );
});
